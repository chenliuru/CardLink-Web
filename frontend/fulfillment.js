'use strict';

const d1StageNames={ORDERED:'已下单',IN_TRANSIT:'运输中',PARTIAL_ARRIVED:'部分到货',ARRIVED:'全部到货'};
const d1StageOrder=['ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED'];
async function d1Rpc(action,p={}){
 const r=await db.rpc('cl_web_d1',{p_action:action,p});
 if(r.error){const e=r.error;throw Error([e.message,e.details,e.hint].filter(Boolean).join(' · ')||'履约服务暂不可用');}
 return r.data;
}
function d1ArrivalKey(claimId,member){return claimId+'|'+member;}
function d1FormatDue(value){
 const time=Date.parse(value),now=Date.now();
 if(!Number.isFinite(time))return '期限待计算';
 const label=formatTime(value);return time<now?'已到期 · '+label:'囤货至 '+label;
}
function d1ClaimRows(data,owner){
 const arrivals=new Map((data.arrivals||[]).map(x=>[d1ArrivalKey(x.claim_id,x.member_name),x]));
 const rows=[];
 for(const claim of data.claims||[]){
  for(const member of claim.member_ids||[]){
   const arrival=arrivals.get(d1ArrivalKey(claim.claim_id,member));
   rows.push({claim,member,arrival});
  }
 }
 return rows;
}
async function addFulfillmentProgress(carId,nextStages,rows=[]){
 const stages=Array.isArray(nextStages)?nextStages.filter(Boolean):[nextStages].filter(Boolean);
 if(!stages.length){tell('下单与到货进度已完成。');return;}
 const stage=select('d1-stage',stages.map(x=>[x,d1StageNames[x]]),stages[0]);
 const note=textArea('d1-progress-note','',500);
 const candidates=(rows||[]).filter(row=>!row.arrival);
 const selection=el('div',{class:'d1-partial-selection'});
 const orderProofBox=el('div',{class:'d1-order-proof'});
 const proofFile=el('input',{id:'d1-order-proof-file',type:'file',accept:'image/jpeg,image/png,image/webp'});
 const proofPreview=el('div',{class:'image-preview'});
 let orderProof='',processing=false,revision=0;
 proofFile.addEventListener('change',async()=>{
  const version=++revision,file=proofFile.files?.[0];
  orderProof='';processing=Boolean(file);
  proofPreview.textContent=file?'正在处理截图…':'';
  if(!file)return;
  try{
   const image=await imageData(file,1600);
   if(version!==revision)return;
   orderProof=image;
   proofPreview.replaceChildren(el('img',{src:image,alt:'待上传下单截图',class:'bill-proof-image'}));
  }catch(e){
   if(version===revision){proofFile.value='';proofPreview.textContent=e.message;}
  }finally{if(version===revision)processing=false;}
 });
 const renderSelection=()=>{
  selection.replaceChildren();
  orderProofBox.replaceChildren();
  if(stage.value==='ORDERED'){
   orderProofBox.append(el('p',{},'有有效车位的车员可以查看截图。请先遮挡姓名、电话、地址和订单号。'),el('label',{for:proofFile.id},'下单截图（必传）'),proofFile,proofPreview);
   return;
  }
  if(stage.value!=='PARTIAL_ARRIVED')return;
  if(!candidates.length){selection.append(el('p',{class:'empty'},rows.some(r=>r.arrival?.status==='IN_STORAGE')?'所有套位已有登记。请返回并点“重新选择到货卡片”，将需要重选的小卡改为待到货。':'当前没有可选择的未到货套位。'));return;}
  selection.append(el('p',{},'请选择本次已经到货的套位，保存后会同步登记到货。'));
  for(const row of candidates){
   const key=d1ArrivalKey(row.claim.claim_id,row.member);
   selection.append(el('label',{class:'consent d1-partial-choice-row'},el('input',{type:'checkbox',class:'d1-partial-choice','data-claim-id':row.claim.claim_id,'data-member-name':row.member,value:key}),`第${row.claim.set_no}套 · ${row.member} · ${row.claim.user_name||'参与者'}`));
  }
 };
 stage.addEventListener('change',renderSelection);renderSelection();
 const validate=()=>{
  if(stage.value==='ORDERED'&&processing)return '截图处理中，请稍候再保存。';
  if(stage.value==='ORDERED'&&!orderProof)return '请上传下单截图。';
  if(stage.value==='PARTIAL_ARRIVED'&&!selection.querySelector('.d1-partial-choice:checked'))return '请至少选择一张已到货小卡。';
 };
 const message=stages.length>1?'勾选本批到货的小卡，或选择“全部到货”登记剩余小卡。':({
  ORDERED:'保存后，车员可以在下单与到货进度中查看下单截图。',
  IN_TRANSIT:'确认订单已发出，进入运输中。',
  ARRIVED:'系统将登记所有尚未到货的小卡，保留已有的到货时间。'
 })[stage.value];
 const result=await askDialog({title:'记录下单与到货进度',message,validate,summary:el('div',{},...field('下一节点',stage),selection,orderProofBox,...field('进度说明（可选）',note)),confirmLabel:'保存进度'});
 if(result===null)return;
 const arrivals=stage.value==='PARTIAL_ARRIVED'?[...selection.querySelectorAll('.d1-partial-choice:checked')].map(x=>({claimId:x.dataset.claimId,memberName:x.dataset.memberName})):[];
 await d1Rpc('progress.add',{carId,stage:stage.value,note:note.value.trim(),arrivals,orderProof,commandId:crypto.randomUUID()});
 tell(stage.value==='ARRIVED'?'已记录全部到货，逐张到货已同步。':stage.value==='PARTIAL_ARRIVED'?'已记录部分到货，所选套位已同步登记。':'下单与到货进度已记录。');
 await fulfillmentPage(carId);
}
async function skipFulfillmentProgress(carId,nextStage){
 const nextIndex=d1StageOrder.indexOf(nextStage),target=d1StageOrder[nextIndex+1];
 if(!target){tell('当前节点不能再跳过。');return;}
 const reason=textArea('d1-skip-note','',500);
 const result=await askDialog({title:'跳过采购节点',message:'仅允许跳过当前下一个节点，系统会记录跳过原因并直接进入下一节点。',summary:el('div',{},el('p',{},'将跳过：'+d1StageNames[nextStage]),...field('跳过原因（必填）',reason)),confirmLabel:'确认跳过'});
 if(result===null)return;
 if(!reason.value.trim()){tell('请填写跳过原因。');return;}
 await d1Rpc('progress.skip',{carId,stage:target,note:reason.value.trim(),commandId:crypto.randomUUID()});
 tell('已跳过'+d1StageNames[nextStage]+'，进入'+d1StageNames[target]+'。');
 await fulfillmentPage(carId);
}
async function viewOrderProof(proofId){
 const value=await d1Rpc('orderproof.get',{proofId});
 const img=el('img',{src:value.image,alt:'车主下单截图',class:'bill-proof-image'});
 await askDialog({title:'车主下单截图',message:'仅当前车次参与者和车主可以查看。',summary:img,confirmLabel:'关闭'});
}
function arrivalCorrections(rows){
 const box=el('div',{class:'d1-partial-selection'});
 const entries=rows.map(({arrival,claim,member})=>{
  const check=el('input',{type:'checkbox',class:'d1-reopen-choice',value:arrival.id});
  const label=el('label',{class:'consent d1-partial-choice-row'},check,
   '第'+claim.set_no+'套 · '+member+' · '+(claim.user_name||'参与者'));
  return {check,label};
 });
 if(entries.length){
  box.append(el('p',{},'以下为手动或其他历史登记。勾选后也会移出囤货，未选的保留。'));
  if(entries.length>1){
   const all=el('input',{type:'checkbox',id:'d1-reopen-all'});
   all.addEventListener('change',()=>entries.forEach(x=>x.check.checked=all.checked));
   for(const {check} of entries)check.addEventListener('change',()=>{all.checked=entries.every(x=>x.check.checked);});
   box.append(el('label',{class:'consent d1-partial-choice-row'},all,'全部重选（'+entries.length+' 张）'));
  }
  box.append(...entries.map(x=>x.label));
 }
 return {box,ids:()=>entries.filter(x=>x.check.checked).map(x=>x.check.value)};
}
async function undoFulfillmentProgress(carId,data,rows){
 const {current_stage:currentStage,current_event_id:expectedEventId}=data;
 const isArrival=['ARRIVED','PARTIAL_ARRIVED'].includes(currentStage);
 const priorPartial=data.events?.some(e=>e.active!==false&&e.stage==='PARTIAL_ARRIVED'&&e.id!==expectedEventId);
 const automatic=rows.filter(r=>r.arrival?.undo_with_stage);
 const optional=arrivalCorrections(isArrival&&!priorPartial?rows.filter(r=>r.arrival?.status==='IN_STORAGE'&&!r.arrival.undo_with_stage):[]);
 const message=isArrival?'同步撤回本批自动登记的 '+automatic.length+' 张小卡，恢复为待到货。'+(priorPartial?'此前部分到货和手动登记会保留。':''):'仅撤回最近一次有效采购节点。';
 const result=await askDialog({title:'撤回最近节点',message,summary:el('div',{},'最近节点：'+d1StageNames[currentStage],optional.box),confirmLabel:'确认撤回'});
 if(result===null)return;
 const ids=optional.ids();
 const response=await d1Rpc('progress.undo',{carId,expectedEventId,...(ids.length?{reopenIds:ids}:{}),commandId:crypto.randomUUID()});
 await fulfillmentPage(carId);
 tell(isArrival?'已撤回'+d1StageNames[currentStage]+'，'+response.reopened_count+' 张恢复为待到货。':'已撤回最近一次采购节点。');
}
async function reopenArrivals(carId,data,rows){
 const selected=arrivalCorrections(rows);
 const result=await askDialog({title:'重新选择到货卡片',message:'当前进度为运输中。选择需要改回待到货的小卡，确认后可在“部分到货”中重新勾选。',summary:selected.box,validate:()=>selected.ids().length?'':'请至少勾选一张小卡。',confirmLabel:'改为待到货'});
 if(result===null)return;
 const response=await d1Rpc('arrival.reopen',{carId,expectedEventId:data.current_event_id,reopenIds:selected.ids(),commandId:crypto.randomUUID()});
 await fulfillmentPage(carId);
 tell(response.reopened_count+' 张已恢复为待到货，可以重新记录部分到货。');
}
async function markArrival(carId,row){
 const result=await askDialog({title:'确认小卡到货',message:'记录后会进入对应车员的囤货清单，并按车次囤货规则计算期限。',summary:el('div',{},'第'+row.claim.set_no+'套 · '+row.member+' · '+row.claim.user_name),confirmLabel:'确认到货'});
 if(result===null)return;
 await d1Rpc('arrival.mark',{carId,claimId:row.claim.claim_id,memberName:row.member,commandId:crypto.randomUUID()});
 tell('已记录到货。');
 await fulfillmentPage(carId);
}
function fulfillmentTimeline({events=[],current_stage,current_event_id}){
 // Only the display is deduplicated. Undo still uses the full server response.
 const latest=new Map();
 for(const e of events||[]){
  if(e.active===false||!d1StageOrder.includes(e.stage))continue;
  const previous=latest.get(e.stage);
  if(current_event_id&&previous?.id===current_event_id)continue;
  if(!previous||(current_event_id&&e.id===current_event_id)||Date.parse(e.created_at)>=Date.parse(previous.created_at)){
   latest.set(e.stage,e);
  }
 }
 const visible=d1StageOrder.map(stage=>latest.get(stage)).filter(Boolean);
 if(!visible.length)return el('p',{class:'empty'},'暂无下单与到货进度。');
 const current=latest.get(current_stage)||visible[visible.length-1];
 return el('div',{class:'d1-timeline'},...visible.map(e=>
  el('div',{class:'d1-timeline-item','aria-current':e===current?'step':null},
   el('span',{class:'tag'},(e===current?'当前 · ':'')+d1StageNames[e.stage]),
   el('small',{},formatTime(e.created_at)),
   e.note?el('p',{},e.note):null,
   e.order_proof?button('查看下单截图',()=>viewOrderProof(e.order_proof.id),'quiet'):null)
 ));
}
async function fulfillmentPage(carId,origin=null){
 setPageMode('app');
 const c=await b2Rpc('detail',{id:carId}),data=await d1Rpc('progress.list',{carId});
 const owner=Boolean(data.is_owner)&&!await viewingOwnCarAsMember(c);
 setMainArea('car',owner?'owner':'member');
 const rows=d1ClaimRows(data,owner).filter(row=>owner||!data.is_owner||row.claim.user_uid===me.uid);
 const timeline=fulfillmentTimeline(data);
 const arrivalList=rows.length?el('div',{class:'d1-arrivals'},...rows.map(row=>{
  const arrival=row.arrival;
  return el('div',{class:'d1-arrival-row'},el('div',{},el('strong',{},'第'+row.claim.set_no+'套 · '+row.member),el('small',{},row.claim.user_name||'参与者'),arrival?el('p',{class:'bill-meta'},'到货 '+formatTime(arrival.arrived_at)+(arrival.status==='SHIPPED'?'':' · '+d1FormatDue(arrival.storage_due_at))):el('p',{class:'bill-meta'},'尚未登记到货')),owner&&!arrival&&['PARTIAL_ARRIVED','ARRIVED'].includes(data.current_stage)?button('标记到货',()=>markArrival(carId,row),'quiet'):arrival?el('span',{class:'tag'},arrival.status==='SHIPPED'?'已发货':'已入仓'):null);
 })):el('p',{class:'empty'},'当前没有可登记的有效车位的小卡。');
 const summary=el('div',{class:'d1-summary'},el('div',{},el('small',{},'已到货'),el('strong',{},rows.filter(x=>x.arrival).length+' / '+rows.length)),el('div',{},el('small',{},'待到货'),el('strong',{},rows.filter(x=>!x.arrival).length+' 张')));
 const nextStages=(Array.isArray(data.next_stages)?data.next_stages:[data.next_stage]).filter(x=>d1StageOrder.includes(x));
 const canSkipPartial=data.current_stage==='IN_TRANSIT'&&nextStages.includes('PARTIAL_ARRIVED')&&nextStages.includes('ARRIVED');
 const corrections=owner&&data.current_stage==='IN_TRANSIT'?rows.filter(r=>r.arrival?.status==='IN_STORAGE'):[];
 const progressAction=owner?el('div',{class:'d1-progress-actions'},nextStages.length?button(nextStages.length>1?'＋ 记录下单与到货进度（可选部分到货）':'＋ 记录下一节点（'+d1StageNames[nextStages[0]]+'）',()=>addFulfillmentProgress(carId,nextStages,rows),'primary'):null,canSkipPartial?button('直接记录全部到货',()=>addFulfillmentProgress(carId,['ARRIVED'],rows),'quiet'):null,corrections.length?button('重新选择到货卡片',()=>reopenArrivals(carId,data,corrections),'quiet'):null,data.current_stage?button('撤回最近节点',()=>undoFulfillmentProgress(carId,data,rows),'quiet'):null):null;
 const tabChoices=[['board',owner?'排表与车位':'排表与上车'],...(owner?[['manage','锁车与套数']]:[]),['info','车规与价格'],['arrival','到货进度']];
 const nav=sectionTabs(tabChoices,'arrival',key=>key==='arrival'?fulfillmentPage(carId):detail(carId,false,key),'车次详情');
 panel(el('div',{class:'workflow-page arrival-page'},el('div',{class:'context-back'},button(origin?.label||'‹ 返回车次',origin?.open||(()=>detail(carId)),'quiet')),pageTitle('下单与到货',()=>fulfillmentPage(carId,origin),typeof exportQuick==='function'?exportQuick(owner?'owner':'member',['arrival'],()=>({carId,history:false})):null),el('p',{class:'context-name'},c.title+' · 车主：'+c.owner_name),nav,
  summary,el('section',{class:'workflow-section'},el('h2',{},'下单与到货进度'),progressAction,timeline,data.current_stage==='ARRIVED'?el('p',{class:'status'},'已全部到货，下一阶段为发货进度。'):null),
  el('section',{class:'workflow-section'},el('h2',{},owner?'逐张到货登记':'我的到货'),arrivalList),
  workflowLink('truck',owner?'发货管理':'我的囤货 · 跨车次合邮',()=>shippingPage(owner?'owner':'stock'))));

}
function fulfillmentEntry(c){
 if(!c||Number(c.set_count)===0)return null;
 return toolButton('box','下单与到货',leaveDraft(()=>fulfillmentPage(c.id)),'quiet');
}
