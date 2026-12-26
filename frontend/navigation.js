'use strict';
// Page changes preserve the active section. Dialogs, including the finder, don't replace the current page.
const glyphs={
 home:'M3 10 12 3l9 7v11h-7v-7h-4v7H3z',
 grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 user:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-7-3a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM5 19c1-5 13-5 14 0',
 cards:'M5 6h11a2 2 0 0 1 2 2v12H3V8a2 2 0 0 1 2-2Zm3-3 11-1 3 15-3 1M7 15l3-4 5 6H6z',
 wallet:'M20 8V5H4v14h16v-4M16 8h6v7h-6a3.5 3.5 0 0 1 0-7Z',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6v6l-3 3',
 transfer:'M4 7h15l-4-4m5 4-4 4M20 17H5l4-4m-5 4 4 4',
 truck:'M2 4h13v14H2zM15 9h4l3 4v5h-7M8 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm12 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
 bell:'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-9 12a3 3 0 0 0 6 0',
 pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
 pencil:'m15 5 4 4M4 16 17 3a1.5 1.5 0 0 1 2 0l2 2a1.5 1.5 0 0 1 0 2L8 20l-5 1z',
 orders:'M6 5H4a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2M8 3h8v4H8zM8 12h8M8 16h5',
 car:'M5 4h12a2 2 0 0 1 2 2v14H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 12h16M8 4v12m4-8h3',
 bill:'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21Zm4 5h6m-6 4h4',
 ship:'m12 2 9 5v10l-9 5-9-5V7Zm0 20V12l9-5M3 7l9 5M7.5 4.5l9 5',
 mail:'M4 5h16l2 9v5H2v-5Zm-2 9h6l1.5 2h5l1.5-2h6M8 9h8',
 find:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
 refresh:'M20 10a8 8 0 1 0-1 6m1-12v6h-6',
 add:'M12 5v14M5 12h14',go:'m9 5 7 7-7 7',close:'M6 6l12 12M6 18 18 6',down:'m6 9 6 6 6-6',
 box:'M4 7v13h16V7M3 3h18v4H3zm6 8h6',check:'m4 13 5 5L20 6'
};
function icon(key){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','ico');
 path.setAttribute('d',glyphs[key]);svg.append(path);return svg;
}
function toolButton(key,label,fn,cls=''){
 const b=button(label,fn,'tool '+cls);b.prepend(icon(key));b.title=label;b.setAttribute('aria-label',label);return b;
}
function pageTitle(title,refresh,action){
 return el('div',{class:'page-title'},el('h1',{},title),refresh?toolButton('refresh','刷新',refresh,'icon-only'):null,action);
}
function sectionTabs(choices,current,select,label){
 const tabs=el('nav',{class:'section-tabs','aria-label':label});
 for(const [id,text,count] of choices){
  const tab=button(text,()=>select(id),'section-link');
  if(count!=null)tab.append(el('span',{},String(count)));
  tab.dataset.key=id;
  if(id===current)tab.setAttribute('aria-current','page');
  tabs.append(tab);
 }
 return tabs;
}
function filterTabs(control,choices,label,select){
 const tabs=sectionTabs(choices,control.value,key=>select(key),label);
 tabs.classList.add('workflow-tabs');
 return tabs;
}
function syncFilterTabs(tabs,current){
 for(const b of tabs.children)b.dataset.key===current?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current');
}
function workflowLink(glyph,label,open,description=null){
 return button([icon(glyph),el('span',{},el('strong',{},label),description?el('small',{},description):null),icon('go')],open,'workflow-link');
}
function switchSections(choices,active,label,after){
 const wrap=el('div',{class:'switch-sections'}),body=el('div',{class:'section-body'});
 const tabs=sectionTabs(choices,active,id=>{
  for(const b of tabs.children)b.dataset.key===id?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current');
  display(id);after?.(id);
 },label);
 function display(id){body.replaceChildren(choices.find(x=>x[0]===id)[3]);}
 display(active);wrap.append(tabs,body);return wrap;
}
let memberCar=null,carSection='',ownerCarFilter='all',unreadFlag=false,navUser=null,activeRole=null,otherUnread=false;
const roleName=view=>view==='owner'?'车主':'车员';
// Unsaved work belongs to the current panel, not the account or a detached tab.
const pageDrafts=new WeakMap();
function protectDraft(check){pageDrafts.set(root.firstElementChild,check);}
function currentDraft(){return pageDrafts.get(root.firstElementChild)?.()||null;}
async function allowLeaveDraft(){
 const draft=currentDraft();
 if(!draft)return true;
 if(draft==='pending-write')return !!await askDialog({title:'离开结果核对？',message:'本次提交可能已经成功。离开后不能继续核对原请求，请先查看已有记录，避免重复提交。',cancelLabel:'继续核对',confirmLabel:'离开并核对记录',danger:true});
 return !!await askDialog({title:'离开当前页面？',message:draft==='car'?'当前开车信息尚未发布，离开后填写的内容将丢失。':'当前选择的车位尚未提交，离开后需要重新选择。',cancelLabel:draft==='car'?'继续编辑':'保留车位选择',confirmLabel:'放弃并离开',danger:true});
}
function leaveDraft(open){
 return async()=>{if(await allowLeaveDraft())return open();};
}
window.addEventListener('beforeunload',event=>{
 if(currentDraft()){event.preventDefault();event.returnValue='';}
});
document.querySelector('.brand')?.addEventListener('click',event=>{
 if(!me?.nickname)return;
 if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 event.preventDefault();void run(leaveDraft(()=>dashboard(preferredRole())));
});

