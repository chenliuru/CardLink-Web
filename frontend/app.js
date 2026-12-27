'use strict';
const root=document.getElementById('app'), notice=document.getElementById('notice'), logout=document.getElementById('logout');
let boardWatch=null;
let auth,db,flow,sessionManager,me,activeSessionUser,working=false,countdown,thumbObserver;
function el(tag,props={},...children){const n=document.createElement(tag);for(const [k,v] of Object.entries(props)){if(k==='onClick')n.addEventListener('click',v);else if(k==='onSubmit')n.addEventListener('submit',v);else if(k==='class')n.className=v;else if(v!==false&&v!=null)n.setAttribute(k,v===true?'':String(v));}for(const child of children.flat(Infinity)){if(child!=null)n.append(child instanceof Node?child:document.createTextNode(String(child)));}return n;}
function button(label,fn,cls=''){return el('button',{type:'button',class:cls,onClick:()=>run(fn)},label);}
function field(label,input){return [el('label',{for:input.id},label),input];}
function panel(...items){boardWatch?.stop();boardWatch=null;clearInterval(countdown);thumbObserver?.disconnect();thumbObserver=null;root.replaceChildren(el('section',{class:'panel'},...items));if(window.scrollY)window.scrollTo(0,0);}
function setPageMode(mode){document.body.classList.toggle('auth-screen',mode==='auth');document.body.classList.toggle('app-screen',mode!=='auth');}
function tell(message=''){notice.textContent=message;}
async function run(fn){if(working)return;working=true;tell();try{await fn();}catch(err){tell(err?.message||'操作失败，请重试');}finally{working=false;}}
// Retry only the original idempotent command, never a newly edited payload.
async function replayableWrite({kind,summary,write,valid,success,refresh,check,toast=true}){
 const account=me;let uncertain=false,finished=false,running=false;
 const current=()=>me===account;
 function readOnly(title,message,open){
  if(!current())return;
  panel(el('h1',{},title),el('p',{class:'status',role:'status'},message),
   button('只刷新记录',async()=>{if(!current())return;try{await open();}catch{tell('记录暂时无法加载，请稍后再刷新。');}},'primary'));
 }
 function recovery(){
  if(!current())return;
  panel(el('h1',{},kind+'结果待核对'),el('p',{class:'status',role:'status'},summary),
   el('p',{},'尚未收到云端确认。核对时将沿用本次请求编号和原始内容；若已成功，不会重复提交。请不要另建相同记录。'),
   button('核对本次'+kind,attempt,'primary'),button('查看已有记录',async()=>{
    if(!await askDialog({title:'离开结果核对？',message:'本次操作可能已经成功。离开后不能在这里重试原请求，请先查看已有记录，避免重复创建。',confirmLabel:'离开并核对记录',cancelLabel:'继续核对'}))return;
    try{await check();}catch{readOnly(kind+'结果待核对','本次结果仍不明确，请先查看已有记录，不要重复提交。',check);}
   },'quiet'));
  protectDraft(()=>finished?null:'pending-write');
 }
 async function attempt(){
  if(!current()||finished||running)return;
  running=true;
  try{
   let receipt;
   try{receipt=await write();}
   catch(error){
    if(!uncertain&&!/network|failed to fetch|load failed|timeout|timed out|offline|connection|502|503|504|断网|网络|超时|连接失败|服务暂不可用/i.test(String(error?.message||error)))throw error;
    uncertain=true;recovery();return;
   }
   if(!current())return;
   if(!valid(receipt)){uncertain=true;recovery();return;}
   finished=true;
   const message=success(receipt);
   try{await refresh(receipt);}
   catch{readOnly(message,'云端已确认成功，记录暂未刷新，无需重复提交。',()=>refresh(receipt));return;}
   if(current()&&toast)tell(message);
  }finally{running=false;}
 }
 await attempt();
}
// Application dialogs never expose the hosting domain as a browser prompt.
function askDialog({title,message,summary=null,reasonLabel=null,confirmLabel='确认',cancelLabel='返回',danger=false,validate=null}){
 return new Promise((resolve,reject)=>{
  const previous=document.activeElement;
  const error=el('p',{class:'action-error',role:'alert'});
  const reason=reasonLabel?el('textarea',{id:'action-reason',rows:3,maxlength:300,placeholder:'请填写原因'}):null;
  const cancel=el('button',{type:'button',class:'quiet',autofocus:true,onClick:()=>finish(null)},cancelLabel);
  const confirm=el('button',{type:'button',class:danger?'primary action-danger':'primary',onClick:()=>{
   const value=reason?reason.value.trim():true;
   if(reason&&!value){error.textContent='请填写'+reasonLabel;reason.focus();return;}
   const issue=validate?.();
   if(issue){error.textContent=issue;return;}
   finish(value);
  }},confirmLabel);
  const dialog=el('dialog',{class:'claim-dialog action-dialog','aria-labelledby':'action-dialog-title','aria-describedby':'action-dialog-desc'},
   el('div',{class:'claim-dialog-body'},el('h2',{id:'action-dialog-title'},title),
    el('p',{id:'action-dialog-desc',class:'claim-dialog-desc'},message),
    summary?el('div',{class:'action-summary'},summary):null,
    reason?[el('label',{for:reason.id},reasonLabel),reason]:null,error,
    el('div',{class:'claim-dialog-actions'},cancel,confirm)));
  let settled=false;
  function finish(value){if(settled)return;settled=true;if(dialog.open)dialog.close();dialog.remove();if(previous?.isConnected)previous.focus();resolve(value);}
  dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);});
  dialog.addEventListener('close',()=>finish(null));
  if(reason)reason.addEventListener('input',()=>{error.textContent='';});
  if(validate)dialog.addEventListener('change',()=>{error.textContent='';});
  document.body.append(dialog);
  try{dialog.showModal();}catch(e){dialog.remove();reject(e);}
 });
}
function privacyButton(){
 return el('button',{type:'button',class:'quiet privacy-link','aria-haspopup':'dialog',onClick:event=>{
  const trigger=event.currentTarget,focusTarget=trigger.closest('.account')?.querySelector('summary')||trigger;
  const topics=[
   ['登录与设备','腾讯云 CloudBase 使用邮箱验证身份。邮箱不向其他车员展示。同一浏览器最长保持登录 30 天，共用设备用完请退出登录。'],
   ['排表与邀请','能查看车次的人可以看到排表中的昵称和上车组合。请使用群昵称，邀请链接只发给熟人。截图前请遮挡其他人的信息。'],
   ['模拟收款信息','能查看车次的登录车员，包括受邀车员，可在出账前查看车主的模拟收款码、名称和说明。请勿上传真实收款信息。'],
   ['账单与发货','系统记录订单、账单、凭证、发货和转位历史，供相关车主和车员按权限核对。付款凭证仅供付款人和对应车主查看。平台不收款、不代付、不退款。'],
   ['模拟地址簿','常用地址仅本人可见，同一账号在其他设备重新打开或刷新后同步。提交发货后，该单收件信息供双方核对。编辑或删除常用地址不会改动历史单据。'],
   ['导出与反馈','Excel 可能包含昵称、订单和模拟收件信息。请妥善保管，使用后及时清理。误传资料或需要更正时，请私下联系内测管理员，勿在群里发送凭证或验证码。']
  ];
  const dialog=el('dialog',{class:'claim-dialog privacy-dialog','aria-labelledby':'privacy-title'},
   el('div',{class:'claim-dialog-body'},el('h2',{id:'privacy-title',tabindex:'-1',autofocus:true},'内测与隐私说明'),
    el('p',{class:'privacy-warning'},'请勿真实转账。收款码、付款截图和收件资料请全部使用模拟信息。'),
    topics.map(([title,body])=>[el('h3',{},title),el('p',{},body)]),
    el('button',{type:'button',class:'primary',onClick:()=>dialog.close()},'关闭说明')));
  dialog.addEventListener('close',()=>{dialog.remove();if(focusTarget.isConnected)focusTarget.focus({preventScroll:true});},{once:true});
  document.body.append(dialog);
  dialog.showModal();
 }},'内测与隐私说明');
}
function login(){
 clearNav();setPageMode('auth');
 me=null;activeSessionUser=null;logout.hidden=true;const email=el('input',{id:'email',type:'email',autocomplete:'email',placeholder:'name@example.com',maxlength:150}),otp=el('input',{id:'otp',type:'text',inputmode:'numeric',autocomplete:'one-time-code',maxlength:6,placeholder:'6 位验证码'}),consent=el('input',{type:'checkbox',id:'consent'});
 let sending=false;
 const send=button('获取验证码',async()=>{sending=true;updateSend();try{await flow.send(email.value,consent.checked);tell('验证码已提交发送，请检查收件箱及垃圾邮件。');}finally{sending=false;updateSend();}});
 const updateSend=()=>{const sec=flow.remaining();send.disabled=sending||sec>0;send.textContent=sending?'正在发送…':sec?sec+' 秒后重发':'获取验证码';};
 const form=el('form',{onSubmit:event=>{event.preventDefault();run(async()=>{await flow.verify(email.value,otp.value,consent.checked);otp.value='';await start();});}},...field('邮箱',email),el('label',{for:'otp'},'验证码'),el('div',{class:'row'},otp,send),el('label',{class:'consent',for:'consent'},consent,'同意使用邮箱由腾讯云 CloudBase 完成登录验证。邮箱不向其他车员公开。'),el('button',{type:'submit',class:'primary'},'登录 / 注册'));
 panel(el('img',{class:'login-logo',src:'cardlink.png',alt:'',width:84,height:84}),
  el('h1',{},'欢迎使用 CardLink'),el('p',{},'小卡拼车助手 · 使用邮箱验证码登录'),privacyButton(),form,
  el('small',{class:'auth-note'},'同一浏览器内最长保持登录 30 天，换设备或退出后需重新验证。'));
 updateSend();countdown=setInterval(updateSend,1000);
}
async function rpc(action,params={}){if(!['me','profile'].includes(action))throw Error('此阶段未开放业务操作');const res=await db.rpc('cl_beta',{p_action:action,p:params});if(res.error)throw Error(res.error.message||'身份服务暂不可用');return res.data;}
async function start(){
 const session=await sessionManager.restore();if(!session){login();return;}
 activeSessionUser=session.user?.id||session.user?.uid||null;
 if(navUser)clearNav();
 logout.hidden=false;
 try{me=await rpc('me');}catch(err){const waiting=String(err.message).includes('内测资格');const uid=session.user?.id||session.user?.uid||'';panel(el('h1',{},waiting?'等待内测开通':'身份服务暂不可用'),el('p',{},waiting?'邮箱已登录。请向管理员提供账号编号，开通内测资格后重试。':'登录已建立，但身份服务没有返回正常结果。'),uid?el('div',{class:'status'},'账号编号：'+uid):null,button('重新检查',start,'primary'));return;}
 if(!me?.uid)throw Error('身份服务没有返回账号编号');
 if(!me.nickname){const nick=el('input',{id:'nick',maxlength:32,placeholder:'你的拼车群昵称'});panel(el('h1',{},'设置昵称'),...field('公开昵称',nick),button('保存',async()=>{const value=nick.value.trim();if(!value)throw Error('请输入昵称');await rpc('profile',{nickname:value});await start();},'primary'));return;}
 const url=new URL(location.href), invite=url.searchParams.get('invite'), id=url.searchParams.get('car');
 const transfer=url.searchParams.get('transfer');
 if(transfer&&typeof transferInvite==='function'){await transferInvite(transfer);return;}
 if(invite){try{const joined=await b2Rpc('join',{invite});await detail(joined.id);}catch(err){panel(el('h1',{},'无法打开邀请'),el('p',{},err.message),button('返回我的车次',home,'primary'));}return;}
 if(id){try{await detail(id);}catch(err){panel(el('h1',{},'无法打开车次'),el('p',{},err.message),button('返回我的车次',home,'primary'));}return;}
 await dashboard();
}
logout.addEventListener('click',()=>run(leaveDraft(async()=>{const res=await auth.signOut();if(res?.error)throw Error('退出失败，请重试');flow.clear();sessionManager.forget();me=null;login();})));
(async()=>{try{const cfg=window.CARDLINK_CONFIG;if(!cfg?.enabled||!cfg.publishableKey)throw Error('尚未配置内测云环境');if(!window.cloudbase)throw Error('无法加载云端登录组件');const app=window.cloudbase.init({env:cfg.env,region:cfg.region,accessKey:cfg.publishableKey,persistence:'local',auth:{persistSession:true,autoRefreshToken:true}});auth=typeof app.auth==='function'&&typeof app.auth.signInWithOtp!=='function'?app.auth():app.auth;db=app.rdb();let cooldownStorage;try{cooldownStorage=window.sessionStorage;}catch{}flow=CardLinkAuthFlow.createFlow(auth,Date.now,{storage:cooldownStorage,storageKey:'cardlink:otp-cooldown:'+cfg.env});let storage;try{storage=window.localStorage;}catch{}sessionManager=CardLinkAuthFlow.createSessionManager(auth,{storage,storageKey:'cardlink:had-session:'+cfg.env});await start();}catch(err){panel(el('h1',{},'暂时无法连接'),el('p',{},err.message),button('重新连接',()=>location.reload(),'primary'));}})();

