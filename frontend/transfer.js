'use strict';
// E1.6.6: fee allocation is versioned and checked again on approval.
const transferState={INVITED:'待接位',REVIEW:'待车主审核',APPROVED:'已通过',REJECTED:'已驳回',WITHDRAWN:'已撤回',EXPIRED:'已过期'};
const transferPayment={DUE:'待付款',SETTLED:'原车员已付款',FREE:'无需付款',UNBILLED:'未出账，锁车后付款'};
async function transferRpc(action,p={}){
 const read=['list','quote','invite.preview'].includes(action);
 const res=await db.rpc('cl_web_e165',{p_action:action,p:read?p:{...p,commandId:crypto.randomUUID()}});
 if(res.error)throw Error(res.error.message||'转位服务暂不可用，请重试');
 return res.data;
}
function transferEligible(o){
 return o.status==='ACTIVE'&&(o.state==='formed'||o.state==='partial_cancelled'||(o.locked_at&&o.state==='locked'))
  &&o.cards.some(c=>!cardBlocked(c));
}
function transferLink(token){
 const u=new URL(location.href);u.search='';u.hash='';u.searchParams.set('transfer',token);return u.href;
}
function cardBlocked(c){
 if(c.shipped_at||['SENT','DONE'].includes(c.stage))return '已发货，不可转位';
 if(c.parcel_id||['REQUESTED','PACKED'].includes(c.stage))return '请先从发货单移除';
 return '';
}
const feesOf=quote=>quote?.[0]?.extras||[];
const manualFees=quote=>feesOf(quote).some(f=>f.move==null);
const confirmedFees=x=>!manualFees(x.quote)||!!(x.offer&&x.source_ok&&x.target_ok);
function feeState(x,owner){
 if(x.state!=='REVIEW'||confirmedFees(x))return transferState[x.state]||'待核对';
 if(!x.offer)return owner?'待分配补款':'待车主分配';
 if(owner)return '待双方确认';
 return (x.is_source?x.source_ok:x.target_ok)?'待对方确认':'待我确认';
}
function transferQuote(quote,x={}){
 if(!Array.isArray(quote)||!quote.length)throw Error('费用明细缺失，请重新发起');
 const total=quote.reduce((sum,q)=>sum+Number(q.payable_cents),0);
 const fees=feesOf(quote),amounts=fees.map((f,i)=>f.move??x.offer?.[i]);
 const pending=amounts.some(v=>v==null);
 const past=['APPROVED','REJECTED','WITHDRAWN','EXPIRED'].includes(x.state);
 const finalized=x.state==='APPROVED';
 return el('div',{class:'transfer-quote'},
  past?el('p',{class:'ledger-note'},finalized?'以下为转位通过时的费用和到货记录。最新付款进度请查看账单。':'以下为申请时的记录，本次转位未生效。'):null,
  quote.map(q=>el('div',{class:'ledger-card'},el('strong',{},q.member),el('span',{},'卡价 '+cash(q.card_cents)),
   el('span',{},past&&q.payment==='DUE'?'当时未付款':transferPayment[q.payment]||'待核对'),el('small',{},q.payment==='UNBILLED'?'预计 '+cash(q.card_cents)+'，锁车后出账':'接位应付 '+cash(q.payable_cents)+(q.payment==='DUE'&&q.due_at?' · 截止 '+formatTime(q.due_at):'')),
   q.arrival?el('small',{class:!past&&Date.parse(q.arrival.due)<=Date.now()?'bill-overdue':''},'已到货 '+formatTime(q.arrival.at)+' · 囤货至 '+formatTime(q.arrival.due)):null)),
  el('strong',{},(past?'当时已出账卡款 ':'当前需承担的已出账卡款 ')+cash(total)),
  quote.some(q=>q.payment==='UNBILLED')?el('small',{},'未出账金额不包含在上述合计中。'):null,
  fees.length?el('div',{class:'transfer-fees'},fees.map((f,i)=>{
   const a=amounts[i],cost=x.costs?.[i];
   return el('div',{class:'transfer-fee'},el('strong',{},f.title),
    el('span',{},a==null?(past?'未分配':'待车主分配'):'接位人承担 '+cash(a)),
    f.lines?el('small',{},f.lines.map(l=>l.name+' '+cash(l.cents)).join('、')):null,
    cost?el('small',{},'原单 '+cash(cost.original)+' · 有效 '+cash(cost.active)+(a==null?'':' · 原车员保留 '+cash(cost.active-a))):null,
    el('small',{},'付款截止 '+formatTime(f.due)));
  }),pending&&past?null:pending?el('p',{class:'ledger-note'},'车主分配后，双方需再次确认金额，确认前不转位。'):
   el('strong',{},(past?'当时接位应付合计 ':'接位人应付合计 ')+cash(total+amounts.reduce((a,b)=>a+b,0)))):null);
}
async function allocateFees(x){
 const fields=[],fees=feesOf(x.quote);
 const summary=el('div',{class:'transfer-fees'},el('strong',{},x.car+' · 第'+x.set_no+'套 · '+x.members.join('、')));
 for(const [i,f] of fees.entries()){
  const cost=x.costs[i];
  if(f.move!=null){
   summary.append(el('small',{},f.title+' · 按张随卡转移 '+cash(f.move)));continue;
  }
  const box=input('fee-'+i,x.offer?(x.offer[i]/100).toFixed(2):'','text',{inputmode:'decimal',placeholder:'0.00'});
  const rest=el('small',{'aria-live':'polite'});
  const amount=()=>{
   const n=extraCents(box.value.trim());
   if(n>cost.active)throw Error('超过当前有效金额');
   return n;
  };
  const update=()=>{try{rest.textContent='原车员保留 '+cash(cost.active-amount());}catch{rest.textContent='请输入 0 至 '+cash(cost.active)+' 之间的金额';}};
  box.addEventListener('input',update);update();
  fields.push({i,amount,box});
  summary.append(el('div',{class:'transfer-fee'},el('strong',{},f.title+' · '+(extraMethods[cost.method]||'单独分配')),
   el('small',{},'原单 '+cash(cost.original)+' · 当前待分配 '+cash(cost.active)),
   el('label',{for:box.id},'接位人承担（元）'),box,rest));
 }
 const offer=fees.map(f=>f.move);
 const ok=await askDialog({title:'分配转位补款',message:'不随卡转移的费用填 0。重新分配后，双方需重新确认。',summary,confirmLabel:'发送给双方确认',
  validate:()=>{
   for(const {i,amount,box} of fields)try{offer[i]=amount();}catch(e){box.focus();return e.message;}
   if(x.offer&&offer.every((a,i)=>a===x.offer[i]))return '分配未变化';
  }});
 return ok?offer:null;
}
function transferShare(token,{id='transfer-invite-link',expiresAt=null}={}){
 const link=transferLink(token),field=el('textarea',{id,rows:3,readonly:true,'aria-label':'转位邀请链接',spellcheck:false},link);
 const status=el('p',{class:'transfer-copy-status',role:'status','aria-live':'polite'},'可复制邀请链接发送给接位人。');
 let attempt=0;
 async function copy(auto=false){
  const current=++attempt;
  status.textContent=auto?'正在尝试自动复制…':'正在复制…';
  let copied=false;
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(link);copied=true;}}catch{}
  if(current!==attempt||!field.isConnected)return;
  if(!copied&&!auto){
   field.focus();field.select();
   try{copied=typeof document.execCommand==='function'&&document.execCommand('copy')===true;}catch{}
  }
  status.textContent=copied?'邀请链接已复制，可直接粘贴发送。':auto?'浏览器未允许自动复制，请点击「复制邀请链接」。':'未能自动写入剪贴板，已选中链接，请长按或使用系统复制。';
 }
 const node=el('div',{class:'transfer-share'},el('label',{for:id},'转位邀请链接'),field,
  button('复制邀请链接',()=>copy(false),'primary'),status,
  el('small',{},expiresAt?'有效期至 '+formatTime(expiresAt)+'；接位后仍需车主审核。':'链接仅供接位人使用，48 小时内有效；接位后仍需车主审核。'));
 return {node,copy};
}
function transferCreated(o,members,created){
 const share=transferShare(created.invite,{expiresAt:created.expires_at});
 route();setPageMode('app');setMainArea('orders','member');
 panel(pageTitle('转位邀请已生成 · 待接位'),
  el('section',{class:'transfer-created'},el('h2',{},o.title+' · 第'+o.set_no+'套'),
   el('p',{},members.join('、')),share.node,
   el('p',{class:'ledger-note'},'对方打开链接确认接位，再由车主审核。审核通过前原车位和账单不变。'),
   button('查看我的转位',()=>transferPage('member'),'quiet')));
 // Publish the link before attempting copy; no list refresh or clipboard permission is required to see it.
 void share.copy(true);
}
async function transferStart(o){
 if(!transferEligible(o))throw Error('当前订单不支持转位');
 const account=me,checks=o.cards.map((c,i)=>el('input',{type:'checkbox',id:'transfer-card-'+i,value:c.name,disabled:!!cardBlocked(c)}));
 const selection=el('div',{class:'transfer-choice'},checks.map((check,i)=>el('label',{class:'consent',for:check.id},check,o.cards[i].name+' · '+cash(o.cards[i].cents)+(cardBlocked(o.cards[i])?' · '+cardBlocked(o.cards[i]):o.cards[i].arrival_id?' · 已到货':''))));
 if(!await askDialog({title:'选择要转位的小卡',message:o.title+' · 第'+o.set_no+'套。转位通过前，原车位及账单保持不变。',summary:selection,confirmLabel:'核对费用',validate:()=>checks.some(c=>c.checked)?null:'至少选择一张小卡'}))return;
 const members=checks.filter(c=>c.checked).map(c=>c.value);
 const quote=await transferRpc('quote',{claimId:o.id,members});
 if(me!==account)return;
 if(!await askDialog({title:'确认转位费用',message:'请核对所选小卡及接位人需承担的费用。已到货小卡保留原到货时间。',summary:transferQuote(quote),confirmLabel:'生成邀请'}))return;
 if(me!==account)return;
 const created=await transferRpc('create',{claimId:o.id,members,expectedQuote:quote});
 if(me!==account)return;
 if(!created?.invite){await transferPage('member');tell('申请已提交，请展开待接位记录查看链接。');return;}
 transferCreated(o,members,created);
}
async function transferInvite(token){
 const account=me;
 setPageMode('app');setMainArea('orders','member');
 const back=button('返回转位记录',()=>transferPage('member'),'quiet');
 let data;
 try{data=await transferRpc('invite.preview',{invite:token});}
 catch(err){if(me===account)panel(pageTitle('转位邀请'),el('p',{role:'alert'},err.message),back);return;}
 if(me!==account)return;
 panel(pageTitle('确认接位',()=>transferInvite(token)),
  el('div',{class:'ledger-detail'},el('h2',{},data.car+' · 第'+data.set_no+'套'),el('p',{},'转出车员：'+data.source),el('small',{},'有效期至 '+formatTime(data.expires_at)),transferQuote(data.quote),
   el('p',{},'接位后需由车主审核。审核通过前不会变更归属或账单。'),
   button('确认接位并提交审核',async()=>{
    if(me!==account)return;
    if(!await askDialog({title:'确认接位？',message:manualFees(data.quote)?'先提交接位意向，车主分配后再确认最终金额。':'你确认承担上述费用，待车主审核通过后生效。',summary:transferQuote(data.quote),confirmLabel:'确认接位'}))return;
    if(me!==account)return;
    await transferRpc('accept',{invite:token,expectedQuote:data.quote});
    route();await transferPage('member');tell(manualFees(data.quote)?'已提交，等待车主分配补款。':'已提交，等待车主审核。');
   },'primary'),back));
}
function updateTransferTask(entry,count){
 const owner=entry.dataset.view==='owner';
 entry.classList.toggle('has-tasks',count>0);
 entry.querySelector('strong').textContent=entry.classList.contains('dashboard-task')?(Number.isInteger(count)?String(count):'—'):count>0?count+' 笔'+(owner?'待审核':'进行中'):'查看记录';
}
function transferTask(view,count,dashboard=false){
 const entry=button(dashboard?[icon('transfer'),el('span',{class:'task-label'},view==='owner'?'转位审核':'转位进度'),el('span',{class:'task-count'},el('strong'),el('small',{},'笔')),icon('go')]:[el('span',{},view==='owner'?'转位审核':'我的转位'),el('strong'),icon('go')],
  ()=>transferPage(view,{pending:entry.classList.contains('has-tasks')}),dashboard?'dashboard-task transfer-task':'quiet transfer-task');
 entry.dataset.view=view;entry.dataset.todo='transfer';
 updateTransferTask(entry,count);
 if(dashboard)entry.title=view==='owner'?'待审核的转位申请':'进行中的转位（包括等待对方操作）';
 return entry;
}
async function transferPage(view=preferredRole(),{focus=null,pending=false}={}){
 const account=me,owner=view==='owner',page=root.firstElementChild;
 const rows=await transferRpc('list',{view});
 if(me!==account||page!==root.firstElementChild)throw Error('页面已变化，请重新打开转位。');
 if(!Array.isArray(rows))throw Error('转位记录未加载，请重试');
 const active=x=>x.state==='REVIEW'||(!owner&&x.state==='INVITED'&&x.is_source&&(!x.expires_at||Date.parse(x.expires_at)>Date.now()));
 const current=rows.filter(active);
 const shown=focus?rows.filter(x=>x.id===focus):pending?current:rows;
 if(focus&&!shown.length)throw Error('未找到对应的转位申请，请刷新消息。');
 const refresh=()=>transferPage(view,{focus,pending});
 const entries=shown.map(x=>{
  const actions=el('div',{class:'ledger-actions'});
  const status=feeState(x,owner),manual=manualFees(x.quote);
  const payload={id:x.id,expectedQuote:x.quote,offer:x.offer,version:x.version};
  const detail=el('div',{class:'ledger-detail'},el('p',{},'原车员：'+x.source+(x.target?' · 接位人：'+x.target:'')),
   el('small',{},'发起 '+formatTime(x.created_at)+(x.state==='INVITED'?' · 邀请截止 '+formatTime(x.expires_at):'')),
   Array.isArray(x.quote)&&x.quote.length?transferQuote(x.quote,x):el('p',{},'缺少费用明细，不能审核通过。'),
   manual&&x.offer&&x.state==='REVIEW'?el('p',{class:'ledger-note'},'原车员'+(x.source_ok?'已确认':'待确认')+' · 接位人'+(x.target_ok?'已确认':'待确认')):null,
   x.decision_note?el('p',{},'审核说明：'+x.decision_note):null,
   !owner&&x.is_source&&x.invite&&x.state==='INVITED'?transferShare(x.invite,{id:'transfer-invite-'+x.id,expiresAt:x.expires_at}).node:null,actions);
  if(x.state==='APPROVED'&&x.quote?.some(q=>q.payment!=='UNBILLED'||q.extras?.length)){
   actions.append(button('查看关联账单',()=>messageBillPage({kind:'TRANSFER_BILLS',payload:{transfer_id:x.id}},view,
    ()=>transferPage(view,{focus:x.id})),'quiet'));
  }
  if(owner&&x.state==='REVIEW'){
   if(manual)actions.append(button(x.offer?'调整分配':'分配补款',async()=>{
    const offer=await allocateFees(x);
    if(me!==account||!offer)return;
    await transferRpc('allocate',{...payload,offer});await transferPage(view,{focus:x.id});tell('已发送给双方确认。');
   },x.offer?'quiet':'primary'));
   if(confirmedFees(x)&&Array.isArray(x.quote)&&x.quote.length)actions.append(button('审核通过',async()=>{
    if(!await askDialog({title:'审核通过并转位？',message:'通过后更新小卡归属、相应账单和囤货记录，保留原付款历史。',summary:transferQuote(x.quote,x),confirmLabel:'确认通过'}))return;
    if(me!==account)return;
    await transferRpc('approve',payload);await refresh();tell('转位已通过，归属与账单已更新。');
   },'primary'));
   actions.append(button('驳回',async()=>{
    const note=await askDialog({title:'驳回转位？',message:'原车位和账单保持不变。',reasonLabel:'驳回原因',confirmLabel:'确认驳回',danger:true});
    if(!note||me!==account)return;
    await transferRpc('reject',{id:x.id,note});await refresh();tell('已驳回。');
   },'quiet'));
  }
  if(!owner&&x.state==='REVIEW'&&x.offer&&!(x.is_source?x.source_ok:x.target_ok)){
   actions.append(button('确认补款分配',async()=>{
    if(!await askDialog({title:'确认补款分配？',message:'请核对你承担的费用。双方确认后仍需车主审核。',summary:transferQuote(x.quote,x),confirmLabel:'确认金额'}))return;
    if(me!==account)return;
    try{await transferRpc('confirm',payload);}
    catch(err){
     if(!err.message?.includes('版本已变化'))throw err;
     await transferPage(view,{focus:x.id});
     tell('分配版本已变化，已刷新申请。请核对最新状态和金额。');return;
    }
    await refresh();tell('已确认本次分配。');
   },'primary'));
  }
  if(!owner&&x.is_source&&['INVITED','REVIEW'].includes(x.state))actions.append(button('撤回申请',async()=>{
   if(!await askDialog({title:'撤回转位？',message:'邀请将失效，原车位及账单保持不变。',confirmLabel:'确认撤回'}))return;
   if(me!==account)return;
   await transferRpc('withdraw',{id:x.id});await refresh();tell('已撤回。');
  },'quiet'));
  return orderRow(x.car+' · 第'+x.set_no+'套',x.members.join('、'),'',status,['INVITED','REVIEW'].includes(x.state)?'live-tag':'muted-tag',detail,!!focus||(!pending&&active(x)&&current.length===1));
 });
 route();setPageMode('app');setMainArea('orders',view);
 const tabs=focus?null:sectionTabs([['pending',owner?'待审核':'进行中',current.length],['all','全部记录']],
  pending?'pending':'all',key=>transferPage(view,{pending:key==='pending'}),'转位范围');
 panel(pageTitle(focus?'转位详情':owner?'转位审核':'我的转位',refresh,
  focus?button('全部转位',()=>transferPage(view),'quiet'):button(owner?'返回订单管理':'返回我的小卡',()=>ordersPage(view),'quiet')),
  tabs,
  !focus&&!owner&&!pending?el('p',{class:'ledger-note'},'从「我的小卡」展开有效车位发起转位。过期后可重新发起。'):null,
  el('section',{class:'ledger-group'},entries.length?entries:el('p',{class:'empty'},pending?
   (owner?'暂无待审核的转位申请。':'暂无进行中的转位。'):'暂无转位记录。')));
}
