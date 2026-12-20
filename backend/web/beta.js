'use strict';
const el=document.querySelector('#app'),notice=document.querySelector('#notice'),logout=document.querySelector('#logout');
const cfg=window.CARDLINK_CONFIG||{};
let app,auth,db,me,groups=[],view='groups',busy=false,timeout,challenge='',challengePhone='';
let invitation=location.hash.startsWith('#invite=')?location.hash.slice(8):new URLSearchParams(location.search).get('invite');
const stages={open:'拼车中',locked:'已锁车',purchased:'已采购',cancelled:'已取消'};
const payStates={unpaid:'待付款',pending:'待审核',approved:'已审核',rejected:'被驳回',paid:'已付款',sent:'已发货',received:'已收货'};
function e(t,attrs={},...kids){const n=document.createElement(t);for(const[k,v]of Object.entries(attrs)){if(k==='class')n.className=v;else if(k==='on')Object.entries(v).forEach(([ev,fn])=>n.addEventListener(ev,fn));else if(v!==false&&v!=null)n.setAttribute(k,v===true?'':String(v));} kids.flat(Infinity).forEach(k=>{if(k!=null)n.append(k instanceof Node?k:document.createTextNode(String(k)));});return n;}
const btn=(s,fn,cls='',disabled=false)=>e('button',{type:'button',class:cls,disabled,on:{click:()=>run(fn)}},s);
const input=(p={})=>e('input',p),p=(s,cls='muted')=>e('p',{class:cls},s);
const panel=(...c)=>e('section',{class:'panel'},c);
const row=(...c)=>e('div',{class:'row'},c);
const tag=s=>e('span',{class:'tag'},s);
const field=(label,n)=>e('div',{},e('label',{},label),n);
const money=n=>'¥'+Number(n||0).toFixed(2);
const date=()=>new Date().toISOString().slice(0,10);
function flash(s){notice.textContent=s;notice.style.display='block';clearTimeout(timeout);timeout=setTimeout(()=>notice.style.display='none',4500);}
function mount(...c){el.replaceChildren(...c);}
async function run(fn){if(busy)return;busy=true;try{await fn();}catch(err){flash(err?.message||'操作失败，请刷新后重试');}finally{busy=false;}}
async function rpc(action,params={}){const res=await db.rpc('cl_beta',{p_action:action,p:params});if(res.error)throw Error(res.error.message||'云端操作失败');return res.data;}
async function post(body){const r=await fetch(cfg.authEndpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',referrerPolicy:'no-referrer'});const d=await r.json();if(!r.ok)throw Error(d.error||'登录失败');return d;}
function login(mode='email'){
 logout.hidden=true;
 const methodTabs=row(btn('邮箱验证码',()=>login('email'),mode==='email'?'primary':''),btn('账号密码',()=>login('password'),mode==='password'?'primary':''),cfg.smsEnabled&&cfg.authEndpoint?btn('手机验证码',phoneLogin):null);
 const heading=e('div',{class:'login-heading'},e('div',{class:'eyebrow'},'CardLink 封闭内测'),e('h1',{},'欢迎来到 CardLink'),p(invitation?'验证账号后，即可申请加入朋友邀请的车次。':'验证账号后，即可管理你参与的所有车次。'));
 if(mode==='password'){
  const username=input({placeholder:'请输入内测用户名',autocomplete:'username',maxlength:48}),password=input({type:'password',placeholder:'请输入密码',autocomplete:'current-password'});
  mount(e('section',{class:'panel login'},heading,methodTabs,field('账号',username),field('密码',password),btn('登录',async()=>{if(!username.value.trim()||!password.value)throw Error('请填写账号和密码');const {error}=await auth.signInWithPassword({username:username.value.trim(),password:password.value});password.value='';if(error)throw Error('账号或密码不正确，请核对后重试');await start();},'primary'),p('账号密码适用于管理员发放的内测账号；新用户请选择邮箱验证码。')));return;
 }
 const email=input({type:'email',placeholder:'name@example.com',autocomplete:'email',maxlength:150}),otp=input({type:'text',placeholder:'6 位验证码',autocomplete:'one-time-code',maxlength:6,inputmode:'numeric'}),consent=input({type:'checkbox'});
 let verifyOtp=null,emailForCode='',deadline=0;
 const send=btn('获取验证码',async()=>{if(!consent.checked)throw Error('请先确认邮箱验证说明');const address=email.value.trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))throw Error('请输入有效邮箱');if(Date.now()<deadline)throw Error('请稍后再获取验证码');const {data,error}=await auth.signInWithOtp({email:address,options:{shouldCreateUser:true}});if(error||typeof data?.verifyOtp!=='function')throw Error('验证码未能发送，请检查邮箱或稍后重试');verifyOtp=data.verifyOtp;emailForCode=address;deadline=Date.now()+60000;send.disabled=true;send.textContent='已发送';setTimeout(()=>{send.disabled=false;send.textContent='获取验证码';},60000);flash('验证码已提交发送，请检查收件箱和垃圾邮件。');});
 mount(e('section',{class:'panel login'},heading,methodTabs,field('邮箱',email),field('验证码',row(otp,send)),e('label',{},consent,' 同意使用邮箱进行登录验证（腾讯云 CloudBase），邮箱不会公开给其他车员。'),btn('登录 / 注册',async()=>{if(!consent.checked||!verifyOtp||email.value.trim().toLowerCase()!==emailForCode)throw Error('请先为当前邮箱获取验证码');if(!/^\d{6}$/.test(otp.value.trim()))throw Error('请输入6位验证码');const {error}=await verifyOtp({token:otp.value.trim()});if(error)throw Error('验证码不正确或已过期');verifyOtp=null;await start();},'primary'),p('首次登录会创建独立账号，管理员开通内测资格后即可使用。')));
}
function phoneLogin(){logout.hidden=true;const phone=input({type:'tel',placeholder:'请输入手机号',autocomplete:'tel',maxlength:11,inputmode:'numeric'});const otp=input({type:'text',placeholder:'6 位验证码',autocomplete:'one-time-code',maxlength:6,inputmode:'numeric'});const consent=input({type:'checkbox'});const send=btn('获取验证码',async()=>{if(!consent.checked)throw Error('请先确认手机号验证说明');const parsed=phone.value.trim();const data=await post({action:'send',phone:parsed});challenge=data.challenge;challengePhone=parsed;flash('验证码已提交发送，请查看短信');send.disabled=true;setTimeout(()=>send.disabled=false,60000);});mount(e('section',{class:'panel login'},e('div',{class:'eyebrow'},'手机验证码登录'),e('h1',{},'欢迎来到 CardLink'),p(invitation?'登录后将进入邀请的车次。':'登录后查看你参与和管理的所有车次。'),e('div',{class:'alert'},'封闭内测使用中国大陆手机号，仅开放受邀账号。'),field('手机号',phone),field('验证码',row(otp,send)),e('label',{},consent,' 同意使用手机号进行账号验证（阿里云号码认证服务）；不会向其他车员公开手机号。'),btn('登录 / 注册',async()=>{if(!consent.checked||!challenge||phone.value.trim()!==challengePhone)throw Error('请先为当前手机号获取验证码');const data=await post({action:'verify',phone:challengePhone,code:otp.value.trim(),challenge});const {error}=await auth.signInWithCustomTicket(async()=>data.ticket);if(error)throw Error('登录凭证交换失败');challenge='';challengePhone='';await start();},'primary'),btn('返回其他登录方式',()=>login(),'')));}
async function start(){const res=await auth.getSession();if(res.error)throw Error('无法读取登录状态');if(!res.data?.session){login();return;}logout.hidden=false;try{me=await rpc('me');}catch(err){const uid=res.data.session.user?.id||res.data.session.user?.uid||'';const admittedError=String(err.message).includes('内测资格');mount(panel(eHeading(admittedError?'等待内测开通':'暂时无法连接云端'),p(admittedError?'账号已登录，请把下面的账号编号发给项目管理员开通内测资格。':'登录成功，但数据服务暂未返回正常结果。请稍后重试。'),uid?field('我的账号编号',input({value:uid,readonly:true})):null,uid?btn('复制账号编号',async()=>{await navigator.clipboard.writeText(uid);flash('账号编号已复制');}):null,p(err.message),btn('重新检查',start,'primary')));return;}if(!me.nickname){const nick=input({maxlength:32,placeholder:'输入你在拼车群的昵称'});mount(panel(eHeading('设置昵称'),field('公开昵称',nick),btn('保存并进入',async()=>{await rpc('profile',{nickname:nick.value});await start();},'primary')));return;}if(invitation){const id=(await rpc('join',{invitation})).id;invitation='';history.replaceState(null,'',location.pathname);await detail(id);return;}await dashboard();}
const eHeading=s=>e('h1',{},s);
function navigation(){return e('nav',{class:'nav'},[['overview','总览'],['groups','车次'],['orders','我的订单'],['bills','我的包裹'],['receipts','付款审核'],['events','消息']].map(([key,label])=>btn(label,async()=>{view=key;await dashboard();},view===key?'active':'')));}
async function dashboard(){
 const head=e('div',{class:'topline'},e('div',{},eHeading('你好，'+me.nickname),p('同一账号可参与多个车主的车次。')),row(btn('开新车',create,'primary'),btn('刷新',dashboard)));
 if(view==='overview')await overviewView(head);
 if(view==='groups'){groups=await rpc('list');mount(head,navigation(),panel(e('h2',{},'我的车次'),groups.length?e('div',{class:'grid'},groups.map(g=>e('article',{class:'tile'},row(tag(g.is_owner?'我开的车':'车员'),tag(stages[g.stage]||g.stage)),e('h3',{},g.title),p(g.artist+' · '+g.owner_name),e('div',{class:'bar'},e('i',{style:'width:'+Math.min(100,g.claimed/(g.sets*g.members)*100)+'%'})),p(g.claimed+' / '+g.sets*g.members+' 张已认领'),btn('查看车次',()=>detail(g.id),'primary')))):e('div',{class:'empty'},'暂无车次，开车或通过朋友的邀请链接加入。')));}
 if(view==='orders')await orderView(head);
 if(view==='bills')await billView(head);
 if(view==='receipts')await receiptView(head);
 if(view==='events'){const items=await rpc('events');mount(head,navigation(),panel(e('h2',{},'消息'),items.length?items.map(x=>e('div',{class:'tile'},e('h3',{},x.title),p(x.message),p(new Date(x.created_at).toLocaleString()))):p('暂无消息')));}
}
function formatDue(value){if(!value)return null;const d=new Date(value+'T23:59:59');if(Number.isNaN(d.getTime()))return null;const days=Math.ceil((d.getTime()-Date.now())/86400000);return {date:value,days};}
function overviewMetric(label,value,detail,action){return e('article',{class:'metric'},e('div',{class:'metric-label'},label),e('strong',{},String(value)),detail?p(detail):null,action?btn(action.label,action.fn):null);}
async function overviewView(head){
 const [gs,orders,bills,receipts]=await Promise.all([rpc('list'),rpc('orders'),rpc('bills'),rpc('receipts')]);
 const pendingCards=receipts.filter(x=>x.status==='pending').length;
 const dueSoon=orders.filter(x=>{const d=formatDue(x.due);return d&&d.days>=0&&d.days<=3&&!x.paid;}).length;
 const awaitingPostage=bills.filter(x=>x.status==='unpaid'&&x.payment_state!=='pending'&&!x.is_owner).length;
 const toShip=bills.filter(x=>x.status==='paid'&&x.is_owner).length;
 const total=orders.reduce((sum,x)=>sum+Number(x.amount||0),0);
 const owners=new Map();
 function ownerRow(uid,name){if(!owners.has(uid))owners.set(uid,{uid,name,groups:0,orders:0,amount:0,pending:0,bills:0});return owners.get(uid);}
 gs.forEach(x=>{const row=ownerRow(x.owner_uid,x.owner_name);row.groups++;});
 orders.forEach(x=>{const row=ownerRow(x.owner_uid,x.owner_name);row.orders++;row.amount+=Number(x.amount||0);if(x.payment_state==='pending')row.pending++;});
 bills.forEach(x=>{const row=ownerRow(x.owner_uid,x.owner_name);row.bills++;});
 const rows=[...owners.values()].sort((a,b)=>b.orders-a.orders||b.groups-a.groups);
 const metricPanel=panel(e('div',{class:'topline'},e('div',{},e('h2',{},'跨车总览'),p('汇总当前账号可见的车次、订单和包裹。数据来自云端实时读取。')),btn('刷新总览',()=>overviewView(head))),e('div',{class:'metrics'},
  overviewMetric('参与车次',gs.length,'包含我开的车和加入的车',{label:'查看车次',fn:()=>{view='groups';dashboard();}}),
  overviewMetric('我的订单',orders.length,money(total)+' 卡款',{label:'查看订单',fn:()=>{view='orders';dashboard();}}),
  overviewMetric('待处理付款',pendingCards,'仍在审核流程中的凭证',{label:'打开付款审核',fn:()=>{view='receipts';dashboard();}}),
  overviewMetric('待补邮',awaitingPostage,'已到货且尚未提交补邮',{label:'打开包裹',fn:()=>{view='bills';dashboard();}}),
  overviewMetric('待发货',toShip,'车主已审核补邮',{label:'打开包裹',fn:()=>{view='bills';dashboard();}}),
  overviewMetric('三天内到期',dueSoon,'未完成卡款订单')));
 const ownerPanel=panel(e('h2',{},'按车主分组'),rows.length?e('div',{class:'grid'},rows.map(x=>e('article',{class:'tile'},e('h3',{},x.name),p(x.groups+' 个车次 · '+x.orders+' 个我的订单'),p('卡款 '+money(x.amount)+' · 待审核 '+x.pending+' 笔 · 包裹 '+x.bills+' 个')))):e('div',{class:'empty'},'暂无跨车数据。'));
 const dueItems=orders.map(x=>({...x,d:formatDue(x.due)})).filter(x=>x.d&&!x.paid&&x.d.days>=0&&x.d.days<=7).sort((a,b)=>a.d.days-b.d.days);
 const duePanel=panel(e('h2',{},'临近囤货截止'),dueItems.length?dueItems.map(x=>e('div',{class:'tile'},e('strong',{},x.title),p(x.owner_name+' · 第 '+x.set_no+' 套 · '+(x.d.days===0?'今天截止':x.d.days+' 天后截止')),tag(x.payment_state==='pending'?'付款待审核':'待付款'))):p('未来7天没有未完成囤货订单'));
 mount(head,navigation(),metricPanel,ownerPanel,duePanel);
}
function create(){const title=input({placeholder:'如：WM 线上签售特典',maxlength:60}),artist=input({placeholder:'团体名称',maxlength:80}),sets=input({type:'number',min:1,max:30,value:1}),storage=input({type:'number',min:1,max:180,value:30}),minCold=input({type:'number',min:0,max:15,value:0}),squeeze=input({type:'checkbox',checked:true});const list=e('div',{});function member(){const name=input({placeholder:'昵称',maxlength:24}),type=e('select',{},['热位','温位','冷位'].map(x=>e('option',{},x))),price=input({type:'number',min:0,max:99999,step:'0.01',placeholder:'0.00'}),protect=input({type:'checkbox'});const r=e('div',{class:'member'},field('成员',name),field('热度',type),field('单价',price),e('label',{},protect,' 自留'),btn('移除',()=>r.remove()));r.getData=()=>({name:name.value.trim(),type:type.value,price:Number(price.value||0),protect:protect.checked});list.append(r);}member();member();mount(btn('返回车次',dashboard),panel(eHeading('开新车'),field('车次名称',title),field('团体',artist),row(field('计划套数',sets),field('囤货天数',storage),field('热位最低带冷数',minCold)),e('label',{},squeeze,' 启用多带可挤'),e('h2',{},'成员与位价'),list,btn('添加成员',member),e('div',{class:'divider'}),btn('创建拼车',async()=>{const r=await rpc('create',{title:title.value,artist:artist.value,sets:Number(sets.value),storage_days:Number(storage.value),min_cold:Number(minCold.value),squeeze:squeeze.checked,members:[...list.children].map(x=>x.getData())});await detail(r.id);},'primary')));}
function claimsAt(g,sn,i){return g.claims.find(x=>x.set_no===sn&&(x.main_index===i||x.bring.includes(i)));}
function extensionText(x){
 const requested=Number(x.extension_requested_days||0), approved=Number(x.extension_days||0);
 if(x.extension_status==='pending')return '延期申请 '+requested+' 天待审核';
 if(x.extension_status==='rejected')return '上次延期未通过';
 if(approved>0)return '已延期 '+approved+' 天';
 return '';
}
function requestExtensionForm(x){
 const days=input({type:'number',min:1,max:30,value:7}),reason=input({maxlength:200,placeholder:'例如：等待其他批次合单'});
 mount(btn('返回订单',()=>{view='orders';dashboard();}),panel(eHeading('申请囤货延期'),p(x.title+' · 第 '+x.set_no+' 套'),e('div',{class:'alert'},'延期申请提交后由车主审核。每次可申请1至30天，请使用模拟说明。'),field('申请天数',days),field('申请原因',reason),btn('提交申请',async()=>{await rpc('request_extension',{id:x.group_id,claim_id:x.id,days:Number(days.value),reason:reason.value.trim()});view='orders';await dashboard();},'primary')));
}
async function detail(id){
 const g=await rpc('detail',{id});
 const back=btn('返回车次',dashboard);
 const share=g.is_owner?btn('复制邀请链接',async()=>{const url=location.origin+location.pathname+'#invite='+g.invitation;try{await navigator.clipboard.writeText(url);flash('已复制邀请链接');}catch{mount(panel(eHeading('邀请车员'),input({value:url,readonly:true}),p('请长按复制链接'),btn('返回',()=>detail(id))));}},'primary'):null;
 const sets=Array.from({length:g.sets},(_,j)=>j+1);
 const extensionControls=(c,sn)=>{
  if(!c||c.set_no!==sn)return null;
  if(c.extension_status==='pending'){
   if(g.is_owner)return row(btn('同意延期 '+Number(c.extension_requested_days||0)+'天',async()=>{await rpc('review_extension',{id:g.id,claim_id:c.id,approve:true});await detail(g.id);},'primary'),btn('驳回延期',async()=>{const reason=prompt('请输入驳回原因');if(reason?.trim()){await rpc('review_extension',{id:g.id,claim_id:c.id,approve:false,reason:reason.trim()});await detail(g.id);}},'danger'));
   return c.is_mine?tag('延期审核中'):null;
  }
  if(!g.is_owner&&c.is_mine&&!c.has_bill&&g.arrivals.some(a=>a.set_no===sn))return btn(c.extension_status==='rejected'?'重新申请延期':'申请延期',()=>requestExtensionForm({id:c.id,group_id:g.id,title:g.title,set_no:sn}));
  return c.extension_status==='approved'&&c.extension_days?tag('已延期 '+c.extension_days+'天'):null;
 };
 const slotBlocks=sets.map(sn=>{
  const arrival=g.arrivals.find(x=>x.set_no===sn);
  return panel(e('h2',{},'第 '+sn+' 套'),e('div',{class:'slots'},g.members.map((m,i)=>{const c=claimsAt(g,sn,i);const main=c&&c.main_index===i?c:null;const actions=[];
   if(g.stage==='open'&&(!c||(!c.is_mine&&g.squeeze&&m.type==='热位'&&(!c.is_owner||c.allow_squeeze)&&!m.protect)))actions.push(btn(c?'尝试挤位':'认领',()=>claimForm(g,sn,i),c?'':'primary'));
   if(c?.is_mine&&c.main_index===i&&g.stage==='open')actions.push(btn('退位',async()=>{if(confirm('确认退位？未付款且未提交审核的订单方可退位。')){await rpc('release',{id,claim_id:c.id});await detail(id);}},'danger'));
   if(g.is_owner&&c?.is_owner&&c.main_index===i&&m.type==='热位'&&!m.protect&&g.stage==='open'&&g.squeeze)actions.push(btn(c.allow_squeeze?'设为不可挤':'设为可挤',async()=>{await rpc('squeeze_policy',{id:g.id,claim_id:c.id,allow_squeeze:!c.allow_squeeze});await detail(g.id);}));
   const ext=main?extensionControls(main,sn):null;if(ext)actions.push(ext);
   return e('div',{class:'slot '+(c?(c.is_mine?'mine':'busy'):'')},e('strong',{},m.name),p(m.type+' · '+money(m.price)),p(c?c.nickname:(m.protect?'车主自留':'空位')),main?.extension_status==='approved'&&main.extension_days?tag('已延期 '+main.extension_days+'天'):null,...actions);
  })),arrival?p('囤货截止 '+arrival.storage_until):null);
 });
 mount(row(back,btn('刷新车次',()=>detail(id)),share),panel(e('div',{class:'topline'},eHeading(g.title),tag(stages[g.stage])),p(g.artist+' · '+g.owner_name+' · '+g.storage_days+' 天囤货期'),p('车规：'+(g.squeeze?'多带可挤（严格更多冷位）':'不可挤位')+' · 热位最低带 '+g.min_cold+' 张冷位')), ...slotBlocks,
  g.is_owner?panel(e('h2',{},'车主管理'),row(g.stage==='open'?btn('车主扫尾',async()=>{if(confirm('确认扫尾剩余全部空位？默认不可挤。')){await rpc('fill',{id,allow_squeeze:false});await detail(id);}}):null,g.stage==='open'?btn('锁车',async()=>{await rpc('lock',{id});await detail(id);},'primary'):null,['locked','purchased'].includes(g.stage)?btn('登记采购凭证',()=>procurementForm(g),'primary'):null,btn('收款码设置',()=>codesForm(g)))):null,
  panel(e('h2',{},'采购凭证'),g.procurement.length?g.procurement.map(x=>e('div',{class:'tile'},e('strong',{},x.channel+' · '+x.ordered_at),p('套次 '+x.set_nos.join('、')),btn('查看采购记录',async()=>{const s=await rpc('source',{id:g.id,proof_id:x.id});showImage('采购记录（来源留档，不代表平台鉴真）',s.image,()=>detail(id));}))):p('暂无可查看的采购记录')));
}
function claimForm(g,sn,i){const m=g.members[i],original=claimsAt(g,sn,i),choices=[];const allow=input({type:'checkbox'});const fields=g.members.map((x,j)=>{const c=claimsAt(g,sn,j);if(j===i||x.type!=='冷位'||x.protect||(c&&c.id!==original?.id))return null;const cb=input({type:'checkbox',value:j});choices.push(cb);return e('label',{},cb,' '+x.name+' · '+money(x.price));}).filter(Boolean);mount(btn('返回',()=>detail(g.id)),panel(eHeading('认领 '+m.name),p('第 '+sn+' 套 · '+money(m.price)),original?e('div',{class:'alert'},'原认领带 '+original.bring.length+' 张冷位，必须带更多才可挤位；系统在服务器端确认。'):null,e('h2',{},'带位'),fields.length?fields:p('无可带冷位'),g.is_owner&&m.type==='热位'&&g.squeeze&&!m.protect?e('label',{},allow,' 允许我的位置被挤'):null,btn('确认认领',async()=>{await rpc('claim',{id:g.id,set_no:sn,main_index:i,bring:choices.filter(x=>x.checked).map(x=>Number(x.value)),allow_squeeze:allow.checked});await detail(g.id);},'primary')));}
async function imageFile(f){if(!f||!/^image\/(jpeg|png|webp)$/.test(f.type)||f.size>20*1024*1024)throw Error('请上传20MB以内的 PNG、JPG 或 WebP');const img=await createImageBitmap(f);try{const scale=Math.min(1,1400/Math.max(img.width,img.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);for(let q=.78;q>=.26;q-=.13){const data=canvas.toDataURL('image/jpeg',q);if(data.length<=550000)return data;}throw Error('图片过大，请裁剪后重试');}finally{img.close();}}
function showImage(title,data,back){mount(btn('返回',back),panel(eHeading(title),/^data:image\/(png|jpeg|webp);base64,/.test(data||'')?e('img',{class:'proof',src:data,alt:'脱敏凭证'}):p('未上传图片（模拟凭证）')));}
function procurementForm(g){const channel=input({placeholder:'采购渠道'}),ref=input({placeholder:'脱敏订单编号'}),day=input({type:'date',value:date()}),file=input({type:'file',accept:'image/jpeg,image/png,image/webp'}),checks=Array.from({length:g.sets},(_,i)=>input({type:'checkbox',value:i+1}));mount(btn('返回',()=>detail(g.id)),panel(eHeading('登记采购记录'),p('仅上传已脱敏的测试图片，不代表真实性认证。'),field('采购渠道',channel),field('下单日期',day),field('订单参考号',ref),field('采购截图',file),checks.map((c,i)=>e('label',{},c,' 第 '+(i+1)+' 套')),btn('保存采购凭证',async()=>{const image=await imageFile(file.files[0]);await rpc('purchase',{id:g.id,sets:checks.filter(x=>x.checked).map(x=>Number(x.value)),channel:channel.value,reference:ref.value,ordered_at:day.value,image});await detail(g.id);},'primary')));}
function arrivalForm(g,sn){const day=input({type:'date',value:date()});mount(btn('返回',()=>detail(g.id)),panel(eHeading('登记第 '+sn+' 套到货'),field('到货日期',day),btn('确认到货',async()=>{await rpc('arrive',{id:g.id,set_no:sn,date:day.value});await detail(g.id);},'primary')));}
function codesForm(g){const method=e('select',{},e('option',{value:'wechat'},'微信'),e('option',{value:'alipay'},'支付宝')),file=input({type:'file',accept:'image/jpeg,image/png,image/webp'});mount(btn('返回',()=>detail(g.id)),panel(eHeading('测试收款码'),p('请勿上传真实个人收款码或进行实际收款。'),field('方式',method),field('模拟图片',file),btn('保存',async()=>{await rpc('set_code',{method:method.value,image:await imageFile(file.files[0])});await detail(g.id);},'primary')));}
async function orderView(head){
 const items=await rpc('orders');
 const owners=[...new Set(items.map(x=>x.owner_uid))];
 const orderCard=(x,checkbox)=>{
  const names=[x.main_index,...(x.bring||[])].map(i=>x.members[i]?.name||'').filter(Boolean).join('、');
  const extension=extensionText(x), actions=[];
  if(!x.paid&&x.payment_state!=='pending')actions.push(btn('提交卡款凭证',()=>paymentForm('card',[x.id],x.owner_uid,x.amount)));
  if(x.due&&!x.bill_id){
   if(x.extension_status==='pending')actions.push(tag('延期审核中'));
   else actions.push(btn(x.extension_status==='rejected'?'重新申请延期':'申请延期',()=>requestExtensionForm({id:x.id,group_id:x.group_id,title:x.title,set_no:x.set_no})));
  }
  return e('article',{class:'tile'},
   e('h3',{},x.title),
   p('第 '+x.set_no+' 套 · '+names+' · '+money(x.amount)),
   row(tag(x.paid?'已付款':payStates[x.payment_state]||'待付款'),x.due?tag('囤货截止 '+x.due):null,extension?tag(extension):null),
   checkbox?e('label',{},checkbox,' 选择合单补邮'):null,
   actions.length?row(...actions):null
  );
 };
 mount(head,navigation(),owners.length?owners.map(owner=>{
  const records=items.filter(x=>x.owner_uid===owner), selected=[];
  const cards=records.map(x=>{
   const eligible=x.paid&&x.due&&!x.bill_id;
   const cb=eligible?input({type:'checkbox',value:x.id}):null;
   if(cb)selected.push(cb);
   return orderCard(x,cb);
  });
  return panel(e('h2',{},records[0].owner_name),...cards,selected.length?btn('合并所选订单补邮',()=>postageForm(owner,selected.filter(c=>c.checked).map(c=>c.value)),'primary'):null);
 }):panel(p('暂无订单')));
}
function postageForm(owner,ids){if(!ids.length)throw Error('请选择已付款且已到货的订单');const name=input({placeholder:'模拟姓名'}),phone=input({placeholder:'模拟联系电话'}),address=input({placeholder:'模拟收货地址'});mount(btn('返回',dashboard),panel(eHeading('合单补邮'),e('div',{class:'alert'},'只可合并同一车主的订单。邮费为内测示例，禁止填写真实地址。'),field('收件人',name),field('电话',phone),field('地址',address),btn('创建模拟包裹',async()=>{await rpc('create_bill',{ids,recipient:{name:name.value,phone:phone.value,address:address.value}});view='bills';await dashboard();},'primary')));}
async function paymentForm(kind,ids,owner,expected){const method=e('select',{},e('option',{value:'wechat'},'微信'),e('option',{value:'alipay'},'支付宝')),amount=input({type:'number',min:0,step:'.01',value:Number(expected).toFixed(2)}),file=input({type:'file',accept:'image/jpeg,image/png,image/webp'});const codes=await rpc('codes',{owner_uid:owner});const qr=e('div',{});function renderQr(){qr.replaceChildren(codes[method.value]?e('img',{class:'proof',src:codes[method.value],alt:'测试收款码'}):p('车主未配置测试收款码'));}method.addEventListener('change',renderQr);renderQr();mount(btn('返回',dashboard),panel(eHeading(kind==='card'?'提交卡款凭证':'提交补邮凭证'),e('div',{class:'alert'},'内测模拟审核，不实际支付。'),p('应付 '+money(expected)),field('测试付款方式',method),qr,field('模拟付款金额',amount),field('付款截图（可选；不传使用模拟凭证）',file),btn('提交待审核',async()=>{await rpc('submit_payment',{ids,kind,method:method.value,actual:Number(amount.value),proof:file.files[0]?await imageFile(file.files[0]):null,sample:true});await dashboard();},'primary')));}
async function copyReminder(x){const name=x.member_name||'车员';const text=x.status==='unpaid'?`你好，${name}，你的 CardLink 包裹已经可以补邮了。请在“我的包裹”中使用模拟信息提交补邮凭证，提交后我会尽快审核。`:`你好，${name}，你的 CardLink 包裹已登记发货，请留意物流信息。`;try{await navigator.clipboard.writeText(text);flash('催单话术已复制');}catch{flash(text);}}
async function billView(head){const items=await rpc('bills');mount(head,navigation(),panel(e('h2',{},'包裹记录'),items.length?items.map(x=>e('article',{class:'tile'},e('h3',{},x.is_owner?x.member_name+' 的包裹':x.owner_name+' 的包裹'),row(tag(payStates[x.status]),tag(x.qty+' 张'),tag(money(x.fee))),p(x.tracking?x.carrier+' · '+x.tracking:'暂未登记运单'),x.is_owner&&x.status==='unpaid'&&x.payment_state!=='pending'?btn('复制催补邮话术',()=>copyReminder(x)):null,!x.is_owner&&x.status==='unpaid'&&x.payment_state!=='pending'?btn('补邮凭证',()=>paymentForm('post',[x.id],x.owner_uid,x.fee),'primary'):null,x.is_owner&&x.status==='paid'?btn('登记发货',()=>dispatchForm(x),'primary'):null,!x.is_owner&&x.status==='sent'?btn('确认收货',async()=>{await rpc('receive',{id:x.id});await dashboard();}):null)):p('暂无包裹')));}
function dispatchForm(x){const tracking=input({placeholder:'快递单号'}),carrier=input({placeholder:'快递公司'}),ship=input({type:'date',value:date()});tracking.addEventListener('input',()=>{const t=tracking.value.toUpperCase().trim();const prefixes={SF:'顺丰速运',JD:'京东物流',YT:'圆通速递',JT:'极兔速递',DP:'德邦快递'};for(const prefix in prefixes)if(t.startsWith(prefix)){carrier.value=prefixes[prefix];break;}});mount(btn('返回',dashboard),panel(eHeading('登记发货'),p('运单号格式仅作推荐，送货公司请核对。'),field('运单号',tracking),field('快递公司',carrier),field('发货日期',ship),btn('确认登记',async()=>{await rpc('dispatch',{id:x.id,carrier:carrier.value,tracking:tracking.value,shipped_at:ship.value});await dashboard();},'primary')));}
async function receiptView(head){const items=await rpc('receipts');mount(head,navigation(),panel(e('h2',{},'付款凭证'),items.length?items.map(x=>e('article',{class:'tile'},e('h3',{},(x.is_owner?x.member_name:x.owner_name)+' · '+(x.kind==='card'?'卡款':'邮费')),row(tag(payStates[x.status]),tag('应付 '+money(x.expected)),tag('实付 '+money(x.actual))),btn('查看凭证',async()=>{const r=await rpc('receipt',{id:x.id});showImage('模拟付款记录',r.proof,dashboard);}),x.is_owner&&x.status==='pending'?row(btn('通过',async()=>{await rpc('review',{id:x.id,approve:true});await dashboard();},'primary'),btn('驳回',async()=>{const reason=prompt('请输入驳回原因');if(reason){await rpc('review',{id:x.id,approve:false,reason});await dashboard();}},'danger')):null,x.reason?p(x.reason):null)):p('暂无付款记录')));}
logout.addEventListener('click',()=>run(async()=>{await auth.signOut();me=null;groups=[];view='groups';challenge='';challengePhone='';login();}));
(async()=>{try{if(!cfg.enabled||!cfg.publishableKey){mount(e('section',{class:'panel login'},e('h1',{},'CardLink 内测准备中'),p('真实登录和云端车次尚未对外开放。已部署的体验版仍可独立使用。'),e('a',{href:'../'},'返回体验版')));return;}if(!window.cloudbase)throw Error('无法加载云端登录组件');app=cloudbase.init({env:cfg.env,region:cfg.region,...(cfg.publishableKey?{accessKey:cfg.publishableKey}:{})});auth=app.auth && typeof app.auth.signInWithOtp==='function'?app.auth:(typeof app.auth==='function'?app.auth():app.auth);db=app.rdb();await start();}catch(err){mount(panel(eHeading('暂时无法连接'),p(err.message),btn('重试',()=>location.reload())));}})();
