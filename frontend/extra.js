'use strict';
// E1.1. The server determines eligibility, grouping, suggested cents and duplicates.
const extraMethods={person:'按人',card:'按张',value:'按卡款比例',parcel:'按包裹',manual:'手动填写'};
const extraUnits={person:'人',card:'张',parcel:'个包裹'};
const extraLine=o=>'第'+o.set+'套 · '+o.cards.join('、');
const extraCents=v=>CardLinkCars.units(v,2,9999999999,'补款金额');
async function extraRpc(action,p){
 const res=await db.rpc('cl_web_e11',{p_action:'extra.'+action,p});
 if(res.error)throw Error(res.error.message||'补款服务暂不可用，请稍后重试');
 return res.data;
}
function extraBreakdown(b){
 const info=b.events?.find(e=>e.type==='EXTRA_ISSUED')?.data;
 if(!info?.orders?.length)return null;
 const label=info.basis==='unit'?cash(info.price)+' / '+extraUnits[info.method]:
  info.basis==='total'?'分摊总额 '+cash(info.price):'';
 return el('details',{class:'bill-events'},el('summary',{},'补款明细 · '+extraMethods[info.method]),
  label?el('p',{},label):null,
  info.basis!=='manual'&&info.suggested!==b.original_cents?el('p',{},'原分摊 '+cash(info.suggested)+'，车主调整为 '+cash(b.original_cents)):null,
  info.orders.map(o=>el('p',{},extraLine(o)+' · '+cash(o.cost))));
}
function extraSelection(rows){
 const map=new Map(),box=el('div',{class:'extra-people'});
 for(const o of rows){
  if(!map.has(o.ref))map.set(o.ref,{name:o.name,items:[]});
  map.get(o.ref).items.push({o,check:el('input',{type:'checkbox',class:'extra-order'})});
 }
 const people=[...map.values()];
 const counter=el('strong',{'aria-live':'polite'});
 const selected=()=>people.flatMap(g=>g.items.filter(x=>x.check.checked).map(x=>x.o));
 const all=el('input',{type:'checkbox',id:'extra-all'});
 function sync(){
  const items=selected(),cards=items.reduce((sum,o)=>sum+o.cards.length,0);
  all.checked=items.length===rows.length;all.indeterminate=items.length>0&&!all.checked;
  for(const g of people){
   const count=g.items.filter(x=>x.check.checked).length;
   g.check.checked=count===g.items.length;g.check.indeterminate=count>0&&!g.check.checked;
  }
  counter.textContent='已选 '+new Set(items.map(o=>o.ref)).size+' 人 · '+cards+' 张';
 }
 all.addEventListener('change',()=>{for(const g of people)for(const x of g.items)x.check.checked=all.checked;sync();});
 const search=input('extra-search','','search',{placeholder:'搜索车员或成员','aria-label':'搜索车员或成员'});
 for(const g of people){
  g.check=el('input',{type:'checkbox',class:'extra-person'});
  g.check.addEventListener('change',()=>{for(const x of g.items)x.check.checked=g.check.checked;sync();});
  const cards=g.items.reduce((sum,x)=>sum+x.o.cards.length,0);
  const cost=g.items.reduce((sum,x)=>sum+x.o.cost,0);
  g.node=el('div',{class:'extra-group'},
   el('label',{class:'consent'},g.check,el('strong',{},g.name),el('small',{},cards+' 张 · '+cash(cost))),
   el('details',{},el('summary',{},g.items.length+' 笔订单'),g.items.map(({o,check})=>{
    check.addEventListener('change',sync);
    return el('label',{class:'consent'},check,extraLine(o));
   })));
  box.append(g.node);
 }
 search.addEventListener('input',()=>{
  const q=search.value.trim().toLowerCase();
  for(const g of people)g.node.hidden=![g.name,...g.items.map(x=>extraLine(x.o))].join(' ').toLowerCase().includes(q);
  empty.hidden=people.some(g=>!g.node.hidden);
 });
 const empty=el('p',{hidden:true},'没有匹配的车员');
 sync();
 return {selected,node:el('section',{class:'extra-scope'},el('h2',{},'选择补款对象'),
  el('small',{},'仅含已出卡款账单的有效订单。可展开只选部分订单。'),
  search,el('div',{class:'car-line'},el('label',{class:'consent'},all,'全选本车次'),counter),box,empty)};
}
async function extraConfirm(params,plan,carName){
 const total=el('strong',{class:'extra-total','aria-live':'polite'});
 const repeat=el('input',{type:'checkbox',id:'extra-repeat'});
 const warning=el('label',{class:'consent bill-warning'},repeat,'已核对同名补款，确认再次发起');
 const fields=plan.map(row=>{
  const value=params.method==='manual'?'':(row.suggested/100).toFixed(2);
  const field=el('input',{value,inputmode:'decimal',placeholder:'金额',class:'extra-share','aria-label':row.name+' 补款金额（元）'});
  const units=params.method==='parcel'?' · '+row.weight+' 个包裹':'';
  field.addEventListener('input',update);
  return {field,row,node:el('div',{class:'extra-split'},
   el('details',{},el('summary',{},row.name,el('small',{},row.cards+' 张 · 卡款 '+cash(row.cost)+units)),
    row.orders.map(o=>el('p',{},extraLine(o)))),
   field,row.prior?el('span',{class:'bill-warning'},'已有 '+row.prior+' 笔同名补款'):null)};
 });
 let amounts;
 function update(){
  let sum=0,count=0,invalid=false,duplicate=false;
  amounts={};
  for(const {field,row} of fields){
   try{
    const cents=extraCents(field.value);amounts[row.ref]=cents;
    if(cents){count++;sum+=cents;if(row.prior)duplicate=true;}
   }catch{invalid=true;}
  }
  warning.hidden=!duplicate;if(!duplicate)repeat.checked=false;
  const gap=params.basis==='total'?params.price-sum:0;
  total.textContent=invalid?'请填写每人金额':count+' 笔 · 合计 '+cash(sum)+(gap?' · '+(gap>0?'还差 ':'超出 ')+cash(Math.abs(gap)):'');
  if(invalid)return '金额请填写非负数字，最多两位小数。';
  if(!count)return '至少一人的补款金额应大于零。';
  if(gap)return '调整后的合计须等于分摊总额。';
  if(duplicate&&!repeat.checked)return '请先核对同名补款。';
  return '';
 }
 update();
 const rule=extraMethods[params.method]+(params.basis==='total'?' · 总额 '+cash(params.price):
  params.basis==='unit'?' · '+cash(params.price)+' / '+extraUnits[params.method]:'');
 const ok=await askDialog({title:'核对补款',message:carName+' · '+params.title,confirmLabel:'确认发起',validate:update,
  summary:el('div',{},el('strong',{},rule),el('p',{},'截止 '+formatTime(params.dueAt)),
   params.instruction?el('p',{},params.instruction):null,
   el('p',{},'可调整每人金额（元），填 0 不出单。仅限模拟付款。'),
   fields.map(x=>x.node),warning,total)});
 return ok?{amounts,allowRepeat:repeat.checked}:null;
}
async function bulkExtraPage(initialCar=null,back=()=>billsPage('owner')){
 const account=me,cars=(await publishedCars()).filter(c=>c.is_owner);
 if(account!==me||preferredRole()!=='owner')return;
 const titles=carTitles(cars);
 const car=select('extra-car',[['','请选择车次'],...titles],titles.has(initialCar)?initialCar:'');
 const content=el('div',{class:'extra-editor'});
 const fee=input('extra-name','','text',{maxlength:120,placeholder:'例如，国际运费、汇率差额'});
 const method=select('extra-method',Object.entries(extraMethods),'person');
 const basis=select('extra-basis',[['unit','按单价收取'],['total','分摊一笔总额']],'unit');
 const price=input('extra-price','','text',{inputmode:'decimal',placeholder:'0.00'});
 const due=input('extra-deadline',dateInput(),'datetime-local');
 const note=textArea('extra-note','',1000);note.setAttribute('aria-label','付款说明');
 const priceLabel=el('label',{for:price.id}),tip=el('small',{class:'ledger-note'});
 const basisBox=el('div',{},...field('计费方式',basis)),priceBox=el('div',{},priceLabel,price);
 function rules(){
  const m=method.value;
  basisBox.hidden=['value','manual'].includes(m);priceBox.hidden=m==='manual';
  const unit=extraUnits[m]&&basis.value==='unit';
  priceLabel.textContent=unit?'每'+extraUnits[m]+'金额（元）':'分摊总额（元）';
  tip.textContent=m==='manual'?'在下一步逐人填写金额。':m==='parcel'?'同一车员的同一包裹在本次选择内只计一次。包裹须已申请发货。':
   unit?'按所选订单计算，每人合成一笔补款。':'按分摊比例计算，余下的分币按余数从大到小分配。';
 }
 method.addEventListener('change',rules);basis.addEventListener('change',rules);rules();
 let revision=0;
 async function load(){
  const current=++revision,cid=car.value;
  content.replaceChildren();tell();
  if(!cid)return;
  content.append(el('p',{},'正在读取有效订单…'));
  let rows;
  try{rows=await extraRpc('scope',{carId:cid});}
  catch(error){
   if(current===revision&&content.isConnected)content.replaceChildren(el('p',{class:'bill-warning'},error.message),button('重新读取',load,'quiet'));
   return;
  }
  if(current!==revision||!content.isConnected||account!==me)return;
  if(!rows.length){content.replaceChildren(el('p',{class:'empty'},'暂无可补款的订单。请先锁车并生成卡款账单。'));return;}
  const picker=extraSelection(rows);
  const preview=button('预览补款',async()=>{
   const title=fee.value.trim(),instruction=note.value.trim(),m=method.value;
   const mode=m==='manual'?'manual':m==='value'?'total':basis.value;
   if(!title)throw Error('请填写费用名称');
   const cents=mode==='manual'?null:extraCents(price.value);
   if(cents===0)throw Error('补款金额应大于零');
   const end=new Date(due.value+':00+08:00');
   if(!Number.isFinite(+end)||+end<=Date.now())throw Error('请选择将来的付款截止时间');
   const claimIds=picker.selected().map(o=>o.id);
   if(!claimIds.length)throw Error('请至少选择一笔订单');
   const params={carId:cid,claimIds,title,instruction,method:m,basis:mode,price:cents,dueAt:end.toISOString()};
   const plan=await extraRpc('preview',params);
   if(current!==revision||!content.isConnected||account!==me)return;
   const edits=await extraConfirm(params,plan,titles.get(cid));
   if(!edits||account!==me||current!==revision||!content.isConnected)return;
   const payload={...params,...edits,expected:plan,commandId:crypto.randomUUID()};
   const summary=receipt=>'已发起 '+receipt.count+' 笔补款 · '+cash(receipt.total);
   const check=()=>billsPage('owner',cid,'ALL',title);
   await replayableWrite({kind:'批量补款',summary:title+' · '+claimIds.length+' 笔关联订单',
    write:()=>extraRpc('issue',payload),valid:r=>Number.isInteger(r?.count)&&Number.isInteger(r?.total),success:summary,check,toast:false,
    refresh:receipt=>{
     const result=[el('h2',{},summary(receipt)),button('查看补款账单',check,'primary')];
     if(content.isConnected){content.replaceChildren(...result);car.disabled=true;content.closest('.panel').removeAttribute('data-edited');}
     else panel(pageTitle('批量补款'),el('div',{class:'extra-editor'},...result));
    }});
  },'primary');
  content.replaceChildren(el('section',{class:'extra-config'},...field('费用名称',fee),
   el('div',{class:'extra-pair'},el('div',{},...field('分摊方式',method)),basisBox),priceBox,tip,
   ...field('付款截止（北京时间）',due),el('details',{},el('summary',{},'付款说明（选填）'),note)),
   picker.node,preview);
 }
 car.addEventListener('change',load);
 setPageMode('app');setMainArea('bill','owner');route();
 panel(button('‹ 返回核款',back,'quiet'),pageTitle('批量补款'),...field('关联车次',car),
  cars.length?content:el('p',{class:'empty'},'还没有创建车次'));
 await load();
}
