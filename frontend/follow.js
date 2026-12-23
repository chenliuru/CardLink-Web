'use strict';
// E1.2. All recipient identity and eligibility checks happen again on the server.
async function followRpc(action,p={}){
 const res=await db.rpc('cl_web_e12',{p_action:'follow.'+action,p});
 if(res.error)throw Error(res.error.message||'催款服务暂不可用');
 return res.data;
}
const followKinds={CARD:'卡款',EXTRA:'补款',SHIPPING:'补邮'};
const followTotal=rows=>rows.reduce((sum,b)=>sum+b.active_cents,0);
function followGroups(rows){
 const groups=new Map();
 for(const b of rows){
  if(!groups.has(b.ref))groups.set(b.ref,[]);
  groups.get(b.ref).push(b);
 }
 return [...groups.values()];
}
async function followPage(carId=null,back=()=>billsPage('owner'),state={},receipt=null){
 const account=me;
 if(preferredRole()!=='owner')return;
 const rows=await followRpc('list');
 if(account!==me||preferredRole()!=='owner')return;
 if(!Array.isArray(rows))throw Error('待收款清单加载失败，请重试');
 const cars=new Map([...rows].sort((a,b)=>Date.parse(b.published)-Date.parse(a.published)).map(b=>[b.car_id,b.car]));
 const car=select('follow-car',[['','全部车次'],...cars],carId||'');
 if(carId&&!cars.has(carId)){
  car.append(el('option',{value:carId},'当前车次'));car.value=carId;
 }
 car.setAttribute('aria-label','筛选车次');
 const kind=select('follow-kind',[['','全部费用'],...Object.entries(followKinds)],state.kind||'');
 kind.setAttribute('aria-label','筛选费用类型');
 const search=input('follow-search',state.query||'','search',{placeholder:'搜索车员、车次或费用名称','aria-label':'搜索待收款'});
 const bar=el('div',{class:'order-tools'}),summary=el('div',{class:'follow-summary'});
 const list=el('div',{class:'follow-list'}),all=el('input',{type:'checkbox',id:'follow-all'});
 const send=button('预览催款',preview,'primary follow-send');
 let status=state.status||'all',shown=[],checks=[];
 const source=state.scope?new Set(state.scope):null;
 const options=()=>({status,kind:kind.value,query:search.value,scope:state.scope});
 const reload=()=>followPage(car.value,back,options());
 const selected=()=>checks.filter(x=>x.check.checked).map(x=>x.bill);
 function update(){
  const picked=selected();
  all.checked=!!checks.length&&picked.length===checks.length;
  all.indeterminate=picked.length>0&&!all.checked;all.disabled=!checks.length;
  for(const box of list.children){
   const person=box.querySelector('.follow-person');
   if(!person)continue;
   const eligible=box.querySelectorAll('.follow-item:not(:disabled)').length;
   const n=box.querySelectorAll('.follow-item:checked').length;
   person.checked=!!n&&n===eligible;person.indeterminate=n>0&&n<eligible;person.disabled=!eligible;
  }
  send.disabled=!picked.length;
  send.textContent=picked.length?'预览催款 · '+followGroups(picked).length+' 人 · '+cash(followTotal(picked)):'请选择待提醒的账单';
 }
 all.addEventListener('change',()=>{for(const x of checks)x.check.checked=all.checked;update();});
 function group(items){
  const person=el('input',{type:'checkbox',class:'follow-person','aria-label':'选择 '+items[0].name});
  const groupChecks=[];
  const lines=items.map(b=>{
   const check=el('input',{type:'checkbox',class:'follow-item',disabled:b.reminded});
   if(!b.reminded){checks.push({check,bill:b});groupChecks.push(check);}
   check.addEventListener('change',update);
   return el('div',{class:'follow-line'},
    el('label',{},check,el('span',{},b.car+' · '+billTitle(b),
     el('small',{},followKinds[b.kind]+' · '+formatTime(b.due_at).replace(/:\d\d$/,'')+' 截止')),
     el('strong',{},cash(b.active_cents))),
    el('div',{class:'follow-flags'},
     b.overdue?el('span',{class:'bill-warning'},'已逾期'):null,
     b.status==='REJECTED'?el('span',{class:'bill-warning'},'凭证已驳回'):null,
     b.last_sent?el('small',{},b.reminded?'今日已提醒':'上次提醒 '+formatTime(b.last_sent)):null,
     button('查看账单',()=>messageBillPage({kind:'BILL',payload:{bill_id:b.id}},'owner',reload),'quiet')));
  });
  person.addEventListener('change',()=>{for(const c of groupChecks)c.checked=person.checked;update();});
  return el('section',{class:'follow-person-box'},
   el('label',{},person,el('strong',{},items[0].name),el('small',{},items.length+' 笔 · '+cash(followTotal(items)))),lines);
 }
 function draw(){
  checks=[];
  const q=search.value.toLowerCase().trim();
  const scope=rows.filter(b=>(!source||source.has(b.id))&&(!car.value||car.value===b.car_id)&&(!kind.value||kind.value===b.kind)&&
   [b.name,b.car,billTitle(b),followKinds[b.kind]].some(t=>t?.toLowerCase().includes(q)));
  const tabs=[['all','全部',scope.length],['late','已逾期',scope.filter(b=>b.overdue).length],
   ['ready','今日未提醒',scope.filter(b=>!b.reminded).length]];
  bar.replaceChildren(sectionTabs(tabs,status,key=>{status=key;draw();},'按收款情况查看'));
  shown=scope.filter(b=>status==='all'||(status==='late'?b.overdue:!b.reminded));
  const groups=followGroups(shown);
  summary.replaceChildren(el('span',{},groups.length+' 人 · '+shown.length+' 笔待收款'),el('strong',{},cash(followTotal(shown))));
  list.replaceChildren(...groups.map(group));
  if(!shown.length)list.append(el('p',{class:'empty'},rows.length?'当前筛选下没有待收款账单。':'目前没有需要跟进的账单。'));
  send.hidden=!checks.length;all.parentNode.hidden=!checks.length;
  if(shown.length&&!checks.length)list.prepend(el('p',{class:'ledger-note'},'所列账单今天都已提醒。'));
  update();
 }
 async function preview(){
  const picked=selected(),groups=followGroups(picked);
  if(!picked.length)return;
  const ok=await askDialog({title:'确认发送催款提醒',confirmLabel:'发送站内提醒',
   message:'每人收到一条消息。已付款、已提交凭证、今天已提醒或有变动的账单会自动跳过。',
   summary:el('div',{},el('strong',{},groups.length+' 人 · '+picked.length+' 笔 · '+cash(followTotal(picked))),
    groups.map(items=>el('details',{class:'follow-preview'},el('summary',{},items[0].name+' · '+items.length+' 笔 · '+cash(followTotal(items))),
     items.map(b=>el('p',{},b.car+' · '+billTitle(b)+' · '+cash(b.active_cents))))))});
  if(!ok||!list.isConnected||account!==me)return;
  const items=picked.map(({id,active_cents,due_at,status,updated_at})=>({id,active_cents,due_at,status,updated_at}));
  const r=await followRpc('send',{items,commandId:crypto.randomUUID()});
  if(!list.isConnected||account!==me)return;
  const result='已提醒 '+r.people+' 人 · '+r.count+' 笔 · '+cash(r.total)+(r.skipped?'，跳过 '+r.skipped+' 笔已变动或已提醒的账单。':'');
  try{await followPage(car.value,back,options(),result);}
  catch{send.disabled=true;tell(result+'。清单未刷新，请先刷新查看。');}
 }
 for(const s of [car,kind])s.addEventListener('change',draw);
 search.addEventListener('input',draw);
 setPageMode('app');setMainArea('bill','owner');route();
 panel(button('‹ 返回核款',back,'quiet'),pageTitle('待收款跟进',reload),
  source?button('仅跟进原搜索结果 · 清除限制',()=>followPage(car.value,back,{...options(),scope:null}),'quiet'):null,
  receipt?el('p',{class:'status',role:'status'},receipt):null,
  el('div',{class:'follow-filters'},search,car,kind),bar,summary,
  el('div',{class:'follow-controls'},el('label',{class:'consent'},all,'全选当前可提醒账单'),
   el('small',{},'每笔每天可手动提醒一次，按北京时间计算。')),
  list,el('div',{class:'follow-footer'},send));
 draw();
}
