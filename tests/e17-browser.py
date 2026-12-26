"""Run from repository root with Playwright Python and Chromium, offline."""
import json, subprocess, pathlib, os, zipfile, xml.etree.ElementTree as ET
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
db=subprocess.Popen(['node','tests/e166-browser-db.cjs','--self','--guest'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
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
            if role=='loggedout':
                return r.fulfill(content_type='application/javascript',body="window.cloudbase={init:()=>({auth:{getSession:async()=>({data:{session:null}})},rdb:()=>({})})}")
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
def hit(p,css):
    if css.startswith('[data-role=') and not p.locator('.role-switch').evaluate('(e) => e.open'): p.locator('.identity-pill').click()
    if css=='.find-button' and not p.locator('.account').evaluate('(e) => e.open'): p.locator('.account summary').click()
    p.locator(css).first.click()
def wait(p,t):p.get_by_text(t,exact=False).filter(visible=True).first.wait_for()
def nav(p,area):
    p.wait_for_function('!working')
    hit(p,'[data-area='+area+']')

def capture(p,name):
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    if os.getenv('CARDLINK_PREVIEW'):
        folder=pathlib.Path(os.environ['CARDLINK_PREVIEW'])
        folder.mkdir(parents=True,exist_ok=True)
        p.screenshot(path=folder/(name+'.png'),full_page=name=='login')

def profile(p):
    hit(p,'.account summary')
    hit(p,'.profile-entry')
    wait(p,'编辑昵称')

def check_owner(p):
    profile(p)
    wait(p,'开车记录')
    assert p.locator('.profile-record').count()==2 and not p.locator('.address-book').count()
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    p.set_viewport_size({'width':390,'height':844})
    capture(p,'owner')
    p.fill('#profile-query','另一趟')
    assert p.locator('.profile-record').count()==1
    hit(p,'[data-filter="已取消"]')
    wait(p,'没有符合条件')
    hit(p,'[data-filter="未截车"]')
    hit(p,'.profile-record')
    wait(p,'实时排表')
    p.set_viewport_size({'width':320,'height':760})
    nav(p,'car')

def check_member(p):
    profile(p)
    wait(p,'还没有常用地址')
    assert not p.locator('.profile-records').count()
    tap(p,'编辑昵称')
    p.fill('#profile-nick','小卡收藏员')
    tap(p,'保存昵称')
    wait(p,'昵称已更新')
    for label,region,street in [('家','广东','模拟街道一号'),('学校','上海','模拟街道二号')]:
        tap(p,'新增地址')
        p.select_option('#profile-label',label=label)
        p.select_option('#profile-region',label=region)
        p.select_option('#profile-street',label=street)
        tap(p,'保存地址')
        wait(p,'地址已保存')
    other=render('guest',320)
    wait(other,'首页')
    profile(other)
    wait(other,'上海 · 模拟街道二号')
    assert other.locator('.profile-name span').inner_text()=='小卡收藏员'
    assert other.evaluate('document.documentElement.scrollWidth<=innerWidth')
    p.get_by_role('button',name='刷新',exact=True).click()
    p.locator('#notice').filter(has_text='地址已保存').wait_for(state='hidden')
    capture(p,'member')
    tap(p,'设为默认')
    wait(p,'已设为默认地址')
    tap(other,'编辑')
    other.select_option('#profile-region',label='北京')
    tap(other,'保存地址')
    wait(other,'地址簿已更新，请刷新后重试')
    tap(other,'刷新地址簿')
    other.locator('.profile-address').first.get_by_text('上海 · 模拟街道二号').wait_for()
    tap(other,'编辑')
    other.select_option('#profile-region',label='北京')
    tap(other,'保存地址')
    wait(other,'北京 · 模拟街道一号')
    p.get_by_role('button',name='刷新',exact=True).click()
    wait(p,'北京 · 模拟街道一号')
    p.locator('.profile-address').first.get_by_text('删除').click()
    tap(p,'确认删除')
    wait(p,'已删除常用地址')
    assert p.locator('.profile-address').count()==1
    assert '北京' in p.locator('.profile-address').inner_text()
    hit(p,'[data-role=owner]')
    wait(p,'还没有开车记录')
    assert not p.locator('.address-book').count()
    hit(p,'[data-role=member]')
    wait(p,'北京 · 模拟街道一号')
    other.context.close()
    print('PASS E1.8 personal center, role isolation, two sessions, stale update, default and removal')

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

def check_privacy(p, logged_in=True):
    if logged_in: hit(p,'.account summary')
    tap(p,'内测与隐私说明')
    wait(p,'请勿真实转账')
    assert p.locator('.privacy-dialog').evaluate('(d)=>d.open && d.scrollWidth<=d.clientWidth')
    tap(p,'关闭说明')
    p.locator('.privacy-dialog').wait_for(state='detached')

def check_export(p):
    hit(p,'.board-header .export-button')
    with p.expect_download() as info:
        p.locator('dialog').get_by_text('导出 Excel',exact=True).click()
    assert info.value.suggested_filename.endswith('.xlsx')
    with zipfile.ZipFile(info.value.path()) as book:
        assert book.testzip() is None
        for i in [1,2]:
            sheet=ET.fromstring(book.read(f'xl/worksheets/sheet{i}.xml'))
            text=''.join(sheet.itertext())
            assert '模拟自购验收' in text and '甲' in text and '乙' in text
            assert '另一趟模拟车次' not in text and 'test-owner-' not in text

try:
    start=render('loggedout',320)
    start.locator('#email').wait_for()
    start.wait_for_function('Array.from(document.images).every(i=>i.complete)')
    assert start.evaluate('Array.from(document.images).some(i=>i.src.includes("cardlink.png")&&i.naturalWidth>0)')
    start.set_viewport_size({'width':375,'height':812})
    capture(start,'login')
    start.set_viewport_size({'width':320,'height':760})
    start.fill('#email','member@example.test')
    check_privacy(start,False)
    assert start.input_value('#email')=='member@example.test' and not start.is_checked('#consent')
    assert start.evaluate('document.documentElement.scrollWidth<=innerWidth')
    start.context.close()
    page=render('owner',320)
    wait(page,'工作台')
    capture(page,'home')
    check_privacy(page)
    check_owner(page)
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    check_board(page,True,2)
    check_export(page)
    page.evaluate("""() => {
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('unavailable')}}});
        document.execCommand=()=>false;
    }""")
    tap(page,'分享车次')
    page.locator('.share-manual').wait_for()
    link=page.locator('.share-manual').input_value()
    assert link.startswith(base+'?invite=')
    invited=render('guest',375)
    wait(invited,'首页')
    invited.goto(link)
    check_board(invited,False,2)
    hit(invited,'.car-overview .host-link')
    wait(invited,'仅展示本次受邀车次')
    assert invited.locator('.host-page .profile-record').count()==1
    assert '另一趟模拟车次' not in invited.locator('.host-page').inner_text()
    hit(invited,'.host-payment button')
    wait(invited,'车主尚未填写收款信息')
    tap(invited,'关闭')
    invited.locator('.action-dialog').wait_for(state='detached')
    assert invited.locator('.host-page').is_visible()
    hit(invited,'.host-top button')
    invited.locator('.host-page').wait_for(state='detached')
    assert not invited.locator('[data-key=manage]').count()
    check_privacy(invited)
    hit(page,'[data-role=member]')
    wait(page,'去上车')
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    wait(page,'选择车位')
    check_board(page,False,2)
    for member in ['甲','乙']:
        hit(page,'[aria-label="'+member+'增加数量"]')
    tap(page,'预览上车')
    tap(page,'确认上车')
    wait(page,'上车成功')
    hit(page,'[data-role=owner]')
    nav(page,'car')
    page.locator('.car-card').filter(has_text='模拟自购验收').click()
    check_board(page,True,0)
    invited.reload()
    check_board(invited,False,0)
    check_export(page)
    check_member(invited)
    assert not errors,errors
    print('PASS 320/375px privacy, guest invite, board refresh, owner Excel readback, no image tools')
finally:
    browser.close();pw.stop();db.stdin.close();db.wait(timeout=15)
