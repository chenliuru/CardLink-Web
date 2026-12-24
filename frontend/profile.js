'use strict';
// Only the authenticated account's simulated addresses. First item is the default.
async function addressBookRpc(action,p={}){
 if(preferredRole()!=='member'||!me?.uid)throw Error('请切换至车员身份');
 const account=me;
 const {data,error}=await db.rpc('cl_web_e18',{p_action:action,p});
 if(account!==me||preferredRole()!=='member')throw Error('身份已变化，请重新打开地址管理');
 if(error)throw Error(error.message||'地址簿暂时不可用，请稍后再试');
 if(!Array.isArray(data?.entries)||!Array.isArray(data?.regions)||!Number.isInteger(data.revision))throw Error('地址簿未加载，请刷新');
 return data;
}
function profileHero(owner,edit,nickname=me.nickname,subtitle=''){
 const name=el('div',{class:'profile-name'},el('span',{},nickname),el('small',{},owner?'车主':'车员'));
 return el('div',{class:'profile-hero'},
  el('div',{class:'profile-identity'},
   el('span',{class:'profile-monogram','aria-hidden':'true'},Array.from(nickname)[0]),
   el('div',{},name,edit?button(['编辑昵称',icon('pencil')],edit,'profile-edit'):el('div',{class:'host-caption'},subtitle))),
  el('div',{class:'profile-art','aria-hidden':'true'},el('i'),el('i'),el('b',{},'✦')));
}
function profileLinks(owner){
 const link=(symbol,label,fn)=>button([icon(symbol),el('span',{},label)],fn,'profile-shortcut');
 return el('nav',{class:'profile-shortcuts','aria-label':'个人常用功能'},owner?[
  link('orders','订单管理',()=>ordersPage('owner')),link('bill','收款设置',paymentSettingsPage),
  link('box','合邮计费',setShipRules),link('ship','发货管理',()=>shippingPage('owner'))
 ]:[
  link('car','我的车次',()=>home('member')),link('bill','我的账单',()=>billsPage('member')),
  link('box','我的囤货',()=>shippingPage('stock')),link('ship','发货单',()=>shippingPage('member'))
 ]);
}
function hostPaymentEntry(car,dialog){
 const account=me;
 const current=()=>me===account&&preferredRole()==='member'&&dialog.isConnected&&dialog.open;
 const hint=el('p',{class:'host-payment-hint',role:'status'});
 const show=async()=>{
  if(!current())return;
  hint.textContent='正在读取收款信息…';
  try{
   await viewOwnerPaymentForCar(car,current);
   hint.textContent='';
  }catch{
   if(current())hint.textContent='暂时无法查看收款信息，请稍后重试。';
  }
 };
 const entry=toolButton('bill','查看车主收款信息',show,'car-payment');
 entry.append(icon('go'));
 return el('div',{class:'host-payment'},entry,hint);
}
// A follow reference represents a relationship, not a public user identifier.
// Without it (invitation only), show only the car used to enter.
async function visitOwner(carId){
 const account=me,page=root.firstElementChild;
 if(preferredRole()!=='member')return;
 const cars=await finderCars();
 if(account!==me||page!==root.firstElementChild||preferredRole()!=='member')return;
 const entry=cars.find(c=>c.id===carId&&c.is_owner===false);
 if(!entry)throw Error('暂时无法查看该车主，请刷新车次列表');
 const ref=entry.followed_owner_ref;
 const rows=ref?cars.filter(c=>c.is_owner===false&&c.followed_owner_ref===ref):[entry];
 const artists=new Map();
 for(const c of rows){
  const artist=c.artist?.trim();
  if(artist&&c.set_count>0)artists.set(artist,(artists.get(artist)||0)+1);
 }
 const top=[...artists].sort((a,b)=>b[1]-a[1]).slice(0,3);
 const joined=rows.filter(c=>c.is_participant).length;
 const dialog=el('dialog',{class:'host-page','aria-labelledby':'host-heading'});
 const close=()=>dialog.close();
 const open=async(c,name)=>{
  close();
  if(page.querySelector('.car-overview')&&carId===c.id)return;
  if(page.querySelector('[data-edited]')||[...page.querySelectorAll('.claim-quantity')].some(n=>Number(n.textContent)>0)){
   if(!await askDialog({title:'打开其他车次？',message:'离开后本页未提交的内容将不会保留。',confirmLabel:'打开车次'}))return;
  }
  if(me===account&&page===root.firstElementChild&&preferredRole()==='member')await detail(c.id,false,'board','manage',null,name);
 };
 dialog.append(el('div',{class:'host-top'},el('h2',{id:'host-heading'},'车主主页'),toolButton('close','关闭主页',close,'icon-only')),
  profileHero(true,null,entry.owner_name,ref?'我参与过 '+joined+' 个车次':'受邀查看此车次'),
  el('div',{class:'host-summary'},el('div',{},el('strong',{},String(rows.length)),el('span',{},'可见车次')),
   el('div',{},el('strong',{},String(rows.filter(c=>c.set_count>0&&Date.parse(c.cutoff)>Date.now()).length)),el('span',{},'未截车')),
   el('div',{},el('strong',{},String(artists.size)),el('span',{},'开团团体'))),
  ...(top.length?[el('div',{class:'host-artists'},el('strong',{},'常开团体'),top.map(([a])=>el('span',{},a)))]:[]),
  hostPaymentEntry(entry,dialog),
  ownerRecords(rows,open),el('p',{class:'host-note'},ref?'仅统计你有权查看的车次':'仅展示本次受邀车次'));
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 page.append(dialog);dialog.showModal();
}
function ownerRecords(all,visit=null){
 const rows=visit?all:all.filter(c=>c.is_owner===true),titles=carTitles(rows);
 const search=input('profile-query','','search',{placeholder:'搜索车次或团体','aria-label':'搜索开团记录',autocomplete:'off'});
 const filters=el('div',{class:'profile-filters',role:'group','aria-label':'开团状态'});
 const list=el('div',{class:'profile-records'});
 let selected='全部';
 function draw(){
  const now=Date.now(),query=search.value.trim().toLowerCase();
  const state=c=>Number(c.set_count)===0?'已取消':Date.parse(c.cutoff)<=now?'已截车':'未截车';
  const matches=(c,key)=>key==='全部'||(key==='我参与过'?c.is_participant:state(c)===key);
  const visible=rows.filter(c=>matches(c,selected)&&(titles.get(c.id)+' '+c.artist).toLowerCase().includes(query));
  for(const b of filters.children){
   b.setAttribute('aria-pressed',String(selected===b.dataset.filter));
   b.lastChild.textContent=rows.filter(c=>matches(c,b.dataset.filter)).length;
  }
  list.replaceChildren(...visible.map(c=>{
   const status=state(c),name=titles.get(c.id);
   const tag=el('span',{class:'tag '+(status==='未截车'?'live-tag':'muted-tag')},status);
   return button([el('span',{class:'record-monogram','aria-hidden':'true'},Array.from(c.artist||name)[0]),
    el('span',{class:'record-info'},el('strong',{},name),
     el('small',{},c.artist+(status==='已取消'?' · 保留历史记录':' · '+c.set_count+' 套 · 已锁 '+Number(c.locked_count||0)+' 套')),
     status==='已取消'?null:el('small',{},'截车 '+formatTime(c.cutoff).replace(/:\d\d$/,''))),
    tag,icon('go')],()=>visit?visit(c,name):detail(c.id,false,'board','manage',null,name),'profile-record');
  }));
  if(!visible.length)list.append(el('p',{class:'profile-empty'},rows.length?'没有符合条件的车次':'还没有开团记录'));
 }
 const labels=['全部','未截车','已截车','已取消'];
 if(visit&&rows.some(c=>c.is_participant))labels.splice(1,0,'我参与过');
 for(const text of labels){
  const b=button([text,el('span')],()=>{selected=text;draw()},'profile-filter');
  b.dataset.filter=text;filters.append(b);
 }
 search.addEventListener('input',draw);draw();
 return el('section',{class:'profile-section'},el('div',{class:'profile-heading'},el('h2',{},'开团记录'),visit?null:toolButton('add','创建车次',()=>createForm(),'quiet')),
  el('div',{class:'search-field'},icon('find'),search),filters,list);
}
function memberAddresses(book){
 const section=el('section',{class:'profile-section address-book'});
 const account=me;
 async function change(action,p){
  if(account!==me||!section.isConnected||preferredRole()!=='member')return;
  try{
   const next=await addressBookRpc(action,{revision:book.revision,...p});
   if(!section.isConnected)return;
   book=next;draw();
   tell(action==='remove'?'已删除常用地址':action==='default'?'已设为默认地址':'地址已保存');
  }catch(error){
   const warning=el('div',{class:'address-warning',role:'alert'},error.message,
    button('刷新地址簿',()=>profilePage(true),'quiet'));
   section.querySelector('.address-warning')?.remove();section.prepend(warning);
  }
 }
 async function edit(item){
  const zone=select('profile-region',[['','请选择配送地区'],...book.regions.map(r=>[r,r])],item?.province);
  const street=select('profile-street',simulatedStreets.map(s=>[s,s]),item?.address);
  const label=select('profile-label',['家','学校','公司','自提点','其他'].map(s=>[s,s]),item?.label);
  const isDefault=!book.entries.length||book.entries[0].id===item?.id;
  const check=el('input',{type:'checkbox',checked:isDefault,disabled:isDefault});
  const summary=el('div',{class:'address-editor'},...field('地址标签',label),...field('配送地区',zone),...field('模拟地址',street),
   el('label',{class:'consent'},check,'设为默认地址'));
  if(!await askDialog({title:item?'编辑地址':'新增地址',message:'仅保存模拟地址。已有发货单的收件信息不会改变。',summary,
   validate:()=>!zone.value?'请选择配送地区':book.entries.some(a=>a.id!==item?.id&&a.province===zone.value&&a.address===street.value)?'该地址已保存':'',confirmLabel:'保存地址'}))return;
  await change(item?'edit':'add',{id:item?.id,label:label.value,province:zone.value,address:street.value,makeDefault:check.checked});
 }
 async function remove(item,first){
  const message=item.province+' · '+item.address+'。已有发货单不受影响。'+(first&&book.entries[1]?'删除后将使用'+book.entries[1].province+' · '+book.entries[1].address+'作为默认地址。':'');
  if(await askDialog({title:'删除这个地址？',message,confirmLabel:'确认删除',danger:true}))await change('remove',{id:item.id});
 }
 function draw(){
  const add=toolButton('add','新增地址',()=>edit(),'quiet');
  add.disabled=book.entries.length>=10;
  section.replaceChildren(el('div',{class:'profile-heading'},el('h2',{},'地址管理'),add),
   el('p',{class:'profile-note'},'仅模拟寄送 · 换设备后刷新即可同步'+(add.disabled?' · 已达 10 条上限':'')),
   ...book.entries.map((a,i)=>el('article',{class:'profile-address'},
    el('div',{class:'pin-badge'},icon('pin')),
    el('div',{class:'address-copy'},el('div',{class:'address-line'},el('strong',{},a.province+' · '+a.address),el('small',{},a.label)),
     el('p',{},'模拟收件人 · 00000000000'),
     el('div',{class:'address-actions'},i===0?el('span',{},icon('check'),'默认地址'):button('设为默认',()=>change('default',{id:a.id}),'quiet'),
      button('编辑',()=>edit(a),'quiet'),button('删除',()=>remove(a,i===0),'quiet'))))));
  if(!book.entries.length)section.append(el('div',{class:'profile-empty'},icon('pin'),el('strong',{},'还没有常用地址'),el('p',{},'添加后，申请发货时可直接选用。')));
 }
 draw();return section;
}
async function profilePage(refresh=false){
 const account=me,view=preferredRole(),owner=view==='owner';
 const current=()=>account===me&&preferredRole()===view;
 const edit=async()=>{
  const nick=input('profile-nick',account.nickname,'text',{maxlength:32,autocomplete:'off'});
  if(!await askDialog({title:'编辑昵称',message:'车主与车员共用这一公开昵称。建议使用群昵称。',summary:el('div',{},...field('公开昵称',nick)),
   validate:()=>nick.value.trim()?'':'请输入昵称',confirmLabel:'保存昵称'}))return;
  const nickname=nick.value.trim();
  if(!current()||nickname===account.nickname)return;
  const result=await rpc('profile',{nickname});
  if(!current()||result.uid!==account.uid)return;
  account.nickname=result.nickname;
  document.querySelector('.account summary').title=result.nickname;
  document.querySelector('.account .nickname').textContent=result.nickname;
  document.querySelector('.account .avatar').textContent=Array.from(result.nickname)[0];
  document.querySelector('.account-menu strong').textContent=result.nickname;
  root.querySelector('.profile-hero')?.replaceWith(profileHero(owner,edit));
  tell('昵称已更新');
 };
 let section;
 try{
  section=owner?ownerRecords(await (refresh?publishedCars():finderCars())):memberAddresses(await addressBookRpc('list'));
 }catch{
  section=el('section',{class:'profile-section profile-empty'},owner?'开团记录暂时无法加载':'地址簿暂时无法加载，仍可手动选择模拟地址。',button('重试',()=>profilePage(true),'quiet'));
 }
 if(!current())return;
 route();setMainArea('profile',view);
 panel(el('div',{class:'profile-page'},pageTitle('个人中心',()=>profilePage(true)),profileHero(owner,edit),profileLinks(owner),section));
}