function roleKey(){return 'cardlink:view:'+String(window.CARDLINK_CONFIG?.env||'preview')+':'+me.uid;}
function preferredRole(groups){
 if(navUser===me&&activeRole)return activeRole;
 try{
  const saved=me?.uid&&localStorage.getItem(roleKey());
  if(saved==='owner'||saved==='member')return saved;
 }catch{}
 return groups?.mine.length&&!groups.participated.length&&!groups.invited.length&&!groups.owners.length?'owner':'member';
}
function showFeedState(feed){
 if(Number.isInteger(feed.transfer_count)&&typeof updateTransferTask==='function'){
  const entry=document.querySelector('.home-tasks .transfer-task');
  if(entry&&entry.dataset.view===activeRole)updateTransferTask(entry,feed.transfer_count);
 }
 setUnread(feed.rows.length>0);
 otherUnread=!!feed.other_unread;
 const other=document.querySelector('.role-switch [aria-pressed="false"]');
 if(other){
  other.classList.toggle('role-dot',otherUnread);
  other.setAttribute('aria-label','切换到'+other.textContent+(otherUnread?'，有未读消息':''));
  document.querySelector('.identity-pill')?.classList.toggle('role-dot',otherUnread);
 }
}
async function switchRole(view){
 if(view===activeRole)return;
 if(root.querySelector('.profile-page')){
  setMainArea('profile',view);
  panel(el('p',{class:'empty'},'正在切换身份…'));
  const feed=unreadMessages(view).catch(()=>null);
  await profilePage(true);
  const result=await feed;if(result&&activeRole===view)showFeedState(result);
  return;
 }
 if(currentDraft()){if(!await allowLeaveDraft())return;}
 else if(root.querySelector('[data-edited]')&&!await askDialog({title:'切换到'+roleName(view)+'身份？',message:'当前页面有未提交的内容，切换后需要重新填写。',confirmLabel:'切换身份'}))return;
 const area=document.querySelector('.message-button[aria-current],.main-nav [aria-current]')?.dataset.area;
 if(area==='mail')return inboxPage(view);
 if(area==='bill'||area==='ship'||area==='orders'){
  const feed=await unreadMessages(view).catch(()=>null);
  if(area==='orders')await ordersPage(view);
  else if(area==='bill')await billsPage(view);
  else await shippingPage(view==='owner'?'owner':'stock');
  if(feed)showFeedState(feed);
  return;
 }
 if(area==='home')return dashboard(view);
 await home(view);
}
document.addEventListener('input',event=>{
 if(event.target.closest('#app')&&!event.target.matches('[type=search],#bill-filter,#ship-filter,.ledger-filters select'))event.target.closest('.panel')?.setAttribute('data-edited','');
});
function setUnread(flag){
 unreadFlag=flag;
 const item=document.querySelector('.message-button');
 if(item){item.classList.toggle('has-unread',flag);item.setAttribute('aria-label',flag?'消息，有未读':'消息');}
}
function clearNav(){
 document.querySelector('.main-nav')?.remove();
 document.querySelector('.role-switch')?.remove();
 const account=document.querySelector('.account');
 if(account){document.querySelector('header').append(logout);account.remove();}
 document.querySelector('.finder')?.remove();
 document.querySelector('.find-button')?.remove();
 document.querySelector('.message-button')?.remove();
 document.body.classList.remove('has-nav');
 navUser=null;memberCar=null;carSection='';ownerCarFilter='all';unreadFlag=false;activeRole=null;otherUnread=false;
}
function setMainArea(area,view=preferredRole()){
 if(!me?.nickname)return;
 const bar=document.querySelector('header');
 if(navUser!==me||activeRole!==view){
  const wasSame=navUser===me,lastUnread=unreadFlag,lastOther=otherUnread;
  clearNav();navUser=me;activeRole=view;
  if(wasSame){unreadFlag=lastOther;otherUnread=lastUnread;}
  try{if(me.uid)localStorage.setItem(roleKey(),view);}catch{}
  const owner=view==='owner';
  const picker=el('details',{class:'role-switch'},el('summary',{class:'identity-pill','aria-label':'切换身份，当前'+roleName(view)},roleName(view)+'身份',icon('down')),
   el('div',{class:'role-menu'},['member','owner'].map(id=>{
    const b=button(roleName(id),()=>{picker.open=false;return switchRole(id);},'role-choice');
    b.dataset.role=id;b.setAttribute('aria-pressed',String(view===id));
    b.title=(view===id?'当前身份为':'切换到')+roleName(id);return b;
   })));
  const nav=el('nav',{class:'main-nav','aria-label':'主导航'});
  for(const [id,label,open] of [['home',owner?'工作台':'首页',()=>dashboard(view)],['car','车次',()=>home(view)],['orders',owner?'订单':'小卡',()=>ordersPage(view)],['bill',owner?'收款':'账单',()=>billsPage(view)],['ship','发货',()=>shippingPage(owner?'owner':'stock')]]){
   const n=toolButton(id==='home'&&owner?'grid':id==='orders'&&!owner?'cards':id==='bill'?'wallet':id,label,leaveDraft(open));n.dataset.area=id;nav.append(n);
  }
  const messages=toolButton('bell','消息',leaveDraft(()=>inboxPage(view)),'message-button icon-only');messages.dataset.area='mail';
  const account=el('details',{class:'account'},el('summary',{'aria-label':'账户设置',title:me.nickname},
   icon('user')),
   el('div',{class:'account-menu'},el('strong',{},me.nickname),
    toolButton('find','找功能',openFinder,'find-button'),
    button(['个人中心',el('small',{},owner?'开车记录':'地址管理'),icon('go')],leaveDraft(()=>profilePage()),'quiet profile-entry'),
    owner?[button('设置收款信息',leaveDraft(paymentSettingsPage),'quiet'),button('合邮计费规则',leaveDraft(()=>setShipRules()),'quiet')]:null,typeof exportPage==='function'?button('数据导出',leaveDraft(()=>exportPage(view)),'quiet'):null,privacyButton(),button('重新读取个人资料',leaveDraft(start),'quiet'),logout));
  account.addEventListener('click',e=>{if(e.target.closest('button'))account.open=false;});
  bar.append(nav,picker,messages,account);
  document.body.classList.add('has-nav');
 }
 if(area)for(const b of bar.querySelectorAll('.main-nav button,.message-button'))b.dataset.area===area?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current');
 showFeedState({rows:unreadFlag?[true]:[],other_unread:otherUnread});
}
document.addEventListener('click',e=>{
 for(const menu of document.querySelectorAll('.account[open],.role-switch[open]'))if(!menu.contains(e.target))menu.open=false;
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape')for(const menu of document.querySelectorAll('.account[open],.role-switch[open]'))menu.open=false;
 if(e.key==='/'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!working&&!document.querySelector('dialog[open]')&&!e.target.closest?.('input,textarea,select,[contenteditable]')&&document.querySelector('.find-button')){
  e.preventDefault();openFinder();
 }
});
async function inboxPage(view=preferredRole()){
 const feed=await unreadMessages(view);
 route();setMainArea('mail',view);showFeedState(feed);
 panel(pageTitle(roleName(view)+'消息',inboxPage),el('div',{class:'inbox'},homeMessages(feed.rows,true,view),
  el('p',{class:'empty inbox-empty'},icon('check'),'暂无未读消息')));
}
function openFinder(){
 const owner=activeRole==='owner';
 const search=input('find-tool','','search',{placeholder:owner?'试试「锁车」「核款」「打包」':'试试「到货」「合邮」「追加小卡」','aria-label':'搜索功能',autocomplete:'off'});
 const list=el('div',{class:'finder-list'}),heading=el('h2',{},'找功能');
 const dialog=el('dialog',{class:'finder','aria-label':'找功能'},el('div',{class:'finder-top'},
  el('div',{class:'car-line'},heading,toolButton('close','关闭',()=>dialog.close(),'icon-only')),
  el('div',{class:'search-field'},icon('find'),search)),list);
 let cars=null,loading=false,previousQuery='';
 const options=[
  [owner?'车主管理':'小卡',owner?'个人中心 · 开车记录':'个人中心 · 地址管理',owner?'昵称 开团历史':'昵称 地址簿 默认地址 常用地址',()=>profilePage()],
  ...(owner?[]:[['车次','上自己的车','购买 认领 自己的车次 我创建的 自己开的车 自己创建的车次 自购 跟自己的车',null,'self']]),
  ['车次','搜索车次',owner?'我创建的 车次名称':'我的车主 我参与的 车次名称',null,'board'],
  ['车次',owner?'排表与车位管理':'排表与上车',owner?'管理 认领 取消认领 取消车位 分享 邀请':'跟车 上车 抢卡 认领 退车 取消认领 拼车 分享 邀请',null,'board'],
  ['车次','车次信息与单价','卡面 成员 价格 规则 截车 说明'+(owner?'':' 车主收款信息 收款码 收款方式 微信 支付宝'),null,'info'],
  ['车次',owner?'下单与到货进度':'下单与我的到货',owner?'采购 采购进度 下单截图 物流 运输 部分到货 全部到货 撤回 仓库 查看进度':'采购 采购进度 下单截图 物流 运输 到货 查看进度',null,'arrival'],
  ['车次','待办事项','首页 工作台',()=>dashboard(activeRole)],
  ['车主管理','转位审核','待办 接位 审批 驳回 转位记录',()=>transferPage('owner')],
  ['小卡','我的转位','接位 邀请 撤回 转位记录',()=>transferPage('member')],
  ['车主管理','订单管理','车员 认领明细 订单号 取消认领 已到货 待收款',()=>ordersPage('owner')],
  ['小卡','我的小卡','认领 车主 订单号 取消认领 已发货 已收货',()=>ordersPage('member')],
  ['小卡','未到货的小卡','未到货 在途 待到货',()=>ordersPage('member',{status:'WAITING'})],
  ['账单','待付款','待办 重新付款 补邮',()=>billsPage('member',null,'OPEN')],
  ['囤货与发货','即将到期','待办 3天 小卡 囤货',()=>shippingPage('stock','SOON')],
  ['囤货与发货','已到期','待办 逾期 小卡 囤货',()=>shippingPage('stock','EXPIRED')],
  ['账单','我的账单','付款 卡款 补邮 补款 上传截图 上传付款凭证 更换凭证 更换付款凭证 撤回凭证 撤回付款凭证 支付 驳回 账单详情 收款码',()=>billsPage('member')],
  ['账单','合并付款','合并账单 一起付款 待付款',()=>billsPage('member',null,'DUE')],
  ['囤货与发货','我的囤货 · 申请合邮','合单 申请发货 合并发货 已到货 包装 选卡 合寄 囤卡',()=>shippingPage('stock')],
  ['囤货与发货','待收货 · 确认收货','待办 已发货 快递 签收',()=>shippingPage('member','待收货')],
  ['囤货与发货','已完成的发货单','已收货 签收记录',()=>shippingPage('member','已完成')],
  ['囤货与发货','我的发货单','追加小卡 移除小卡 加卡 减卡 修改地址 收件信息 取消发货 补邮 物流 快递单号 付款凭证',()=>shippingPage('member')],
  ['消息','未读消息','提醒 通知 全部已读',inboxPage],
  ['车主管理','开车','创建车次 发车 开车 建车 新建',()=>createForm()],
  ['车主管理','分批锁车','生成账单 封存 锁车与套数管理',null,'manage'],
  ['车主管理','追加套数','增套 加套 扩车',null,'expand'],
  ['车主管理','减少套数','减套 取消车次',null,'reduce'],
  ['车主管理','复制车次与调价','复用车次配置 复制调价',null,'copy'],
  ['车主管理','批量催款','未付款跟进 待收款 逾期提醒 催补款 催补邮',()=>followPage()],
  ['车主管理','批量补款','车次补款 国际运费 按张 按人 分摊 差额',()=>bulkExtraPage()],
  ['车主管理','收款管理','核款工作台 车主核款 通过 驳回 收款 人工确认 补款 延期 车主账单 付款凭证',()=>billsPage('owner')],
  ['车主管理','待核款','待办 付款凭证',()=>billsPage('owner',null,'PENDING_REVIEW')],
  ['车主管理','待打包','待办 包裹',()=>shippingPage('owner','待打包')],
  ['车主管理','待发货','待办 已打包 包裹',()=>shippingPage('owner','已打包')],
  ['车主管理','车主发货','打包 发货申请 收件信息 物流 快递单号 快递公司 自动识别 更正物流 地址 补邮核款',()=>shippingPage('owner')],
  ['车主管理','设置收款信息','收款码 收款方式 微信 支付宝',paymentSettingsPage],
  ['车主管理','合邮计费规则','设置邮费 包材 打包费 材料 运费 价格',()=>setShipRules()]
 ].filter(([group])=>group==='车次'||group==='消息'||(owner?group==='车主管理':group!=='车主管理'));
 async function finish(fn){dialog.close();if(await allowLeaveDraft())return fn();}
 async function chooseCar(title,section){
  previousQuery=search.value;const data=await finderCars();if(!dialog.open)return;
  const admin=['manage','expand','reduce','copy'].includes(section);
  const visible=data.filter(c=>{
   if(section==='self')return !owner&&c.is_owner&&Number(c.set_count)>0;
   if(owner&&!c.is_owner)return false;
   if(section==='arrival')return Number(c.set_count)>0&&(owner||c.is_participant);
   if(!admin)return true;
   if(!c.is_owner)return false;
   if(section==='copy')return true;
   if(section==='expand'&&(c.set_count>=100||Date.parse(c.cutoff)<=Date.now()))return false;
   return c.set_count>0;
  });
  const titles=carTitles(section==='self'?data.filter(c=>c.is_owner):visible);
  cars=visible.map(c=>['选择车次',titles.get(c.id),c.artist+' · '+(section==='self'?
   (Date.parse(c.cutoff)<=Date.now()?'已截车':c.is_participant?'已参与':'未截车'):c.owner_name),
   ()=>{
    if(!owner&&c.is_owner)memberCar=c.id;
    return section==='arrival'?fulfillmentPage(c.id):detail(c.id,false,admin?'manage':section==='self'?'board':section,section,null,titles.get(c.id));
   }]);
  heading.textContent=title;search.value='';search.placeholder='搜索车次、团体或车主';draw();search.focus();
 }
 function draw(){
  const key=search.value.trim().toLowerCase().replace(/\s+/g,'');
  list.replaceChildren();let last='',count=0;
  if(cars)list.append(button('‹ 返回功能列表',()=>{cars=null;heading.textContent='找功能';search.value=previousQuery;search.placeholder='搜索功能';draw();search.focus();},'quiet'));
  for(const [group,title,keywords,fn,section] of cars||options){
   const haystack=[group,title,keywords].join(' ').toLowerCase();
   if(!haystack.replace(/\s+/g,'').includes(key)&&!(key.length>1&&[...key].every(c=>haystack.includes(c))))continue;
   count++;
   if(group!==last)list.append(el('h3',{},group));last=group;
   const b=button('',async()=>{
    if(!section)return finish(fn);
    if(loading)return;
    loading=true;b.disabled=true;
    try{await chooseCar(title,section);}catch{list.prepend(el('p',{role:'alert'},'车次加载失败，请重试。'));}finally{loading=false;b.disabled=false;}
   },'finder-item');
   const match=!cars&&key&&!title.includes(key)?keywords.split(' ').find(word=>word.includes(key)):null;
   b.append(el('span',{},title,cars||match?el('small',{},cars?keywords:match):null),icon('go'));list.append(b);
  }
  if(!count)list.append(el('p',{class:'empty'},cars&&!key?'暂无可操作的车次。':'当前身份下未找到，请换个关键词或切换身份。'));
  list.scrollTop=0;
 }
 search.addEventListener('input',draw);
 search.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();list.querySelector('.finder-item')?.click();}});
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 document.body.append(dialog);draw();dialog.showModal();
 search.focus();
}
