'use strict';
// C2 uses scoped RPC; image retrieval is separately authorized.
// Only the image acknowledged in the preview can be submitted.
async function paymentProofDialog({amount,detail,confirmLabel='提交待核款',title='上传付款凭证',fileId='bill-proof-file'}){
 const file=el('input',{id:fileId,type:'file',accept:'image/jpeg,image/png,image/webp'});
 const preview=el('div',{class:'payment-preview','aria-live':'polite'});
 const change=el('label',{for:file.id},'选择模拟付款截图');
 let version=0,image=null,processing=false;
 file.addEventListener('change',async()=>{
  const request=++version,chosen=file.files?.[0];
  image=null;processing=!!chosen;
  preview.textContent=chosen?'正在处理图片…':'';
  change.textContent='选择模拟付款截图';
  if(!chosen)return;
  try{
   const data=await imageData(chosen,1600);
   if(request!==version)return;
   image=data;
   preview.replaceChildren(el('img',{class:'bill-proof-image',src:image,alt:'待提交的模拟付款凭证'}));
   change.textContent='更换模拟付款截图';
  }catch(error){
   if(request!==version)return;
   file.value='';
   preview.textContent=error.message.startsWith('请选择')||error.message.startsWith('图片压缩')?error.message:'图片读取失败，请重新选择。';
  }finally{if(request===version)processing=false;}
 });
 const answer=await askDialog({title,message:'内测仅上传模拟截图。请勿真实转账或上传含个人信息的图片。仅你和车主可以查看凭证。',
  summary:el('section',{class:'payment-upload'},el('div',{class:'car-line'},el('strong',{},'本次模拟支付'),el('strong',{},cash(amount))),
   typeof detail==='string'?el('p',{},detail):detail,change,file,el('small',{},'支持 JPG、PNG、WebP，最大 15 MB。'),preview),
  validate:()=>processing?'图片处理中，请稍候。':!image?'请先选择模拟付款截图。':'',confirmLabel});
 version++;
 return answer?image:null;
}
async function billRpc(action,p={}){
 const r=await db.rpc('cl_web_c2',{p_action:action,p});
 if(r.error)throw Error(r.error.message||'账单服务暂不可用');
 return r.data;
}
async function c24Rpc(action,p={}){
 const r=await db.rpc('cl_web_c24',{p_action:action,p});
 if(r.error){const e=r.error;throw Error([e.message,e.details,e.hint,e.code].filter(Boolean).join(' · ')||'C2.4 账单服务暂不可用');}
 return r.data;
}
// Only the generated shipping titles carry the legacy parcel prefix.
// Keep the original record and identifiers intact for lookup and actions.
function postageTitle(title){
 return (title||'补邮单').replace(/^(合邮补邮|追加包材差额)\s*·\s*[0-9a-f]{8}$/i,'$1');
}
function billTitle(b){
 return b.kind==='SHIPPING'?postageTitle(b.title):b.title;
}
function billHeading(b){
 return b.kind==='SHIPPING'?billTitle(b):b.car_title+' · '+b.title;
}
function recordNumber(label,id){
 return el('details',{class:'record-number'},el('summary',{},label),el('small',{},id));
}
const billStatus={UNPAID:'待付款',PENDING_REVIEW:'待核款',PAID:'已确认付款',REJECTED:'核款未通过',CANCELLED:'已取消',NO_PAYMENT:'无需付款'};
const billEventNames={
 TRANSFER_IN:'转位转入',TRANSFER_OUT:'转位转出',
 PAYMENT_REMINDER:'发送付款提醒',EXTRA_ISSUED:'发起补款',
 PROOF_WITHDRAWN:'车员撤回凭证',PROOF_REPLACED:'车员更换凭证',BATCH_PROOF_WITHDRAWN:'车员撤回合并凭证',BATCH_PROOF_REPLACED:'车员更换合并凭证',
 BATCH_PROOF_SUBMITTED:'提交合并凭证',BATCH_PROOF_APPROVED:'合并核款通过',BATCH_PROOF_REJECTED:'合并凭证驳回',
 POSTAGE_REMOVED:'移除小卡',POSTAGE_APPENDED:'追加小卡',POSTAGE_ISSUED:'生成补邮单',POSTAGE_CANCELLED:'发货单已取消',ISSUED:'发起卡款',MANUAL_PAID:'车主确认付款',EXTENDED:'延长付款期限',CLAIM_CANCELLED:'车位取消',PRIVATE_RESOLVED:'历史款项处理记录',PROOF_SUBMITTED:'提交付款凭证',PROOF_APPROVED:'核款通过',PROOF_REJECTED:'核款驳回'};