// WeChat and mobile browsers may suspend timers while in the background.
// Keep authentication independent of business traffic. A quiet tab never polls the inbox.
let inboxActivity=false,lastInboxRequest=-Infinity;
function recordActivity(){if(me&&document.visibilityState!=='hidden'){inboxActivity=true;boardWatch?.activity();}}
for(const event of ['pointerdown','keydown','wheel','touchstart']){
 document.addEventListener(event,recordActivity,{passive:true,capture:true});
}
async function checkSessionOnReturn(returned=false){
 if(!sessionManager||!me||working||document.visibilityState==='hidden')return;
 const previous=me,previousSessionUser=activeSessionUser;
 try{
  const session=await sessionManager.restore();
  if(me!==previous||working)return;
  if(!session){flow.clear();login();tell('登录已失效，请重新验证邮箱。');}
  else if(previousSessionUser&&(session.user?.id||session.user?.uid)&&String(session.user.id||session.user.uid)!==String(previousSessionUser)){await start();}
  else if((returned||inboxActivity)&&document.visibilityState!=='hidden'){
   if(returned)void boardWatch?.check();
   inboxActivity=false;
   if(performance.now()-lastInboxRequest>=60000&&typeof activeRole!=='undefined'&&activeRole)void refreshScheduledMessages();
  }
 }catch{if(me===previous&&!working)tell('网络暂不可用，登录状态暂未清除，请稍后刷新。');}
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void checkSessionOnReturn(true);});
window.addEventListener('pageshow',event=>{if(event.persisted)void checkSessionOnReturn(true);});
setInterval(checkSessionOnReturn,60000);

async function e1Rpc(action,p={}){
 const res=await db.rpc('cl_web_e1',{p_action:action,p});
 if(res.error)throw Error(res.error.message||'订单服务暂不可用，请刷新重试');
 return res.data;
}
async function carRpc(action,p={}){const res=await db.rpc('cl_web_b1',{p_action:action,p});if(res.error)throw Error(res.error.message||'车次服务暂不可用');return res.data;}
async function b2Rpc(action,p={}){const res=await db.rpc('cl_web_b2',{p_action:action,p});if(res.error){const e=res.error;const message=e.message||e.details||e.hint||'B2 车次服务暂不可用';throw Error(e.code?message+' ['+e.code+']':message);}return res.data;}
function route(id,asMember=false){const u=new URL(location.href),v=u.searchParams.get('v');u.search='';if(v)u.searchParams.set('v',v);if(id)u.searchParams.set('car',id);if(asMember)u.searchParams.set('view','member');history.replaceState(null,'',u.href);}
function formatTime(value){return new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});}
const cash=n=>CardLinkCars.money(n);
// B2 list is sorted by publication (cars.created_at DESC, id), unlike
// orders.list which is sorted by claim time. Only keep the order of IDs per login.
const publicationOrder=new WeakMap();
async function publishedCars(){
 const account=me,cars=await b2Rpc('list');
 if(account&&account===me)publicationOrder.set(account,cars.map(c=>c.id));
 return cars;
}
function carTitles(cars){
 const titles=new Map(cars.map(c=>[c.id,c.title]));
 const groups=new Map(),result=new Map(titles);
 for(const [id,title] of titles){
  if(!groups.has(title))groups.set(title,[]);
  groups.get(title).push(id);
 }
 for(const [title,ids] of groups){
  if(ids.length>1)ids.forEach((id,i)=>result.set(id,title+'（'+(ids.length-i)+'）'));
 }
 return result;
}
function groupCard(c,openSection='board'){
 const name=c.displayTitle||c.title;
 const thumb=el('div',{class:'car-thumb','data-car-id':c.id,'data-revision':c.revision,'data-title':c.title},'加载卡面…');
 const closed=Number(c.set_count)===0,ended=Date.parse(c.cutoff)<=Date.now();
 const cutoff=formatTime(c.cutoff).replace(/:\d\d$/,'');
 const action=closed||ended?'查看排表':Number(c.formed_count)+Number(c.locked_count)>=Number(c.set_count)?'查看空位':'去上车';
 const open=()=>{
  if(c.memberListing)memberCar=c.id;
  return detail(c.id,false,typeof openSection==='string'?openSection:'board','manage',null,name);
 };
 return el('button',{class:'car-card',type:'button','data-search':[name,c.artist,c.owner_name].join(' '),onClick:()=>run(open)},thumb,
  el('div',{class:'car-card-info'},el('div',{class:'car-card-heading'},el('strong',{},name),
   el('span',{class:'tag '+(closed||ended?'muted-tag':'live-tag')},closed?'已取消':ended?'已截车':'未截车')),
   el('p',{},(c.is_invited&&!c.followed_owner_ref&&!c.is_participant&&!c.is_owner?c.owner_name+' · ':'')+c.artist+' · '+c.set_count+' 套 · '+cash(c.total_cents)+' / 套'),
   el('small',{},closed?'已停止上车':cutoff+' 截车'),
   c.is_owner&&activeRole==='owner'?el('div',{class:'car-progress'},el('span',{},'已成车待锁 '+Number(c.formed_count||0)+' 套'),el('span',{},'已锁车 '+Number(c.locked_count||0)+' 套')):null,
   c.memberListing?el('span',{class:'claim-link'},action,icon('go')):null),c.memberListing?null:icon('go'));
}
function dashboardCar(c){
 const name=c.displayTitle||c.title,sets=Number(c.set_count)||0,formed=Number(c.formed_count)||0,locked=Number(c.locked_count)||0;
 return el('button',{class:'car-card dashboard-car',type:'button',onClick:()=>run(()=>detail(c.id,false,'board','manage',null,name))},
  el('div',{class:'car-thumb','data-car-id':c.id,'data-revision':c.revision,'data-title':c.title},icon('cards')),
  el('div',{class:'dashboard-car-content'},el('strong',{},name),
   el('small',{},'成车或已锁 '+(formed+locked)+' / '+sets+' 套 · '+formed+' 套待锁'),
   el('progress',{max:Math.max(1,sets),value:Math.min(sets,formed+locked),'aria-label':'成车或已锁进度'})),icon('go'));
}
// Only cache the picture, never claims, invites or permissions. Key by session object,
// so a late response from another login cannot fill this account's cache.
const sessionFaces=new WeakMap();
async function thumbnailFace(holder){
 const id=holder.dataset.carId,revision=holder.dataset.revision;
 const account=me;
 let cache=account&&sessionFaces.get(account);
 if(!cache){
  cache=new Map();
  if(account)sessionFaces.set(account,cache);
 }
 const hit=cache.get(id);
 if(hit&&hit.until>performance.now()&&(!revision||hit.revision===revision)){
  cache.delete(id);cache.set(id,hit);
  return hit.picture;
 }
 const entry={revision,until:performance.now()+300000};
 entry.picture=b2Rpc('detail',{id:holder.dataset.carId}).then(d=>{
  if(d.revision!=null)entry.revision=String(d.revision);
  return d.face||null;
 });
 cache.set(id,entry);
 if(cache.size>12)cache.delete(cache.keys().next().value);
 try{return await entry.picture;}
 catch(error){if(cache.get(id)===entry)cache.delete(id);throw error;}
}
function loadCarThumbnails(){
 const holders=[...root.querySelectorAll('.car-thumb')];
 const load=async holder=>{
  if(!holder.isConnected||holder.querySelector('img'))return;
  try{
   const face=await thumbnailFace(holder);
   if(!holder.isConnected)return;
   if(!face){if(holder.closest('.dashboard-car'))holder.replaceChildren(icon('cards'));else holder.textContent='暂无卡面';return;}
   const img=el('img',{src:face,alt:holder.dataset.title+'卡面',loading:'lazy'});
   img.addEventListener('error',()=>{holder.textContent='卡面加载失败';});
   holder.replaceChildren(img);
  }catch{if(holder.isConnected)holder.textContent='卡面加载失败';}
 };
 if(typeof IntersectionObserver==='undefined'){holders.forEach(load);return;}
 thumbObserver=new IntersectionObserver((entries,observer)=>{for(const entry of entries){if(entry.isIntersecting){observer.unobserve(entry.target);load(entry.target);}}},{rootMargin:'100px'});
 holders.forEach(holder=>thumbObserver.observe(holder));
}
function ownerHomeLink(car,name,compact=false){
 if(car.is_owner)return el('strong',{},name);
 const b=button([compact?null:el('span',{class:'host-avatar','aria-hidden':'true'},Array.from(name)[0]),
  el('strong',{},name),el('span',{class:'host-hint'},'主页',icon('go'))],()=>visitOwner(car.id),'host-link'+(compact?' compact':''));
 b.setAttribute('aria-label','查看'+name+'的车主主页');
 return b;
}
function partitionCars(cars){
 const mine=[],participated=[],invited=[],owners=new Map();
 for(const car of cars){
  if(car.is_participant)participated.push(car);
  if(car.is_owner){mine.push(car);continue;}
  if(car.followed_owner_ref){
   if(!owners.has(car.followed_owner_ref))owners.set(car.followed_owner_ref,{name:car.owner_name,cars:[]});
   owners.get(car.followed_owner_ref).cars.push(car);
  }
  if(!car.is_participant&&!car.followed_owner_ref&&car.is_invited)invited.push(car);
 }
 return {mine,participated,invited,owners:[...owners.values()]};
}
const notificationNames={
 TRANSFER_CONFIRM:'请确认转位补款分配',TRANSFER_INVITED:'转位邀请待接位',TRANSFER_EXPIRED:'转位邀请已过期，可重新发起',
 TRANSFER_REVIEW:'有转位申请待审核',TRANSFER_ACCEPTED:'对方已接位，等待车主审核',
 TRANSFER_APPROVED:'转位已通过',TRANSFER_REJECTED:'转位已驳回',
 TRANSFER_WITHDRAWN:'原车员已撤回转位',TRANSFER_CANCELLED:'转位已撤回，无需审核',
 PAYMENT_REMINDER:'车主提醒你查看待付款账单',
 CUTOFF_CANCELLED:'已截车，未成车的车位已取消',
 STOCK_SOON:'囤货将在 3 天内到期',STOCK_EXPIRED:'囤货已到期',BILL_OVERDUE:'账单已逾期，请模拟付款',
 PROOF_REPLACED:'车员已更换付款凭证，请核对新截图',PROOF_WITHDRAWN:'车员已撤回付款凭证',BATCH_PROOF_REPLACED:'车员已更换合并付款凭证，请核对新截图',BATCH_PROOF_WITHDRAWN:'车员已撤回合并付款凭证',SHIP_APPEND:'车员已追加小卡，请核对最新打包清单',SHIP_REMOVE:'车员已移除部分小卡，请核对最新打包清单',SHIP_REQUEST:'收到新的合邮申请',SHIP_EDIT:'收件信息已更新',SHIP_FEE:'补邮单已生成',SHIP_PACKED:'包裹已打包',SHIP_CANCEL:'发货单已取消',SHIP_SENT:'包裹已发货',SHIP_RECEIVED:'车员已确认收货',SHIP_CORRECTED:'快递单号已更正',BATCH_PROOF_SUBMITTED:'有新的合并付款待核款',BATCH_PROOF_APPROVED:'合并付款已通过',BATCH_PROOF_REJECTED:'合并付款已驳回',EXTRA_BILL_CREATED:'你收到一笔补款账单'};
