"""Run from repository root with Playwright Python and Chromium, offline."""
import json, subprocess, pathlib, os
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
self_claim=True
db=subprocess.Popen(['node','tests/e166-browser-db.cjs']+(['--self'] if self_claim else []),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
actors=json.loads(db.stdout.readline())
base='https://cardlink.test/web-c2/'
pw=sync_playwright().start()
browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
errors=[]
def render(role,w):
    ctx=browser.new_context(viewport={'width':w,'height':760},is_mobile=True,has_touch=True,locale='zh-CN',timezone_id='Asia/Shanghai')
    def route(r):
        url=urlsplit(r.request.url)
        if url.hostname=='static.cloudbase.net':
            uid=next(x['uid'] for x in actors if x['uid'].startswith('test-'+role+'-'))
            return r.fulfill(content_type='application/javascript',body="""window.cloudbase={init:()=>({auth:{getSession:async()=>({data:{session:{user:{id:'"""+uid+"""'}}}})},rdb:()=>({rpc:(name,{p_action,p})=>window.testCall([name,p_action,p])})})};""")
        if not r.request.url.startswith(base):return r.abort()
        filename=url.path.split('/')[-1] or 'index.html'
        file=pathlib.Path('frontend')/filename
        if file.is_file():return r.fulfill(path=file)
        r.fulfill(status=404,body='missing')
    def call(args):
        print(json.dumps([role]+args),file=db.stdin,flush=True)
        res=json.loads(db.stdout.readline())
        if 'error' in res:print('RPC',role,args[:2],res['error'])
        return res
    ctx.route('**/*',route)
    page=ctx.new_page()
    page.expose_function('testCall',call)
    page.set_default_timeout(8000)
    page.on('pageerror',lambda exc:errors.append((role,str(exc))))
    page.goto(base)
    return page

def tap(p,t):p.get_by_text(t,exact=True).filter(visible=True).last.click()
def hit(p,css):p.locator(css).first.click()
def wait(p,t):p.get_by_text(t,exact=False).filter(visible=True).first.wait_for()
def nav(p,area):hit(p,'.main-nav [data-area='+area+']')

def check_board(p, owner, expected):
    wait(p,'实时排表')
    assert not p.get_by_text('生成分享图',exact=True).count()
    assert not p.locator('script[src*="snapshot.js"]').count()
    assert p.locator('.detail-share').is_visible()
    assert p.locator('.board-header .export-button').count()==int(owner)
    for mode, heading in [('按成员查看','成员'),('按套查看','套数')]:
        tap(p,mode)
        assert p.locator('.seat-table thead th').first.inner_text()==heading
        cells=p.locator('.seat-table tbody td').all_inner_texts()
        assert len(cells)==2 and cells.count('空位')==expected,cells
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')

try:
    page=render('owner',320)
    wait(page,'我创建的车次')
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    check_board(page,True,2)
    hit(page,'[data-role=member]')
    wait(page,'去认领')
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    wait(page,'选择认领数量')
    check_board(page,False,2)
    for member in ['甲','乙']:
        hit(page,'[aria-label="'+member+'增加数量"]')
    tap(page,'确认认领')
    tap(page,'确认提交')
    wait(page,'认领成功')
    hit(page,'[data-role=owner]')
    nav(page,'car')
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    check_board(page,True,0)
    assert not errors,errors
    print('PASS 320px owner/member boards, invitations, owner export, no image tools, live claims')
finally:
    browser.close();pw.stop();db.stdin.close();db.wait(timeout=15)
