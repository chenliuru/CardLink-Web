'use strict';
async function shipRpc(action,p={}){
 const {data,error}=await db.rpc('cl_web_d2',{p_action:action,p});
 if(error)throw Error(error.message||'发货服务暂不可用，请刷新重试。');
 return data;
}
function shipGroups(items,key){
 const groups=new Map();
 for(const item of items){
  if(!groups.has(item[key]))groups.set(item[key],[]);
  groups.get(item[key]).push(item);
 }
 return [...groups.values()];
}
function shipLine(x){return x.car_title+' · 第'+x.set_no+'套 · '+x.member_name;}
// Reuse the same form nodes when the member goes back from the proof step.
async function shipCheckout(form,render,quote){
 while(true){
  const decision=askDialog(form);
  render();
  if(!await decision)return null;
  const {amount,detail}=quote();
  if(!amount)return {payCents:0};
  const image=await paymentProofDialog({amount,detail,confirmLabel:form.confirmLabel+'并上传凭证'});
  if(image)return {payCents:amount,image};
 }
}
function shipPayLabel(box,action,due){
 const confirm=box.closest('dialog')?.querySelector('.claim-dialog-actions .primary');
 if(confirm)confirm.textContent=due?'下一步 · 上传付款凭证':action;
}
function shipMaterialTotal(catalog,qty){
 return catalog.reduce((sum,row,i)=>sum+row.unit_cents*(qty[i]||0),0);
}
function shipMaterialList(s){
 if(!s.catalog?.length)return null;
 const rows=s.catalog.flatMap((row,i)=>s.quantities[i]?[el('li',{},row.name+' × '+s.quantities[i]+' · '+cash(row.unit_cents)+' / 件 · '+cash(row.unit_cents*s.quantities[i]))]:[]);
 return el('div',{class:'ship-materials'},el('strong',{},rows.length?'打包材料':'未选打包材料'),rows.length?el('ul',{class:'ship-lines'},rows):null);
}
function shipMaterialPicker(s,action,refresh){
 const catalog=s.catalog||[],original=s.quantities||catalog.map(()=>0);
 const adding=action==='append',removing=action==='remove';
 const amounts=[];
 const rows=catalog.map((row,i)=>{
  const max=removing?original[i]:999-(adding?original[i]:0);
  const count=input('material-count-'+i,removing?original[i]:0,'number',{min:0,max,step:1,inputmode:'numeric','aria-label':row.name+'数量'});
  amounts.push(count);
  const adjust=(step,label)=>el('button',{type:'button','aria-label':label+row.name,onClick:()=>{
   count.value=String(Math.min(max,Math.max(0,Math.trunc(Number(count.value)||0)+step)));
   count.dispatchEvent(new Event('input',{bubbles:true}));
  }},step>0?'＋':'−');
  const minus=adjust(-1,'减少'),plus=adjust(1,'增加'),detail=el('small',{});
  function draw(){
   const n=Number(count.value);
   minus.disabled=n<=0;plus.disabled=n>=max;
   detail.textContent=cash(row.unit_cents)+' / 件'+(adding||removing?' · 原有 '+original[i]+' 件':'')+
    (count.value&&count.validity.valid?' · '+(adding?'新增 ':'小计 ')+cash(row.unit_cents*n):'');
  }
  count.addEventListener('input',()=>{draw();refresh();});draw();
  if(removing&&!original[i])return null;
  return el('div',{class:'ship-material-row'},el('div',{},el('strong',{},row.name),detail),el('div',{class:'ship-counter'},minus,count,plus));
 });
 const quantities=()=>amounts.map((node,i)=>(adding?original[i]:0)+Number(node.value));
 const cost=()=>shipMaterialTotal(catalog,quantities());
 const validate=()=>amounts.some(n=>!/^\d{1,3}$/.test(n.value)||!n.validity.valid)?'请填写范围内的整数数量。':cost()>1000000?'打包费超过单包上限，请分开发货。':'';
 const nodes=rows.some(Boolean)?el('section',{class:'ship-picker'},
  el('strong',{},adding?'新增打包材料':removing?'保留的打包材料':'选择打包材料'),
  el('p',{},adding?'只填这次要增加的件数。共用原有材料可保持 0。':removing?'默认保留原数量。若不再需要，可减少件数。':'数量按需选择。两张卡共用一个卡套选 1，分开装选 2。其他要求可写在备注里。'),
  rows):null;
 return {nodes,cost,validate,quantities:()=>s.catalog?quantities():undefined};
}
function shipCost(rule,province,count,qty=[]){
 const remote=rule.regions.includes(province);
 const postage=remote?rule.remote_cents:rule.base_cents;
 const material=rule.catalog?shipMaterialTotal(rule.catalog,qty):rule.unit_cents*(rule.per_card?count:1);
 return {postage,material,total:postage+material,remote};
}
function shipFields(regions,record={},fixed=false){
 const recipient=input('ship-recipient','模拟收件人','text',{readonly:true,autocomplete:'off'});
 const phone=input('ship-phone','00000000000','text',{readonly:true,autocomplete:'off'});
 const province=select('ship-region',[['','请选择省级地区'],...regions.map(r=>[r,r])],record.province||'');
 province.disabled=fixed;
 const options=['模拟街道一号','模拟街道二号','模拟自提点'];
 const address=select('ship-address',options.map(v=>[v,v]),record.address||options[0]);
 const memo=textArea('ship-memo',record.memo||'',200);
 return {province,nodes:el('div',{class:'ship-address'},
   el('p',{},'仅供模拟寄送。选择地区可试算邮费，请勿在备注中填写个人信息。'),
   ...field('收件人',recipient),...field('联系电话',phone),...field('配送地区',province),
   ...field('模拟地址',address),...field('分装等备注（选填）',memo)),
  read:()=>({recipient:recipient.value.trim(),phone:phone.value.trim(),province:province.value,address:address.value.trim(),memo:memo.value.trim()}),
  validate:()=>{
   if(!recipient.value.trim())return '请填写收件人。';
   if(!/^[+0-9 ()-]{5,24}$/.test(phone.value.trim())||phone.value.replace(/\D/g,'').length<5)return '请检查联系电话。';
   if(!province.value||address.value.trim().length<4)return '请选择配送地区并填写详细地址。';
  }};
}
async function setShipRules(){
 const {regions,rule}=await shipRpc('rules.get');
 const price=(id,cents)=>input('ship-'+id,cents==null?'':(cents/100).toFixed(2),'text',{inputmode:'decimal',placeholder:'0 表示不收取'});
 const base=price('base',rule?.base_cents),remote=price('remote',rule?.remote_cents),unit=price('unit',rule?.unit_cents??0);
 const mode=select('ship-mode',[['custom','车员自选材料和数量'],['parcel','每个包裹'],['card','每张小卡']],!rule||rule.catalog?'custom':rule.per_card?'card':'parcel');
 const fixed=el('div',{},...field('包材单价（元）',unit)),list=el('div',{class:'ship-catalog'});
 const add=el('button',{type:'button',class:'quiet',onClick:()=>addRow()},'添加材料');
 let seq=0;
 function addRow(row={}){
  if(list.childElementCount>=30)return;
  const key=++seq,name=input('material-name-'+key,row.name||'','text',{maxlength:40,placeholder:'如 卡套','aria-label':'材料名称'}),
   cost=price('price-'+key,row.unit_cents);
  cost.setAttribute('aria-label','材料单价（元）');cost.placeholder='元 / 件';
  const remove=el('button',{type:'button',class:'quiet',onClick:()=>{entry.remove();add.disabled=false;}},'删除');
  const entry=el('div',{class:'ship-rule-row'},name,cost,remove);
  list.append(entry);add.disabled=list.childElementCount>=30;
 }
 (rule?.catalog||[]).forEach(addRow);
 const custom=el('div',{},el('p',{},'材料名称与单价（元 / 件）。最多 30 种，免费材料填 0。没有材料时只收邮费。'),list,add);
 function toggle(){fixed.hidden=mode.value==='custom';custom.hidden=!fixed.hidden;}
 mode.addEventListener('change',toggle);toggle();
 function readCatalog(){
  if(mode.value!=='custom')return null;
  const used=new Set();
  return [...list.children].map(row=>{
   const [field,cost]=row.querySelectorAll('input'),name=field.value.trim();
   if(!name)throw Error('请填写材料名称，或删除空行。');
   if(used.has(name))throw Error('材料名称不能重复。');
   used.add(name);
   return {name,unit_cents:CardLinkCars.units(cost.value,2,1000000,'材料单价')};
  });
 }
 const days=input('ship-days',rule?.days??7,'number',{min:1,max:90});
 const boxes=regions.map(zone=>el('input',{type:'checkbox',value:zone,checked:rule?.regions.includes(zone)}));
 const selected=()=>boxes.filter(n=>n.checked).map(n=>n.value);
 const zones=el('summary',{});
 const update=()=>{zones.textContent=selected().length?'偏远地区 · '+selected().join('、'):'选择偏远地区（默认均按普通地区收费）';remote.disabled=!selected().length;};
 boxes.forEach(b=>b.addEventListener('change',update));update();
 const read=()=>({revision:rule?.revision||0,base_cents:CardLinkCars.units(base.value,2,1000000,'普通邮费'),
  remote_cents:CardLinkCars.units(selected().length?remote.value:base.value,2,1000000,'偏远邮费'),
  catalog:readCatalog(),unit_cents:mode.value==='custom'?0:CardLinkCars.units(unit.value,2,1000000,'包材费'),regions:selected(),per_card:mode.value==='card',days:Number(days.value)});
 const validate=()=>{try{const r=read();if(!Number.isInteger(r.days)||r.days<1||r.days>90)return '付款期限应为 1 至 90 天。';}catch(e){return e.message;}};
 const ok=await askDialog({title:'合邮计费设置',message:'所有车次共用这套规则。每个包裹只收一次邮费，已出账的金额保持不变。',
  summary:el('div',{},...field('普通地区邮费（元）',base),el('details',{class:'ship-zones'},zones,
    el('div',{},boxes.map(b=>el('label',{},b,b.value)))),...field('偏远地区邮费（元）',remote),
    ...field('打包计费方式',mode),fixed,custom,...field('补邮单有效期（天）',days)),validate,confirmLabel:'保存规则'});
 if(!ok)return;
 await shipRpc('rules.save',read());await shippingPage('owner');tell('已保存合邮计费规则。');
}
async function shipRequest(ids){
 const {cards,stockIds,rule,regions}=await shipRpc('parcel.preview',{ids});
 if(!rule){tell('车主还未设置邮费，请联系车主设置后再申请。小卡会继续保留在囤货中。');return;}
 const chosen=new Set(ids),selected=cards.filter(x=>chosen.has(x.id)),left=cards.filter(x=>!chosen.has(x.id));
 const fields=shipFields(regions),include=el('input',{type:'checkbox',id:'ship-add-all'});
 const costBox=el('div',{class:'ship-cost','aria-live':'polite'});
 const lines=items=>el('ul',{class:'ship-lines'},items.map(x=>el('li',{},shipLine(x))));
 const items=()=>include.checked?cards:selected;
 const picker=shipMaterialPicker(rule,'create',()=>render());
 const price=()=>shipCost(rule,fields.province.value,items().length,picker.quantities());
 function render(){
  const count=items().length;
  costBox.replaceChildren(el('strong',{},count+' 张 · '+new Set(items().map(x=>x.car_id)).size+' 个车次 · 1 个包裹'));
  shipPayLabel(costBox,'提交申请',0);
  if(picker.validate()){costBox.append(el('p',{},picker.validate()));return;}
  if(!fields.province.value){costBox.append(el('p',{},'选择配送地区后显示应付合计。'));return;}
  const x=price();
  costBox.append(el('p',{},(x.remote?'偏远':'普通')+'地区邮费 '+cash(x.postage)+' ＋ 打包费 '+cash(x.material)),
   el('div',{class:'car-line'},el('span',{},x.total?'本次模拟支付':'无需付款'),el('strong',{},cash(x.total))));
  shipPayLabel(costBox,'提交申请',x.total);
 }
 fields.province.addEventListener('change',render);include.addEventListener('change',render);
 const payment=await shipCheckout({title:'确认合邮申请',message:'车主：'+cards[0].owner_name+'。核对邮费和打包费后，下一步上传模拟付款截图。零元可直接提交。',
  summary:el('div',{},el('strong',{},'已选 '+selected.length+' 张'),lines(selected),
   left.length?el('div',{class:'ship-left'},el('strong',{},'同一车主还有 '+left.length+' 张未选'),lines(left),
    el('label',{class:'ship-check'},include,'全部加入这个包裹'),el('small',{},'不勾选可继续囤货，打包前也能在“我的发货单”里追加。')):null,
   fields.nodes,picker.nodes,costBox),validate:()=>fields.validate()||picker.validate(),confirmLabel:'提交申请'},render,()=>{
  const x=price();
  return {amount:x.total,detail:'车主 '+cards[0].owner_name+' · '+items().length+' 张小卡 · 邮费 '+cash(x.postage)+' ＋ 打包费 '+cash(x.material)};
 });
 if(!payment)return;
 const expectedCents=price().total;
 const order=await shipRpc('parcel.create',{...fields.read(),ids:items().map(x=>x.id),stockIds,quantities:picker.quantities(),
  ruleRevision:rule.revision,expectedCents,...payment,commandId:crypto.randomUUID()});
 await shippingPage('member');
 tell('发货申请已提交。'+(order.pay_cents?'已提交模拟付款凭证 '+cash(order.pay_cents)+'，等待车主核款。':'无需付款，等待车主打包。'));
}
function stockDeadline(row,now=Date.now()){
 const remaining=Date.parse(row.storage_due_at)-now;
 if(!Number.isFinite(remaining))return null;
 return remaining<0?'EXPIRED':remaining<=3*86400000?'SOON':null;
}
function stockSection(cards,now,focusId){
 const selected=new Set(),inputs=[];
 const apply=button('申请发货',()=>shipRequest([...selected]),'primary');
 const extend=button('申请延期',()=>requestExtension(cards.filter(x=>selected.has(x.id))),'quiet');
 const setAll=el('input',{type:'checkbox','aria-label':'全选此车主的小卡'});
 const sync=()=>{
  setAll.checked=selected.size===cards.length;setAll.indeterminate=selected.size>0&&!setAll.checked;
  apply.disabled=!selected.size;
  const pending=cards.some(x=>x.pending&&selected.has(x.id));
  extend.disabled=pending||!selected.size;
  extend.textContent=pending?'请取消勾选待审批卡':'申请延期';
  apply.textContent=selected.size?'申请发货 · 已选 '+selected.size+' 张':'请选择小卡';
 };
 const cars=shipGroups(cards,'car_id');
 const sections=cars.map(group=>{
  const card=group[0],thumb=el('div',{class:'car-thumb','data-car-id':card.car_id,'data-title':card.car_title},'卡面');
  return el('div',{class:'ship-car'},el('div',{class:'ship-source'},thumb,el('strong',{},card.car_title),button('车次详情',()=>detail(card.car_id),'quiet')),
   group.map(row=>{
    const check=el('input',{type:'checkbox',value:row.id});inputs.push(check);
    check.addEventListener('change',()=>{if(check.checked)selected.add(row.id);else selected.delete(row.id);sync();});
    const deadline=stockDeadline(row,now);
    return el('label',{class:'ship-check ship-stock'+(row.id===focusId?' focus-stock':''),tabindex:row.id===focusId?'-1':null},check,el('span',{},el('strong',{},'第'+row.set_no+'套 · '+row.member_name),
     el('small',{},'到货 '+formatTime(row.arrived_at)),
     row.original_due_at?el('small',{},'首次延期前 '+formatTime(row.original_due_at)):null,
     row.pending?el('small',{class:'pending-note'},'延期审批中 · 加入发货单后申请失效'):null,el('small',{class:deadline?'ship-urgent':''},d1FormatDue(row.storage_due_at))),
     deadline?el('span',{class:'tag bill-overdue'},deadline==='EXPIRED'?'已到期':'即将到期'):null);
   }));
 });
 setAll.addEventListener('change',()=>{for(const x of inputs){x.checked=setAll.checked;if(x.checked)selected.add(x.value);else selected.delete(x.value);}sync();});
 sync();
 return el('section',{class:'share-area ship-group'},el('div',{class:'car-line'},el('h2',{},cards[0].owner_name),
   el('label',{class:'ship-check'},setAll,'全选 '+cards.length+' 张')),el('p',{class:'bill-meta'},cars.length+' 个车次 · 可合并为一个包裹'),sections,el('div',{class:'stock-actions'},extend,apply));
}
function shippingCredit(charges){
 return charges.reduce((sum,b)=>sum+(b.credit||0),0);
}
async function removeCards(s,refresh){
 const checks=s.items.map(x=>el('input',{type:'checkbox',value:x.id}));
 const selected=()=>checks.filter(x=>x.checked).map(x=>x.value);
 const preview=el('div',{class:'ship-cost ship-reprice','aria-live':'polite'});
 const before=s.postage+s.material;
 const picker=shipMaterialPicker(s,'remove',()=>update());
 const total=()=>!s.bill_id?null:s.catalog?s.postage+picker.cost():before-selected().length*s.add_unit;
 const keepOne='发货单至少保留一张小卡。如需全部移除，请取消发货单或联系车主。';
 const update=()=>{
  const count=selected().length,left=s.items.length-count;
  preview.replaceChildren(el('strong',{},'移回囤货 '+count+' 张 · 本单保留 '+left+' 张'));
  if(!left){preview.append(el('p',{class:'action-error'},keepOne));return;}
  if(!s.bill_id){preview.append(el('small',{},'尚未出账，设置邮费后按保留的小卡计费。'));return;}
  if(picker.validate()){preview.append(el('small',{},picker.validate()));return;}
  const delta=before-total();
  preview.append(el('div',{class:'car-line'},el('span',{},'包裹合计 '+cash(before)+' → '+cash(total())),
    el('strong',{},delta?'减少 '+cash(delta):'费用不变')),
    el('small',{},'邮费 '+cash(s.postage)+' 不变，包材费 '+cash(s.material-delta)+'。'));
  if(!delta)return;
  const open=s.charges.filter(x=>['UNPAID','REJECTED'].includes(x.status)).reduce((sum,x)=>sum+x.cents,0);
  if(open)preview.append(el('small',{},'未付金额减少 '+cash(Math.min(delta,open))+'。'));
  if(delta>open)preview.append(el('small',{},'保留原凭证，新增 '+cash(delta-open)+' 差额待核对。系统不会自动退款。'));
 };
 checks.forEach(c=>c.addEventListener('change',update));update();
 const ok=await askDialog({title:'移除小卡',message:'选择要放回囤货的小卡。到货时间和囤货期限保留，打包前还能重新追加。',
  summary:el('div',{},el('strong',{},s.owner_name+' · 发货单 '+s.id.slice(0,8)),
   s.items.map((x,i)=>el('label',{class:'ship-check ship-stock'},checks[i],shipLine(x))),picker.nodes,preview),
  validate:()=>!selected().length?'请勾选要移回囤货的小卡。':selected().length===s.items.length?keepOne:picker.validate(),confirmLabel:'确认移除'});
 if(!ok)return;
 const ids=selected();
 const result=await shipRpc('parcel.remove',{id:s.id,revision:s.revision,ids,quantities:picker.quantities(),charges:s.charges,expectedCents:total(),commandId:crypto.randomUUID()});
 await refresh();tell('已将 '+ids.length+' 张小卡移回囤货。'+(result.total_cents==null?'等待车主设置邮费。':result.delta_cents?'补邮合计 '+cash(result.total_cents)+'。':'费用不变。'));
}
async function appendCards(s,refresh){
 const choices=s.addable.map(x=>el('input',{type:'checkbox',value:x.id}));
 const all=el('input',{type:'checkbox'}),preview=el('div',{class:'ship-cost ship-reprice','aria-live':'polite'});
 const ids=()=>choices.filter(x=>x.checked).map(x=>x.value);
 const picker=shipMaterialPicker(s,'append',()=>update());
 const extra=()=>s.catalog?picker.cost()-s.material:s.add_unit*ids().length;
 const total=()=>s.bill_id?s.postage+s.material+extra():null;
 const due=()=>s.bill_id?Math.max(0,extra()-shippingCredit(s.charges)):0;
 function update(){
  const count=ids().length;
  all.checked=count===choices.length;all.indeterminate=count>0&&!all.checked;
  preview.replaceChildren(el('strong',{},'原有 '+s.items.length+' 张 ＋ 追加 '+count+' 张，共 '+(s.items.length+count)+' 张'));
  shipPayLabel(preview,'确认追加',0);
  if(!s.bill_id){preview.append(el('p',{},'尚未出账，车主设置规则后按全部小卡一起计费。'));return;}
  if(picker.validate()){preview.append(el('small',{},picker.validate()));return;}
  const delta=extra(),offset=delta-due();
  preview.append(el('p',{},'包裹合计 '+cash(s.postage+s.material)+' → '+cash(total())),
   el('small',{},'邮费 '+cash(s.postage)+' 不变，新增打包费 '+cash(delta)+'。'));
  if(offset)preview.append(el('small',{},'抵扣本单尚未处理的差额 '+cash(offset)+'。'));
  preview.append(el('div',{class:'car-line'},el('span',{},due()?'本次模拟支付':'本次无需付款'),el('strong',{},cash(due()))));
  shipPayLabel(preview,'确认追加',due());
 }
 choices.forEach(c=>c.addEventListener('change',update));
 all.addEventListener('change',()=>{choices.forEach(c=>c.checked=all.checked);update();});
 const payment=await shipCheckout({title:'追加小卡',message:'车主 '+s.owner_name+' · 发货单 '+s.id.slice(0,8)+'。沿用本单地址和计费规则，只补新增费用。',
  summary:el('div',{},el('label',{class:'ship-check'},all,'全选可追加的 '+choices.length+' 张'),
   s.addable.map((x,i)=>el('label',{class:'ship-check ship-stock'},choices[i],el('span',{},shipLine(x),el('small',{},'到货 '+formatTime(x.arrived_at))))),picker.nodes,preview),
  validate:()=>ids().length?picker.validate():'请至少选择一张小卡。',confirmLabel:'确认追加'},update,()=>({
   amount:due(),detail:'车主 '+s.owner_name+' · 追加 '+ids().length+' 张 · 新增打包费 '+cash(extra())+
    (extra()>due()?'，抵扣 '+cash(extra()-due()):'')+'。邮费不变。'
  }));
 if(!payment)return;
 const result=await shipRpc('parcel.append',{id:s.id,revision:s.revision,ids:ids(),charges:s.charges,quantities:picker.quantities(),
  expectedCents:total(),...payment,commandId:crypto.randomUUID()});
 await refresh();tell('已追加 '+ids().length+' 张。'+(result.total_cents==null?'等待车主设置邮费。':result.pay_cents?'已提交模拟付款凭证 '+cash(result.pay_cents)+'，等待车主核款。':'本次无需付款。'));
}
function shipStatus(s,view='owner'){
 if(s.received_at)return '已完成';
 if(s.state==='SHIPPED'&&view==='member')return '待收货';
 if(s.state!=='OPEN')return {QUOTE:'待设置邮费',PACKED:'已打包',SHIPPED:'已发货',CANCELLED:'已取消'}[s.state];
 return {UNPAID:'待补邮',REJECTED:'补邮未通过',PENDING_REVIEW:'待核款',PAID:'待打包',NO_PAYMENT:'待打包'}[s.bill_status]||'请核对账单';
}
async function messageParcelPage(id,views,fee=false,receipt=false){
 for(const view of views){
  const s=(await shipRpc('parcel.list',{view})).find(row=>row.id===id);
  if(!s)continue;
  if(receipt&&(view!=='owner'||!s.received_at))throw Error('无法核实收货记录，请刷新消息后重试。');
  if(fee&&s.bill_id)return messageBillPage({kind:'SHIP_FEE',payload:{bill_id:s.bill_id}},view);
  const settings=await shipRpc('rules.get');
  const refresh=()=>messageParcelPage(id,[view],fee,receipt);
  const card=parcelCard(s,view,settings,refresh);
  card.querySelector('.ship-manifest').open=true;
  setMainArea('ship',view);messageDetail('发货单详情','全部发货单',()=>shippingPage(view),refresh,card);
  return;
 }
 throw Error('找不到对应的发货单，或你已无权查看。');
}
function parcelCard(s,view,settings,refresh=()=>shippingPage(view)){
 const owner=view==='owner',ref={id:s.id,revision:s.revision};
 const state=s.state,live=!['CANCELLED','SHIPPED'].includes(state);
 const save=async(action,values,message)=>{
  await shipRpc('parcel.'+action,{...ref,...values,commandId:crypto.randomUUID()});await refresh();tell(message);
 };
 const address=async(edit=false)=>{
  const record=await shipRpc('parcel.address',{id:s.id});
  if(record.revision!==s.revision)throw Error('发货单已更新，请刷新后再操作。');
  if(!edit){
   await askDialog({title:'收件信息',message:'仅供本次发货使用。',summary:el('div',{},el('strong',{},record.recipient+' · '+record.phone),
    el('p',{},record.province+' '+record.address),record.memo?el('p',{},'备注：'+record.memo):null),confirmLabel:'关闭'});return;
  }
  const form=shipFields(settings.regions,record,state!=='QUOTE');
  if(await askDialog({title:'修改收件信息',message:'仅修改这份发货单。出账后更换省份需取消重提，已打包的包裹将重新核对。',summary:form.nodes,validate:form.validate,confirmLabel:'保存修改'}))
   await save('edit',form.read(),'收件信息已更新。');
 };
 const cancel=async()=>{
  const reason=await askDialog({title:'取消发货单',message:'本单 '+s.items.length+' 张将回到可申请清单。未支付的补邮单会取消，已支付的费用需双方私下处理。',reasonLabel:'取消原因',confirmLabel:'确认取消',danger:true,validate:()=>dReasonTooLong()});
  function dReasonTooLong(){return document.getElementById('action-reason')?.value.trim().length>200?'取消原因请控制在 200 字内。':'';}
  if(reason)await save('cancel',{reason},'发货单已取消，小卡已恢复为可申请。');
 };
 const pack=async()=>{
  const record=await shipRpc('parcel.address',{id:s.id});
  if(record.revision!==s.revision)throw Error('收件信息有变化，请刷新。');
  const checks=s.items.map(x=>el('input',{type:'checkbox',value:x.id}));
  const ok=await askDialog({title:'核对打包清单',message:'请逐张核对 '+s.items.length+' 张小卡和收件信息。',
   summary:el('div',{},el('strong',{},record.recipient+' · '+record.phone),el('p',{},record.province+' '+record.address),
    record.memo?el('p',{},'备注：'+record.memo):null,shipMaterialList(s),s.items.map((x,i)=>el('label',{class:'ship-check ship-stock'},checks[i],(x.added_at?'【追加】':'')+shipLine(x)))),
   validate:()=>checks.every(x=>x.checked)?'':'还有未核对的小卡。',confirmLabel:'已核对并打包'});
  if(ok)await save('pack',{ids:checks.map(x=>x.value)},'已打包，可填写快递单号。');
 };
 const receive=async()=>{
  const ok=await askDialog({title:'确认收到这个包裹？',
   message:'请先核对快递单号和全部小卡。确认后整笔发货单将完成，无法撤回。',
   summary:el('div',{},el('strong',{},s.carrier+' · '+s.tracking),
    el('p',{},'车主 '+s.owner_name+' · 发货单 '+s.id.slice(0,8)+' · 共 '+s.items.length+' 张'),
    el('ul',{class:'ship-lines'},s.items.map(x=>el('li',{},shipLine(x))))),
   confirmLabel:'确认收货'});
  if(!ok)return;
  await shipRpc('parcel.receive',{...ref,commandId:crypto.randomUUID()});
  try{await refresh();tell('已确认收货，可在「我的发货单」查看已完成的订单。');}
  catch{tell('已确认收货，列表刷新失败，请重新打开「我的发货单」。');}
 };
 const send=async()=>{
  const correct=state==='SHIPPED';
  const carrier=input('ship-carrier',s.carrier||'','text',{maxlength:50,placeholder:'快递公司'}),tracking=input('ship-tracking',s.tracking||'','text',{maxlength:80,placeholder:'模拟快递单号'});
  const ok=await askDialog({title:correct?'更正物流信息':'登记发货',message:correct?'车员会看到最新单号，历史更正记录会保留。':'内测仅填模拟信息。发货后卡片移出囤货，不可再取消发货单。',
   summary:el('div',{},...field('快递公司',carrier),...field('快递单号',tracking)),validate:()=>carrier.value.trim()&&tracking.value.trim().length>=4?'':'请填写快递公司和至少 4 位的单号。',confirmLabel:correct?'保存更正':'确认发货'});
  if(ok)await save(correct?'correct':'ship',{carrier:carrier.value.trim(),tracking:tracking.value.trim()},correct?'物流信息已更正。':'已发货，车员可以查看单号。');
 };
 const issue=async()=>{
  const {province}=await shipRpc('parcel.address',{id:s.id});
  const cost=shipCost(settings.rule,province,s.items.length);
  if(await askDialog({title:'按当前规则出账',message:'该包裹申请时尚无计费规则。',summary:el('div',{},province+' · '+s.items.length+' 张 · 共 '+cash(cost.total)),confirmLabel:'生成补邮单'}))
   await save('fee',{ruleRevision:settings.rule.revision},'补邮单已生成。');
 };
 const openBill=async(billId=s.bill_id,upload=false)=>{
  const bill=(await billRpc('bills.list',{view})).find(x=>x.id===billId);
  if(!bill)throw Error('未找到补邮单，请刷新后重试。');
  const reload=async()=>{await openBill(billId);};
  if(upload&&!owner&&billOpen(bill)){
   await submitBillProof(bill,refresh);
   return;
  }
  panel(button('‹ 返回发货单',refresh,'quiet'),el('h1',{},'合邮补邮单'),billCard(bill,view,reload),
   owner&&bill.status==='PENDING_REVIEW'&&!bill.proofs?.some(p=>p.status==='PENDING')?button('前往合并付款核款',()=>billsPage('owner'),'primary'):null);
 };
 const charges=s.charges||[],multiple=charges.length>1,hasPaid=charges.some(x=>x.status==='PAID');
 const billAction=(b,idx)=>{
  const review=owner&&b.status==='PENDING_REVIEW',pay=!owner&&live&&['UNPAID','REJECTED'].includes(b.status);
  const label=review?'补邮核款':pay?(b.status==='REJECTED'?'重新上传凭证':'上传付款凭证'):!owner&&b.status==='PENDING_REVIEW'?'管理付款凭证':'查看补邮单';
  const action=button(label,()=>openBill(b.id,pay),review||pay?'primary':'quiet');
  const controls=pay?el('div',{class:'ship-proof-actions'},button('查看补邮单',()=>openBill(b.id),'quiet'),action):action;
  if(!multiple)return controls;
  return el('div',{class:'car-line ship-charge'},el('span',{},(idx?'差额单 '+idx:'原补邮单')+' · '+cash(b.cents),el('small',{},billStatus[b.status]+(b.credit?' · 差额 '+cash(b.credit):''))),controls);
 };
 const canCancel=live&&s.bill_status!=='PENDING_REVIEW'&&(owner||state!=='PACKED'&&!hasPaid);
 return el('article',{class:'share-area ship-parcel'},
  el('div',{class:'car-line'},el('h2',{},(owner?'车员 · '+s.user_name:'车主 · '+s.owner_name)),el('span',{class:'tag'},shipStatus(s,view))),
  el('p',{class:'bill-meta'},'发货单 '+s.id.slice(0,8)+' · '+formatTime(s.created_at)),
  el('details',{class:'ship-manifest',open:live},el('summary',{},new Set(s.items.map(x=>x.car_id)).size+' 个车次 · '+s.items.length+' 张小卡'),
   el('ul',{class:'ship-lines'},s.items.map(x=>el('li',{},shipLine(x),x.added_at?el('small',{class:'ship-added'},'追加'):null)))),
  shipMaterialList(s),
  s.bill_id?el('div',{class:'car-line ship-price'},el('span',{},'邮费 '+cash(s.postage)+' ＋ 打包费 '+cash(s.material)),el('strong',{},cash(s.postage+s.material))):
   state==='QUOTE'?el('p',{},owner?'先设置合邮计费规则，再为本单出账。':'等待车主设置合邮计费规则。'):null,
  s.cancel_reason?el('p',{},'取消原因：'+s.cancel_reason+(hasPaid?'。已收费用请私下处理。':'')):null,
  state==='SHIPPED'?el('div',{class:'ship-cost'},el('strong',{},s.carrier+' · '+s.tracking),el('small',{},formatTime(s.shipped_at)+' 已发货'),
   s.received_at?el('small',{class:'receipt-time'},formatTime(s.received_at)+' 已确认收货'):null):null,
  state!=='CANCELLED'&&shippingCredit(charges)?el('div',{class:'bill-warning'},'移除小卡后有 '+cash(shippingCredit(charges))+' 差额待处理。'+
    (charges.some(x=>x.credit&&x.status==='PENDING_REVIEW')?'待核款凭证按原金额保留，驳回后按新金额重提。':'')+
    (owner?'请在对应补邮单核对并标记处理结果。':'请与车主核对。')+'系统不会自动退款。'):null,
  multiple?el('div',{class:'ship-charges'},charges.map(billAction)):null,
  !owner&&s.addable?.length?el('div',{class:'ship-offer'},el('strong',{},'还有 '+s.addable.length+' 张可一起寄'),
    button('追加小卡',()=>appendCards(s,refresh),'quiet')):null,
  el('div',{class:'ship-actions'},
   owner&&state==='QUOTE'?button(settings.rule?'按规则生成补邮单':'设置合邮计费',settings.rule?issue:setShipRules,'primary'):null,
   owner&&state==='OPEN'&&['PAID','NO_PAYMENT'].includes(s.bill_status)?button('核对并打包',pack,'primary'):null,
   owner&&state==='PACKED'?button('登记发货',send,'primary'):null,
   state==='SHIPPED'&&!s.received_at?(owner?button('更正物流',send,'quiet'):button('确认收货',receive,'primary receive-parcel')):null,
   !multiple&&s.bill_id?billAction(charges[0]||{id:s.bill_id,status:s.bill_status},0):null,
   !owner&&s.can_edit_cards&&s.items.length>1?button('移除小卡',()=>removeCards(s,refresh),'quiet'):null,
   state!=='CANCELLED'?button('收件信息',()=>address(false),'quiet'):null,
   live&&(owner||state!=='PACKED')?button('修改地址',()=>address(true),'quiet'):null,
   canCancel?button('取消发货单',cancel,'quiet'):null));
}
function storageNav(role,current){
 const tabs=role==='owner'?[['owner','发货管理'],['extensions','延期审批']]:
  [['stock','我的囤货'],['member','我的发货单'],['extensions','延期记录']];
 return sectionTabs(tabs,current,key=>key==='extensions'?extensionsPage(role):shippingPage(key),'囤货与发货分类');
}
async function shippingPage(view='stock',initial='ALL',focusId=null){
 let current=initial;
 const refresh=()=>shippingPage(view,current);
 setPageMode('app');
 const owner=view==='owner',storage=view==='stock';
 const [data,settings]=await Promise.all([storage?shipRpc('stock.list'):shipRpc('parcel.list',{view}),storage?null:shipRpc('rules.get')]);
 route();setMainArea('ship',owner?'owner':'member');
 const nav=storageNav(owner?'owner':'member',view);
 const content=[];
 if(storage){
  const options=[['ALL','全部囤货（'+data.length+' 张）'],['SOON','即将到期（3 天内）'],['EXPIRED','已到期']];
  const filter=select('stock-filter',options,initial);
  filter.setAttribute('aria-label','筛选囤货期限');
  const cards=el('div',{class:'stock-cards'});
  const render=()=>{
   current=filter.value;
   const now=Date.now();
   const shown=current==='ALL'?data:data.filter(s=>stockDeadline(s,now)===current)
    .sort((a,b)=>Date.parse(a.storage_due_at)-Date.parse(b.storage_due_at));
   const empty=current==='ALL'?'暂无可申请的小卡。已提交的包裹请在“我的发货单”查看。':
    current==='SOON'?'未来 3 天内没有即将到期的小卡。':'暂无已到期的小卡。';
   cards.replaceChildren(...(shown.length?shipGroups(shown,'owner_uid').map(rows=>stockSection(rows,now,focusId)):
    [el('p',{class:'empty'},empty)]));
   if(cards.isConnected){thumbObserver?.disconnect();loadCarThumbnails();}
  };
  filter.addEventListener('change',async()=>{
   if(cards.querySelector('input:checked')){
    const chosen=filter.value;
    filter.value=current;
    if(!await askDialog({title:'切换囤货筛选？',message:'切换后需要重新勾选小卡。',confirmLabel:'切换筛选'}))return;
    filter.value=chosen;
   }
   render();
  });
  render();
  content.push(el('div',{class:'stock-tools'},filter,data.length?button('追加到已有发货单 ›',()=>shippingPage('member'),'quiet append-link'):null),
   el('p',{class:'ship-intro'},'勾选同一车主的小卡即可申请延期或合邮。到期后仍可申请。'),cards);
 }else{
  if(owner){
   const r=settings.rule;
   const fees=el('section',{class:'share-area'},el('div',{class:'car-line'},el('h2',{},'合邮计费'),button(r?'修改规则':'设置规则',setShipRules)),
    el('p',{class:'bill-meta'},r?'普通 '+cash(r.base_cents)+' · 偏远 '+cash(r.remote_cents)+(r.catalog?' · 自选包材 '+r.catalog.length+' 种':' · 包材 '+cash(r.unit_cents)+(r.per_card?' / 张':' / 包裹')):'请先设置邮费和打包材料，车员提交申请时一并模拟付款。'),r?.catalog?.length?el('ul',{class:'ship-lines'},r.catalog.map(x=>el('li',{},x.name+' · '+cash(x.unit_cents)+' / 件'))):null);
   content.push(initial==='ALL'?fees:el('details',{class:'fold'},el('summary',{},'合邮计费规则'),fees));
  }
  if(!data.length&&initial==='ALL')content.push(el('p',{class:'empty'},owner?'暂时没有收到发货申请。':'暂无发货单，去“我的囤货”选择已到货的小卡。'));
  if(data.length===1&&initial==='ALL')content.push(parcelCard(data[0],view,settings));
  if(data.length>1||initial!=='ALL'){
   const holder=el('div',{class:'parcel-list'});
   const search=input('ship-search','','search',{placeholder:'昵称、车次、小卡、发货单号或快递单号','aria-label':'搜索发货单'});
   const filter=select('ship-filter',[['ALL','全部状态'],...Array.from(new Set([...(owner?['待打包','已打包','已完成']:['待收货','已完成']),...data.map(s=>shipStatus(s,view))]),x=>[x,owner&&x==='已打包'?'待发货（已打包）':x])],initial);
   filter.setAttribute('aria-label','筛选发货单');
   const render=()=>{
    current=filter.value;
    const q=search.value.trim().toLowerCase();
    const shown=data.filter(s=>(filter.value==='ALL'||filter.value===shipStatus(s,view))&&[s.id,s.tracking,s.carrier,s.owner_name,s.user_name,...s.items.map(shipLine)].join(' ').toLowerCase().includes(q));
    holder.replaceChildren(...shown.map(s=>orderRow((owner?s.user_name:s.owner_name)+' · '+s.items.length+' 张小卡',
     [s.id.slice(0,8),s.tracking||s.items[0]?.car_title,!owner&&s.addable?.length?'可追加 '+s.addable.length+' 张':''].filter(Boolean).join(' · '),
     s.bill_id?cash(s.postage+s.material):'',shipStatus(s,view),s.state==='SHIPPED'?'live-tag':s.state==='CANCELLED'?'muted-tag':'',parcelCard(s,view,settings,refresh),current==='待收货'&&shown.length===1)));
    if(!shown.length){
     const done=!q&&current==='待收货';
     holder.append(el('div',{class:'empty'},done?'暂无待收货的包裹。':'暂无符合条件的发货单。',
      done&&data.some(s=>s.received_at)?button('查看已完成的发货单',()=>shippingPage('member','已完成'),'quiet'):null));
    }
   };
   search.addEventListener('input',render);filter.addEventListener('change',render);render();
   content.push(el('div',{class:'bill-filter'},el('div',{class:'search-field'},icon('find'),search),filter),holder);
  }
 }
 panel(pageTitle(owner?'发货管理':'囤货与发货',refresh),nav,content);
 if(storage)loadCarThumbnails();
 if(focusId){
  const row=document.querySelector('.focus-stock');
  if(row){row.focus();row.scrollIntoView?.({block:'center'});return;}
  tell('该小卡已移出囤货，可查看我的发货单。');
 }
 window.scrollTo(0,0);
}