function messageTarget(n){
 const p=n.payload||{};
 if(!Object.hasOwn(notificationNames,n.kind))return null;
 if(n.kind.startsWith('TRANSFER_'))return p.transfer_id?'transfer':null;
 if(n.kind==='PAYMENT_REMINDER')return p.bill_ids?.length?'bill':null;
 if(n.kind==='CUTOFF_CANCELLED')return p.claim_id?'order':null;
 if(n.kind.startsWith('STOCK_'))return p.arrival_id?'stock':null;
 if(n.kind.startsWith('SHIP_'))return p.parcel_id?'parcel':null;
 if(n.kind.startsWith('BATCH_'))return p.batch_id||p.bill_id?'batch':null;
 return p.bill_id?'bill':null;
}
function messageDetail(title,allLabel,showAll,refresh,content,origin=null){
 const heading=el('h1',{tabindex:'-1'},title);
 panel(el('div',{class:'car-line'},button(origin?.label||'‹ 返回首页',origin?.open||(()=>dashboard(preferredRole())),'quiet'),button(allLabel,showAll,'quiet')),
  el('div',{class:'car-line'},heading,button('刷新',refresh,'quiet')),content);
 heading.focus({preventScroll:true});window.scrollTo(0,0);
}
async function openMessage(n,view,inbox=false){
 const origin=inbox?{label:'‹ 返回消息',open:()=>inboxPage(view)}:null;
 const target=messageTarget(n);
 if(!target)throw Error('这条消息没有关联单据。');
 if(target==='transfer')return transferPage(view,{focus:n.payload.transfer_id});
 if(target==='order')return ordersPage('member',{query:n.payload.claim_id,status:'HISTORY',focus:n.payload.claim_id});
 if(target==='stock')return shippingPage('stock','ALL',n.payload.arrival_id);
 if(target==='parcel'){
  return messageParcelPage(n.payload.parcel_id,[view],n.kind==='SHIP_FEE',n.kind==='SHIP_RECEIVED',origin);
 }
 return messageBillPage(n,view,null,origin);
}
async function unreadMessages(view=preferredRole()){
 lastInboxRequest=performance.now();
 inboxActivity=false;
 const feed=await c24Rpc('notifications.listRole',{view});
 if(!Array.isArray(feed?.rows))throw Error('消息加载失败，请刷新重试。');
 return feed;
}
// Update only the inbox or badge. Never replace a form or another role's page.
let refreshingMessages=false;
async function refreshScheduledMessages(){
 if(refreshingMessages||!me||navUser!==me||!activeRole||working)return;
 const view=activeRole,account=me,page=root.firstElementChild,box=root.querySelector('.home-messages');
 const unchanged=()=>navUser===account&&me===account&&activeRole===view&&page===root.firstElementChild&&
  !working&&!document.querySelector('dialog[open]')&&box===root.querySelector('.home-messages')&&
  (!box||(!box.contains(document.activeElement)&&box.getAttribute('aria-busy')!=='true'));
 if(!unchanged())return;
 const revision=box?.dataset.revision;
 refreshingMessages=true;
 try{
  const feed=await unreadMessages(view);
  if(!unchanged()||revision!==box?.dataset.revision)return;
  showFeedState(feed);
  const layout=root.querySelector('.dashboard-layout'),inbox=root.querySelector('.inbox');
  if((!layout&&!inbox)||feed.rows.map(x=>x.id).join(',')===(box?.dataset.messages||''))return;
  const next=homeMessages(feed.rows,!!inbox,view);
  if(!next)box?.remove();
  else if(box)box.replaceWith(next);
  else if(inbox)inbox.prepend(next);
  else layout.querySelector('.dashboard-main')?.append(next);
  layout?.classList.toggle('with-news',!!next);
 }catch{ /* Preserve existing messages until the next successful check. */ }
 finally{refreshingMessages=false;}
}
function homeMessages(messages,inbox=false,view=preferredRole()){
 if(!messages.length)return null;
 const box=el('section',{class:'share-area home-messages','aria-label':'消息'});
 // Several rows can be read quickly. Refill only after the last write finishes.
 const pending=new Set();
 let current=messages,revision=0,readingAll=false,opening=null;
 async function visit(n){
  if(opening||readingAll||pending.has(n.id))return;
  opening=n.id;render();
  try{
   await openMessage(n,view,inbox);
   try{
    await c24Rpc('notifications.read',{view,notificationId:n.id,commandId:crypto.randomUUID()});
    if(current.length===1)setUnread(false);
   }catch{
    tell('已打开单据，但未能标记已读。可返回首页重试。');
   }
  }finally{
   opening=null;
   if(box.isConnected)render();
  }
 }
 async function markAll(){
  if(opening||readingAll||pending.size||!current.length)return;
  readingAll=true;
  const version=++revision;
  render();
  try{
   const result=await c24Rpc('notifications.readAll',{view,commandId:crypto.randomUUID()});
   current=[];
   if(box.isConnected)tell(result.marked?'已将 '+result.marked+' 条消息标记为已读。':'暂无未读消息。');
  }catch(error){
   if(box.isConnected)tell(error.message||'全部已读操作失败，请重试。');
   return;
  }finally{
   readingAll=false;
   if(box.isConnected)render();
  }
  // A message received after the update should remain visible.
  await refill(version);
 }
 async function markRead(n){
  if(opening||readingAll||pending.has(n.id))return;
  pending.add(n.id);revision++;render();
  try{
   await c24Rpc('notifications.read',{view,notificationId:n.id,commandId:crypto.randomUUID()});
   current=current.filter(row=>row.id!==n.id);
  }catch(error){
   if(box.isConnected)tell(error.message||'标记已读失败，请重试。');
  }
  pending.delete(n.id);
  if(!box.isConnected)return;
  render();
  if(!pending.size)await refill(revision);
 }
 async function refill(version){
  try{
   const next=await unreadMessages(view);
   if(box.isConnected&&revision===version){current=next.rows;showFeedState(next);render();}
  }catch{
   if(box.isConnected&&revision===version)tell('其他未读消息暂时无法加载，请刷新。');
  }
 }
 function render(){
  const rows=current.filter(n=>!pending.has(n.id));
  box.dataset.revision=String(revision);
  box.dataset.messages=rows.map(x=>x.id).join(',');
  box.hidden=!rows.length;
  if(box.isConnected&&!pending.size)setUnread(rows.length>0);
  const locked=readingAll||!!opening,busy=locked||pending.size>0;
  box.setAttribute('aria-busy',String(busy));
  const all=el('button',{type:'button',class:'quiet read-all',disabled:busy,onClick:markAll,
   title:'仅标记当前身份的全部未读消息，包括未展示的消息'},readingAll?'标记中…':'全部已读');
  box.replaceChildren(el('div',{class:'car-line'},el('h2',{},inbox?'未读消息':'最近消息'),all),...rows.map(n=>{
   const target=messageTarget(n),title=Object.hasOwn(notificationNames,n.kind)?notificationNames[n.kind]:n.kind;
   const receipt=n.kind==='SHIP_RECEIVED'&&target==='parcel';
   const label=target==='transfer'?'转位申请':target==='order'?'上车记录':target==='stock'?'囤货':receipt?'已完成的发货单':target==='parcel'&&n.kind!=='SHIP_FEE'?'发货单':target==='batch'?'合并付款':'账单';
   let subject=n.payload?.label||'';
   if(n.kind==='BILL_OVERDUE'&&n.payload?.bill_id){
    const suffix=' · '+n.payload.bill_id.slice(0,8);
    if(subject.endsWith(suffix))subject=postageTitle(subject.slice(0,-suffix.length));
   }
   const caption=receipt?(n.payload.user_name||'车员')+' 已确认收货':title+(subject?' · '+subject:'');
   const note=el('span',{},caption),time=el('small',{},formatTime(n.created_at));
   const body=target?el('button',{type:'button',class:'message-open',disabled:locked,
     'aria-label':caption+'，查看'+label,onClick:()=>run(()=>visit(n))},note,time,
     el('strong',{'aria-hidden':'true'},opening===n.id?'打开中…':'查看'+label+' ›')):el('div',{class:'message-text'},note,time);
   return el('div',{class:'status'},body,el('button',{type:'button',class:'quiet mark-one',
    disabled:locked,onClick:()=>markRead(n)},'标记已读'));
  }));
  if(!inbox&&rows.length>1)box.append(button('查看消息 ›',inboxPage,'quiet inbox-link'));
  if(inbox&&rows.length===5)box.append(el('small',{class:'feed-hint'},'显示最近 5 条，读完自动补充。全部已读仅处理当前身份的消息。'));
 }
 render();
 return box;
}
// Older detail responses may omit is_participant.
async function viewingOwnCarAsMember(c){
 if(!c.is_owner||preferredRole()!=='member')return false;
 // The first claim has no membership record yet. Keep the selected view on reload.
 const params=new URL(location.href).searchParams;
 if(memberCar===c.id||(params.get('car')===c.id&&params.get('view')==='member'))return true;
 if(typeof c.is_participant==='boolean')return c.is_participant;
 return (await b2Rpc('list')).some(row=>row.id===c.id&&row.is_owner&&row.is_participant);
}
function homeTasks(view,feed,needsLock=0){
 const owner=view==='owner';
 const bar=el('div',{class:'todo-list '+(owner?'owner-task-grid':'member-task-list'),'aria-live':'polite'});
 function task(key,title,unit,open,glyph,extra=''){
  const value=el('strong',{},'…');
  const item=button([icon(glyph),el('span',{class:'task-label'},title),el('span',{class:'task-count'},value,el('small',{},unit)),icon('go')],open,'dashboard-task '+extra);
  item.dataset.todo=key;bar.append(item);
  return n=>{
   value.textContent=n==null?'—':String(n);
   item.classList.toggle('has-tasks',n>0);
   item.hidden=key==='expired'&&n===0;
   item.setAttribute('aria-label',title+'，'+(n==null?'数量未加载':n+unit)+'，查看清单');
  };
 }
 if(owner)task('lock','待锁车','个车次',()=>home(view,'lock'),'orders','dashboard-shortcut')(needsLock);
 const bills=owner?task('review','待核款','笔',()=>billsPage('owner',null,'PENDING_REVIEW'),'wallet','todo-item'):
  task('pay','待付款','笔',()=>billsPage('member',null,'OPEN'),'wallet','todo-item');
 const collect=owner?task('collect','待收款','笔',()=>followPage(null,()=>billsPage('owner',null,'OPEN')),'clock','todo-item'):null;
 if(!owner){
  var soon=task('soon','囤货即将到期','张',()=>shippingPage('stock','SOON'),'ship','todo-item');
  var expired=task('expired','囤货已到期','张',()=>shippingPage('stock','EXPIRED'),'clock','todo-item');
 }
 if(typeof transferTask==='function')bar.append(transferTask(view,feed?.transfer_count,true));
 else task('transfer',owner?'转位审核':'我的转位','笔',()=>{if(typeof transferPage==='function')return transferPage(view);},'transfer')(feed?.transfer_count??null);
 const first=owner?task('pack','待打包','个',()=>shippingPage('owner','待打包'),'ship','todo-item'):soon;
 const second=owner?task('send','待发货','个',()=>shippingPage('owner','已打包'),'truck','todo-item'):expired;
 const receive=owner?null:task('receive','待确认收货','单',()=>shippingPage('member','待收货'),'truck','todo-item');
 const retry=button('部分待办未加载，重试',load,'quiet task-retry');
 const box=el('section',{class:'home-tasks','aria-label':'待办事项'},
  el('div',{class:'car-line'},el('h2',{},owner?'待处理事项':'需要我处理'),retry),bar);
 async function load(){
  retry.hidden=true;
  const failed=(...fields)=>{fields.forEach(show=>show(null));retry.hidden=false;};
  const money=async()=>{
   const [items,batches]=await Promise.all([billRpc('bills.list',{view}),owner?c24Rpc('batch.list'):[]]);
   if(collect)collect(items.filter(billFollowable).length);
   bills(owner?reviewQueue(items,batches).count:items.filter(billOpen).length);
  };
  const shipping=async()=>{
   const items=owner?await shipRpc('parcel.list',{view}):await shipRpc('stock.list');
   const now=Date.now(),states=items.map(s=>owner?shipStatus(s):stockDeadline(s,now));
   first(states.filter(s=>s===(owner?'待打包':'SOON')).length);
   second(states.filter(s=>s===(owner?'已打包':'EXPIRED')).length);
  };
  const receipts=async()=>{
   const result=await shipRpc('parcel.pendingReceipt');
   if(!Number.isInteger(result?.count))throw Error('待收货数量加载失败');
   receive(result.count);
  };
  await Promise.all([money().catch(()=>collect?failed(bills,collect):failed(bills)),shipping().catch(()=>failed(first,second)),
   receive?receipts().catch(()=>failed(receive)):null]);
 }
 void load();return box;
}
// Partition cards using existing order stages. Shipped includes confirmed receipt;
// arrived but not yet shipped includes cards already allocated to a parcel.
function memberOverview(){
 const total=el('strong',{},'—'),stats=['未到货','囤货中','已发货'].map(label=>[label,el('strong',{},'—')]);
 const retry=button('小卡统计未加载，重试',load,'quiet');retry.hidden=true;
 const box=el('section',{class:'member-overview'},button([el('span',{class:'overview-label'},'我的小卡',icon('cards')),
  el('span',{class:'overview-total'},total,' 张'),el('div',{class:'overview-stats'},stats.map(([label,value],i)=>el('span',{title:i===1?'含已到货、申请发货及打包中的小卡':i===2?'含已发货及确认收货的小卡':null},el('small',{},label),el('span',{},value,' 张'))))],
  ()=>ordersPage('member'),'overview-link'),retry);
 async function load(){
  retry.hidden=true;
  try{
   if(typeof orderProgress!=='function')throw Error('小卡模块未加载');
   const rows=await e1Rpc('orders.list',{view:'member'});
   if(!Array.isArray(rows))throw Error('orders unavailable');
   const counts=[0,0,0];
   for(const o of rows)if(o.status==='ACTIVE')for(const card of o.cards){
    const stage=orderProgress(o,card);
    const bucket=['WAITING'].includes(stage)?0:['STOCK','DISPATCH'].includes(stage)?1:['SENT','DONE'].includes(stage)?2:-1;
    if(bucket<0)throw Error('unknown stage');
    counts[bucket]++;
   }
   total.textContent=String(counts.reduce((a,b)=>a+b,0));stats.forEach(([,value],i)=>value.textContent=String(counts[i]));
  }catch{total.textContent='—';stats.forEach(([,value])=>value.textContent='—');retry.hidden=false;}
 }
 void load();return box;
}
// The finder can reuse the current home list briefly. Opening a car still
// reads its latest details and checks access on the server.
const homeLists=new WeakMap();
function finderCars(){
 const snapshot=homeLists.get(root.firstElementChild);
 if(snapshot&&snapshot.account===me&&performance.now()<snapshot.until)return snapshot.cars;
 return publishedCars();
}
// The dashboard is a separate destination, not a second copy of the car list.
async function dashboard(requested){
 setPageMode('app');
 const cars=await publishedCars(),groups=partitionCars(cars);
 const view=requested||preferredRole(groups),owner=view==='owner';
 const feed=await unreadMessages(view).catch(()=>null);
 route();setMainArea('home',view);if(feed)showFeedState(feed);
 const source=owner?groups.mine:groups.participated;
 const titles=carTitles(source);
 const recent=source.filter(c=>Number(c.set_count)>0&&(Date.parse(c.cutoff)>Date.now()||Number(c.formed_count)>0)).slice(0,3).map(c=>({...c,displayTitle:titles.get(c.id)}));
 const needsLock=owner?groups.mine.filter(c=>Number(c.formed_count)>0).length:0;
 const primary=owner?toolButton('add','开车',()=>createForm(),'primary'):null;
 const recentBox=owner?el('section',{class:'dashboard-recent'},el('div',{class:'car-line'},el('h2',{},'正在进行的车次'),button(['查看全部',icon('go')],()=>home(view,'all'),'quiet dashboard-all')),
  recent.length?el('div',{class:'follow-owner'},recent.map(dashboardCar)):el('p',{class:'empty'},'暂无进行中的车次。')):null;
 const invited=!owner&&groups.invited.length?button([icon('car'),'受邀车次',el('strong',{},groups.invited.length),icon('go')],()=>home(view,'invited'),'workflow-link'):null;
 const notificationBox=feed?homeMessages(feed.rows,false,view):button('消息加载失败，点击重试',()=>inboxPage(view),'quiet');
 panel(el('div',{class:'dashboard-layout '+(owner?'owner-dashboard':'member-dashboard')},el('div',{class:'home-top'},pageTitle(owner?'工作台':'我的首页',()=>dashboard(view),primary),owner?null:memberOverview(),homeTasks(view,feed,needsLock)),
  el('div',{class:'dashboard-main'},recentBox,invited,notificationBox)));
 homeLists.set(root.firstElementChild,{account:me,cars,until:performance.now()+60000});loadCarThumbnails();
}
function carSearch(sections){
 const query=input('car-list-search','','search',{placeholder:'搜索车次、团体或车主','aria-label':'搜索车次'});
 const empty=el('p',{class:'empty search-empty',hidden:true},'没有匹配的车次。');
 function apply(){
  const q=query.value.trim().toLowerCase(),cards=[...sections.querySelectorAll('.car-card')];
  cards.forEach(card=>{card.hidden=!!q&&!(card.dataset.search+' '+card.textContent).toLowerCase().includes(q);});
  empty.hidden=!q||cards.some(card=>!card.hidden)||!cards.length;
 }
 query.addEventListener('input',apply);sections.addEventListener('click',event=>{if(event.target.closest('.section-link'))apply();});
 return el('div',{class:'car-list-content'},el('div',{class:'search-field page-search'},icon('find'),query),sections,empty);
}
async function home(requested,filter=null){
 setPageMode('app');
 const cars=await publishedCars(),groups=partitionCars(cars);
 const numbered=rows=>{
  const titles=carTitles(rows);
  return rows.map(c=>({...c,displayTitle:titles.get(c.id)}));
 };
 groups.mine=numbered(groups.mine);
 groups.participated=numbered(groups.participated);
 groups.invited=numbered(groups.invited);
 for(const owner of groups.owners)owner.cars=numbered(owner.cars);
 const rememberList=()=>homeLists.set(root.firstElementChild,{account:me,cars,until:performance.now()+60000});
 const view=requested||preferredRole(groups),ownerMode=view==='owner';
 const fromOwner=navUser===me&&activeRole==='owner'&&!ownerMode;
 const feed=await unreadMessages(view).catch(()=>null);
 route();setMainArea('car',view);if(feed)showFeedState(feed);
 const blank=text=>el('p',{class:'empty'},icon('car'),text);
 if(ownerMode){
  filter=filter||ownerCarFilter;ownerCarFilter=filter;
  const ownerCars=groups.mine;
  const needsLock=ownerCars.filter(c=>Number(c.formed_count)>0);
  const live=ownerCars.filter(c=>Number(c.set_count)>0&&Date.parse(c.cutoff)>Date.now());
  const list=(rows,target='board')=>el('div',{class:'follow-owner'},rows.length?rows.map(c=>groupCard(c,target)):blank('没有符合条件的车次。'));
  const choices=[['all','全部',ownerCars.length,list(ownerCars)],['active','未截车',live.length,list(live)],['lock','已成车待锁',needsLock.length,list(needsLock,'manage')]];
  panel(el('div',{class:'cars-page'},pageTitle('我创建的车次',()=>home(view,filter),toolButton('add','开车',()=>createForm(),'primary')),ownerCars.length?carSearch(switchSections(choices,choices.some(c=>c[0]===filter)?filter:'all','车次筛选',id=>{filter=id;ownerCarFilter=id;thumbObserver?.disconnect();loadCarThumbnails();})):blank('还没有创建车次，点击「开车」创建。')));
  rememberList();loadCarThumbnails();return;
 }
 // Number before grouping so duplicate titles keep the owner's publication order.
 const now=Date.now();
 const ended=c=>Number(c.set_count)===0||Date.parse(c.cutoff)<=now;
 const created=groups.mine.slice().sort((a,b)=>Number(ended(a))-Number(ended(b)));
 const hasOwnCars=created.length>0;
 const known=groups.owners.map(owner=>{
  const activeCars=owner.cars.filter(car=>Number(car.set_count)>0);
  return el('div',{class:'follow-owner'},el('div',{class:'car-line'},ownerHomeLink(owner.cars[0],owner.name),el('span',{class:'tag'},activeCars.length+' 个车次')),activeCars.length?activeCars.map(groupCard):el('p',{class:'empty'},'暂无进行中的车次。'));
 });
 const participatedOwners=new Map();
 groups.participated.forEach(car=>{
  const key=car.is_owner?'self:'+me.uid:car.followed_owner_ref||car.id;
  if(!participatedOwners.has(key))participatedOwners.set(key,{name:car.is_owner?'我创建并参与的':car.owner_name||'未命名车主',cars:[]});
  participatedOwners.get(key).cars.push(car);
 });
 const participatedGroups=[...participatedOwners.values()].map(owner=>el('div',{class:'follow-owner'},el('div',{class:'car-line'},ownerHomeLink(owner.cars[0],owner.name),el('span',{class:'tag'},owner.cars.length+' 个车次')),owner.cars.map(groupCard)));
 const choices=[
  ['joined','我参与的车次',groups.participated.length,el('div',{},participatedGroups.length?participatedGroups:blank(hasOwnCars?'还没有参与的车次。点「我创建的车次」选择车位，或打开其他车主的邀请链接。':'还没有参与的车次。打开车主发来的邀请链接即可跟车。'))],
  ...(hasOwnCars?[['created','我创建的车次',created.length,el('div',{class:'follow-owner created-cars'},
   created.map(c=>groupCard({...c,memberListing:true})))]]:[]),
  ['owners','我的车主',null,el('div',{},known.length?known:blank('跟车后，可在这里查看该车主的其他车次。'))]
 ];
 if(groups.invited.length)choices.push(['invited','受邀',groups.invited.length,el('div',{class:'follow-owner'},groups.invited.map(groupCard))]);
 if(hasOwnCars&&(fromOwner||(!carSection&&!groups.participated.length&&!ended(created[0]))))carSection='created';
 if(filter==='invited'&&groups.invited.length)carSection='invited';
 if(!choices.some(x=>x[0]===carSection))carSection=groups.participated.length?'joined':groups.invited.length?'invited':known.length?'owners':hasOwnCars?'created':'joined';
 const sections=switchSections(choices,carSection,'车次分组',id=>{
  carSection=id;thumbObserver?.disconnect();loadCarThumbnails();
 });
 panel(el('div',{class:'cars-page'},pageTitle('车次',()=>home(view)),carSearch(sections)));
 rememberList();loadCarThumbnails();
}
function input(id,value='',type='text',extra={}){return el('input',{id,type,value,...extra});}
function select(id,choices,selected){const node=el('select',{id},choices.map(([v,t])=>el('option',{value:v},t)));node.value=selected||choices[0][0];return node;}
function textArea(id,v='',max=2000){return el('textarea',{id,maxlength:max,rows:3},v);}
function dateInput(value){const d=new Date(value||Date.now()+7*86400000);return new Date(d.getTime()+8*3600000).toISOString().slice(0,16);}
async function imageData(file,maxEdge=1000,maxLength=450000){
 if(!file||!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>15*1024*1024)throw Error('请选择15MB以内的 JPG、PNG 或 WebP 图片');
 const url=URL.createObjectURL(file);
 try{const img=new Image();img.src=url;await img.decode();const ratio=Math.min(1,maxEdge/Math.max(img.width,img.height));const cvs=document.createElement('canvas');cvs.width=Math.max(1,Math.round(img.width*ratio));cvs.height=Math.max(1,Math.round(img.height*ratio));const ctx=cvs.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,cvs.width,cvs.height);ctx.drawImage(img,0,0,cvs.width,cvs.height);for(let q=.88;q>=.28;q-=.08){const data=cvs.toDataURL('image/jpeg',q);if(data.length<=maxLength)return data;}throw Error('图片压缩后仍过大，请换一张图片');}
 finally{URL.revokeObjectURL(url);}
}
// Only pricing fields are carried into a new car using a price template.
function pricingTemplate(c){return {artist:c.artist,price_mode:c.price_mode,members:c.members.map(m=>c.price_mode==='rate'?{name:m.name,rate_units:m.rate_units}:{name:m.name,price_cents:m.price_cents}),total_cents:c.price_mode==='manual'?c.members.reduce((sum,m)=>sum+m.price_cents,0):null};}
function createForm(copy=null,pricing=null){
 setPageMode('app');setMainArea('car','owner');
 const title=input('title',copy?copy.title+'（复制）':'','text',{maxlength:60}), artist=input('artist',copy?.artist||'','text',{maxlength:60}), desc=textArea('desc',copy?.description||''), total=input('total',copy?(copy.total_cents/100).toFixed(2):'','text',{inputmode:'decimal',placeholder:'例如 180.00'}), count=input('count',copy?.set_count||1,'number',{min:1,max:100}), cutoff=input('cutoff',dateInput(),'datetime-local'), days=input('days',copy?.storage_days||30,'number',{min:1,max:365});
 const mode=select('mode',[['rate','倍率调价'],['manual','手动价格']],copy?.price_mode), seat=select('seat',[['squeeze','多带可挤'],['queue','先到先得']],copy?.seat_rule), returns=select('return',[['no_return','上车不退'],['before_formed','成车前可退']],copy?.return_rule), storage=select('storage',[['separate','每张卡单独计算'],['latest','按剩余小卡最后到货时间计算']],copy?.storage_mode);
 const faceInput=input('face','','file',{accept:'image/jpeg,image/png,image/webp'}), faceView=el('div',{class:'face-preview'}), rows=el('div',{class:'members-editor'}), preview=el('div',{class:'price-preview'});let face=copy?.face||null,loadingImage=false,faceVersion=0;
 const request_id=crypto.randomUUID();let memberRows=[],dirty=!!(copy||pricing);
 const markDraft=()=>{dirty=true;};
 const updatePreview=()=>{try{const p=collectPrices();preview.textContent='总计 '+cash(p.reduce((s,m)=>s+m.price_cents,0))+' / 套';for(let i=0;i<p.length;i++)memberRows[i].result.textContent=cash(p[i].price_cents);}catch(e){preview.textContent=e.message;for(const r of memberRows)r.result.textContent='—';}};
 function collectPrices(kind=mode.value){const cents=CardLinkCars.units(total.value,2,10000000,'套价');return CardLinkCars.calculate(cents,memberRows.map(r=>kind==='rate'?{name:r.name.value,rate_units:CardLinkCars.units(r.value.value,4,300000,'倍率')}:{name:r.name.value,price_cents:CardLinkCars.units(r.value.value,2,10000000,'成员价')}),kind);}
 function addMember(m={}){if(memberRows.length>=30)return;const name=input('mname-'+crypto.randomUUID(),m.name||'','text',{placeholder:'成员名称',maxlength:32}),value=input('mval-'+crypto.randomUUID(),mode.value==='rate'?String((m.rate_units??10000)/10000):m.price_cents!=null?String(m.price_cents/100):'0','text',{placeholder:mode.value==='rate'?'倍率':'成员价',inputmode:'decimal'}),result=el('span',{class:'member-result'},'—');const r={name,value,result,prices:{}};const remove=el('button',{type:'button',class:'remove',onClick:()=>{if(memberRows.length===1){tell('至少保留一个成员');return;}memberRows=memberRows.filter(x=>x!==r);r.row.remove();markDraft();updatePreview();}},'删除');r.row=el('div',{class:'member-row'},name,value,result,remove);memberRows.push(r);rows.append(r.row);[name,value].forEach(x=>x.addEventListener('input',updatePreview));updatePreview();}
 let editingMode=mode.value;
 const modeNote=el('small',{role:'status'});
 mode.addEventListener('change',()=>{
  const next=mode.value;
  if(next===editingMode)return;
  // A draft belongs to the member row, even after another row is deleted.
  let calculated;
  if(next==='manual'){
   try{calculated=collectPrices(editingMode);}catch{ /* Keep incomplete inputs in their own mode. */ }
  }
  memberRows.forEach((r,i)=>{
   r.prices[editingMode]=r.value.value;
   const initial=next==='rate'?'1':calculated?(calculated[i].price_cents/100).toFixed(2):'';
   r.value.value=r.prices[next]??initial;
   r.value.placeholder=next==='rate'?'倍率':'成员价';
  });
  editingMode=next;
  modeNote.textContent='两种模式分别保留输入，开车前请核对当前单价。';
  updatePreview();
 });
 total.addEventListener('input',updatePreview);
 faceInput.addEventListener('change',async()=>{
  const version=++faceVersion,file=faceInput.files[0];
  face=null;loadingImage=!!file;
  faceView.textContent=file?'正在处理图片…':'';
  if(!file)return;
  try{
   const data=await imageData(file);
   if(version!==faceVersion)return;
   face=data;
   faceView.replaceChildren(el('img',{src:face,alt:'待上传卡面'}),el('small',{},'卡面已选，随开车保存至云端'));
  }catch(e){
   if(version===faceVersion){faceView.textContent=e.message;faceInput.value='';}
  }finally{if(version===faceVersion)loadingImage=false;}
 });
 function applyPricing(source){const template=pricingTemplate(source);artist.value=template.artist;mode.value=editingMode=template.price_mode;modeNote.textContent='';memberRows=[];rows.replaceChildren();if(template.total_cents!=null)total.value=(template.total_cents/100).toFixed(2);template.members.forEach(addMember);updatePreview();}
 if(face)faceView.replaceChildren(el('img',{src:face,alt:'沿用原车次卡面'}),el('small',{},'已沿用原车次卡面，可重新选择图片。'),button('移除卡面',()=>{markDraft();face=null;faceInput.value='';faceView.replaceChildren();},'quiet'));
 (copy?.members||[{}]).forEach(addMember);
 if(pricing)applyPricing(pricing);
 const pricePicker=el('div',{class:'pricing-picker'});
 const choosePricing=button('复制历史调价',async()=>{const cars=(await b2Rpc('list')).filter(c=>c.is_owner);if(!cars.length){tell('暂无可复制的历史调价');return;}const names=carTitles(cars);const source=select('pricing-source',[['','请选择历史车次'],...cars.map(c=>[c.id,c.artist+' · '+names.get(c.id)])],'');pricePicker.replaceChildren(el('label',{for:source.id},'历史车次'),source,button('应用调价',async()=>{if(!source.value)throw Error('请选择历史车次');const c=await b2Rpc('detail',{id:source.value});if(!c.is_owner)throw Error('仅可复制自己创建的车次调价');if(memberRows.some(r=>r.name.value.trim())&&!await askDialog({title:'复制历史调价',message:'复制将替换当前团体、成员及调价设置，不会修改原车次。',confirmLabel:'确认复制'}))return;applyPricing(c);markDraft();tell('调价已复制，请确认新车套价及其他信息。');},'quiet'));},'quiet');
 const groups=[
  el('section',{class:'create-step',id:'create-basics'},el('h2',{},'基本信息'),...field('车次名称',title),...field('团体名称',artist),...field('卡面图片（可选）',faceInput),faceView,...field('车次说明（含付款与发货约定）',desc)),
  el('section',{class:'create-step',id:'create-prices'},el('h2',{},'价格与成员'),el('div',{class:'grid2'},el('div',{},...field('整套价格（元）',total)),el('div',{},...field('计划套数',count))),...field('价格模式',mode),modeNote,choosePricing,pricePicker,el('div',{class:'member-head'},'成员名称 / 倍率或单价 / 计算单价'),rows,button('＋ 添加成员',()=>{if(memberRows.length<30){addMember();markDraft();}}),preview),
  el('section',{class:'create-step',id:'create-rules'},el('h2',{},'车规与囤货规则'),...field('上车规则',seat),...field('退车规则',returns),...field('截车时间（北京时间）',cutoff),...field('囤货天数',days),...field('囤货期限计算',storage))];
 const form=el('div',{class:'form-section create-car-page'},button('‹ 返回车次',leaveDraft(()=>home('owner')),'quiet'),el('h1',{},copy?'复制为新车':'开车'),el('p',{},'开车后成员名称、套价及调价不可修改。请先检查。'),
  el('nav',{class:'create-flow','aria-label':'开车表单分区'},groups.map(section=>button(section.querySelector('h2').textContent,()=>section.scrollIntoView?.({block:'start',behavior:'smooth'}),'quiet'))),groups);
 form.addEventListener('input',markDraft,true);form.addEventListener('change',markDraft,true);
 const next=button('预览开车',async()=>{if(loadingImage)throw Error('请等待图片处理完成');const members=collectPrices(),set_count=Number(count.value),storage_days=Number(days.value);if(!title.value.trim()||!artist.value.trim()||title.value.trim().length>60||artist.value.trim().length>60)throw Error('请填写车次名称及团体');if(!Number.isInteger(set_count)||set_count<1||set_count>100||!Number.isInteger(storage_days)||storage_days<1||storage_days>365)throw Error('请检查套数与囤货期限');const time=new Date(cutoff.value+':00+08:00');if(!Number.isFinite(+time)||time<=Date.now())throw Error('截车时间必须晚于当前时间');const payload={request_id,title:title.value.trim(),artist:artist.value.trim(),description:desc.value,set_count,total_cents:CardLinkCars.units(total.value,2,10000000,'套价'),members,price_mode:mode.value,seat_rule:seat.value,return_rule:returns.value,cutoff:time.toISOString(),storage_days,storage_mode:storage.value,face};
 panel(button('‹ 返回修改',()=>{root.firstElementChild.replaceChildren(form,next);}),el('h1',{},'确认开车'),el('h2',{},payload.title),el('p',{},payload.artist+' · '+payload.set_count+'套 · '+cash(payload.total_cents)+'/套'),face?el('img',{class:'cover',src:face,alt:'待开车卡面'}):null,el('h2',{},mode.selectedOptions[0].textContent),priceList(members),
  el('h2',{},'车规与囤货规则'),el('p',{},seat.selectedOptions[0].textContent+' · '+returns.selectedOptions[0].textContent),
  el('p',{},'截车：'+formatTime(payload.cutoff)+'（北京时间）'),
  el('p',{},'囤货 '+storage_days+' 天 · '+storage.selectedOptions[0].textContent),
  payload.description?el('p',{class:'description'},payload.description):null,el('div',{class:'status'},'开车后价格及成员名单将冻结。'),button('确认开车',()=>replayableWrite({kind:'开车',summary:payload.title+' · '+payload.set_count+' 套 · '+cash(payload.total_cents)+'/套',write:()=>carRpc('create',payload),valid:r=>typeof r?.id==='string'&&!!r.id,success:()=>{dirty=false;return '车次已保存至云端';},refresh:r=>detail(r.id),check:()=>home('owner')}),'primary'));
  dirty=true;protectDraft(()=>dirty?'car':null);
 },'primary');
 panel(form,next);protectDraft(()=>dirty?'car':null);
}
function priceList(members){return el('table',{class:'price-table'},el('thead',{},el('tr',{},el('th',{},'成员'),el('th',{},'单价'))),el('tbody',{},members.map(m=>el('tr',{},el('td',{},m.name),el('td',{},cash(m.price_cents))))));}
function reduceForm(c,id,byMember){
 const active=c.sets.filter(s=>['open','formed','locked'].includes(s.state)||(s.state==='partial_cancelled'&&(c.claims||[]).some(cl=>cl.set_no===s.no&&cl.status==='ACTIVE')));
 if(!c.is_owner||c.set_count<=0)return null;
 const target=input('reduce-target',String(Math.max(0,c.set_count-1)),'number',{min:0,max:c.set_count-1,step:1});
 const box=el('div',{class:'share-area reduce-area'},el('h2',{},'减少套数'),el('p',{},'默认优先取消未成车套，再按成车时间倒序取消已成车套。保留 0 套即取消整个车次，套号和历史记录会保留。'),el('label',{for:target.id},'保留套数'),target,...active.map(s=>el('label',{class:'consent'},el('input',{type:'checkbox',class:'reduce-set',value:s.no}),`第${s.no}套 · ${({open:'未成车',formed:'已成车',locked:'已锁车',partial_cancelled:'部分取消'})[s.state]}`)));
 const execute=async(payload)=>{
  const manual=Array.isArray(payload.setIds), all=manual?payload.setIds.length===active.length:payload.targetCount===0, next=all?0:manual?c.set_count-payload.setIds.length:payload.targetCount;
  if(!Number.isInteger(next)||next<0||next>=c.set_count)throw Error('保留套数须为 0 至 '+(c.set_count-1)+' 的整数');
  const summary=el('div',{},el('div',{class:'action-count'},el('span',{},'当前 '+c.set_count+' 套'),el('strong',{},'保留 '+next+' 套')),el('p',{},all?'取消整个车次，不再接受上车或追加套数。':'本次减少 '+(c.set_count-next)+' 套'),el('p',{},manual?'所选套位：'+payload.setIds.map(no=>'第'+no+'套').join('、'):all?'所有剩余有效车位将取消。':'按默认规则：未成车优先，已成车按成车时间从晚到早取消。'));
  const reason=await askDialog({title:'确认减少套数',message:all?'确认取消整个车次？所有剩余车位及相关账单将按取消规则处理。已付款、待核款凭证和原账单记录保留，系统不会自动退款。原车次不会重新开放。':'减套将取消对应套位的有效车位，历史记录仍保留。系统不会自动退款。',summary,reasonLabel:all?'取消车次原因':'减套原因',confirmLabel:all?'确认取消整个车次':'确认减套',danger:true});
  if(reason===null)return;
  const result=await b2Rpc('sets.reduce',{carId:c.id,...payload,revision:c.revision,reason,commandId:crypto.randomUUID()});
  try{await detail(id,byMember);tell(result.target_count===0?'整个车次已取消，历史记录仍可查看。':'减套已完成，已取消 '+result.set_ids.map(no=>'第'+no+'套').join('、')+'。');}catch{tell('取消操作已完成，请刷新车次查看最新排表。');}
 };
 box.append(button('按默认规则减套',()=>{if(target.value.trim()==='')throw Error('请输入保留套数');return execute({targetCount:Number(target.value)});},'primary'),active.length?button('按选中套位减套',()=>{const setIds=[...box.querySelectorAll('.reduce-set:checked')].map(x=>Number(x.value));if(!setIds.length)throw Error('请先选择要取消的套位');return execute({setIds});},'quiet'):null,button('取消整个车次',()=>execute({targetCount:0}),'quiet'));
 return box;
}
function expandForm(c,id,byMember){
 if(!c.is_owner||c.set_count<=0||(Date.parse(c.server_now)||Date.now())>=new Date(c.cutoff).getTime()||c.set_count>=100)return null;
 const count=input('expand-count',1,'number',{min:1,max:100-c.set_count,step:1});
 let pending=null;
 const submit=button('确认追加套数',async()=>{
  const n=Number(count.value);if(!Number.isInteger(n)||n<1||n>100-c.set_count)throw Error('请输入有效的追加套数（最多 '+(100-c.set_count)+' 套）');
  if(!await askDialog({title:'确认追加套数',message:'原有车位、套号、卡面及锁车状态不变。',summary:el('div',{class:'action-count'},el('span',{},'当前 '+c.set_count+' 套'),el('strong',{},'追加后 '+(c.set_count+n)+' 套')),confirmLabel:'确认追加'}))return;
  if(!pending||pending.n!==n)pending={n,commandId:crypto.randomUUID()};
  try{await b2Rpc('sets.expand',{carId:c.id,addCount:n,commandId:pending.commandId});submit.disabled=true;pending=null;try{await detail(id,byMember);tell('已追加 '+n+' 套，排表已刷新。');}catch{tell('追加已完成，请刷新车次查看新排表。');}}
  catch(e){if(String(e.message).includes('CAR_CLOSED'))throw Error('车次已截车，不能追加套数。可复制为新车。');throw e;}
 },'primary');
 return el('div',{class:'share-area expand-area'},el('h2',{},'复制车次（追加套数）'),el('p',{},'在原车次新增空套，沿用原调价、卡面和邀请链接，保留现有车位与锁车记录。'),...field('追加套数',count),submit);
}
// Clipboard-only sharing; fall back to native copy for older in-app browsers.
function legacyCopyLink(link){
 const previous=document.activeElement,field=el('textarea',{readonly:true,tabindex:-1,'aria-hidden':'true',class:'share-copy-buffer'});
 field.value=link;document.body.append(field);
 try{field.focus({preventScroll:true});field.select();field.setSelectionRange(0,field.value.length);return document.execCommand('copy')===true;}
 catch{return false;}
 finally{field.remove();try{previous?.focus({preventScroll:true});}catch{}}
}
async function copyInviteLink(link){
 try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(link);return true;}}catch{}
 return legacyCopyLink(link);
}
function shareControl(link){
 const feedback=el('span',{class:'share-feedback',role:'status','aria-live':'polite'});
 const manual=el('input',{readonly:true,value:link,hidden:true,'aria-label':'车次邀请链接，长按复制',class:'share-manual'});
 const shareCar=async()=>{
  feedback.textContent='';manual.hidden=true;
  const copied=await copyInviteLink(link);
  if(copied){feedback.textContent='邀请链接已复制';}
  else{feedback.textContent='无法自动复制，请长按下方链接复制。';manual.hidden=false;manual.focus();manual.select();}
 };
 return el('div',{class:'detail-share-wrap'},el('div',{class:'share-line'},button('分享车次',shareCar,'quiet detail-share'),feedback),manual);
}
function setLabel(s){if(s.state==='locked'&&s.accept_vacancies)return '已锁车 · 空位开放';return ({open:'拼车中',formed:'已成车',locked:'已锁车',cancelled:'已取消',partial_cancelled:'部分取消'})[s.state]||s.state;}
function seatVacancy(s){return s.state==='cancelled'||s.state==='partial_cancelled'?'已取消':s.state==='locked'&&!s.accept_vacancies?'已封存':'空位';}
function seatName(name){return ['空位','已取消','已封存','不适用'].includes(name?.trim())?'车员：'+name:name;}
// Number only genuine same-nickname accounts; the server provides a per-car alias, not an ID.
function boardClaimName(cl,seat=true){
 if(!cl)return '';
 const alias=Number(cl.board_name_no);
 return (seat?seatName(cl.user_name):cl.user_name)+(Number.isSafeInteger(alias)&&alias>0?'（同名'+alias+'）':'')+(cl.is_mine?'（我）':'');
}
async function detail(id,byMember=false,section='board',task='manage',guard=null,displayTitle=null,previousSelection=null){
 setPageMode('app');
 const source=await b2Rpc('detail',{id}),asMember=await viewingOwnCarAsMember(source);
 const c=asMember?{...source,is_owner:false}:source;
 if(guard&&!guard())return;
 const closed=Date.parse(c.cutoff)<=Date.parse(c.server_now||new Date().toISOString());
 const canCancel=cl=>c.is_owner||(cl.is_mine===true&&!closed&&c.return_rule==='before_formed'&&
  c.sets.some(s=>s.no===cl.set_no&&s.state==='open'));
 const displayName=(cl,seat=false)=>boardClaimName(cl,seat);
 route(id,asMember);setMainArea('car',c.is_owner?'owner':'member');if(asMember)memberCar=id;const states={open:'拼车中',formed:'已成车',locked:'已锁车',cancelled:'已取消',partial_cancelled:'部分取消'};
 const share=c.invite&&c.set_count>0?CardLinkCars.inviteLink(location.href,c.invite):'';
 const active=(c.claims||[]).filter(x=>x.status==='ACTIVE');
 const claimFor=(setNo,name)=>active.find(x=>x.set_no===setNo&&x.member_ids.includes(name));
 const table=el('div',{class:'scroll-table'});
 const switcher=el('div',{class:'row table-switch'},
  button('按套查看',()=>drawBoard(false)),button('按成员查看',()=>drawBoard(true)));
 function drawBoard(byPerson){
  byMember=byPerson;
  Array.from(switcher.children).forEach((b,i)=>{
   b.classList.toggle('selected',Boolean(i)===byMember);
   b.setAttribute('aria-pressed',String(Boolean(i)===byMember));
  });
  const header=byMember?['成员',...c.sets.map(s=>'第'+s.no+'套')]:['套数',...c.members.map(m=>m.name)];
  const tableRows=byMember?c.members.map(m=>[m.name,...c.sets.map(s=>displayName(claimFor(s.no,m.name),true)||seatVacancy(s))]):c.sets.map(s=>['第'+s.no+'套 · '+setLabel(s),...c.members.map(m=>displayName(claimFor(s.no,m.name),true)||seatVacancy(s))]);
  table.replaceChildren(el('table',{class:'seat-table'},el('thead',{},el('tr',{},header.map(v=>el('th',{},v)))),el('tbody',{},tableRows.map(r=>el('tr',{},r.map((v,i)=>el(i?'td':'th',{},v)))))));
 }
 drawBoard(byMember);
 const claimRows=active.slice().sort((a,b)=>Number(!!b.is_mine)-Number(!!a.is_mine)).map(cl=>el('div',{class:'status'},'第'+cl.set_no+'套 · '+displayName(cl)+' · '+cl.member_ids.join('、')+' · '+cl.id.slice(0,8),canCancel(cl)?button(c.is_owner?'取消车位':'退车',async()=>{const reason=await askDialog({title:c.is_owner?'确认取消车位':'确认退车',message:'取消后将保留历史记录，系统不会自动退款。订单 '+cl.id.slice(0,8),summary:el('div',{},'第'+cl.set_no+'套 · '+cl.user_name+' · '+cl.member_ids.join('、')),reasonLabel:'取消原因',confirmLabel:c.is_owner?'确认取消车位':'确认退车',danger:true});if(reason===null)return;await b2Rpc('orders.cancel',{carId:c.id,claimId:cl.id,view:c.is_owner?'owner':'member',revision:c.revision,reason,commandId:crypto.randomUUID()});try{await detail(id,byMember);tell('车位已取消，排表已刷新。');}catch{tell('车位已取消，请刷新车次查看最新排表。');}},'quiet'):null));
 const historyRows=(c.claims||[]).filter(cl=>cl.status!=='ACTIVE').map(cl=>el('div',{class:'status'},'第'+cl.set_no+'套 · '+displayName(cl)+' · '+cl.member_ids.join('、')+' · '+(cl.cutoff_cancelled?'截车取消':({SQUEEZED:'被挤',CANCELLED:'已取消',MOVED:'已顺延'}[cl.status]||cl.status))));
 const historyBox=historyRows.length?el('details',{class:'fold'},el('summary',{},'上车记录 · '+historyRows.length),historyRows):null;
 const beforeCutoff=!closed;
 const lockable=c.sets.filter(s=>!s.locked_at&&(s.state==='formed'||s.state==='open'&&beforeCutoff||s.state==='partial_cancelled'&&active.some(cl=>cl.set_no===s.no)));
 const openLocked=c.sets.filter(s=>s.state==='locked'&&s.accept_vacancies);
 const reduceBox=reduceForm(c,id,byMember),expandBox=expandForm(c,id,byMember);
 const lockMode=select('lock-mode',[['seal','锁车，不再补位'],...(beforeCutoff?[['open','锁车，允许补位']]:[])],'seal');
 let pendingLock=null;
 const doLock=async(ids,keepOpen,due,description)=>{
  if(!ids.length)throw Error('请选择要操作的套数');
  const summary=el('div',{},el('p',{},'套位：'+ids.map(no=>'第'+no+'套').join('、')),el('p',{},keepOpen?'当前车位立即锁定并生成账单；后续仅允许补位，不可挤位。新上车成功立即锁定并生成账单。':'已上车的小卡立即锁定并生成账单，空位不再接受上车。没有车员上车的套数不会产生账单。'));
  if(!await askDialog({title:'确认锁车',message:'锁车不要求拼满。已锁定的车位不会被挤或自动取消。',summary,confirmLabel:keepOpen?'确认锁车并允许补位':'确认锁车且不再补位'}))return;
  const payload={carId:c.id,setIds:ids,keepOpen,dueAt:due.toISOString(),instruction:description,revision:c.revision};
  const fingerprint=JSON.stringify(payload);
  if(!pendingLock||pendingLock.fingerprint!==fingerprint)pendingLock={fingerprint,commandId:crypto.randomUUID()};
  const result=await billRpc('sets.lock',{...payload,commandId:pendingLock.commandId});pendingLock=null;
  try{await detail(id,byMember);tell('已锁车，自动生成 '+result.billing.issued+' 笔卡款账单。');}catch{tell('锁车已完成，请刷新查看账单。');}
 };
 const lockBox=c.is_owner&&c.set_count>0?el('div',{class:'share-area lock-area'},el('h2',{},'分批锁车'),
  lockable.length?el('div',{},el('p',{},'车主可随时锁定尚未锁车的套数，无需等待成车。'),
   el('div',{class:'lock-selection'},button('选择已成车',()=>{root.querySelectorAll('.lock-set-choice').forEach(x=>x.checked=lockable.some(s=>s.no===Number(x.value)&&s.state==='formed'));},'quiet'),button('全选可锁套数',()=>root.querySelectorAll('.lock-set-choice').forEach(x=>x.checked=true),'quiet'),button('清空',()=>root.querySelectorAll('.lock-set-choice').forEach(x=>x.checked=false),'quiet')),
   el('div',{class:'lock-set-list'},lockable.map(s=>el('label',{class:'consent'},el('input',{type:'checkbox',value:s.no,class:'lock-set-choice'}),'第'+s.no+'套 · '+setLabel(s)))),...field('锁车后空位处理',lockMode),...field('付款截止（北京时间）',input('lock-due',dateInput(Date.now()+7*86400000),'datetime-local')),...field('付款说明（选填）',textArea('lock-instruction','',1000)),button('锁车并生成账单',async()=>{
   const ids=[...root.querySelectorAll('.lock-set-choice:checked')].map(x=>Number(x.value));const due=new Date(document.getElementById('lock-due').value+':00+08:00');if(!Number.isFinite(+due)||+due<=Date.now())throw Error('请选择有效的付款截止时间');await doLock(ids,lockMode.value==='open',due,document.getElementById('lock-instruction').value.trim());
  },'primary')):el('p',{},'暂无未锁车的可操作套数。'),
  openLocked.length?el('div',{},el('h3',{},'已锁车、仍开放空位'),...openLocked.map(s=>el('label',{class:'consent'},el('input',{type:'checkbox',value:s.no,class:'seal-set-choice'}),'第'+s.no+'套')),button('封存所选套数的剩余空位',async()=>{const ids=[...root.querySelectorAll('.seal-set-choice:checked')].map(x=>Number(x.value));await doLock(ids,false,new Date(Date.now()+7*86400000),'');},'quiet')):null):null;
 // Only the refresh button on this page carries quantities into the next render.
 const account=me,selection=new Map(previousSelection);
 const claimBox=c.is_owner?null:claimForm(c,byMember,selection);
 const refreshBoard=()=>detail(id,byMember,current,task,()=>account===me,displayTitle,selection);
 const paymentEntry=c.is_owner?null:toolButton('bill','查看车主收款信息',()=>viewOwnerPaymentForCar(c),'car-payment');
 if(paymentEntry)paymentEntry.append(icon('go'));
 const info=el('div',{class:'paper'},
  c.face?el('img',{class:'cover',src:c.face,alt:'车次卡面'}):null,
  el('h2',{},'车规与囤货规则'),el('div',{class:'tags'},el('span',{class:'tag'},c.seat_rule==='squeeze'?'多带可挤':'先到先得'),
  el('span',{class:'tag'},c.return_rule==='no_return'?'上车不退':'成车前可退'),el('span',{class:'tag'},c.storage_days+' 天囤货')),
  el('p',{},c.storage_mode==='latest'?'期限按剩余小卡最后一次到货计算':'每张卡分别计算囤货期限'),
  c.description?el('p',{class:'description'},c.description):null,el('h2',{},'成员单价'),priceList(c.members),
  c.is_owner?[el('h2',{},'车主收款信息'),button('设置 / 查看收款信息',paymentSettingsPage,'quiet')]:null);
 const hasClaimAction=claimBox?.classList.contains('claim-section');
 const board=el('div',{class:'paper board-paper'},el('div',{class:'car-line board-header'},el('h2',{},'实时排表'),
  switcher,c.is_owner&&typeof exportQuick==='function'?exportQuick('owner',['board','members'],()=>({carId:c.id,history:true})):null),
  el('div',{class:'board-next'},el('span',{},c.sets.filter(x=>x.state==='formed').length+' 套待锁 · '+c.sets.filter(x=>x.state==='locked').length+' 套已锁'),
   c.is_owner&&lockBox?el('button',{type:'button',class:'primary',onClick:()=>tabs.querySelector('[data-key=manage]').click()},'分批锁车'):
   hasClaimAction?button('选择车位',()=>claimBox.scrollIntoView?.({behavior:'smooth',block:'start'}),'primary'):null),
  table,
  el('p',{class:'description claim-note'},[c.seat_rule==='squeeze'?'多带可挤':'先到先得',c.return_rule==='no_return'?'上车不退':'成车前可退',c.storage_days+' 天囤货'].join(' · '),c.description?'\n'+c.description:''),
  claimBox,
  el('details',{class:'fold board-records',open:claimRows.length>0&&claimRows.length<=3},el('summary',{},'上车明细 · '+claimRows.length+' 笔'),claimRows.length?claimRows:el('p',{class:'empty'},'暂时没有有效车位。')),
  historyBox);
 const choices=[['board',c.is_owner?'排表与车位':'排表与上车',null,board],['info','车规与价格',null,info]];
 if(c.is_owner){
  const sections=[lockBox,expandBox,reduceBox,el('div',{class:'share-area'},el('h2',{},'复用车次配置'),button('复制调价开新车',()=>createForm(null,c)),(c.set_count===0||Date.now()>=new Date(c.cutoff).getTime())?button('复制为新车',()=>createForm(c)):null)];
  const manage=el('div',{class:'paper'},sections.map((item,i)=>{
   if(!item)return null;const label=item.querySelector('h2');if(!label)return item;
   label.remove();return el('details',{class:'fold',open:['manage','expand','reduce','copy'][i]===task||!lockBox&&i===3},el('summary',{},label.textContent),item);
  }));
  choices.splice(1,0,['manage','锁车与套数',null,manage]);
 }
 let current=choices.some(x=>x[0]===section)?section:'board';
 const tabs=switchSections(choices,current,'车次详情',x=>{current=x;});
 tabs.classList.add('car-detail-sections');
 if(Number(c.set_count)>0){
  const arrival=fulfillmentEntry(c);arrival.className='section-link';arrival.replaceChildren('到货进度');
  arrival.dataset.key='arrival';tabs.querySelector('.section-tabs').append(arrival);
 }
 const thumb=c.face?el('button',{type:'button',class:'face-link','aria-label':'查看卡面和价格',onClick:()=>tabs.querySelector('[data-key="info"]').click()},el('img',{src:c.face,alt:c.title+'卡面'})):el('div',{class:'face-placeholder'},icon('cards'));
 const related=el('section',{class:'car-related '+(c.is_owner?'owner-related':'member-related')},workflowLink('orders',c.is_owner?'本车订单':'本车小卡',leaveDraft(()=>ordersPage(c.is_owner?'owner':'member',{car:c.id,fromCar:true}))),billingCarControls(c,byMember),paymentEntry);
 panel(el('div',{class:'car-detail-page'},el('div',{class:'back-line'},button('‹ 返回车次',leaveDraft(()=>home(c.is_owner?'owner':'member')),'quiet'),share?shareControl(share):null,toolButton('refresh','刷新',refreshBoard,'icon-only')),
  el('div',{class:'car-overview'},thumb,el('div',{},el('h1',{},displayTitle||c.title),
   source.is_owner?el('p',{},c.artist+' · 车主 '+c.owner_name):el('div',{class:'host-byline'},el('span',{},c.artist+' · 车主'),ownerHomeLink(source,c.owner_name,true)),
   el('strong',{},c.set_count+' 套 · '+cash(c.total_cents)+' / 套'),
   el('small',{},c.set_count===0?'已取消，历史记录仍可查看。':formatTime(c.cutoff)+' 截车'))),
  related,tabs));
 if(hasClaimAction)protectDraft(()=>selection.size?'claim':null);
 boardWatch=watchBoard(c,claimBox,guardFn=>detail(id,byMember,current,task,guardFn,displayTitle));
}

