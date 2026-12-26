'use strict';
// E1.0. One claim is one order. Each member in that claim has its own arrival and parcel.
const orderStages={OPEN:'拼车中',FORMED:'待锁车',WAITING:'未到货',STOCK:'囤货中',REQUESTED:'已申请发货',PACKED:'已打包',SENT:'待收货',DONE:'已完成',HISTORY:'已取消'};
// Filters group the journey. Rows and search retain the exact stage.
function orderProgress(order,card){
 if(order.status!=='ACTIVE')return 'HISTORY';
 if(['OPEN','FORMED'].includes(card.stage))return 'WAITING';
 if(['REQUESTED','PACKED'].includes(card.stage))return 'DISPATCH';
 return card.stage;
}
function stageFor(order,card){
 if(order.status==='SQUEEZED')return '已被挤';
 if(order.status==='MOVED')return order.cancel_reason==='TRANSFER'?'已转位':'已顺延';
 if(order.cancel_reason==='CUTOFF')return '截车取消';
 return orderStages[card.stage]||'待核对';
}
function orderTotals(rows){
 const t={active:0,estimate:0,billed:0,paid:0};
 for(const {order,cards} of rows){
  if(order.status!=='ACTIVE')continue;
  for(const c of cards){
   t.active++;
   const cents=Number(c.cents);
   if(!c.bill_id){t.estimate+=cents;continue;}
   if(!billActive({status:c.bill_status}))continue;
   t.billed+=cents;
   if(c.bill_status==='PAID')t.paid+=cents;
  }
 }
 return t;
}
async function ordersPage(view=preferredRole(),options={}){
 const owner=view==='owner',peer=owner?'车员':'车主',account=me;
 let rows=await e1Rpc('orders.list',{view});
 if(account!==me)return;
 if(!Array.isArray(rows))throw Error('订单未加载，请重试');
 let numberingUnavailable=false;
 const byCar=new Map(rows.map(o=>[o.car_id,o.title]));
 if(new Set(byCar.values()).size<byCar.size){
  let ids=publicationOrder.get(account);
  if(!ids||ids.filter(id=>byCar.has(id)).length!==byCar.size){
   try{ids=(await publishedCars()).map(c=>c.id);}catch{ids=[];}
   if(account!==me)return;
  }
  const ordered=ids.filter(id=>byCar.has(id));
  if(ordered.length===byCar.size){
   const titles=carTitles(ordered.map(id=>({id,title:byCar.get(id)})));
   rows=rows.map(o=>({...o,title:titles.get(o.car_id)}));
  }else numberingUnavailable=true;
 }
 const labels=new Map(),names=new Map();
 for(const o of rows){
  if(!names.has(o.person))names.set(o.person,new Set());
  names.get(o.person).add(o.person_ref);
 }
 for(const o of rows)labels.set(o.person_ref,o.person+(names.get(o.person).size>1?' · '+o.person_ref.slice(0,8):''));
 const people=[...labels].map(([id,name])=>[id,name]);
 const cars=[...new Map(rows.map(o=>[o.car_id,o.title]))];
 const query=input('orders-search',options.query||'','search',{placeholder:peer+'、车次、成员、状态或订单号','aria-label':'搜索订单和小卡',autocomplete:'off'});
 function dropdown(key,name,choices){
  const value=choices.some(([id])=>id===options[key])?options[key]:choices[0][0];
  const node=select('orders-'+key,choices,value);
  node.setAttribute('aria-label',name);
  return node;
 }
 const car=dropdown('car','筛选车次',[['','全部车次'],...cars,...(options.fromCar&&options.car&&!cars.some(([id])=>id===options.car)?[[options.car,'当前车次']]:[])]);
 if(options.fromCar)car.hidden=true;
 const person=dropdown('person','筛选'+peer,[['','全部'+peer],...people]);
 const choices=[['ACTIVE',owner?'有效订单':'有效车位'],['WAITING','未到货'],['STOCK','囤货中'],
  ['DISPATCH','待发货'],['SENT','待收货'],['DONE','已完成'],['HISTORY','取消与变动']];
 const inScope=o=>(!car.value||o.car_id===car.value)&&(!person.value||o.person_ref===person.value);
 const status=dropdown('status','筛选小卡进度',choices);status.hidden=true;
 const progressBar=el('div',{class:'progress-filter'});
 function syncChoices(preserve=false){
  const present=new Set(rows.filter(inScope).flatMap(o=>o.cards.map(c=>orderProgress(o,c))));
  const current=status.value;
  if(preserve)present.add(current);
  status.replaceChildren(...choices.filter(([key])=>key==='ACTIVE'||present.has(key))
   .map(([value,label])=>el('option',{value},label)));
  status.value=present.has(current)?current:'ACTIVE';
  progressBar.replaceChildren(filterTabs(status,Array.from(status.options,o=>[o.value,o.textContent]),'小卡进度',key=>{status.value=key;status.dispatchEvent(new Event('change'));}));
 }
 syncChoices(true);
 const groups=el('div',{class:'ledger-groups'}),summary=el('div',{class:'ledger-summary','aria-live':'polite'}),summaryLabel=el('summary',{},'卡款概况');
 const amountFold=el('details',{class:'summary-fold order-amount-fold'},summaryLabel,summary,el('small',{class:'ledger-note'},'金额仅统计筛选范围内已出账的有效卡款，补款和邮费请看账单。'));
 let group=options.group||'car',exportRows=[];
 const state=()=>({query:query.value,car:car.value,person:person.value,status:status.value,group,fromCar:options.fromCar});
 const refresh=()=>ordersPage(view,state());
 const by=sectionTabs([['car','按车次'],['person','按'+peer]],group,id=>{
  group=id;
  for(const b of by.children)b.dataset.key===id?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current');
  draw();
 },'订单分组');
 const reset=button('重置',()=>{query.value=person.value='';car.value=options.fromCar?options.car||'':'';status.value='ACTIVE';syncChoices();draw();},'quiet');
 function matches(o,c){
  return status.value==='ACTIVE'?o.status==='ACTIVE':orderProgress(o,c)===status.value;
 }
 function draw(){
  const q=query.value.trim().toLowerCase(),map=new Map(),found=[];
  for(const order of rows){
   if(!inScope(order))continue;
   const base=[labels.get(order.person_ref),order.title,order.artist,order.id].join(' ').toLowerCase();
   const cards=order.cards.filter(c=>matches(order,c)&&(!q||base.includes(q)||[c.name,stageFor(order,c),
    choices.find(([key])=>key===orderProgress(order,c))?.[1],
    billStatus[c.bill_status],c.bill_status==='PAID'?'已核款':'',owner&&['UNPAID','REJECTED'].includes(c.bill_status)?'待收款':'',
    !c.bill_id&&order.status==='ACTIVE'?'未出账':''].join(' ').toLowerCase().includes(q)));
   if(!cards.length)continue;
   const key=group==='car'?order.car_id:order.person_ref;
   if(!map.has(key))map.set(key,[]);
   const pair={order,cards};map.get(key).push(pair);found.push(pair);
  }
  exportRows=found;
  const t=orderTotals(found);
  const metric=(label,value)=>el('div',{},el('small',{},label),el('strong',{},value));
  summary.replaceChildren(metric('有效小卡',t.active+' 张'),metric(owner?'应收卡款':'应付卡款',cash(t.billed)),
   metric('已核款',cash(t.paid)),metric(owner?'待收及待核':'待付及待核',cash(t.billed-t.paid)));
  summary.hidden=!found.length||!t.active;amountFold.hidden=summary.hidden;
  summaryLabel.textContent='筛选结果 · '+t.active+' 张有效小卡 · 卡款概况';
  syncFilterTabs(progressBar.firstElementChild,status.value);
  groups.replaceChildren();
  if(!map.size)groups.append(el('p',{class:'empty'},rows.length?'没有符合条件的记录。':owner?'还没有车员上车。':'还没有上车记录。'));
  for(const [id,items] of map){
   const first=items[0].order,totals=orderTotals(items);
   const title=group==='car'?first.title:labels.get(id);
   const sub=items.length+' 笔 · '+totals.active+' 张有效'+(totals.estimate?' · 未出账预计 '+cash(totals.estimate):'');
   groups.append(el('section',{class:'ledger-group'},
    el('div',{class:'ledger-heading'},el('h2',{},title),el('small',{},sub)),
    items.map(({order,cards})=>orderEntry(order,cards,group==='car'?labels.get(order.person_ref):order.title,view,refresh,options.focus))));
  }
  reset.hidden=!q&&(!car.value||!!options.fromCar)&&!person.value&&status.value==='ACTIVE';
 }
 for(const filter of [car,person])filter.addEventListener('change',()=>{syncChoices();draw();});
 status.addEventListener('change',draw);
 query.addEventListener('input',draw);
 setPageMode('app');route();setMainArea('orders',view);
 const transferEntry=typeof transferPage==='function'?workflowLink('transfer',owner?'转位审核':'我的转位',()=>transferPage(view)):null;
 const advanced=el('details',{class:'filter-drawer',open:!!(options.person||options.group==='person'||options.car&&!options.fromCar)},el('summary',{},'车次、'+peer+'与分组筛选',icon('down')),
  el('div',{class:'ledger-filters'},car,person,status),el('div',{class:'ledger-bar'},by,reset));
 const exportEntry=typeof exportQuick==='function'?exportQuick(view,owner?['orders','summary','arrival','stock']:['orders','arrival','stock'],()=>({carId:car.value||null,history:status.value==='HISTORY',scope:{orderCards:exportRows.map(({order,cards})=>({id:order.id,names:cards.map(c=>c.name)}))}})):null;
 panel(el('div',{class:'workflow-page orders-page'},options.fromCar?el('div',{class:'context-back'},button('‹ 返回车次',()=>detail(options.car),'quiet'),button('查看全部'+(owner?'订单':'小卡'),()=>ordersPage(view),'quiet')):null,
  pageTitle(options.fromCar?(owner?'本车订单':'本车小卡'):owner?'订单管理':'我的小卡',refresh,exportEntry),
  options.fromCar?el('p',{class:'context-name'},cars.find(([id])=>id===options.car)?.[1]||'当前车次'):null,
  progressBar,el('div',{class:'search-field page-search'},icon('find'),query),advanced,
  transferEntry,numberingUnavailable?el('p',{class:'ledger-note',role:'status'},'暂时无法核对发布时间，重名车次未编号。请刷新后重试。'):null,
  amountFold,groups));

 draw();
}
function orderEntry(o,cards,title,view,refresh,focus){
 const owner=view==='owner',all=o.cards,active=o.status==='ACTIVE',lines=el('div',{class:'ledger-lines'});
 const actions=el('div',{class:'ledger-actions'},button('查看排表',()=>detail(o.car_id,false,'board','manage',null,o.title),'quiet'));
 const bills=new Set(),parcels=new Set();
 for(const c of all){
  const pay=c.bill_status?billStatus[c.bill_status]:active?'未出账':'';
  const when=[[c.arrived_at,'到货'],[c.stage==='STOCK'&&c.due_at,'囤货到期'],[c.shipped_at,'发货'],[c.received_at,'收货']]
   .filter(([date])=>date).map(([date,verb])=>verb+' '+formatTime(date));
  lines.append(el('div',{class:'ledger-card'},el('strong',{},c.name),
   el('span',{},cash(c.cents)),el('span',{},[stageFor(o,c),pay].filter(Boolean).join(' · ')),
   when.length?el('small',{},when.join(' · ')):null));
  if(c.bill_id)bills.add(c.bill_id);
  if(c.parcel_id)parcels.add(c.parcel_id);
 }
 for(const id of bills)actions.append(button('卡款账单'+(bills.size>1?' · '+all.filter(c=>c.bill_id===id).map(c=>c.name).join('、'):''),()=>messageBillPage({kind:'CARD',payload:{bill_id:id}},view,null,{label:owner?'‹ 返回订单':'‹ 返回我的小卡',open:refresh}),'quiet'));
 for(const id of parcels)actions.append(button('发货单 · '+all.filter(c=>c.parcel_id===id).map(c=>c.name).join('、'),()=>messageParcelPage(id,[view],false,false,{label:owner?'‹ 返回订单':'‹ 返回我的小卡',open:refresh}),'quiet'));
 if(active&&o.locked_at)actions.append(button('下单与到货进度',()=>fulfillmentPage(o.car_id,{label:owner?'‹ 返回订单':'‹ 返回我的小卡',open:refresh}),'quiet'));
 if(view==='member'&&all.some(c=>c.stage==='STOCK'))actions.append(button('查看囤货',()=>shippingPage('stock','ALL',all.find(c=>c.stage==='STOCK').arrival_id),'quiet'));
 if(view==='member'&&typeof transferEligible==='function'&&transferEligible(o))actions.append(button('发起转位',()=>transferStart(o),'quiet'));
 if(o.can_cancel)actions.append(button(owner?'取消车位':'退车',async()=>{
  const reason=await askDialog({title:owner?'取消整笔车位？':'确认整笔退车？',message:'将取消这笔上车记录的全部 '+all.length+' 张小卡。已付款记录会保留，系统不会自动退款。',
   summary:el('div',{},o.title+' · 第'+o.set_no+'套 · '+o.person+' · '+all.map(c=>c.name).join('、')),
   reasonLabel:owner?'取消原因':'退车原因',confirmLabel:owner?'确认取消车位':'确认退车',danger:true});
  if(!reason)return;
  await b2Rpc('orders.cancel',{view,carId:o.car_id,claimId:o.id,revision:o.revision,reason,commandId:crypto.randomUUID()});
  try{await refresh();tell('车位已取消，可在「取消与变动」查看。');}catch{tell('已取消，请刷新订单。');}
 },'quiet'));
 const reason={CUTOFF:'截车时未成车',SET_REDUCED:'车主减套',TRANSFER:'转位审核通过'}[o.cancel_reason]||o.cancel_reason;
 const content=el('div',{class:'ledger-detail'},el('small',{},'订单号 '+o.id+' · '+formatTime(o.created_at)),
  cards.length!==all.length?el('p',{},'筛选命中 '+cards.length+' 张，以下为整笔上车记录。'):null,lines,
  !active&&reason?el('p',{},'变动原因 · '+reason):null,actions);
 const stages=[...new Set(cards.map(c=>stageFor(o,c)))];
 const amount=cards.reduce((n,c)=>n+Number(c.cents),0);
 return orderRow(title+' · 第'+o.set_no+'套',cards.map(c=>c.name).join('、'),
  active?(cards.some(c=>!c.bill_id)?'预计 ':'')+cash(amount):'',stages.length>1?'多种进度':stages[0],
  active?'live-tag':'muted-tag',content,focus===o.id,active?(cards.some(c=>c.bill_id&&['UNPAID','REJECTED'].includes(c.bill_status))?(owner?'查看待收款':'查看待付款'):!owner&&cards.some(c=>c.stage==='STOCK')?'申请发货':!owner&&cards.some(c=>c.stage==='SENT')?'查看快递':null):null);
}

