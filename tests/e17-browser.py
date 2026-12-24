"""Run from repository root with Playwright Python and Chromium, offline."""
import json, subprocess, pathlib, os, sys, tempfile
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
def chk(p,t):assert t in p.locator('body').inner_text(),t
def openrow(p):
    hit(p,'details.order-row:not([open]) summary')


try:
    page=render('owner',320)
    wait(page,'我创建的车次')
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    wait(page,'生成分享图')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    tap(page,'生成分享图')
    page.locator('.snapshot-preview[src^="data:image/png"]').wait_for()
    assert page.locator('.snapshot-preview').evaluate('(img)=>img.naturalWidth===1280')
    assert page.locator('dialog').evaluate('(d)=>d.scrollWidth<=d.clientWidth')
    with page.expect_download() as info:
        tap(page,'保存当前图片')
    download=info.value
    assert download.suggested_filename.endswith('.png')
    with tempfile.TemporaryDirectory() as tmp:
        target=pathlib.Path(tmp)/'snapshot.png'
        download.save_as(target)
        assert target.read_bytes()[:8]==bytes.fromhex('89504E470D0A1A0A')
    page.locator('#snapshot-type').select_option('vacancy')
    assert '缺位招募图' in page.locator('.snapshot-download').get_attribute('download')
    chk(page,'本页空位 2 张 · 全车空位 2 张')
    assert page.locator('dialog').evaluate('(d)=>d.scrollWidth<=d.clientWidth')
    with page.expect_download() as vacancy:
        tap(page,'保存当前图片')
    assert '缺位招募图' in vacancy.value.suggested_filename
    assert vacancy.value.path().read_bytes()[:8]==bytes.fromhex('89504E470D0A1A0A')
    page.locator('#snapshot-type').select_option('formed')
    chk(page,'暂无已满员')
    assert not page.locator('.snapshot-download[href],.snapshot-preview[src]').count()
    tap(page,'关闭')
    hit(page,'[data-role=member]')
    wait(page,'去认领')
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    wait(page,'选择认领数量')
    assert not page.get_by_text('生成分享图',exact=True).count()
    for member in ['甲','乙']:
        hit(page,'[aria-label="'+member+'增加数量"]')
    tap(page,'确认认领')
    tap(page,'确认提交')
    wait(page,'认领成功')
    hit(page,'[data-role=owner]')
    nav(page,'car')
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    tap(page,'生成分享图')
    page.locator('#snapshot-type').select_option('formed')
    chk(page,'成车 1 套 · 待锁车 1 套 · 已锁车 0 套')
    assert page.locator('dialog').evaluate('(d)=>d.scrollWidth<=d.clientWidth')
    with page.expect_download() as formed:
        tap(page,'保存当前图片')
    assert '成车图' in formed.value.suggested_filename
    assert formed.value.path().read_bytes()[:8]==bytes.fromhex('89504E470D0A1A0A')
    assert not errors,errors
    print('PASS mobile 320px, board/vacancy/formed PNG, empty state, member claim, owner refresh')
finally:
    browser.close();pw.stop();db.stdin.close();db.wait(timeout=15)
