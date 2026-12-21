'use strict';
// C1 uses a distinct RPC and returns no private image or raw identity data.
async function billRpc(action,p={}){
 const r=await db.rpc('cl_web_c1',{p_action:action,p});
 if(r.error)throw Error(r.error.message||'账单服务暂不可用');
 return r.data;
}
const billStatus={UNPAID:'待付款',PENDING_REVIEW:'待核款',PAID:'已确认付款',REJECTED:'核款未通过',CANCELLED:'已取消',NO_PAYMENT:'无需付款'};
const billEventNames={ISSUED:'发起卡款',MANUAL_PAID:'车主确认付款',EXTENDED:'延长付款期限',CLAIM_CANCELLED:'认领取消',PRIVATE_RESOLVED:'私下处理完成'};
const billOpen=b=>b.status==='UNPAID'||b.status==='REJECTED';
const billTotals=bills=>({
 due:bills.filter(b=>billOpen(b)||b.status==='PENDING_REVIEW').reduce((s,b)=>s+Number(b.active_cents),0),
 confirmed:bills.reduce((s,b)=>s+Number(b.confirmed_cents||0),0),
 active:bills.reduce((s,b)=>s+Number(b.active_cents||0),0),
 pending:bills.filter(b=>b.private_resolution==='PENDING').length
});
function billSummary(bills,view){
 const t=billTotals(bills);
 return el('div',{class:'bill-metrics'},
  el('div',{},el('small',{},view==='owner'?'有效账单应收':'有效账单金额'),el('strong',{},cash(t.active))),
  el('div',{},el('small',{},view==='owner'?'待确认收款':'待付款 / 核款'),el('strong',{},cash(t.due))),
  el('div',{},el('small',{},'历史确认付款'),el('strong',{},cash(t.confirmed))),
  el('div',{},el('small',{},'待私下处理'),el('strong',{},String(t.pending)+' 笔')));
}
function billLines(lines){
 return el('div',{class:'bill-lines'},...lines.map(l=>el('div',{class:'bill-line'+(l.cancelled_at?' bill-cancelled':'')},
  el('span',{},'第'+l.set_no+'套 · '+l.member+(l.cancelled_at?'（已取消）':'')),
  el('strong',{},cash(l.amount_cents)))));
}
function billCard(b,view,refresh){
 const owner=view==='owner'&&b.is_owner;
 const paidAction=async()=>{
  const note=await askDialog({title:'人工确认收款',message:'仅在双方已私下确认收款后操作。系统不会执行支付或核验资金。',summary:el('div',{},b.car_title+' · '+b.member_name+' · '+cash(b.active_cents)),reasonLabel:'确认说明',confirmLabel:'确认已付款'});
  if(note===null)return;
  await billRpc('bills.manualPaid',{billId:b.id,expectedCents:b.active_cents,note,commandId:crypto.randomUUID()});await refresh();tell('已记录车主确认付款。');
 };
 const extendAction=async()=>{
  const due=input('bill-extend-due',dateInput(Math.max(Date.parse(b.due_at),Date.now())+86400000),'datetime-local');
  const note=await askDialog({title:'延长付款期限',message:'逾期不会自动取消订单。',summary:el('div',{},el('label',{for:due.id},'新的截止时间（北京时间）'),due),reasonLabel:'延期说明',confirmLabel:'确认延期'});
  if(note===null)return;
  const dt=new Date(due.value+':00+08:00');if(!Number.isFinite(+dt)||+dt<=Math.max(Date.parse(b.due_at),Date.now()))throw Error('请选择晚于原截止及当前时间的新期限');
  await billRpc('bills.extend',{billId:b.id,dueAt:dt.toISOString(),note,commandId:crypto.randomUUID()});await refresh();tell('已更新付款截止时间。');
 };
 const resolveAction=async()=>{
  const note=await askDialog({title:'私下处理完成',message:'仅记录已与车员沟通处理，不记录或执行真实退款金额。原账单和付款记录不变。',reasonLabel:'处理说明',confirmLabel:'确认处理完成'});
  if(note===null)return;await billRpc('bills.resolveCancellation',{billId:b.id,note,commandId:crypto.randomUUID()});await refresh();tell('已保留私下处理记录。');
 };
 const events=b.events||[];
 return el('article',{class:'bill-card'},
  el('div',{class:'car-line'},el('strong',{},b.car_title+' · '+b.title),el('span',{class:'tag bill-state '+(b.status==='PAID'?'bill-paid':'')},billStatus[b.status]||b.status)),
  el('div',{class:'bill-meta'},(owner?'车员：'+b.member_name:'车主：'+b.owner_name)+' · '+b.id.slice(0,8)),
  el('div',{class:'car-line bill-amount'},el('span',{},'有效账单金额'),el('strong',{},cash(b.active_cents))),
  b.active_cents!==b.original_cents?el('p',{class:'bill-meta'},'原账单 '+cash(b.original_cents)+' · 取消记录保留'):null,
  b.confirmed_at?el('p',{class:'bill-meta'},'历史确认 '+cash(b.confirmed_cents)+' · '+formatTime(b.confirmed_at)):null,
  billLines(b.lines||[]),
  el('p',{class:'bill-meta'},'付款截止：'+formatTime(b.due_at),b.overdue?el('span',{class:'tag bill-overdue'},'逾期'):null),
  b.instruction?el('p',{class:'description bill-instructions'},'付款说明：'+b.instruction):null,
  b.private_resolution==='PENDING'?el('div',{class:'bill-warning'},'已确认付款的认领发生取消，请双方私下处理。系统不会自动退款。'):b.private_resolution==='RESOLVED'?el('span',{class:'tag'},'私下处理完成'):null,
  owner?el('div',{class:'bill-actions'},billOpen(b)?button('人工确认付款',paidAction,'primary'):null,billOpen(b)||b.status==='PENDING_REVIEW'?button('延长期限',extendAction,'quiet'):null,b.private_resolution==='PENDING'&&b.status!=='PENDING_REVIEW'?button('标记私下处理完成',resolveAction,'quiet'):null):null,
  !owner&&billOpen(b)?el('p',{class:'bill-meta'},'请与车主私下确认。当前 C1 仅作账单状态内测，付款截图上传尚未开放。'):null,
  events.length?el('details',{class:'bill-events'},el('summary',{},'处理记录'),...events.map(e=>el('div',{},el('strong',{},billEventNames[e.type]||e.type),el('small',{},formatTime(e.at)),e.data?.note?el('p',{},e.data.note):e.data?.reason?el('p',{},e.data.reason):null))):null,
  button('查看车次',()=>detail(b.car_id),'quiet'));
}
async function billsPage(view='member',carId=null){
 const payload={view,...(carId?{carId}:{} )};
 const list=await billRpc('bills.list',payload);
 const refresh=()=>billsPage(view,carId);
 const search=input('bill-search','','search',{placeholder:'搜索车次、昵称、账单编号、成员'});
 const filter=select('bill-filter',[['ALL','全部状态'],...Object.entries(billStatus).map(([k,v])=>[k,v]),['OVERDUE','逾期'],['PRIVATE','待私下处理']],'ALL');
 const holder=el('div',{class:'bill-list'}),render=()=>{
  const q=search.value.trim().toLowerCase(),f=filter.value;
  const shown=list.filter(b=>{
   const matches=!q||[b.car_title,b.owner_name,b.member_name,b.id,...(b.lines||[]).map(l=>l.member)].some(v=>String(v||'').toLowerCase().includes(q));
   return matches&&(f==='ALL'||f==='OVERDUE'&&b.overdue||f==='PRIVATE'&&b.private_resolution==='PENDING'||b.status===f);
  });
  holder.replaceChildren(...(shown.length?shown.map(b=>billCard(b,view,refresh)):[el('p',{class:'empty'},'暂无符合条件的账单。')]));
 };
 search.addEventListener('input',render);filter.addEventListener('change',render);
 panel(button(carId?'‹ 返回车次':'‹ 我的车次',carId?()=>detail(carId):home,'quiet'),
  el('div',{class:'car-line'},el('h1',{},view==='owner'?'核款工作台':'我的账单'),button('刷新',refresh,'quiet')),
  el('p',{},'仅记录车主确认结果，不提供线上支付或自动退款。'),
  billSummary(list,view),el('div',{class:'bill-filter'},search,filter),holder);
 render();
}
async function billingIssuePage(c,byMember=false){
 const options=await billRpc('bills.issueOptions',{carId:c.id});
 if(!options.sets.length){panel(button('‹ 返回车次',()=>detail(c.id,byMember),'quiet'),el('h1',{},'发起卡款'),el('p',{},'没有已锁车且尚未开账单的有效小卡。成车后先锁车，再发起收款。'),button('查看车次账单',()=>billsPage('owner',c.id),'primary'));return;}
 const rows=options.sets.map(s=>({s,check:el('input',{type:'checkbox',checked:true,value:s.no})}));
 const due=input('bill-due',dateInput(Date.now()+7*86400000),'datetime-local');
 const instruction=textArea('bill-instruction','',1000);instruction.placeholder='填写付款约定（选填）';
 const summary=el('div',{class:'claim-total'});
 const update=()=>{const checked=rows.filter(r=>r.check.checked);summary.replaceChildren(el('span',{},checked.reduce((n,r)=>n+r.s.count,0)+' 张 · 预计账单'),el('strong',{},cash(checked.reduce((n,r)=>n+Number(r.s.amount_cents),0))));submit.disabled=checked.length===0;};
 const submit=button('确认收款范围',async()=>{
  const sets=rows.filter(r=>r.check.checked).map(r=>r.s.no),dt=new Date(due.value+':00+08:00');
  if(!sets.length||!Number.isFinite(+dt)||+dt<=Date.now())throw Error('请选择套数及有效付款截止时间');
  const params={carId:c.id,setIds:sets,dueAt:dt.toISOString(),instruction:instruction.value.trim()};
  const preview=await billRpc('bills.preview',params);
  const detailBox=el('div',{class:'bill-preview'},...preview.groups.map(g=>el('div',{},el('div',{class:'car-line'},el('strong',{},g.member_name+' · '+g.count+' 张'),el('strong',{},cash(g.amount_cents))),billLines(g.lines))),el('div',{class:'claim-total'},el('span',{},'合计 '+preview.count+' 张'),el('strong',{},cash(preview.amount_cents))));
  const confirm=await askDialog({title:'确认发起卡款',message:preview.groups.length+' 位车员的正式账单 · 仅包含已锁车且未收费的有效小卡。',summary:detailBox,confirmLabel:'生成账单'});
  if(!confirm)return;
  await billRpc('bills.issue',{...params,revision:preview.revision,commandId:crypto.randomUUID()});await billsPage('owner',c.id);tell('卡款账单已生成，相关车员可查看。');
 },'primary');
 rows.forEach(r=>r.check.addEventListener('change',update));
 panel(button('‹ 返回车次',()=>detail(c.id,byMember),'quiet'),el('h1',{},'发起卡款'),el('p',{},c.title+' · 只选择已锁车且尚未生成账单的套数。'),
  ...rows.map(r=>el('label',{class:'bill-select'},el('span',{},r.check,' 第'+r.s.no+'套 · '+r.s.count+' 张'),el('strong',{},cash(r.s.amount_cents)))),
  el('label',{for:due.id},'付款截止（北京时间）'),due,el('label',{for:instruction.id},'付款说明'),instruction,summary,submit);
 update();
}
function billingCarControls(c,byMember){
 return c.is_owner?el('div',{class:'share-area bill-car-controls'},el('h2',{},'卡款账单'),c.sets.some(s=>s.locked_at&&['locked','partial_cancelled'].includes(s.state))?button('发起卡款',()=>billingIssuePage(c,byMember),'primary'):el('p',{},'锁车后可发起卡款。'),button('查看车次账单',()=>billsPage('owner',c.id),'quiet')):el('div',{class:'share-area'},button('我的车次账单',()=>billsPage('member',c.id),'quiet'));
}