// Render a fresh server snapshot inside the claim-result dialog.
function claimBoard(c){
 const states={open:'拼车中',formed:'已成车',locked:'已锁车',cancelled:'已取消',partial_cancelled:'部分取消'};
 const active=(c.claims||[]).filter(x=>x.status==='ACTIVE');
 const cells=s=>c.members.map(m=>{const occupant=active.find(x=>x.set_no===s.no&&x.member_ids.includes(m.name));return el('td',{class:occupant?'claim-occupied':''},boardClaimName(occupant)||seatVacancy(s));});
 return el('div',{class:'claim-board'},el('h3',{},'当前排表'),el('div',{class:'scroll-table'},el('table',{class:'seat-table'},el('thead',{},el('tr',{},el('th',{},'套数'),...c.members.map(m=>el('th',{},m.name)))),el('tbody',{},c.sets.map(s=>el('tr',{},el('th',{},'第'+s.no+'套 · '+setLabel(s)),...cells(s)))))));
}
function claimForm(c,byMember=false,selection=new Map()){
 if(c.set_count===0)return el('div',{class:'status'},'此车次已取消，不能上车。');
 if(Date.parse(c.cutoff)<=(Date.parse(c.server_now)||Date.now()))return el('div',{class:'status'},'此车次已截车，可查看排表，不能上车。');
 if(!c.sets.some(s=>s.state==='open'||s.state==='locked'&&s.accept_vacancies))return el('div',{class:'status'},'当前没有可上的车位。');
 const rows=[];
 const quantityLimit=Math.max(0,Math.min(100,Number(c.set_count)||0));
 const counts=()=>Object.fromEntries(rows.map(r=>[r.name,r.count]));
 const adjusted=[];
 const hadSelection=selection.size>0;
 const total=el('div',{class:'claim-total','aria-live':'polite'});
 const dialogBody=el('div',{class:'claim-dialog-body'});
 const renderDialog=(...items)=>dialogBody.replaceChildren(...items.flat(Infinity).filter(item=>item!=null));
 const dialog=el('dialog',{class:'claim-dialog','aria-labelledby':'claim-dialog-title'},dialogBody);
 let busy=false,uncertain=false,blocked=false;
 const update=()=>{let n=0,amount=0;selection.clear();for(const r of rows){if(r.count)selection.set(r.name,r.count);n+=r.count;amount+=r.count*r.price;r.value.textContent=String(r.count);r.minus.disabled=busy||blocked||r.count===0;r.plus.disabled=busy||blocked||r.count>=quantityLimit;}total.replaceChildren(el('span',{},'共 '+n+' 张'),el('strong',{},cash(amount)));confirm.disabled=busy||blocked||n===0;};
 for(const m of c.members){
  const requested=selection.get(m.name)||0,count=Math.min(requested,quantityLimit);
  if(requested!==count)adjusted.push(m.name+' '+requested+' → '+count+' 张');
  const r={name:m.name,price:m.price_cents,count,value:el('output',{class:'claim-quantity','aria-live':'polite','aria-label':m.name+'上车数量'},'0')};
  const change=delta=>{if(busy||blocked)return;r.count=Math.max(0,Math.min(quantityLimit,r.count+delta));update();};
  r.minus=el('button',{type:'button',class:'claim-step','aria-label':m.name+'减少数量',onClick:()=>change(-1)},'−');
  r.plus=el('button',{type:'button',class:'claim-step','aria-label':m.name+'增加数量',onClick:()=>change(1)},'＋');
  r.row=el('div',{class:'claim-member-row'},el('div',{class:'claim-member-info'},el('strong',{},m.name),el('small',{},cash(m.price_cents))),el('div',{class:'claim-stepper'},r.minus,r.value,r.plus));
  rows.push(r);
 }
 const close=()=>{dialog.close();confirm.focus();};
 dialog.addEventListener('cancel',event=>{if(busy||uncertain)event.preventDefault();});
 const heading=(title,desc)=>[el('h2',{id:'claim-dialog-title'},title),desc?el('p',{class:'claim-dialog-desc'},desc):null];
 const loadBoard=async()=>{try{return claimBoard(await b2Rpc('detail',{id:c.id}));}catch{return el('p',{class:'claim-dialog-desc'},'当前排表读取失败，请返回车次刷新后重试。');}};
 const resultRows=results=>el('div',{class:'claim-result-list'},...results.map(item=>{const reject=item.kind==='REJECTED';return el('div',{class:'claim-plan-row'},el('div',{},el('strong',{},(item.split?'跨套补位 ':'组合 ')+item.member_ids.join('、')),el('small',{},item.victim?'第'+item.set_no+'套'+(Number.isInteger(item.vacant_before)?' · 挤位前 '+item.vacant_before+' 个空位':'')+' · 将影响 '+item.victim.user_name+'（'+item.victim.member_ids.join('、')+'）'+(item.victim.move_to_set?'，整组移至第'+item.victim.move_to_set+'套':item.victim.move_to_set===null?'，无可整组顺延的空位，将取消该组合':''):reject?'整组未能凑齐可用车位':'第'+item.set_no+'套')),el('span',{class:'claim-result-tag '+(reject?'failed':'ok')},reject?'未排入':item.auto_locked?'上车即锁车':item.kind==='SQUEEZE'?'可挤位':'可上车'));}));
 const showFailure=async(message)=>{renderDialog(...heading('暂时无法上车',message),await loadBoard(),button('返回调整',close,'primary'));};
 const requestPreview=async(q)=>{const commandId=crypto.randomUUID();const plan=await b2Rpc('claims.preview',{carId:c.id,quantities:q,commandId});return {q,commandId,plan};};
 const showReview=async(q,changed=false)=>{
  renderDialog(...heading('正在确认排位','正在读取最新排表…'));
  let current;
  try{current=await requestPreview(q);}catch(e){await showFailure(String(e.message).includes('CAR_CLOSED')?'车次已截车，无法上车。':'排位查询未成功，请查看当前排表后重试。');return;}
  const plan=current.plan,results=plan.results||[],failed=results.filter(x=>x.kind==='REJECTED'),accepted=Number(plan.accepted_count)||0;
  const summary=accepted?failed.length?'部分组合可以排入。确认后仅提交成功的组合。':results.some(x=>x.split)?'整组无法在同一套排入，已将全部所选车位分配至不同套，请核对后确认。':'以下组合可以排入，请确认上车。':'当前组合无法凑齐全部车位（包括跨套空位），请查看排表并调整组合。';
  const board=(failed.length||!accepted||changed)?await loadBoard():null;
  const errorBox=el('p',{class:'claim-submit-error',role:'alert'});
  let submit;
  const send=async()=>{
   if(busy)return;
   busy=true;submit.disabled=true;errorBox.textContent='';
   try{
    const response=await b2Rpc('claims.confirm',{carId:c.id,quantities:current.q,commandId:current.commandId,revision:current.plan.revision,digest:current.plan.digest});
    if(!Array.isArray(response?.results))throw Error('未收到确认结果');
    uncertain=false;
    for(const r of rows)r.count=0;
    update();
    const actual=response.results,actualCount=actual.filter(x=>x.kind!=='REJECTED').reduce((sum,x)=>sum+x.member_ids.length,0);
    const changedResult=actual.length!==results.length||actualCount!==accepted||actual.some((x,i)=>x.kind!==results[i]?.kind||x.set_no!==results[i]?.set_no||JSON.stringify(x.member_ids)!==JSON.stringify(results[i]?.member_ids)||Boolean(x.auto_locked)!==Boolean(results[i]?.auto_locked));
    if(changedResult){
     // A committed response is authoritative; never resubmit it automatically.
     renderDialog(...heading('上车已处理','实际成功 '+actualCount+' 张，请查看最终排表。'),resultRows(actual),await loadBoard(),button('完成',async()=>{close();try{await detail(c.id,byMember);}catch{tell('上车已处理，排表暂未刷新，请手动刷新查看。');}},'primary'));
    }else{
     // The RPC completed; a later detail refresh failure must not offer another claim.
     close();
     try{await detail(c.id,byMember);tell('上车成功，共 '+actualCount+' 张，排表已刷新。'+(response.billing?.issued?'已自动生成 '+response.billing.issued+' 笔卡款账单。':''));}
     catch{tell('上车成功，共 '+actualCount+' 张。排表暂未刷新，请点击刷新查看。');}
    }
   }catch(e){
    const message=String(e.message||e);
    if(!uncertain&&message.includes('STALE_PREVIEW')){await showReview(q,true);}
    else if(!uncertain&&(message.includes('NO_VALID_GROUP')||message.includes('CAR_CLOSED'))){await showFailure(message.includes('CAR_CLOSED')?'车次已截车，无法上车。':'排位已变化，本次没有可上车的组合。');}
    else{
     uncertain=true;
     submit=button('核对本次上车',send,'primary');
     renderDialog(...heading('上车结果待核对','尚未收到云端确认。核对将使用原请求与原组合，不会重复上车。请勿重新选择相同车位。'),resultRows(results),
      el('div',{class:'claim-dialog-actions'},button('返回核对排表',async()=>{
       // Explicitly abandon the unconfirmed request, never preserve it as a new selection.
       uncertain=false;for(const r of rows)r.count=0;update();close();
       try{await detail(c.id,byMember);tell('本次结果仍待核对，请先查看排表中的本人车位，不要重复上车。');}
       catch{blocked=true;update();tell('本次结果仍待核对，排表暂未刷新，请先刷新查看。');}
      },'quiet'),submit));
    }
   }finally{busy=false;update();}
  };
  submit=button(failed.length?'确认可上车的组合':'确认上车',send,'primary');
  renderDialog(...heading(accepted?failed.length?'部分组合可上车':'确认上车组合':'上车失败',changed?'排表已变化，请重新检查并确认。':summary),changed?el('p',{class:'claim-dialog-desc'},summary):null,resultRows(results),results.some(x=>x.auto_locked)?el('div',{class:'status'},'含已锁车的开放空位：补位成功即锁定并自动生成卡款账单，请确认后提交。'):null,board,accepted?el('div',{class:'claim-total'},el('span',{},'本次可上车 '+accepted+' 张'),el('strong',{},cash(plan.price_cents))):null,errorBox,accepted?el('div',{class:'claim-dialog-actions'},button('返回修改',close,'quiet'),submit):button('返回调整',close,'primary'));
 };
 const confirm=button('预览上车',async()=>{if(blocked||!Object.values(counts()).some(n=>n>0))return;busy=true;update();dialog.showModal();try{await showReview(counts());}finally{busy=false;update();}},'primary claim-confirm');
 update();
 return el('div',{class:'share-area claim-section'},el('h2',{},'选择车位'),
  hadSelection?el('p',{class:'status',role:'status'},adjusted.length?'套数减少，已调整 '+adjusted.join('、')+'。请重新核对数量和排位。':'已保留选择，预览上车时会重新核对排位。'):null,
  el('p',{class:'claim-limit'},'当前 '+quantityLimit+' 套，每位成员最多选择 '+quantityLimit+' 张。'),...rows.map(r=>r.row),total,confirm,dialog);
}