// Probe only the revision while the board is in use. Never discard form contents.
function watchBoard(car,box,reload){
 const page=root.firstElementChild,account=me,view=activeRole;
 const clock=Date.parse(car.server_now)||Date.now(),due=Date.parse(car.cutoff)-clock;
 const hint=el('div',{class:'board-hint',role:'status',hidden:true});
 (page.querySelector('.car-related')||page.querySelector('.car-overview'))?.after(hint);
 let stopped=false,pending=false,timer,deadline,last=performance.now();
 const here=()=>!stopped&&root.firstElementChild===page&&me===account&&activeRole===view;
 const safe=()=>here()&&!working&&document.visibilityState!=='hidden'&&!document.querySelector('dialog[open]')
  &&!page.hasAttribute('data-edited')&&![...(box?.querySelectorAll('.claim-quantity')||[])].some(node=>Number(node.textContent)>0);
 function notice(text){hint.hidden=false;hint.textContent=text;}
 function activity(){
  if(stopped||timer||!hint.hidden)return;
  timer=setTimeout(()=>{timer=null;void check();},Math.max(1000,15000-(performance.now()-last)));
 }
 async function check(force=false){
  if(!here()||pending||document.visibilityState==='hidden'||working)return;
  if(!force&&performance.now()-last<750&&due>1000)return;
  pending=true;last=performance.now();
  try{
   const next=await e1Rpc('board.check',{id:car.id});
   if(!here())return;
   if(next.revision===car.revision&&next.closed===(due<=0)){hint.hidden=true;return;}
   if(safe()){
    const y=window.scrollY;
    await reload(safe);
    if(!here()){if(me===account&&view===activeRole&&y&&root.querySelector('.seat-table'))window.scrollTo(0,y);return;}
   }
   notice('排表有更新，已保留当前输入。请点顶部刷新查看最新排表。');
  }catch{if(here())notice('排表同步暂时失败，请点顶部刷新重试。');}
  finally{pending=false;}
 }
 function atCutoff(){
  if(!here()||document.visibilityState==='hidden')return;
  const left=due-(performance.now()-start);
  if(left>0)deadline=setTimeout(atCutoff,Math.min(left+100,2147483647));
  else if(pending||working)deadline=setTimeout(atCutoff,1000);
  else void check(true);
 }
 const start=performance.now();
 if(due>0)atCutoff();
 activity();
 return {activity,check,stop(){stopped=true;clearTimeout(timer);clearTimeout(deadline);}};
}
