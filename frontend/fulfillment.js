'use strict';

const d1StageNames={ORDERED:'已下单',IN_TRANSIT:'运输中',PARTIAL_ARRIVED:'部分到货',ARRIVED:'全部到货',CLOSED:'采购完成'};
const d1StageOrder=['ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED','CLOSED'];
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
async function addFulfillmentProgress(carId,nextStage){
 if(!nextStage){tell('采购进度已完成。');return;}
 const stage=select('d1-stage',[[nextStage,d1StageNames[nextStage]]],nextStage);
 stage.disabled=true;
 const note=textArea('d1-progress-note','',500);
 const result=await askDialog({title:'记录采购进度',message:'进度必须按“已下单 → 运输中 → 部分到货 → 全部到货 → 采购完成”的顺序记录。当前只能记录下一节点。选择“全部到货”会自动同步逐张到货登记。',summary:el('div',{},...field('下一节点',stage),...field('进度说明（可选）',note)),confirmLabel:'保存进度'});
 if(result===null)return;
 await d1Rpc('progress.add',{carId,stage:stage.value,note:note.value.trim(),commandId:crypto.randomUUID()});
 tell(nextStage==='ARRIVED'?'已记录全部到货，逐张到货已同步。':'采购进度已记录。');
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
async function undoFulfillmentProgress(carId,currentStage){
 const result=await askDialog({title:'撤回最近节点',message:'只会撤回最近一次有效采购节点，已撤回节点可重新记录。全部到货后若已有逐张到货记录，不能直接撤回。',summary:el('div',{},'最近节点：'+(d1StageNames[currentStage]||currentStage)),confirmLabel:'确认撤回'});
 if(result===null)return;
 await d1Rpc('progress.undo',{carId,commandId:crypto.randomUUID()});
 tell('已撤回最近一次采购节点。');
 await fulfillmentPage(carId);
}
async function markArrival(carId,row){
 const result=await askDialog({title:'确认小卡到货',message:'记录后会进入对应车员的囤货清单，并按车次囤货规则计算期限。',summary:el('div',{},'第'+row.claim.set_no+'套 · '+row.member+' · '+row.claim.user_name),confirmLabel:'确认到货'});
 if(result===null)return;
 await d1Rpc('arrival.mark',{carId,claimId:row.claim.claim_id,memberName:row.member,commandId:crypto.randomUUID()});
 tell('已记录到货。');
 await fulfillmentPage(carId);
}
async function fulfillmentPage(carId){
 setPageMode('app');
 const c=await b2Rpc('detail',{id:carId}),data=await d1Rpc('progress.list',{carId});
 const owner=Boolean(data.is_owner),rows=d1ClaimRows(data,owner);
 const timelineEvents=[]; const seenStages=new Set();
 for(const e of (data.events||[]).slice().sort((a,b)=>d1StageOrder.indexOf(a.stage)-d1StageOrder.indexOf(b.stage)||Date.parse(a.created_at)-Date.parse(b.created_at))){if(e.active===false){timelineEvents.push(e);continue;}if(!seenStages.has(e.stage)){seenStages.add(e.stage);timelineEvents.push(e);}}
 const timeline=timelineEvents.length?el('div',{class:'d1-timeline'},...timelineEvents.map(e=>el('div',{class:'d1-timeline-item'},el('span',{class:'tag'},e.active===false?'已撤回 · '+(d1StageNames[e.stage]||e.stage):(d1StageNames[e.stage]||e.stage)),el('small',{},formatTime(e.created_at)),e.note?el('p',{},e.note):null))):el('p',{class:'empty'},'还没有采购进度记录。');
 const arrivalList=rows.length?el('div',{class:'d1-arrivals'},...rows.map(row=>{
  const arrival=row.arrival;
  return el('div',{class:'d1-arrival-row'},el('div',{},el('strong',{},'第'+row.claim.set_no+'套 · '+row.member),el('small',{},row.claim.user_name||'参与者'),arrival?el('p',{class:'bill-meta'},'到货 '+formatTime(arrival.arrived_at)+' · '+d1FormatDue(arrival.storage_due_at)):el('p',{class:'bill-meta'},'尚未登记到货')),owner&&!arrival?button('标记到货',()=>markArrival(carId,row),'quiet'):arrival?el('span',{class:'tag'},arrival.status==='SHIPPED'?'已发货':'已入仓'):null);
 })):el('p',{class:'empty'},'当前没有可登记的有效认领卡片。');
 const summary=el('div',{class:'d1-summary'},el('div',{},el('small',{},'已到货'),el('strong',{},rows.filter(x=>x.arrival).length+' / '+rows.length)),el('div',{},el('small',{},'待到货'),el('strong',{},rows.filter(x=>!x.arrival).length+' 张')));
 const nextIndex=d1StageOrder.indexOf(data.next_stage),skipTarget=nextIndex>=0?d1StageOrder[nextIndex+1]:null;
 const progressAction=owner?el('div',{class:'d1-progress-actions'},data.next_stage?button('＋ 记录下一节点（'+d1StageNames[data.next_stage]+'）',()=>addFulfillmentProgress(carId,data.next_stage),'primary'):el('p',{class:'empty'},'采购进度已完成。'),data.next_stage&&skipTarget?button('跳过'+d1StageNames[data.next_stage],()=>skipFulfillmentProgress(carId,data.next_stage),'quiet'):null,data.current_stage?button('撤回最近节点',()=>undoFulfillmentProgress(carId,data.current_stage),'quiet'):null):null;
 panel(button('‹ 返回车次',()=>detail(carId),'quiet'),el('h1',{},'采购与到货'),el('p',{},c.title+' · 车主：'+c.owner_name),summary,owner?el('div',{class:'share-area'},el('h2',{},'采购进度'),timeline,progressAction):el('div',{class:'share-area'},el('h2',{},'采购进度'),timeline),el('div',{class:'share-area'},el('h2',{},owner?'逐张到货登记':'我的到货'),el('p',{},owner?'按套位和成员登记到货，记录会同步到对应车员。':'车主登记到货后，这里会显示到货时间和囤货期限。'),arrivalList));
}
function fulfillmentEntry(c){
 if(!c||Number(c.set_count)===0)return null;
 return el('div',{class:'share-area d1-entry'},el('h2',{},'采购与到货'),el('p',{},c.is_owner?'记录采购进度并登记每张小卡到货。':'查看车次采购进度和你已到货的小卡。'),button('打开采购与到货',()=>fulfillmentPage(c.id),'quiet'));
}