const billOpen=b=>b.status==='UNPAID'||b.status==='REJECTED';
const billFollowable=b=>billOpen(b)&&b.active_cents>0&&b.private_resolution!=='PENDING';
const billActive=b=>['UNPAID','REJECTED','PENDING_REVIEW','PAID'].includes(b.status);
const billTotals=bills=>({
 due:bills.filter(b=>billOpen(b)||b.status==='PENDING_REVIEW').reduce((s,b)=>s+Number(b.active_cents),0),
 confirmed:bills.reduce((s,b)=>s+Number(b.confirmed_cents||0),0),
 active:bills.filter(billActive).reduce((s,b)=>s+Number(b.active_cents||0),0)
});
function billSummary(bills,view,onFilter=()=>{}){
 const t=billTotals(bills);
 const metric=(key,label,value,detail)=>el('button',{type:'button',class:'bill-metric',onClick:()=>onFilter(key),title:'点击查看'+label},el('small',{},label),el('strong',{},value),detail?el('span',{class:'bill-metric-hint'},detail):null);
 return el('div',{class:'bill-metrics'},
  metric('ACTIVE',view==='owner'?'有效账单应收':'有效账单金额',cash(t.active),'查看有效账单'),
  metric('DUE',view==='owner'?'待确认收款':'待付款 / 核款',cash(t.due),view==='owner'?'查看待收款明细':'按车主分组'),
  metric('PAID','历史确认付款',cash(t.confirmed),'查看已确认记录'));
}
function billStateLabel(b){
 // A voided invoice can be the result of a handoff, not an order cancellation.
 if(b.status==='CANCELLED'&&Number(b.active_cents)===0&&b.events?.some(e=>
  e.type==='TRANSFER_OUT'&&(e.data?.active_cents===0||e.data?.remaining_cents===0)))return '已转出';
 return billStatus[b.status]||b.status;
}
function billLines(lines){
 return el('div',{class:'bill-lines'},...lines.map(l=>el('div',{class:'bill-line'+(l.cancelled_at?' bill-cancelled':'')},
  el('span',{},'第'+l.set_no+'套 · '+l.member+(l.cancelled_at?(l.cancel_reason==='TRANSFER'?'（已转位）':'（已取消）'):'')),
  el('strong',{},cash(l.amount_cents)))));
}
// A successful write must never be retried just because its follow-up read failed.
async function submitAndRefresh(write,refresh,message,area='账单'){
 const account=me;
 let receipt;
 function retryPage(title,detail){
  if(me!==account)return;
  panel(el('h1',{},title),el('p',{class:'status',role:'status'},detail),
   button('只刷新'+area,async()=>{
    if(me!==account)return;
    try{await refresh();}catch{tell(area+'暂时无法加载，请稍后再刷新。');}
   },'primary'));
 }
 try{receipt=await write();}
 catch(error){
  if(!/network|failed to fetch|load failed|timeout|timed out|断网|网络|超时/i.test(error.message||''))throw error;
 }
 if(me!==account)return;
 if(receipt==null){
  retryPage('提交结果待核对','尚未收到确认，请刷新'+area+'核对结果，避免重复提交。');
  return;
 }
 const summary=typeof message==='function'?message(receipt):message;
 try{await refresh();}
 catch{
  retryPage(summary,area+'暂未刷新，无需重复提交。');
  return;
 }
 if(me===account)tell(summary);
}
async function submitBillProof(b,refresh){
  const image=await paymentProofDialog({amount:b.active_cents,detail:'车主 '+b.owner_name+' · '+billTitle(b),
   title:b.status==='REJECTED'?'重新上传凭证':'上传付款凭证'});
  if(!image)return;
  await submitAndRefresh(()=>billRpc('proof.submit',{billId:b.id,expectedCents:b.active_cents,image,commandId:crypto.randomUUID()}),
   refresh,'凭证已提交，等待车主核款。');
}
function pendingProofControls(b,pending,refresh){
 const batch=b.pending_batch;
 if(!pending&&!batch)return el('p',{class:'bill-meta'},'凭证已提交，请刷新账单查看最新状态。');
 const lines=batch?.bills||[{title:billTitle(b),active_cents:b.active_cents}];
 const amount=batch?batch.submitted_cents:pending.submitted_cents;
 const total=lines.reduce((sum,x)=>sum+Number(x.active_cents),0);
 const scope=batch?'合并付款 · '+lines.length+' 笔账单':billTitle(b);
 const label=batch?'合并凭证':'凭证';
 const summary=()=>el('div',{},el('strong',{},scope+' · '+cash(amount)),
   batch?el('ul',{class:'ship-lines'},lines.map(x=>el('li',{},x.title+' · '+cash(x.active_cents)))):null,
   total!==amount?el('p',{},'账单已调整，当前合计 '+cash(total)+'。更换图片会保留原凭证金额及差额。'):null);
 const change=async swap=>{
  const payload={billId:b.id,expectedCents:b.active_cents,commandId:crypto.randomUUID(),
   ...(batch?{batch}:{proofId:pending.id})};
  if(swap){
   payload.image=await paymentProofDialog({title:'更换'+label,amount,detail:el('div',{},summary(),
    el('p',{},'新图片提交成功后，旧凭证失效。'+(batch?'本次更换将同时应用于以上全部账单。':''))),
    confirmLabel:'确认更换'});
   if(!payload.image)return;
  }else{
   const text=(batch?'整笔合并付款会一起撤回。':'')+
    (b.kind==='SHIPPING'?'发货单和已选小卡会保留。':'')+
    (total?'撤回后按当前金额恢复待付款，可重新上传。':'当前应付为零，撤回后无需再上传。')+
    (total!==amount?'本次凭证对应的差额也会撤销。':'')+'不会发生真实退款。';
   if(!await askDialog({title:'撤回'+label,message:text,summary:summary(),confirmLabel:'确认撤回',danger:true}))return;
  }
  await submitAndRefresh(()=>billRpc(swap?'proof.replace':'proof.withdraw',payload),refresh,
   swap?'已更换'+label+'，等待车主核款。':'已撤回'+label+'。'+(total?'可按当前金额重新上传。':''));
 };
 const viewBatch=async()=>{
  const value=await c24Rpc('batch.get',{batchId:batch.id});
  if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.image||''))throw Error('合并凭证读取失败');
  await askDialog({title:'合并付款凭证',message:scope+' · '+cash(amount),summary:el('img',{src:value.image,alt:'合并付款凭证',class:'bill-proof-image'}),confirmLabel:'关闭'});
 };
 return el('section',{class:'proof-edit'},
  el('p',{class:'bill-meta'},batch?scope+' · '+cash(amount)+'，撤回或更换会同时影响全部账单。':'车主核款前可以更换或撤回凭证。'),
  el('div',{class:'bill-actions'},batch?button('查看合并凭证',viewBatch,'quiet'):null,
   button('更换'+label,()=>change(true),'quiet'),button('撤回'+label,()=>change(false),'quiet')));
}
function billCard(b,view,refresh,allowBatch=true){
 const owner=view==='owner'&&b.is_owner,shipping=b.kind==='SHIPPING';
 const paidAction=async()=>{
  const note=await askDialog({title:'人工确认收款',message:shipping?'仅模拟确认补邮，无需真实转账。':'仅在双方已确认收款后操作。系统不会执行支付或核验资金。',summary:el('div',{},(shipping?billTitle(b):b.car_title)+' · '+b.member_name+' · '+cash(b.active_cents)),reasonLabel:'确认说明',confirmLabel:'确认已付款'});
  if(note===null)return;
  await submitAndRefresh(()=>billRpc('bills.manualPaid',{billId:b.id,expectedCents:b.active_cents,note,commandId:crypto.randomUUID()}),
   refresh,'已记录车主确认付款。');
 };
 const extendAction=async()=>{
  const due=input('bill-extend-due',dateInput(Math.max(Date.parse(b.due_at),Date.now())+86400000),'datetime-local');
  const note=await askDialog({title:'延长付款期限',message:'逾期不会自动取消订单。',summary:el('div',{},el('label',{for:due.id},'新的截止时间（北京时间）'),due),reasonLabel:'延期说明',confirmLabel:'确认延期'});
  if(note===null)return;
  const dt=new Date(due.value+':00+08:00');if(!Number.isFinite(+dt)||+dt<=Math.max(Date.parse(b.due_at),Date.now()))throw Error('请选择晚于原截止及当前时间的新期限');
  await billRpc('bills.extend',{billId:b.id,dueAt:dt.toISOString(),note,commandId:crypto.randomUUID()});await refresh();tell('已更新付款截止时间。');
 };
 const proofs=b.proofs||[], pending=proofs.find(p=>p.status==='PENDING');
 const viewProof=async p=>{
  const value=await billRpc('proof.get',{proofId:p.id});
  if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.image||''))throw Error('付款凭证读取失败');
  const img=el('img',{src:value.image,alt:'付款凭证',class:'bill-proof-image'});
  await askDialog({title:'付款凭证',message:'提交金额：'+cash(p.submitted_cents)+' · '+formatTime(p.created_at),summary:img,confirmLabel:'关闭'});
 };
 const reviewProof=async decision=>{
  if(!pending)return;
  const billChanged=b.private_resolution==='PENDING'||Number(b.active_cents)!==Number(pending.submitted_cents);
  const note=await askDialog({title:decision==='APPROVED'?'确认核款通过':'驳回付款凭证',message:billChanged?'订单有变动，请核对凭证金额和当前账单。原凭证与提交金额会保留。':decision==='APPROVED'?(shipping?'通过后可继续模拟打包与发货。':'确认已核实付款后再操作，系统不会自动核验或转账。'):'车员可按驳回原因重新提交。',summary:el('div',{},'凭证金额 '+cash(pending.submitted_cents)+' · 当前账单 '+cash(b.active_cents)),reasonLabel:decision==='REJECTED'?'驳回原因':billChanged?'核款说明':null,confirmLabel:decision==='APPROVED'?'确认通过':'确认驳回',danger:decision==='REJECTED'});
  if(note===null)return;
  await submitAndRefresh(()=>billRpc('proof.review',{billId:b.id,proofId:pending.id,expectedCents:b.active_cents,decision,note:typeof note==='string'?note:'',commandId:crypto.randomUUID()}),
   refresh,decision==='APPROVED'?'核款已通过。':'已驳回，车员可查看原因。');
 };
 const proofBox=proofs.length?el('div',{class:'bill-proof-list'},el('h3',{},'付款凭证'),...proofs.map(p=>el('div',{class:'bill-proof-row'},el('div',{},el('strong',{},({PENDING:'待核款',APPROVED:'核款通过',REJECTED:'已驳回'})[p.status]||p.status),el('p',{class:'bill-meta'},cash(p.submitted_cents)+' · '+formatTime(p.created_at)),p.review_note?el('p',{},'说明：'+p.review_note):null),button('查看凭证',()=>viewProof(p),'quiet')))):null;
 const events=b.events||[];
 const parcelId=shipping&&events.find(e=>e.data?.parcel_id)?.data.parcel_id;
 const viewPayment=()=>viewOwnerPayment(b.id);
 const canViewPayment=!shipping&&!owner&&!['CANCELLED','NO_PAYMENT'].includes(b.status);
 return el('article',{class:'bill-card'},
  el('div',{class:'car-line'},el('strong',{},billHeading(b)),el('span',{class:'tag bill-state '+(b.status==='PAID'?'bill-paid':'')},billStateLabel(b))),
  el('div',{class:'bill-meta'},(owner?'车员：'+b.member_name:'车主：'+b.owner_name)+(b.created_at?' · '+formatTime(b.created_at):'')),
  el('div',{class:'car-line bill-amount'},el('span',{},'有效账单金额'),el('strong',{},cash(b.active_cents))),
  b.active_cents!==b.original_cents?el('p',{class:'bill-meta'},shipping?'金额变动详见处理记录':'原账单 '+cash(b.original_cents)+' · 变动详见处理记录'):null,
  b.confirmed_at?el('p',{class:'bill-meta'},'历史确认 '+cash(b.confirmed_cents)+' · '+formatTime(b.confirmed_at)):null,
  billLines(b.lines||[]),
  events.some(e=>e.type==='EXTRA_ISSUED'&&e.data?.orders)?extraBreakdown(b):null,
  el('p',{class:'bill-meta'},'付款截止：'+formatTime(b.due_at),b.overdue?el('span',{class:'tag bill-overdue'},'逾期'):null),
  b.instruction?el('p',{class:'description bill-instructions'},'付款说明：'+b.instruction):null,
  proofBox,
  owner?el('div',{class:'bill-actions'},pending&&b.status==='PENDING_REVIEW'?button('核款通过',()=>reviewProof('APPROVED'),'primary'):null,pending&&b.status==='PENDING_REVIEW'?button('驳回凭证',()=>reviewProof('REJECTED'),'quiet'):null,billOpen(b)?button('人工确认付款',paidAction,'primary'):null,billOpen(b)||b.status==='PENDING_REVIEW'?button('延长期限',extendAction,'quiet'):null,!shipping&&billOpen(b)?button('创建补款',()=>createExtraBill(b,refresh),'quiet'):null):null,
  !owner?el('div',{class:'bill-actions'},canViewPayment?button('查看车主收款信息',viewPayment,'quiet'):null,allowBatch&&!shipping&&billOpen(b)?el('label',{class:'consent'},el('input',{type:'checkbox',class:'batch-bill-choice','data-bill-id':b.id}), '加入合并付款'):null,billOpen(b)?button(b.status==='REJECTED'?'重新上传凭证':'上传付款凭证',()=>submitBillProof(b,refresh),'primary'):null):null,
  !owner&&b.status==='PENDING_REVIEW'?pendingProofControls(b,pending,refresh):null,
  events.length?el('details',{class:'bill-events'},el('summary',{},'处理记录'),...events.map(e=>el('div',{},el('strong',{},billEventNames[e.type]||e.type),el('small',{},formatTime(e.at)),
   ['TRANSFER_IN','TRANSFER_OUT'].includes(e.type)?el('p',{},cash(e.data?.moved_payable_cents??e.data?.amount_cents??0),
    e.data?.lines?.length?' · '+e.data.lines.map(v=>v.name+' '+cash(v.cents)).join('、'):''):null,e.data?.note?el('p',{},e.data.note):e.data?.reason?el('p',{},e.data.reason):null))):null,
  recordNumber('账单编号',b.id),
  b.kind==='SHIPPING'?button('查看发货单',()=>parcelId?messageParcelPage(parcelId,[view]):shippingPage(view),'quiet'):button('查看车次',()=>detail(b.car_id),'quiet'));
}
async function viewOwnerPaymentForCar(car,stillViewing=()=>true){
 const account=me;
 const {data,error}=await db.rpc('cl_web_e182',{p_action:'payment.get',p:{carId:car.id}});
 if(me!==account||preferredRole()!=='member'||!stillViewing())return;
 if(error||!data)throw Error('暂时无法查看收款信息，请稍后重试。');
 return showOwnerPayment(data);
}
async function paymentRpc(action,p){
 const r=await db.rpc('cl_web_e13',{p_action:'payment.'+action,p});
 if(r.error)throw Error(r.error.message||'收款信息暂不可用，请稍后重试');
 return r.data;
}
function paymentCodes(p){
 return p.codes||(p.image?[{name:'',image:p.image}]:[]);
}
async function viewOwnerPayment(billId){
 return showOwnerPayment(await paymentRpc('get',{billId}));
}
async function showOwnerPayment(p){
 const codes=paymentCodes(p);
 const summary=el('div',{class:'code-reader'});
 if(p.label)summary.append(el('strong',{},p.label));
 if(codes.length){
  const image=el('img',{class:'bill-proof-image'});
  const names=codes.map((c,i)=>c.name||'收款码 '+(i+1));
  const titles=names.map((name,i)=>names.indexOf(name)===names.lastIndexOf(name)?name:name+' '+(i+1));
  const choose=i=>{
   image.src=codes[i].image;image.alt=titles[i];
   tabs.forEach((tab,j)=>tab.setAttribute('aria-pressed',String(i===j)));
  };
  // The enclosing dialog already holds the page action lock.
  const tabs=titles.map((name,i)=>el('button',{type:'button',onClick:()=>choose(i)},name));
  if(codes.length>1)summary.append(el('div',{class:'code-tabs',role:'group','aria-label':'切换收款码'},tabs));
  else if(codes[0].name)summary.append(el('p',{},names[0]));
  choose(0);summary.append(image);
 }else if(!p.label&&!p.note)summary.append(el('p',{},'车主尚未填写收款信息'));
 if(p.note)summary.append(el('p',{class:'description'},p.note));
 await askDialog({title:'车主收款信息',message:'内测仅供模拟付款，请勿真实转账。',summary,confirmLabel:'关闭'});
}
async function paymentSettingsPage(){
 setPageMode('app');
 const ownerUid=me.uid,current=await paymentRpc('get',{ownerUid});
 setMainArea('bill','owner');route();
 const label=input('payment-label',current.label||'','text',{maxlength:120,placeholder:'例如，微信或支付宝'});
 const note=textArea('payment-note',current.note||'',1000);
 const limit=4,codes=paymentCodes(current).map(c=>({...c}));
 const list=el('div',{class:'code-list'}),status=el('p',{class:'code-feedback',role:'status'});
 const picker=(id,multiple)=>el('input',{id,type:'file',hidden:true,multiple,accept:'image/jpeg,image/png,image/webp'});
 const file=picker('payment-image',true);
 const add=button('添加收款码',()=>file.click(),'quiet code-add');
 const save=button('保存收款信息',async()=>{
  if(processing)return;
  lock(true);label.disabled=note.disabled=true;
  try{
   const result=await paymentRpc('save',{ownerUid,revision:current.revision,label:label.value,note:note.value,codes,commandId:crypto.randomUUID()});
   current.revision=result.revision;status.textContent='';tell('收款信息已保存。');
  }finally{lock(false);label.disabled=note.disabled=false;}
 },'primary');
 const clear=button('清除收款信息',async()=>{
  if(processing||!await askDialog({title:'清除收款信息',message:'将清除所有收款码、收款方式和说明。',confirmLabel:'确认清除',danger:true}))return;
  await paymentRpc('clear',{ownerUid,revision:current.revision,commandId:crypto.randomUUID()});
  await paymentSettingsPage();tell('收款信息已清除。');
 },'quiet');
 let processing=false;
 const lock=value=>{
  processing=value;
  for(const control of [save,clear,file,...list.querySelectorAll('input,button')])control.disabled=value;
  add.disabled=value||codes.length>=limit;
 };
 const render=()=>{
  list.replaceChildren(...codes.map((code,i)=>{
   const name=input('code-name-'+i,code.name,'text',{maxlength:24,placeholder:'例如，微信、支付宝','aria-label':'第 '+(i+1)+' 张收款码名称'});
   name.addEventListener('input',()=>{code.name=name.value;});
   const replace=picker('code-change-'+i,false);
   replace.addEventListener('change',()=>handleFiles(replace,i));
   return el('div',{class:'code-item'},el('img',{src:code.image,alt:'收款码预览 '+(i+1)}),
    el('div',{},name,replace,el('div',{class:'code-actions'},
     button('更换',()=>replace.click(),'quiet'),
     button('移除',()=>{codes.splice(i,1);render();status.textContent='已移除，保存后生效。';},'quiet'))));
  }));
  add.textContent='添加收款码（'+codes.length+' / '+limit+'）';
  lock(false);
 };
 const handleFiles=async(source,index)=>{
  const files=Array.from(source.files||[]);source.value='';
  if(processing||!files.length)return;
  if(index==null?codes.length+files.length>limit:files.length!==1){
   status.textContent=index==null?'最多 4 张，还可添加 '+(limit-codes.length)+' 张。':'更换时请选择一张图片。';return;
  }
  lock(true);
  try{
   const batch=[];
   for(const [i,f] of files.entries()){
    status.textContent='正在处理图片 '+(i+1)+' / '+files.length+'…';
    batch.push({name:'',image:await imageData(f,1000,160000)});
   }
   if(index==null)codes.push(...batch);
   else codes[index].image=batch[0].image;
   render();status.textContent='请核对图片和名称，保存后生效。';
  }catch(e){
   status.textContent=/^请选择|^图片压缩/.test(e.message)?e.message:'图片读取失败，请重新选择。';
  }finally{lock(false);}
 };
 file.addEventListener('change',()=>handleFiles(file));
 render();
 panel(button('‹ 返回收款管理',()=>billsPage('owner'),'quiet'),el('h1',{},'收款信息'),
  el('p',{},'能查看你车次的车员（含受邀车员）可查看收款码、名称及说明，无需出账。请只填写模拟信息。'),
  el('h2',{},'收款码'),el('small',{},'可多选，最多 4 张。支持 JPG、PNG、WebP，每张不超过 15 MB。'),
  list,file,add,status,...field('收款方式（选填）',label),...field('补充说明（选填）',note),save,clear);
}
async function submitBatch(list,refresh,scope=null,selectedIds=null){
 const ids=selectedIds?[...selectedIds]:[...(scope||root).querySelectorAll('.batch-bill-choice:checked')].map(x=>x.dataset.billId);
 if(ids.length<2)throw Error('请至少选择两笔同一车主的未付款账单');
 const preview=await c24Rpc('batch.preview',{billIds:ids});
 const image=await paymentProofDialog({amount:preview.total_cents,detail:'同一车主的 '+ids.length+' 笔账单合并提交一张凭证。',
  title:'合并付款 · 上传付款凭证',fileId:'batch-proof-file',confirmLabel:'提交合并凭证'});
 if(!image)return;
 await submitAndRefresh(()=>c24Rpc('batch.submit',{billIds:ids,image,submittedCents:preview.total_cents,commandId:crypto.randomUUID()}),
   refresh,'合并付款凭证已提交。');
}
async function reviewBatch(batch,refresh,decision){
 const value=await c24Rpc('batch.get',{batchId:batch.id});
 const image=el('img',{src:value.image,alt:'合并付款凭证',class:'bill-proof-image'});
 const note=await askDialog({title:decision==='APPROVED'?'通过合并付款':'驳回合并付款',message:batch.user_name+' · '+cash(batch.submitted_cents),summary:image,reasonLabel:decision==='REJECTED'?'驳回原因':null,confirmLabel:decision==='APPROVED'?'确认通过':'确认驳回',danger:decision==='REJECTED'});
 if(note===null)return;
 await submitAndRefresh(()=>c24Rpc('batch.review',{batchId:batch.id,decision,note:typeof note==='string'?note:'',commandId:crypto.randomUUID()}),
   refresh,decision==='APPROVED'?'合并付款已核款通过。':'已驳回合并付款，车员可重新提交。');
}
async function createExtraBill(source,refresh){
 const amount=input('extra-amount', '', 'number',{min:0.01,step:'0.01'}),title=input('extra-title','补款','text',{maxlength:120}),due=input('extra-due',dateInput(Date.now()+7*86400000),'datetime-local'),instruction=textArea('extra-instruction','',1000);
 const ok=await askDialog({title:'创建补款',message:'将向该账单对应的参与者新增一笔补款账单。',summary:el('div',{},...field('补款金额（元）',amount),...field('补款标题',title),...field('付款截止',due),...field('付款说明',instruction)),confirmLabel:'创建补款'});
 if(ok===null)return;const cents=Math.round(Number(amount.value)*100);if(!Number.isInteger(cents)||cents<=0)throw Error('请输入有效补款金额');
 const dt=new Date(due.value+':00+08:00');if(!Number.isFinite(+dt)||+dt<=Date.now())throw Error('付款截止时间必须晚于当前时间');
 await c24Rpc('extra.create',{sourceBillId:source.id,amountCents:cents,title:title.value,instruction:instruction.value,dueAt:dt.toISOString(),commandId:crypto.randomUUID()});await refresh();tell('补款账单已创建。');
}
function batchCard(x,refresh){
 return el('article',{class:'bill-card'},el('div',{class:'car-line'},el('strong',{},x.user_name+' · '+cash(x.submitted_cents)),el('span',{class:'tag'},({PENDING_REVIEW:'待核款',APPROVED:'已通过',REJECTED:'已驳回'})[x.status]||x.status)),el('p',{class:'bill-meta'},(x.bills||[]).map(y=>y.title+' '+cash(y.amount_cents)).join('、')),x.status==='PENDING_REVIEW'?el('div',{class:'bill-actions'},button('通过',()=>reviewBatch(x,refresh,'APPROVED'),'primary'),button('驳回',()=>reviewBatch(x,refresh,'REJECTED'),'quiet')):null);
}
// A replaced batch gets a new id. Follow only recorded replacements and keep the
// original bills visible even if the old proof has since been withdrawn.
function messageBatch(n,bills,batches){
 const p=n.payload;
 let id=p.batch_id||p.replacement_id;
 const source=bills.find(b=>b.id===p.bill_id);
 if(!id&&n.kind==='BATCH_PROOF_WITHDRAWN'){
  id=source?.events?.find(e=>e.type===n.kind&&e.at===n.created_at)?.data?.previous_id;
 }
 if(!id)return {items:source?[source]:[]};
 const changes=new Map();
 for(const b of bills)for(const e of b.events||[]){
  if(e.type==='BATCH_PROOF_REPLACED'&&e.data?.previous_id&&e.data.replacement_id)
   changes.set(e.data.previous_id,e.data.replacement_id);
 }
 const seen=new Set();
 while(changes.has(id)&&!seen.has(id)){seen.add(id);id=changes.get(id);}
 const batch=batches.find(x=>x.id===id);
 const ids=new Set((batch?.bills||[]).map(line=>line.bill_id));
 const items=bills.filter(b=>ids.has(b.id)||b.pending_batch?.id===id||(b.events||[]).some(e=>
  e.type.startsWith('BATCH_PROOF_')&&[e.data?.batch_id,e.data?.replacement_id,e.data?.previous_id].includes(id)));
 const withdrawn=items.some(b=>b.events?.some(e=>e.type==='BATCH_PROOF_WITHDRAWN'&&e.data?.previous_id===id));
 return {batch,items,withdrawn};
}
async function messageBillPage(n,view,back=null,origin=null){
 const reminder=n.kind==='PAYMENT_REMINDER',transfer=n.kind==='TRANSFER_BILLS';
 const grouped=n.kind.startsWith('BATCH_');
 const [bills,batches]=await Promise.all([billRpc('bills.list',{view}),grouped&&view==='owner'?c24Rpc('batch.list'):[]]);
 const {batch,items,withdrawn}=grouped?messageBatch(n,bills,batches):{items:bills.filter(b=>transfer?
  b.events?.some(e=>['TRANSFER_IN','TRANSFER_OUT'].includes(e.type)&&e.data?.transfer_id===n.payload.transfer_id):reminder?n.payload.bill_ids.includes(b.id)&&billFollowable(b):b.id===n.payload.bill_id)};
 if(reminder&&!items.length){
  setMainArea('bill',view);
  return messageDetail('付款提醒','全部账单',()=>billsPage(view),()=>messageBillPage(n,view,back,origin),
   el('p',{class:'empty'},'这些账单已处理或已变动，无需按这条消息付款。'),origin);
 }
 if(transfer&&!items.length)throw Error('这笔转位还没有关联账单。');
 if(!items.length&&!batch)throw Error('找不到对应的账单，或你已无权查看。');
 const refresh=()=>messageBillPage(n,view,back,origin);
 const allowBatch=view==='member'&&(grouped||reminder||transfer)&&items.filter(b=>b.kind!=='SHIPPING'&&billOpen(b)).length>1;
 const relatedIds=new Set(items.filter(b=>b.is_owner&&b.status==='PENDING_REVIEW').map(b=>b.id));
 const reviews=transfer&&view==='owner'&&relatedIds.size?(await c24Rpc('batch.list')).filter(x=>
  x.status==='PENDING_REVIEW'&&x.bills?.some(y=>relatedIds.has(y.bill_id))):[];
 const holder=el('div',{class:'bill-list'},
  reviews.length?el('section',{class:'transfer-reviews'},el('h2',{},'合并付款待核款'),
   reviews.map(x=>el('div',{},
    x.bills.some(y=>!relatedIds.has(y.bill_id))?el('p',{class:'status'},'含本次转位以外的账单，核款将处理整笔合并付款。'):null,
    batchCard(x,refresh))),el('h2',{},'转位账单明细')):null,
  withdrawn||n.kind==='BATCH_PROOF_WITHDRAWN'?el('p',{class:'status'},'这份合并凭证已撤回，以下是关联账单的当前状态。'):null,
  batch?batchCard(batch,refresh):null,items.map(b=>billCard(b,view,refresh,allowBatch)));
 if(holder.querySelectorAll('.batch-bill-choice').length>=2)
  holder.append(button('合并付款',()=>submitBatch(items,refresh,holder),'primary'));
 const title=transfer?'转位关联账单':reminder?'付款提醒':grouped?'合并付款详情':items[0].kind==='SHIPPING'?'合邮补邮单':'账单详情';
 setMainArea('bill',view);messageDetail(title,transfer?'返回转位':back?'返回跟进':'全部账单',back||(()=>billsPage(view)),refresh,holder,origin);
}
function orderRow(head,sub,amount,status,style,body,open=false,next=null){
 return el('details',{class:'order-row',open},el('summary',{},
  el('span',{class:'order-main'},el('strong',{},head),el('small',{},sub)),
  el('span',{class:'order-state'},amount?el('strong',{},amount):null,el('span',{class:'tag '+style},status),next?el('small',{class:'row-next'},next):null),icon('go')),body);
}
// One merged proof is one review, regardless of the number of bills in it.
function reviewQueue(list,batches){
 const ids=new Set(list.filter(b=>b.status==='PENDING_REVIEW').map(b=>b.id));
 const grouped=batches.filter(x=>x.status==='PENDING_REVIEW'&&x.bills?.some(b=>ids.has(b.bill_id)));
 const covered=new Set(grouped.flatMap(x=>x.bills.map(b=>b.bill_id)));
 return {covered,count:grouped.length+[...ids].filter(id=>!covered.has(id)).length};
}
async function billsPage(view='member',carId=null,initial='ALL',query=''){
 setPageMode('app');
 const owner=view==='owner',payload={view,...(carId?{carId}:{} )};
 const [list,batches]=await Promise.all([billRpc('bills.list',payload),owner&&!carId?c24Rpc('batch.list'):[]]);
 let current=initial;
 const selectedBillIds=new Set();
 const refresh=()=>billsPage(view,carId,current,search.value);
 const row=(b,canMerge=false,remember=false)=>{
  const who=owner?b.member_name:b.owner_name;
  const summary=[who,b.kind==='EXTRA'&&!b.title.includes('补款')?'补款':'',b.created_at?formatTime(b.created_at).replace(/:\d\d$/,''):'',b.overdue?'已逾期':billOpen(b)?formatTime(b.due_at).split(' ')[0]+' 截止':''].filter(Boolean).join(' · ');
  const card=billCard(b,view,refresh,canMerge);
  const item=orderRow(billHeading(b),summary,cash(b.active_cents),
   billStateLabel(b),b.status==='PAID'?'live-tag':billOpen(b)?'bill-overdue':'',card,false,owner&&b.status==='PENDING_REVIEW'?'核对凭证':!owner&&billOpen(b)?(b.status==='REJECTED'?'重新提交':'提交付款凭证'):null);
  const choice=card.querySelector('.batch-bill-choice')?.closest('label');
  if(choice){const input=choice.querySelector('input');input.setAttribute('aria-label','合并付款 '+billHeading(b)+' '+cash(b.active_cents));if(remember)input.checked=selectedBillIds.has(b.id);return el('div',{class:'merge-row'},choice,item);}
  return item;
 };
 const search=input('bill-search',query,'search',{placeholder:'车次、昵称、编号、成员或状态','aria-label':'搜索账单'});
 const batchBox=el('div',{class:'bill-list'});
 const choose=key=>{current=key;render();};
 const summary=el('details',{class:'summary-fold'},el('summary',{},'金额汇总'),billSummary(list,view,choose));
 const merge=button('合并付款',()=>submitBatch(list,refresh,holder,selectedBillIds),'primary');
 const queue=reviewQueue(list,batches);
 const quick=sectionTabs([['ALL','全部',list.length],['OPEN',owner?'待收款':'待付款',list.filter(billOpen).length],
  ['PENDING_REVIEW','待核款',queue.count],['PAID',owner?'已核款':'已付款',null]],initial,choose,'按账单状态查看');
 const extras=el('div',{class:'bill-notices','aria-label':'其他账单筛选'});
 let matched=[],exportBills=[];
 const follow=owner?button('批量催款 · 跟进待收款',()=>followPage(carId,refresh,{
  status:current==='OVERDUE'?'late':'all',
  scope:search.value.trim()?matched.map(b=>b.id):null
 }),'quiet follow-entry'):null;
 const secondary=[['OVERDUE','已逾期',list.filter(b=>b.overdue).length],
  ['ACTIVE','有效账单'],['DUE',owner?'待收款和待核款':'待付款和待核款']];
 const holder=el('div',{class:'bill-list'});
 const mergeable=b=>billOpen(b)&&b.kind!=='SHIPPING';
 const syncBatchChoices=()=>{
  const selected=[...selectedBillIds];
  const selectedOwner=selected.length?list.find(b=>b.id===selected[0])?.owner_uid:null;
  for(const input of holder.querySelectorAll('.batch-bill-choice')){
   input.checked=selectedBillIds.has(input.dataset.billId);
   input.disabled=!!selectedOwner&&list.find(b=>b.id===input.dataset.billId)?.owner_uid!==selectedOwner;
  }
  if(!merge.hidden){merge.disabled=selected.length<2;merge.textContent=selected.length?'合并付款 · 已选 '+selected.length+' 笔':'勾选至少两笔账单合并付款';}
 };
 const render=()=>{
  const q=search.value.trim().toLowerCase(),f=current;
  const links=secondary.filter(([key,,n])=>key===f||(f==='ALL'&&n>0));
  extras.hidden=!links.length;
  extras.replaceChildren(...links.map(([key,label,n])=>{
   const active=key===f;
   return el('button',{type:'button','data-bill-focus':key,'aria-pressed':String(active),
    onClick:()=>choose(active?'ALL':key)},label,n==null?'':' '+n,active?' · 清除':'');
  }));
  const shown=list.filter(b=>{
   const matches=!q||[b.title,b.kind==='EXTRA'?'补款':'',b.car_title,b.owner_name,b.member_name,b.id,b.events?.find(e=>e.data?.parcel_id)?.data.parcel_id,billStateLabel(b),
    owner&&billOpen(b)?'待收款':'',b.status==='REJECTED'?'已驳回 待付款':'',b.status==='PAID'?'已核款 已付款':'',b.overdue?'已逾期':'',
    ...(b.lines||[]).map(l=>l.member)].some(v=>String(v||'').toLowerCase().includes(q));
   const statusMatch=f==='ALL'||f==='OPEN'&&billOpen(b)||f==='ACTIVE'&&billActive(b)||f==='DUE'&&['UNPAID','REJECTED','PENDING_REVIEW'].includes(b.status)||f==='OVERDUE'&&b.overdue||b.status===f;
   return matches&&statusMatch;
  });
  exportBills=shown;
  if(follow){matched=shown.filter(billFollowable);follow.hidden=!matched.length;}
  for(const tab of quick.children){
   if(tab.dataset.key===f)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current');
  }
  const grouped=!owner&&(f==='DUE'||f==='OPEN');
  const counts=new Map();
  for(const b of list.filter(mergeable))counts.set(b.owner_uid,(counts.get(b.owner_uid)||0)+1);
  const canMerge=!owner&&!carId&&!grouped&&[...counts.values()].some(n=>n>=2);
  merge.hidden=!canMerge;merge.disabled=true;merge.textContent='勾选至少两笔账单合并付款';
  const ids=new Set(shown.map(b=>b.id));
  const visible=batches.filter(x=>x.bills?.some(y=>ids.has(y.bill_id))&&(f==='ALL'||f==='DUE'&&x.status==='PENDING_REVIEW'||x.status===f||f==='PAID'&&x.status==='APPROVED'));
  const individual=owner&&f==='PENDING_REVIEW'?shown.filter(b=>!queue.covered.has(b.id)):shown;
  batchBox.replaceChildren();
  if(visible.length){
   batchBox.append(el('h2',{},'合并付款'),...visible.map(x=>orderRow(x.user_name+' · '+x.bills.length+' 笔账单',
   x.bills.map(b=>b.title).join('、'),cash(x.submitted_cents),({APPROVED:'已通过',REJECTED:'已驳回',PENDING_REVIEW:'待核款'})[x.status],
   x.status==='APPROVED'?'live-tag':'',batchCard(x,refresh))));
   if(individual.length)batchBox.append(el('h2',{},'账单明细'));
  }
  if(!shown.length){holder.replaceChildren(el('p',{class:'empty'},'暂无符合条件的账单。'));return;}
  if(grouped){
   const groups=new Map();
   shown.forEach(b=>{const key=b.owner_uid||b.owner_name||'unknown';if(!groups.has(key))groups.set(key,{name:b.owner_name||'未命名车主',bills:[]});groups.get(key).bills.push(b);});
   holder.replaceChildren(...[...groups.values()].map(group=>{
    const multiple=group.bills.filter(mergeable).length>=2;
    const box=el('section',{class:'bill-owner-group'},el('div',{class:'car-line'},el('h2',{},group.name),el('span',{class:'tag'},group.bills.length+' 笔')),
     multiple?el('p',{class:'bill-meta'},'勾选同一车主的账单，可合并提交付款凭证。'):null);
    group.bills.forEach(b=>box.append(row(b,multiple)));
    if(multiple)box.append(button('合并本组待付款',()=>submitBatch(group.bills,refresh,box),'primary'));
    return box;
   }));
  }else holder.replaceChildren(...individual.map(b=>row(b,canMerge&&counts.get(b.owner_uid)>1,!grouped)));
  syncBatchChoices();
 };
 holder.addEventListener('change',e=>{
  if(merge.hidden||!e.target.matches('.batch-bill-choice'))return;
  const id=e.target.dataset.billId;
  if(e.target.checked)selectedBillIds.add(id);else selectedBillIds.delete(id);
  syncBatchChoices();
 });
 search.addEventListener('input',render);
 setMainArea('bill',view);route(carId,Boolean(carId&&view==='member'&&memberCar===carId));

 const exportEntry=typeof exportQuick==='function'?exportQuick(view,['card','extra','postage'],()=>({carId:carId||null,history:true,scope:{billIds:exportBills.map(b=>b.id)}})):null;
 panel(el('div',{class:'workflow-page bills-page'},carId?el('div',{class:'context-back'},button('‹ 返回车次',()=>detail(carId),'quiet'),button('全部账单',()=>billsPage(view),'quiet')):null,
  pageTitle(carId?'车次账单':owner?'收款管理':'我的账单',refresh,owner?button('批量补款',()=>bulkExtraPage(carId,refresh),'primary bulk-extra'):exportEntry),
  el('div',{class:'order-tools'},quick),
  el('div',{class:'bill-filter bill-search-only'},el('div',{class:'search-field page-search'},icon('find'),search)),
  extras,el('div',{class:'finance-tools'},follow,summary,owner?el('details',{class:'filter-drawer finance-setting'},el('summary',{},'收款设置与导出',icon('down')),button('设置收款信息',paymentSettingsPage,'quiet'),exportEntry):null),
  batchBox,holder,merge,el('p',{class:'fine-print'},'仅记录核款结果，不提供线上支付或自动退款。')));

 render();
}
function billingCarControls(c){
 return workflowLink('wallet','车次账单',()=>billsPage(c.is_owner?'owner':'member',c.id));
}
