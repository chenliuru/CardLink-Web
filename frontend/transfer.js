'use strict';
// E1.6 pilot: no transfer of unsettled extras or arrived cards.
const transferState={INVITED:'待接位',REVIEW:'待车主审核',APPROVED:'已通过',REJECTED:'已驳回',WITHDRAWN:'已撤回',EXPIRED:'已过期'};
const transferPayment={DUE:'待付款',SETTLED:'原车员已付款',FREE:'无需付款',UNBILLED:'未出账，锁车后付款'};
async function transferRpc(action,p={}){
 const read=['list','quote','invite.preview'].includes(action);
 const res=await db.rpc('cl_web_e16b',{p_action:action,p:read?p:{...p,commandId:crypto.randomUUID()}});
 if(res.error)throw Error(res.error.message||'转位服务暂不可用，请重试');
 return res.data;
}
function transferEligible(o){
 return o.status==='ACTIVE'&&(o.state==='formed'||o.state==='partial_cancelled'||(o.locked_at&&o.state==='locked'))
  &&o.cards.length&&!o.cards.some(c=>c.arrival_id||c.parcel_id||['STOCK','REQUESTED','PACKED','SENT','DONE'].includes(c.stage));
}
function transferLink(token){
 const u=new URL(location.href);u.search='';u.hash='';u.searchParams.set('transfer',token);return u.href;
}
function transferQuote(quote){
 if(!Array.isArray(quote)||!quote.length)throw Error('费用明细缺失，请重新发起');
 const total=quote.reduce((sum,q)=>sum+Number(q.payable_cents),0);
 return el('div',{class:'transfer-quote'},
  quote.map(q=>el('div',{class:'ledger-card'},el('strong',{},q.member),el('span',{},'卡价 '+cash(q.card_cents)),
   el('span',{},transferPayment[q.payment]||'待核对'),el('small',{},q.payment==='UNBILLED'?'预计 '+cash(q.card_cents)+'，锁车后出账':'接位应付 '+cash(q.payable_cents)+(q.payment==='DUE'&&q.due_at?' · 截止 '+formatTime(q.due_at):'')))),
  el('strong',{},'当前需承担的已出账卡款 '+cash(total)),
  quote.some(q=>q.payment==='UNBILLED')?el('small',{},'未出账金额不包含在上述合计中。'):null);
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
   el('p',{class:'ledger-note'},'对方打开链接确认接位，再由车主审核。审核通过前原认领和账单不变。'),
   button('查看我的转位',()=>transferPage('member'),'quiet')));
 // Publish the link before attempting copy; no list refresh or clipboard permission is required to see it.
 void share.copy(true);
}
async function transferStart(o){
 if(!transferEligible(o))throw Error('当前订单不支持转位');
 const account=me,checks=o.cards.map((c,i)=>el('input',{type:'checkbox',id:'transfer-card-'+i,value:c.name}));
 const selection=el('div',{class:'transfer-choice'},checks.map((check,i)=>el('label',{class:'consent',for:check.id},check,o.cards[i].name+' · '+cash(o.cards[i].cents))));
 if(!await askDialog({title:'选择要转位的小卡',message:o.title+' · 第'+o.set_no+'套。转位通过前，原认领及账单保持不变。',summary:selection,confirmLabel:'核对费用',validate:()=>checks.some(c=>c.checked)?null:'至少选择一张小卡'}))return;
 const members=checks.filter(c=>c.checked).map(c=>c.value);
 const quote=await transferRpc('quote',{claimId:o.id,members});
 if(me!==account)return;
 if(!await askDialog({title:'确认转位费用',message:'请核对所选小卡及接位人需承担的费用。未付补款及已到货小卡暂不能转位。',summary:transferQuote(quote),confirmLabel:'生成邀请'}))return;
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
    if(!await askDialog({title:'确认接位？',message:'你确认承担上述费用，待车主审核通过后生效。',summary:transferQuote(data.quote),confirmLabel:'确认接位'}))return;
    if(me!==account)return;
    await transferRpc('accept',{invite:token,expectedQuote:data.quote});
    route();await transferPage('member');tell('已提交，等待车主审核。');
   },'primary'),back));
}
function updateTransferTask(entry,count){
 const owner=entry.dataset.view==='owner';
 entry.classList.toggle('has-tasks',count>0);
 entry.querySelector('strong').textContent=count>0?count+' 笔'+(owner?'待审核':'进行中'):'查看记录';
}
function transferTask(view,count){
 const entry=button([el('span',{},view==='owner'?'转位审核':'我的转位'),el('strong'),icon('go')],
  ()=>transferPage(view,{pending:entry.classList.contains('has-tasks')}),'quiet transfer-task');
 entry.dataset.view=view;
 updateTransferTask(entry,count);
 return entry;
}
async function transferPage(view=preferredRole(),{focus=null,pending=false}={}){
 const account=me,owner=view==='owner',page=root.firstElementChild;
 const rows=await transferRpc('list',{view});
 if(me!==account||page!==root.firstElementChild)throw Error('页面已变化，请重新打开转位。');
 if(!Array.isArray(rows))throw Error('转位记录未加载，请重试');
 const active=x=>x.state==='REVIEW'||(!owner&&x.state==='INVITED'&&x.is_source);
 const current=rows.filter(active);
 const shown=focus?rows.filter(x=>x.id===focus):pending?current:rows;
 if(focus&&!shown.length)throw Error('未找到对应的转位申请，请刷新消息。');
 const refresh=()=>transferPage(view,{focus,pending});
 const entries=shown.map(x=>{
  const actions=el('div',{class:'ledger-actions'});
  const status=transferState[x.state]||'待核对';
  const detail=el('div',{class:'ledger-detail'},el('p',{},'原车员：'+x.source+(x.target?' · 接位人：'+x.target:'')),
   el('small',{},'发起 '+formatTime(x.created_at)+' · 邀请截止 '+formatTime(x.expires_at)),
   Array.isArray(x.quote)&&x.quote.length?transferQuote(x.quote):el('p',{},'缺少费用明细，不能审核通过。'),
   x.decision_note?el('p',{},'审核说明：'+x.decision_note):null,
   !owner&&x.is_source&&x.invite&&x.state==='INVITED'?transferShare(x.invite,{id:'transfer-invite-'+x.id,expiresAt:x.expires_at}).node:null,actions);
  if(owner&&x.state==='REVIEW'){
   if(Array.isArray(x.quote)&&x.quote.length)actions.append(button('审核通过',async()=>{
    if(!await askDialog({title:'审核通过并转位？',message:'通过后小卡归属及卡款账单将同时更新，保留原付款历史。',summary:transferQuote(x.quote),confirmLabel:'确认通过'}))return;
    if(me!==account)return;
    await transferRpc('approve',{id:x.id,expectedQuote:x.quote});await refresh();tell('转位已通过，归属与账单已更新。');
   },'primary'));
   actions.append(button('驳回',async()=>{
    const note=await askDialog({title:'驳回转位？',message:'原认领和账单保持不变。',reasonLabel:'驳回原因',confirmLabel:'确认驳回',danger:true});
    if(!note||me!==account)return;
    await transferRpc('reject',{id:x.id,note});await refresh();tell('已驳回。');
   },'quiet'));
  }
  if(!owner&&x.is_source&&['INVITED','REVIEW'].includes(x.state))actions.append(button('撤回申请',async()=>{
   if(!await askDialog({title:'撤回转位？',message:'邀请将失效，原认领及账单保持不变。',confirmLabel:'确认撤回'}))return;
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
  !focus&&!owner&&!pending?el('p',{class:'ledger-note'},'从「我的小卡」展开有效认领发起转位。过期后可重新发起。'):null,
  el('section',{class:'ledger-group'},entries.length?entries:el('p',{class:'empty'},pending?
   (owner?'暂无待审核的转位申请。':'暂无进行中的转位。'):'暂无转位记录。')));
}
