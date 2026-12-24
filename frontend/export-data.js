'use strict';
const CardLinkExport=(()=>{
 const labels={board:'按套排表',members:'按成员排表',summary:'车员汇总',orders:'认领订单',card:'卡款账单',extra:'补款记录',arrival:'到货记录',stock:'囤货记录',postage:'补邮记录',packing:'打包清单',shipping:'发货记录'};
 const ownerOnly=new Set(['board','members','summary','packing']);
 const keys=view=>Object.keys(labels).filter(k=>view==='owner'||!ownerOnly.has(k));
 const stage={OPEN:'拼车中',FORMED:'待锁车',WAITING:'未到货',STOCK:'囤货中',REQUESTED:'已申请发货',PACKED:'已打包',SENT:'待收货',DONE:'已完成',HISTORY:'已取消'};
 const bill={UNPAID:'待付款',REJECTED:'核款未通过',PENDING_REVIEW:'待核款',PAID:'已核款',CANCELLED:'已取消',NO_PAYMENT:'无需付款'};
 const set={open:'拼车中',formed:'已成车',locked:'已锁车',cancelled:'已取消',partial_cancelled:'部分取消'};
 const date=v=>v?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(v)):'';
 const yuan=v=>v==null?'':Number(v)/100;
 const active=o=>o.status==='ACTIVE';
 const liveBill=b=>b.status!=='CANCELLED'&&Number(b.active_cents)>0;
 const effectivePaid=b=>b.status==='PAID'?Math.min(Number(b.active_cents),Number(b.confirmed_cents||0)):0;
 const parcelState=p=>p.state==='CANCELLED'?'已取消':p.received_at?'已完成':p.state==='SHIPPED'?'已发货':p.state==='PACKED'?'已打包':p.state==='QUOTE'?'待确定费用':p.pay&& !['PAID','NO_PAYMENT'].includes(p.pay)?bill[p.pay]||'补邮中':'待打包';
 const orderState=o=>active(o)?'有效':o.status==='SQUEEZED'?'被挤':o.status==='MOVED'?(o.cancel_reason==='TRANSFER'?'已转位':'已顺延'):o.cancel_reason==='CUTOFF'?'截车取消':'已取消';
 function sheets(data,view,selected,opts={}){
  if(!['owner','member'].includes(view)||selected.some(k=>!keys(view).includes(k)))throw Error('无权导出所选内容');
  if(!data||!['cars','orders','bills','parcels'].every(k=>Array.isArray(data[k])))throw Error('导出数据不完整，请重试');
  const peer=view==='owner'?'车员':'车主',carMap=new Map(data.cars.map(c=>[c.id,c.title]));
  const names=new Map();for(const c of data.cars){if(!names.has(c.title))names.set(c.title,[]);names.get(c.title).push(c.id);}
  for(const [name,ids] of names)if(ids.length>1)ids.forEach((id,i)=>carMap.set(id,name+'（'+(ids.length-i)+'）'));
  const title=(id,fallback)=>carMap.get(id)||fallback||'';
  const scope=opts.scope||{},restricted=scope.orderCards?new Map(scope.orderCards.map(x=>[x.id,new Set(x.names)])):null;
  const orders=data.orders.filter(o=>(opts.history||active(o))&&(!restricted||restricted.has(o.id))).map(o=>({...o,cards:o.cards.filter(c=>!restricted||restricted.get(o.id).has(c.name))})).filter(o=>o.cards.length);
  const billIds=scope.billIds?new Set(scope.billIds):null,parcelIds=scope.parcelIds?new Set(scope.parcelIds):null,stockIds=scope.stockIds?new Set(scope.stockIds):null;
  const parcels=data.parcels.filter(p=>(opts.history||p.state!=='CANCELLED')&&(!parcelIds||parcelIds.has(p.id)));
  const voidParcels=new Set(data.parcels.filter(p=>p.state==='CANCELLED').map(p=>p.id));
  const bills=data.bills.filter(b=>(opts.history||b.status!=='CANCELLED'&&!(b.kind==='SHIPPING'&&voidParcels.has(b.parcel_id))&&(Number(b.active_cents)>0||b.status==='NO_PAYMENT'))&&(!billIds||billIds.has(b.id)));
  const out=[];
  const add=(key,headers,rows,money=[])=>{if(selected.includes(key))out.push({name:labels[key],headers,rows,money});};
  // Each board stays independently identifiable in a single sheet. Member columns are unioned, not position-padded.
  if(selected.includes('board')||selected.includes('members')){
   const cars=data.cars;
   const members=[...new Set(cars.flatMap(c=>c.members.map(m=>m.name)))],numbers=[...new Set(cars.flatMap(c=>c.sets.map(s=>s.no)))].sort((a,b)=>a-b);
   const rows=[],trans=[];
   for(const c of cars){
    const cardNames=new Set(c.members.map(m=>m.name)),seats=new Map();
    for(const o of data.orders.filter(o=>o.car_id===c.id&&active(o)))for(const card of o.cards)seats.set(o.set_no+'|'+card.name,o.person);
    const visible=c.sets.filter(s=>opts.history||s.state!=='cancelled'),byNo=new Map(visible.map(s=>[s.no,s]));
    const vacant=(s,m)=>!seats.has(s.no+'|'+m)&&(s.state==='open'||s.state==='locked'&&s.accept_vacancies===true);
    const val=(s,m)=>{
     if(!s||!cardNames.has(m))return '不适用';
     const key=s.no+'|'+m;
     if(seats.has(key)){
      const name=seats.get(key)||'已认领';
      return ['空位','已取消','已封存','不适用'].includes(name.trim())?'车员：'+name:name;
     }
     if(s.state==='cancelled'||s.state==='partial_cancelled')return '已取消';
     return vacant(s,m)?'空位':'已封存';
    };
    const carTitle=title(c.id,c.title);
    for(const s of visible)rows.push([carTitle,s.no,set[s.state]+(s.accept_vacancies?' · 空位开放':''),...members.map(m=>val(s,m))]);
    for(const m of c.members)trans.push([carTitle,m.name,...numbers.map(n=>val(byNo.get(n),m.name)),visible.filter(s=>seats.has(s.no+'|'+m.name)).length,visible.filter(s=>vacant(s,m.name)).length]);
   }
   add('board',['车次','套号','套状态',...members],rows);
   add('members',['车次','成员',...numbers.map(n=>'第'+n+'套'),'已认领','可认领空位'],trans);
  }
  add('orders',['车次',peer,'订单编号','套号','认领成员','张数','原始卡款（元）','状态','认领时间','取消时间','取消原因','关联账单编号'],orders.map(o=>[title(o.car_id,o.title),o.person,o.id,o.set_no,o.cards.map(c=>c.name).join('、'),o.cards.length,yuan(o.cards.reduce((s,c)=>s+Number(c.cents),0)),orderState(o),date(o.created_at),date(o.cancelled_at),o.cancel_reason==='CUTOFF'?'截车':o.cancel_reason==='TRANSFER'?'转位审核通过':o.cancel_reason||'',[...new Set(o.cards.map(c=>c.bill_id).filter(Boolean))].join('、')]),[6]);
  for(const [key,kind] of [['card','CARD'],['extra','EXTRA'],['postage','SHIPPING']]){
   const status=b=>voidParcels.has(b.parcel_id)?'发货单已取消':bill[b.status]||b.status;
   add(key,['车次',peer,'费用名称','账单编号','原始金额（元）','当前有效金额（元）','历史确认金额（元）','有效已核款（元）','待付（元）','待核款（元）','同单抵扣（元）','状态','创建时间','付款截止','核款时间','付款批次编号','发货单编号','说明','驳回说明'],bills.filter(b=>b.kind===kind).map(b=>{
    const valid=liveBill(b)&&!voidParcels.has(b.parcel_id),amt=valid?Number(b.active_cents):0;
    const p=data.parcels.find(p=>p.id===b.parcel_id),carLabel=p?[...new Set(p.items.map(i=>title(i.car_id,i.car_title)))].join('、'):title(b.car_id,b.car_title);
    return [carLabel,b.person,b.title,b.id,yuan(b.original_cents),yuan(amt),yuan(b.confirmed_cents),yuan(valid?effectivePaid(b):0),yuan(['UNPAID','REJECTED'].includes(b.status)?amt:0),yuan(b.status==='PENDING_REVIEW'?amt:0),yuan(b.shipping_credit_cents||0),status(b),date(b.created_at),date(b.due_at),date(b.confirmed_at),(b.batch_ids||[]).join('、'),b.parcel_id||'',b.instruction||'',b.review_note||''];
   }),[4,5,6,7,8,9,10]);
  }
  const cards=orders.flatMap(o=>o.cards.map(c=>({o,c})));
  const cardRows=rows=>rows.map(({o,c})=>[title(o.car_id,o.title),o.person,o.id,o.set_no,c.name,date(c.arrived_at),date(c.original_due_at),date(c.due_at),stage[c.stage]||c.stage,c.parcel_id||'']);
  const cardHeaders=['车次',peer,'订单编号','套号','成员','实际到货时间','原始期限（按车次天数推算）','当前最终期限','状态','发货单编号'];
  add('arrival',cardHeaders,cardRows(cards)); // also show not-yet-arrived / withdrawn as blank arrival, never invented dates
  add('stock',cardHeaders,cardRows(cards.filter(({o,c})=>active(o)&&c.stage==='STOCK'&&(!stockIds||stockIds.has(c.arrival_id)))));
  const packRows=[],shipRows=[];
  for(const p of parcels){
   const cars=[...new Set(p.items.map(i=>title(i.car_id,i.car_title)))].join('、'),materials=(p.catalog||[]).map((m,i)=>p.quantities?.[i]?m.name+' × '+p.quantities[i]:'').filter(Boolean).join('、');
   // Cross-car parcels remain whole; never apportion their costs to individual cars.
   const pstate=parcelState(p);
   if(['待打包','已打包'].includes(pstate))for(const i of p.items)packRows.push([p.id,p.person,title(i.car_id,i.car_title),i.set_no,i.member_name,1,materials,p.memo||'',pstate,'']);
   shipRows.push([p.id,p.person,cars,p.items.length,pstate,yuan(p.postage),yuan(p.material),p.recipient||'',p.phone||'',p.province||'',p.address||'',p.carrier||'',p.tracking||'',date(p.created_at),date(p.shipped_at),date(p.received_at),p.memo||'',p.cancel_reason||'']);
  }
  add('packing',['发货单编号',peer,'来源车次','套号','成员','张数','整包包材（不要逐行相加）','分装备注','状态','线下核对'],packRows);
  add('shipping',['发货单编号',peer,'涉及车次（整包）','张数','状态','邮费（元）','包材（元）','模拟收件人','模拟电话','地区','模拟地址','快递公司','快递单号','申请时间','发货时间','收货时间','备注','取消原因'],shipRows,[5,6]);
  if(selected.includes('summary')){
   const map=new Map(),get=(row)=>{if(!map.has(row.person_ref))map.set(row.person_ref,{name:row.person,n:0,lock:0,unarrived:0,stock:0,request:0,shipped:0,card:0,extra:0,postage:0,paid:0,due:0,review:0,historical:0});return map.get(row.person_ref);};
   for(const {o,c} of cards){if(!active(o))continue;const t=get(o);t.n++;if(['OPEN','FORMED'].includes(c.stage))t.lock++;if(['OPEN','FORMED','WAITING'].includes(c.stage))t.unarrived++;if(c.stage==='STOCK')t.stock++;if(['REQUESTED','PACKED'].includes(c.stage))t.request++;if(['SENT','DONE'].includes(c.stage))t.shipped++;}
   // Summary amounts use each bill once, no payment-batch totals. Historical confirmed portion kept separate.
   for(const b of bills){const t=get(b),valid=liveBill(b)&&!voidParcels.has(b.parcel_id),amt=valid?Number(b.active_cents):0,paid=valid?effectivePaid(b):0;
    t[({CARD:'card',EXTRA:'extra',SHIPPING:'postage'})[b.kind]]+=amt;t.paid+=paid;
    if(['UNPAID','REJECTED'].includes(b.status))t.due+=amt;if(b.status==='PENDING_REVIEW')t.review+=amt;
    t.historical+=Math.max(0,Number(b.confirmed_cents||0)-paid);
   }
   add('summary',['车员','有效认领','未锁车','未到货','囤货','已申请未发货','已发货','卡款（元）','补款（元）','补邮（元）','有效已核款（元）','待付（元）','待核款（元）','其他历史确认（元）'],
    [...map.values()].map(t=>[t.name,t.n,t.lock,t.unarrived,t.stock,t.request,t.shipped,...[t.card,t.extra,t.postage,t.paid,t.due,t.review,t.historical].map(yuan)]),[7,8,9,10,11,12,13]);
  }
  return out;
 }
 return {keys,labels,sheets};
})();
if(typeof module==='object')module.exports=CardLinkExport;