async function requestExtension(rows){
 const days=input('extend-days','7','number',{min:1,max:90,step:1,inputmode:'numeric'});
 const reason=el('textarea',{id:'extend-reason',maxlength:300,rows:2,placeholder:'选填，请勿填写真实地址或付款信息'});
 const dates=el('ul',{class:'extension-dates'});
 const valid=()=>/^(?:[1-9]|[1-8][0-9]|90)$/.test(days.value);
 const preview=()=>{
  const now=Date.now();
  dates.replaceChildren(...rows.map(row=>el('li',{},shipLine(row),el('small',{},'当前 '+formatTime(row.storage_due_at)),
   valid()?el('strong',{},'预计延至 '+formatTime(Math.max(now,Date.parse(row.storage_due_at))+Number(days.value)*86400000)):null)));
 };
 days.addEventListener('input',preview);preview();
 if(!await askDialog({title:'申请囤货延期 · '+rows.length+' 张',
   message:'未到期从现有期限顺延，已到期从提交时算起。车主逐张审批，通过后生效。待审批期间加入发货单会自动结束申请。',
   summary:el('div',{},field('延期天数（1–90 天）',days),dates,field('申请原因',reason)),
   validate:()=>valid()?'':'请输入 1 至 90 天的整数',confirmLabel:'提交申请'}))return;
 await shipRpc('extension.request',{ids:rows.map(x=>x.id),days:Number(days.value),reason:reason.value.trim()});
 await extensionsPage('member',null,'PENDING');
 tell('已提交 '+rows.length+' 张小卡的延期申请。');
}
async function extensionsPage(view,focusId=null,initial='ALL'){
 const owner=view==='owner',rows=await shipRpc('extension.list',{view});
 const labels={PENDING:'待审批',APPROVED:'已通过',REJECTED:'已驳回',WITHDRAWN:'已撤回',VOID:'已失效'};
 if(focusId&&!rows.some(r=>r.id===focusId))throw Error('找不到对应的延期申请，请刷新消息。');
 const filter=select('extension-filter',[['ALL','全部记录'],...Object.entries(labels).map(([id,name])=>
  [id,name+'（'+rows.filter(r=>r.state===id).length+'）'])],initial);
 filter.setAttribute('aria-label','筛选延期记录');
 const list=el('div',{class:'extension-list'});
 const refresh=()=>extensionsPage(view,null,filter.value);
 async function decide(row,action,title){
  const reason=await askDialog({title:title+'？',message:shipLine(row),
   summary:el('div',{},'申请延至 '+formatTime(row.requested_until)),
   reasonLabel:action==='reject'?'驳回原因':null,confirmLabel:'确认'+title,danger:action!=='approve'});
  if(!reason)return;
  await shipRpc('extension.'+action,{id:row.id,reason:typeof reason==='string'?reason:''});
  await refresh();tell(title+'成功。');
 }
 function card(row){
  const pending=row.state==='PENDING',active=row.id===focusId;
  return el('article',{class:'share-area extension-card'+(active?' focus-stock':''),tabindex:active?'-1':null},
   el('div',{class:'car-line'},el('strong',{},shipLine(row)),el('span',{class:'tag '+(pending?'bill-overdue':'')},labels[row.state])),
   el('p',{class:'bill-meta'},(owner?'车员 '+row.user_name:'车主 '+row.owner_name)+' · '+formatTime(row.created_at)+' 申请'),
   el('div',{class:'extension-range'},el('span',{},'原期限 '+formatTime(row.prior_due)),
    el('strong',{},(row.state==='APPROVED'?'已延至 ':'申请至 ')+formatTime(row.requested_until)+' · '+row.days+' 天')),
   row.reason?el('p',{},'申请原因　'+row.reason):null,
   row.decision_note?el('p',{},(row.state==='REJECTED'?'驳回原因　':'')+row.decision_note):null,
   pending?el('div',{class:'bill-actions'},owner?[
    button('通过延期',()=>decide(row,'approve','通过延期'),'primary'),
    button('驳回',()=>decide(row,'reject','驳回'),'quiet')]:
    button('撤回申请',()=>decide(row,'withdraw','撤回申请'),'quiet')):
    el('small',{},formatTime(row.handled_at)+' '+labels[row.state]));
 }
 const render=()=>{
  const filtered=rows.filter(r=>filter.value==='ALL'||r.state===filter.value);
  list.replaceChildren(...filtered.map(card));
  if(!filtered.length)list.append(el('p',{class:'empty'},filter.value==='PENDING'?'暂无待审批申请。':'暂无符合条件的延期记录。'));
 };
 filter.addEventListener('change',render);render();
 setPageMode('app');route();setMainArea('ship',view);
 panel(pageTitle(owner?'延期审批':'延期记录',refresh),storageNav(view,'extensions'),
  el('div',{class:'stock-tools'},filter,owner?null:button('去囤货选卡 ›',()=>shippingPage('stock'),'quiet')),list);
 const focused=list.querySelector('.focus-stock');
 if(focused){focused.focus();focused.scrollIntoView?.({block:'center'});}else window.scrollTo(0,0);
}
