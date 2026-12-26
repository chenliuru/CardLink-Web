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
function parcelSource(s){
 const cars=new Map(s.items.map(x=>[x.car_id,x.car_title]));
 const first=cars.values().next().value;
 return first?first+(cars.size>1?' 等 '+cars.size+' 个车次':''):'合邮包裹';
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
const simulatedStreets=['模拟街道一号','模拟街道二号','模拟自提点'];
function shipFields(regions,record={},fixed=false,saved=[]){
 const recipient=input('ship-recipient','模拟收件人','text',{readonly:true,autocomplete:'off'});
 const phone=input('ship-phone','00000000000','text',{readonly:true,autocomplete:'off'});
 const province=select('ship-region',[['','请选择省级地区'],...regions.map(r=>[r,r])],record.province||'');
 province.disabled=fixed;
 const options=simulatedStreets;
 const address=select('ship-address',options.map(v=>[v,v]),record.address||options[0]);
 const memo=textArea('ship-memo',record.memo||'',200);
 let picker;
 if(saved.length){
  picker=select('ship-saved',[['','手动选择'],...saved.map((a,i)=>[a.id,(i?'':'默认 · ')+a.label+' · '+a.province+' · '+a.address])],saved[0].id);
  picker.addEventListener('change',()=>{
   const item=saved.find(a=>a.id===picker.value);
   if(!item){province.value='';address.value=options[0];}
   else{province.value=item.province;address.value=item.address;}
   province.dispatchEvent(new Event('change',{bubbles:true}));
  });
  function syncChoice(){picker.value=saved.find(a=>a.province===province.value&&a.address===address.value)?.id||'';}
  province.addEventListener('change',syncChoice);address.addEventListener('change',syncChoice);
 }
 return {province,nodes:el('div',{class:'ship-address'},
   el('p',{},'仅供模拟寄送。选择地区可试算邮费，请勿在备注中填写个人信息。'),
   picker?field('常用地址',picker):null,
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
 const account=me;
 const {cards,stockIds,rule,regions}=await shipRpc('parcel.preview',{ids});
 if(!rule){tell('车主还未设置邮费，请联系车主设置后再申请。小卡会继续保留在囤货中。');return;}
 const chosen=new Set(ids),selected=cards.filter(x=>chosen.has(x.id)),left=cards.filter(x=>!chosen.has(x.id));
 let saved=[],failed=false;
 if(typeof addressBookRpc==='function'){
  try{saved=(await addressBookRpc('list')).entries.filter(a=>regions.includes(a.province)&&simulatedStreets.includes(a.address));}
  catch{failed=true;}
  if(account!==me||preferredRole()!=='member')return;
 }
 const fields=shipFields(regions,saved[0],false,saved),include=el('input',{type:'checkbox',id:'ship-add-all'});
 if(failed)fields.nodes.prepend(el('p',{role:'status'},'地址簿未加载，请手动选择本次模拟地址。'));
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
 await submitAndRefresh(()=>shipRpc('parcel.create',{...fields.read(),ids:items().map(x=>x.id),stockIds,quantities:picker.quantities(),
  ruleRevision:rule.revision,expectedCents,...payment,commandId:crypto.randomUUID()}),
  ()=>shippingPage('member'),order=>'发货申请已提交。'+(order.pay_cents?'已提交模拟付款凭证 '+cash(order.pay_cents)+'，等待车主核款。':'无需付款，等待车主打包。'),'发货单');
}
function stockDeadline(row,now=Date.now()){
 const remaining=Date.parse(row.storage_due_at)-now;
 if(!Number.isFinite(remaining))return null;
 return remaining<0?'EXPIRED':remaining<=3*86400000?'SOON':null;
}
function stockSection(cards,now,focusId){
 const selected=new Set(),inputs=[];
 const apply=button('申请发货',()=>shipRequest([...selected]),'primary stock-apply');
 const setAll=el('input',{type:'checkbox','aria-label':'全选此车主的小卡'});
 const sync=()=>{
  setAll.checked=selected.size===cards.length;setAll.indeterminate=selected.size>0&&!setAll.checked;
  apply.disabled=!selected.size;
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
     el('small',{class:deadline?'ship-urgent':''},d1FormatDue(row.storage_due_at))),
     deadline?el('span',{class:'tag bill-overdue'},deadline==='EXPIRED'?'已到期':'即将到期'):null);
   }));
 });
 setAll.addEventListener('change',()=>{for(const x of inputs){x.checked=setAll.checked;if(x.checked)selected.add(x.value);else selected.delete(x.value);}sync();});
 sync();
 return el('section',{class:'share-area ship-group'},el('div',{class:'car-line'},el('h2',{},cards[0].owner_name),
   el('label',{class:'ship-check'},setAll,'全选 '+cards.length+' 张')),el('p',{class:'bill-meta'},cars.length+' 个车次 · 可合并为一个包裹'),sections,apply);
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
  if(delta>open)preview.append(el('small',{},'保留原凭证，本次新增可抵扣金额 '+cash(delta-open)+'。系统不会自动退款。'));
 };
 checks.forEach(c=>c.addEventListener('change',update));update();
 const ok=await askDialog({title:'移除小卡',message:'选择要放回囤货的小卡。到货时间和囤货期限保留，打包前还能重新追加。',
  summary:el('div',{},el('strong',{},s.owner_name+' · '+parcelSource(s)),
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
  if(offset)preview.append(el('small',{},'抵扣本单差额 '+cash(offset)+'。'));
  preview.append(el('div',{class:'car-line'},el('span',{},due()?'本次模拟支付':'本次无需付款'),el('strong',{},cash(due()))));
  shipPayLabel(preview,'确认追加',due());
 }
 choices.forEach(c=>c.addEventListener('change',update));
 all.addEventListener('change',()=>{choices.forEach(c=>c.checked=all.checked);update();});
 const payment=await shipCheckout({title:'追加小卡',message:'车主 '+s.owner_name+' · '+parcelSource(s)+'。沿用本单地址和计费规则，只补新增费用。',
  summary:el('div',{},el('label',{class:'ship-check'},all,'全选可追加的 '+choices.length+' 张'),
   s.addable.map((x,i)=>el('label',{class:'ship-check ship-stock'},choices[i],el('span',{},shipLine(x),el('small',{},'到货 '+formatTime(x.arrived_at))))),picker.nodes,preview),
  validate:()=>ids().length?picker.validate():'请至少选择一张小卡。',confirmLabel:'确认追加'},update,()=>({
   amount:due(),detail:'车主 '+s.owner_name+' · 追加 '+ids().length+' 张 · 新增打包费 '+cash(extra())+
    (extra()>due()?'，抵扣 '+cash(extra()-due()):'')+'。邮费不变。'
  }));
 if(!payment)return;
 await submitAndRefresh(()=>shipRpc('parcel.append',{id:s.id,revision:s.revision,ids:ids(),charges:s.charges,quantities:picker.quantities(),
  expectedCents:total(),...payment,commandId:crypto.randomUUID()}),
  refresh,result=>'已追加 '+ids().length+' 张。'+(result.total_cents==null?'等待车主设置邮费。':result.pay_cents?'已提交模拟付款凭证 '+cash(result.pay_cents)+'，等待车主核款。':'本次无需付款。'),'发货单');
}
function shipStatus(s,view='owner'){
 if(s.received_at)return '已完成';
 if(s.state==='SHIPPED'&&view==='member')return '待收货';
 if(s.state!=='OPEN')return {QUOTE:'待设置邮费',PACKED:'已打包',SHIPPED:'已发货',CANCELLED:'已取消'}[s.state];
 return {UNPAID:'待补邮',REJECTED:'补邮未通过',PENDING_REVIEW:'待核款',PAID:'待打包',NO_PAYMENT:'待打包'}[s.bill_status]||'请核对账单';
}
function parcelProgress(s,view){
 const status=shipStatus(s,view);
 if(s.state==='QUOTE'||(s.state==='OPEN'&&status!=='待打包'))return '补邮中';
 if(view==='member'&&['待打包','已打包'].includes(status))return '待发货';
 return status;
}
async function messageParcelPage(id,views,fee=false,receipt=false,origin=null){
 for(const view of views){
  const s=(await shipRpc('parcel.list',{view})).find(row=>row.id===id);
  if(!s)continue;
  if(receipt&&(view!=='owner'||!s.received_at))throw Error('无法核实收货记录，请刷新消息后重试。');
  if(fee&&s.bill_id)return messageBillPage({kind:'SHIP_FEE',payload:{bill_id:s.bill_id}},view,null,origin);
  const settings=view==='owner'&&s.state==='QUOTE'?await shipRpc('rules.get'):null;
  const refresh=()=>messageParcelPage(id,[view],fee,receipt,origin);
  const card=parcelCard(s,view,settings,refresh);
  card.querySelector('.ship-manifest').open=true;
  setMainArea('ship',view);messageDetail('发货单详情','全部发货单',()=>shippingPage(view),refresh,card,origin);
  return;
 }
 throw Error('找不到对应的发货单，或你已无权查看。');
}
// Local hints only. A prefix is not a carrier lookup or proof of dispatch.
function trackingText(raw){
 return raw.normalize('NFKC').trim().replace(/^(?:快递单号|运单号|物流单号|单号)\s*[:：]?\s*/,'')
  .replace(/[\s\u200b]+/g,'').toUpperCase();
}
function carrierHint(number){
 const rules=[
  [/^SF\d{12,15}$/,'顺丰速运'],[/^YT\d{12,14}$/,'圆通速递'],[/^JT\d{12,14}$/,'极兔速递'],
  [/^JD(?:\d{11,15}|[A-Z]\d{10,14})$/,'京东物流'],[/^DP[KL]\d{12}$/,'德邦快递'],
  [/^E[A-Z]\d{9}CN$/,'中国邮政 EMS'],[/^ZTO?\d{10,15}$/,'中通快递'],
  [/^YD\d{10,15}$/,'韵达快递'],[/^STO\d{10,15}$/,'申通快递']
 ];
 const match=rules.find(([pattern])=>pattern.test(number));
 if(match)return {name:match[1],choices:[]};
 // Overlapping numeric ranges are suggestions only, ordered by the likely carrier.
 let choices=[];
 if(/^\d{12,15}$/.test(number)){
  if(/^(77|88)/.test(number))choices=['申通快递','中通快递','韵达快递'];
  else if(/^[34]/.test(number))choices=['韵达快递','申通快递','中通快递'];
  else if(/^7/.test(number))choices=['中通快递','申通快递','韵达快递'];
  else choices=number.length===12?['顺丰速运','圆通速递','中通快递']:['中国邮政','中通快递','韵达快递','申通快递'];
 }
 return {name:'',choices};
}
function trackingForm(parcel){
 const original=trackingText(parcel.tracking||'');
 const tracking=input('ship-tracking',parcel.tracking||'','text',{maxlength:80,placeholder:'输入或粘贴模拟快递单号',autocomplete:'off',spellcheck:'false'});
 const carrier=input('ship-carrier',parcel.carrier||'','text',{maxlength:50,placeholder:'自动识别或手动填写','aria-describedby':'ship-hint'});
 const hint=el('p',{id:'ship-hint',role:'status'}),options=el('div',{class:'carrier-options'});
 let manual=false;
 function choose(value){
  carrier.value=value;manual=true;refresh();
 }
 function refresh(){
  const number=trackingText(tracking.value);
  const {name,choices}=carrierHint(number);
  const unchanged=number&&number===original&&parcel.carrier;
  if(!manual)carrier.value=unchanged?parcel.carrier:name;
  const current=carrier.value.trim();
  const suggest=name&&name!==current;
  hint.textContent=!number?'输入单号后尝试识别快递公司。':
   suggest?(current?'单号可能属于'+name+'，已保留当前填写的公司。':'可选择下方公司或手动填写。'):
   current?(manual||unchanged?'请核对快递公司和单号。':'已自动识别，可直接修改。'):
   choices.length?'纯数字单号可能对应多家公司，请选择或手动填写。':'未能确定快递公司，请手动填写。';
  const candidates=suggest?[name]:!current?choices:[];
  options.replaceChildren(...candidates.map(value=>el('button',{type:'button',class:'quiet',onClick:()=>choose(value)},value)));
 }
 tracking.addEventListener('paste',event=>{
  const text=event.clipboardData?.getData('text')?.trim();
  if(text&&/[\r\n]/.test(text)){
   event.preventDefault();tracking.value='';refresh();
   hint.textContent='请每次只粘贴一个单号。';
  }
 });
 tracking.addEventListener('input',refresh);
 carrier.addEventListener('input',()=>{
  manual=true;
  refresh();
  if(!carrier.value.trim())manual=false;
 });
 refresh();
 return {
  nodes:el('div',{},field('快递单号',tracking),field('快递公司',carrier),hint,options),
  validate:()=>{
   const value=trackingText(tracking.value);
   if(value.length<4||value.length>80||!carrier.value.trim())return '请填写快递公司和 4 至 80 位的单号。';
   const raw=tracking.value.trim().replace(/^(?:快递单号|运单号|物流单号|单号)\s*[:：]?\s*/,'');
   if(/[\r\n,，、;；]/.test(raw)||/\S{10}\s+\S{10}/.test(raw))return '请每次只填写一个单号。';
   return '';
  },
  values:()=>({carrier:carrier.value.trim(),tracking:trackingText(tracking.value)})
 };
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
  const form=shipFields((settings||await shipRpc('rules.get')).regions,record,state!=='QUOTE');
  if(await askDialog({title:'修改收件信息',message:'仅修改这份发货单。出账后更换省份需取消重提，已打包的包裹将重新核对。',summary:form.nodes,validate:form.validate,confirmLabel:'保存修改'}))
   await save('edit',form.read(),'收件信息已更新。');
 };
 const cancel=async()=>{
  const reason=await askDialog({title:'取消发货单',message:'本单 '+s.items.length+' 张将回到可申请清单。未支付的补邮单会取消，已付款记录会保留，系统不会自动退款。',reasonLabel:'取消原因',confirmLabel:'确认取消',danger:true,validate:()=>dReasonTooLong()});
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
    el('p',{},'车主 '+s.owner_name+' · '+parcelSource(s)+' · 共 '+s.items.length+' 张'),
    el('ul',{class:'ship-lines'},s.items.map(x=>el('li',{},shipLine(x))))),
   confirmLabel:'确认收货'});
  if(!ok)return;
  await shipRpc('parcel.receive',{...ref,commandId:crypto.randomUUID()});
  try{await refresh();tell('已确认收货，可在「我的发货单」查看已完成的订单。');}
  catch{tell('已确认收货，列表刷新失败，请重新打开「我的发货单」。');}
 };
 const send=async()=>{
  const correct=state==='SHIPPED';
  const form=trackingForm(s);
  const ok=await askDialog({title:correct?'更正物流信息':'登记发货',message:correct?'车员会看到最新单号，历史更正记录会保留。':'内测仅填模拟信息。发货后卡片移出囤货，不可再取消发货单。',
   summary:form.nodes,validate:form.validate,confirmLabel:correct?'保存更正':'确认发货'});
  if(ok)await save(correct?'correct':'ship',form.values(),correct?'物流信息已更正。':'已发货，车员可以查看单号。');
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
  el('p',{class:'bill-meta'},'申请时间 · '+formatTime(s.created_at)),
  el('details',{class:'ship-manifest',open:live},el('summary',{},new Set(s.items.map(x=>x.car_id)).size+' 个车次 · '+s.items.length+' 张小卡'),
   el('ul',{class:'ship-lines'},s.items.map(x=>el('li',{},shipLine(x),x.added_at?el('small',{class:'ship-added'},'追加'):null)))),
  shipMaterialList(s),
  s.bill_id?el('div',{class:'car-line ship-price'},el('span',{},'邮费 '+cash(s.postage)+' ＋ 打包费 '+cash(s.material)),el('strong',{},cash(s.postage+s.material))):
   state==='QUOTE'?el('p',{},owner?'先设置合邮计费规则，再为本单出账。':'等待车主设置合邮计费规则。'):null,
  s.cancel_reason?el('p',{},'取消原因：'+s.cancel_reason):null,
  state==='SHIPPED'?el('div',{class:'ship-cost'},el('strong',{},s.carrier+' · '+s.tracking),el('small',{},formatTime(s.shipped_at)+' 已发货'),
   s.received_at?el('small',{class:'receipt-time'},formatTime(s.received_at)+' 已确认收货'):null):null,
  state==='OPEN'&&shippingCredit(charges)?el('p',{class:'bill-meta ship-credit'},'追加小卡时，本单可抵扣 '+cash(shippingCredit(charges))+'。'+
    (charges.some(x=>x.credit&&x.status==='PENDING_REVIEW')?'待核款凭证按原金额保留，驳回后按新金额重提。':'')):null,
  recordNumber('发货单编号',s.id),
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
async function shippingPage(view='stock',initial='ALL',focusId=null){
 let current=initial;
 const refresh=()=>shippingPage(view,current);
 setPageMode('app');
 const owner=view==='owner',storage=view==='stock';
 const [data,settings]=await Promise.all([storage?shipRpc('stock.list'):shipRpc('parcel.list',{view}),owner?shipRpc('rules.get'):null]);
 route();setMainArea('ship',owner?'owner':'member');
 const nav=owner?null:sectionTabs([['stock','我的囤货'],['member','我的发货单']],view,shippingPage,'囤货与发货分类');
 const content=[];
 let exportRows=data;
 if(storage){
  const options=[['ALL','全部囤货（'+data.length+' 张）'],['SOON','即将到期（3 天内）'],['EXPIRED','已到期']];
  const filter=select('stock-filter',options,initial);
  filter.setAttribute('aria-label','筛选囤货期限');filter.hidden=true;
  const stockTabs=filterTabs(filter,[['ALL','全部',data.length],['SOON','即将到期',data.filter(s=>stockDeadline(s)==='SOON').length],['EXPIRED','已到期',data.filter(s=>stockDeadline(s)==='EXPIRED').length]],'囤货期限',key=>{filter.value=key;filter.dispatchEvent(new Event('change'));});
  const cards=el('div',{class:'stock-cards'});
  const render=()=>{
   current=filter.value;syncFilterTabs(stockTabs,current);
   const now=Date.now();
   const shown=current==='ALL'?data:data.filter(s=>stockDeadline(s,now)===current)
    .sort((a,b)=>Date.parse(a.storage_due_at)-Date.parse(b.storage_due_at));
   exportRows=shown;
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
  content.push(stockTabs,filter,el('p',{class:'ship-intro'},'按车主选择小卡，跨车次一起合邮。到期后仍可申请发货。'),cards,
   data.length?workflowLink('add','追加到已有发货单',()=>shippingPage('member')):null);
 }else{
  let feeSettings=null;
  if(owner){
   const r=settings.rule;
   const fees=el('section',{class:'share-area'},el('div',{class:'car-line'},el('h2',{},'合邮计费'),button(r?'修改规则':'设置规则',setShipRules)),
    el('p',{class:'bill-meta'},r?'普通 '+cash(r.base_cents)+' · 偏远 '+cash(r.remote_cents)+(r.catalog?' · 自选包材 '+r.catalog.length+' 种':' · 包材 '+cash(r.unit_cents)+(r.per_card?' / 张':' / 包裹')):'请先设置邮费和打包材料，车员提交申请时一并模拟付款。'),r?.catalog?.length?el('ul',{class:'ship-lines'},r.catalog.map(x=>el('li',{},x.name+' · '+cash(x.unit_cents)+' / 件'))):null);
   feeSettings=el('details',{class:'fold shipping-settings'},el('summary',{},'合邮计费规则'),fees);
  }
  {
   const holder=el('div',{class:'parcel-list'});
   const search=input('ship-search','','search',{placeholder:'昵称、车次、小卡、发货单号或快递单号','aria-label':'搜索发货单'});
   const stages=owner?['补邮中','待打包','已打包','已发货','已完成','已取消']:['补邮中','待发货','待收货','已完成','已取消'];
   const present=new Set(data.map(s=>parcelProgress(s,view)));
   const options=stages.filter(k=>present.has(k)||k===initial).map(k=>[k,k==='已打包'?'待发货':k]);
   const filter=select('ship-filter',[['ALL','全部进度'],...options],initial);
   filter.setAttribute('aria-label','筛选发货单');filter.hidden=true;
   const parcelTabs=filterTabs(filter,[['ALL','全部',data.length],...options.map(([key,label])=>[key,label,data.filter(x=>parcelProgress(x,view)===key).length])],'发货进度',key=>{filter.value=key;filter.dispatchEvent(new Event('change'));});
   const render=()=>{
    current=filter.value;syncFilterTabs(parcelTabs,current);
    const q=search.value.trim().toLowerCase();
    const shown=data.filter(s=>(filter.value==='ALL'||filter.value===parcelProgress(s,view))&&[s.id,shipStatus(s,view),parcelProgress(s,view),s.state==='PACKED'?'待发货':'',s.tracking,s.carrier,s.owner_name,s.user_name,...s.items.map(shipLine)].join(' ').toLowerCase().includes(q));
    exportRows=shown;
    holder.replaceChildren(...shown.map(s=>orderRow((owner?s.user_name:s.owner_name)+' · '+s.items.length+' 张小卡',
     [parcelSource(s),s.tracking||formatTime(s.created_at).replace(/:\d\d$/,''),!owner&&s.addable?.length?'可追加 '+s.addable.length+' 张':''].filter(Boolean).join(' · '),
     s.bill_id?cash(s.postage+s.material):'',shipStatus(s,view),s.state==='SHIPPED'?'live-tag':s.state==='CANCELLED'?'muted-tag':'',parcelCard(s,view,settings,refresh),shown.length===1,owner&&shipStatus(s,view)==='待打包'?'处理打包':owner&&s.state==='PACKED'?'登记发货':!owner&&s.state==='SHIPPED'&&!s.received_at?'确认收货':null)));
    if(!shown.length){
     const done=!q&&current==='待收货';
     holder.append(el('div',{class:'empty'},done?'暂无待收货的包裹。':'暂无符合条件的发货单。',
      done&&data.some(s=>s.received_at)?button('查看已完成的发货单',()=>shippingPage('member','已完成'),'quiet'):null));
    }
   };
   search.addEventListener('input',render);filter.addEventListener('change',render);render();
   content.push(parcelTabs,filter,el('div',{class:'search-field page-search'},icon('find'),search),feeSettings,holder);
  }
 }
 panel(el('div',{class:'workflow-page shipping-page'},pageTitle(owner?'发货管理':'囤货与发货',refresh,typeof exportQuick==='function'?exportQuick(owner?'owner':'member',storage?['stock']:owner?['packing','shipping']:['shipping'],()=>({history:true,scope:storage?{stockIds:exportRows.map(s=>s.id)}:{parcelIds:exportRows.map(s=>s.id)}})):null),nav,content));
 if(storage)loadCarThumbnails();
 if(focusId){
  const row=document.querySelector('.focus-stock');
  if(row){row.focus();row.scrollIntoView?.({block:'center'});return;}
  tell('该小卡已移出囤货，可查看我的发货单。');
 }
 window.scrollTo(0,0);
}
