'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const read=name=>fs.readFileSync(__dirname+'/../frontend/'+name,'utf8');
function mount({clock=false,exporting=false}={}){
 const dom=new JSDOM(read('index.html'),{url:'https://example.test/web-c2/',runScripts:'outside-only'});
 const w=dom.window,d=w.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 w.scrollTo=()=>{};
 if(clock){
  let now=0;
  w.performance.now=()=>now;
  Object.defineProperty(d,'visibilityState',{value:'visible',configurable:true});
  w.setInterval=(fn,ms)=>{if(ms===60000)w.minute=async()=>{now+=ms;await fn()};};
 }
 const cars=['星光限定','冬季特典','海边散步'].map((title,i)=>({title,id:'car'+i,artist:'测试团',is_owner:i===1,is_participant:i!==1,owner_name:i===1?'车主甲':'车主乙',followed_owner_ref:i!==1?'other':null,total_cents:6000,storage_days:30,seat_rule:'queue',members:[{name:'星',price_cents:3000},{name:'月',price_cents:3000}],sets:[{no:1,state:'open'}],set_count:1,claims:[],cutoff:'2099-10-10T10:00:00Z'}));
 const bills=['UNPAID','PENDING_REVIEW','REJECTED','PAID'].map((status,i)=>({status,id:'bill'+i,title:'卡款'+i,car_title:'星光限定',owner_uid:'same',owner_name:'车主乙',member_name:'车员A',kind:'CARD',active_cents:2000,original_cents:2000,due_at:'2099-12-21T10:00:00Z',events:[]}));
 const parcels=['OPEN','SHIPPED'].map((state,i)=>({id:'parcel'+i,state,owner_name:'海风',user_name:'星星',items:[{car_title:cars[i].title,car_id:cars[i].id,set_no:1,member_name:'星'}],tracking:i?'SF1234':null,charges:[],created_at:'2026-12-01T10:00:00Z',bill_status:'PAID',addable:i?[]:[{}]}));
 const records=[{kind:'SHIP_SENT',id:'notice',payload:{parcel_id:'parcel1'},created_at:'2026-12-04T00:00:00Z'}];
 const calls=[],exports=[];
 if(exporting){
  w.TextEncoder=TextEncoder;
  w.URL.createObjectURL=blob=>{exports.push(blob);return 'blob:mock';};
  w.URL.revokeObjectURL=()=>{};
  w.HTMLAnchorElement.prototype.click=function(){};
 }
 w.stub={rpc:async(name,{p_action:op,p})=>{
  calls.push(op);
  switch(op){
   case 'list':return {data:name==='cl_web_e165'?[]:cars};
   case 'detail':return {data:cars.find(c=>c.id===p.id)};
   case 'notifications.listRole':return {data:{rows:p.view==='owner'?[]:records.slice(),other_unread:p.view==='owner'&&records.length>0,transfer_count:0}};
   case 'notifications.read':records.pop();return {data:{ok:true}};
   case 'progress.list':return {data:{is_owner:p.carId==='car1',events:[],arrivals:[],claims:[],next_stages:['ORDERED']}};
   case 'bills.list':return {data:bills.map(b=>({...b,is_owner:p.view==='owner'}))};
   case 'batch.list':return {data:[]};
   case 'stock.list':return {data:[]};
   case 'parcel.pendingReceipt':return {data:{count:parcels.filter(s=>s.state==='SHIPPED'&&!s.received_at).length}};
   case 'parcel.list':return {data:parcels};
   case 'rules.get':return {data:{rule:null,regions:[]}};
   case 'payment.get':return {data:{}};
   case 'cars':return {data:cars.filter(c=>p.view==='owner'?c.is_owner:c.is_participant)};
   case 'snapshot':return {data:{cars:cars.filter(c=>p.view==='owner'?c.is_owner:c.is_participant),orders:[],bills:bills.map(b=>({...b,car_id:'car0',person:'模拟车员',person_ref:1})),parcels:[]}};
   default:throw Error('Unexpected action '+op);
  }
 }};
 w.eval(['car-flow.js','billing.js','extra.js','follow.js','fulfillment.js','shipping.js','orders.js','transfer.js','navigation.js','profile.js',...(exporting?['export-data.js','export-xlsx.js','export.js']:[]),'app.js'].map(read).join('\n')+'\ndb=window.stub;me={nickname:"星星",uid:"m"};window.probe=()=>boardWatch.check();window.mockAuth=manager=>{sessionManager=manager;flow={clear(){}}};window.trackingForm=trackingForm;window.draw=home;window.dashboard=dashboard;window.refreshScheduled=refreshScheduledMessages;window.reloadRole=async uid=>{clearNav();me={uid,nickname:"用户"};await home()};window.direct=detail;window.busy=()=>working;tell();');
 const q=s=>d.querySelector(s),many=s=>Array.from(d.querySelectorAll(s)),text=()=>q('#app').textContent;
 async function click(selector){
  const b=typeof selector==='string'?q(selector):selector;
  assert(b,'Missing '+selector+' '+text().slice(0,160));b.click();
  for(let i=0;i<100&&w.busy()&&!q('dialog[open]:not(.finder)');i++)await new Promise(r=>setTimeout(r,5));
  assert(!q('#notice').textContent,q('#notice').textContent);
 }
 function input(selector,v){const e=q(selector);e.value=v;e.dispatchEvent(new w.Event('input'));}
 async function find(v,match){
  await click('.find-button');input('#find-tool',v);
  const b=many('.finder-item').find(t=>t.textContent.includes(match));assert(b,v);await click(b);
 }
 return {w,d,calls,exports,q,many,text,click,input,find};
}
test('E1.8.1 车主主页按跟车关系隔离同名车主，不显示管理操作或额外查询',async t=>{
 const {w,q,many,calls,click,input}=mount();t.after(()=>w.close());
 const {data:cars}=await w.stub.rpc('cl_web_b2',{p_action:'list'});
 cars[2].is_participant=false;
 cars.push({...cars[0],id:'other',followed_owner_ref:'different',title:'同名另一车主'},
  {...cars[0],id:'old',is_participant:false,title:'历史车次',cutoff:'2020-01-01'},
  {...cars[0],id:'cancel',is_participant:false,title:'取消记录',set_count:0});
 await w.draw('member');await settle();
 assert.equal(many('.host-link').length,2);
 calls.length=0;await click('.host-link');await settle();
 const dlg=q('.host-page');
 assert.equal(many('.host-page .profile-record').length,4);
 assert.doesNotMatch(dlg.textContent,/同名另一车主|冬季特典|编辑昵称|创建车次|地址管理|设置收款信息|订单管理|other/);
 assert(q('.host-payment .car-payment'));assert(!q('.host-page img'));
 assert.match(dlg.textContent,/车主乙/);
 for(const [key,title] of [['我参与过','星光限定'],['已截车','历史车次'],['已取消','取消记录']]){
  await click('[data-filter="'+key+'"]');await settle();
  assert.deepEqual(many('.host-page .record-info strong').map(x=>x.textContent),[title]);
 }
 await click('[data-filter="全部"]');await settle();input('#profile-query','海边');
 assert.equal(many('.host-page .profile-record').length,1);
 assert.deepEqual(calls,[]);
 await click('.host-page .profile-record');await settle();
 assert.equal(q('.host-page'),null);assert(q('.car-overview').textContent.includes('海边散步'));
 assert(!q('[data-key=manage]'));
});
test('E1.8.1 仅受邀时只展示来源车次，关闭主页保持原车次',async t=>{
 const {w,q,many,click}=mount();t.after(()=>w.close());
 const {data:cars}=await w.stub.rpc('cl_web_b2',{p_action:'list'});
 for(const c of cars){c.is_participant=false;c.followed_owner_ref=null;c.is_invited=true}
 await w.direct('car0');await settle();
 const page=q('.car-overview');
 await click('.host-link');await settle();
 assert.equal(many('.host-page .profile-record').length,1);
 assert.doesNotMatch(q('.host-page').textContent,/海边散步|冬季特典/);
 await click('.host-top button');await settle();assert.equal(q('.car-overview'),page);
 assert.equal(q('.host-page'),null);
});
test('内测说明在两种身份下可关闭，不读取云端数据或改变当前页面',async t=>{
 const {w,q,click,calls}=mount();t.after(()=>w.close());
 for(const role of ['member','owner']){
  await w.draw(role);await settle();
  const current=q('#app').firstElementChild;
  calls.length=0;
  await click('.account summary');await click('.account-menu .privacy-link');
  assert.match(q('.privacy-dialog').textContent,/模拟信息/);
  await click('.privacy-dialog button');
  assert.equal(q('.privacy-dialog'),null);assert.equal(q('#app').firstElementChild,current);
  assert.deepEqual(calls,[]);
 }
});
test('实时排表与预览区分昵称空位和真正的空位',async t=>{
 const {w,q,many,click}=mount();t.after(()=>w.close());
 const {data:c}=await w.stub.rpc('cl_web_b2',{p_action:'detail',p:{id:'car0'}});
 c.claims=[{id:'claim-one',user_name:'空位',member_ids:['星'],set_no:1,status:'ACTIVE'}];
 await w.direct(c.id);
 assert.deepEqual(many('.seat-table td').map(x=>x.textContent),['车员：空位','空位']);
 await click('.table-switch button:last-child');
 assert.deepEqual(many('.seat-table td').map(x=>x.textContent),['车员：空位','空位']);
 assert.equal(w.claimBoard(c).querySelector('td').textContent,'车员：空位');
});
test('D2.5 fixed navigation, car roles, owner management and section switching',async t=>{
 const {w,q,many,text,click}=mount();t.after(()=>w.close());await w.draw();
 assert.equal(many('.main-nav button').length,5);assert(q('.has-unread'));
 assert.equal(many('.car-card').length,2);assert(!text().includes('冬季特典'));
 await click('[data-role=owner]');assert.equal(many('.car-card').length,1);
 await click('.car-card');assert(q('.seat-table'));assert(!q('.lock-area'));
 await click('[data-key=manage]');assert(q('.lock-area'));assert(q('.expand-area'));assert(q('.reduce-area'));
 await click('[data-key=info]');assert(q('.price-table'));assert(!q('.seat-table'));
 await click('[data-area=car]');assert.equal(many('.car-card').length,1);
 await click('[data-role=member]');await click('.car-card');assert(!q('[data-key=manage]'));
 await click('[data-key=arrival]');assert.match(text(),/我的到货/);
});
test('D2.5 finder matches common terms, narrows by owner and chooses the exact car without submitting',async t=>{
 const {w,q,many,text,click,input,find,calls}=mount();t.after(()=>w.close());await w.draw();
 await click('[data-role=owner]');await find('锁车','锁车');assert.equal(many('.finder-item').length,1);await click('.finder-item');assert(q('.lock-area'));
 await find('减套','减少套数');await click('.finder-item');assert(q('.reduce-area').closest('details').open);
 await click('[data-role=member]');await find('到货','下单');input('#find-tool','海边');await click('.finder-item');
 assert.match(text(),/海边散步/);assert.match(text(),/下单与到货进度/);
 await click('[data-role=owner]');await find('核款','收款管理');assert(q('[data-role=owner][aria-pressed=true]'));
 await click('[data-role=member]');await find('追加小卡','我的发货单');assert(q('[data-key=member][aria-current]'));
 await click('[data-role=owner]');await find('收款码','设置收款信息');assert(q('#payment-label'));
 assert(!calls.some(x=>/save|submit|review|create|append|pack/.test(x)));
});
test('D2.5 bill rows, due grouping, filter and search, parcel selection and unread deep links',async t=>{
 const {w,q,many,text,click,input,find}=mount();t.after(()=>w.close());await w.draw();
 await click('[data-area=bill]');assert.equal(many('.order-row').length,4);
 await click('[data-key=OPEN]');assert.equal(many('.order-row').length,2);
 assert.equal(many('.batch-bill-choice').length,2);assert(q('.bill-owner-group'));
 await click('.batch-bill-choice');assert(q('.batch-bill-choice').checked);
 await click('.order-row summary');assert(q('.order-row').open);
 await click('[data-key=PENDING_REVIEW]');assert.equal(many('.order-row').length,1);
 input('#bill-search','不存在');assert(!q('.order-row'));assert.match(text(),/暂无符合/);
 await find('合并付款','合并付款');assert.equal(many('.order-row').length,3);
 await click('[data-area=ship]');await click('[data-key=member]');
 assert.equal(many('.parcel-list .order-row').length,2);
 input('#ship-search','SF1234');assert.equal(many('.order-row').length,1);assert.match(text(),/已发货/);
 await click('[data-area=mail]');await click('.message-open');assert(!q('.has-unread'));assert.match(text(),/SF1234/);assert.equal(many('.ship-parcel').length,1);
 await click('[data-area=mail]');assert(!q('.home-messages'));assert(q('.inbox-empty'));
});
test('D2.5 switch separates search, settings and main pages, retains account preference, and honors deep links',async t=>{
 const {w,q,text,click}=mount();t.after(()=>w.close());await w.draw();
 const who=()=>q('.role-choice[aria-pressed=true]').dataset.role;
 const all=()=>w.document.body.textContent;
 assert.equal(who(),'member');assert.doesNotMatch(all(),/创建车次|车主核款|设置收款信息|发货管理/);
 await click('.find-button');assert.doesNotMatch(q('.finder').textContent,/锁车|调价|核款工作台|合邮计费|创建车次|到货登记/);
 await click('.finder .icon-only');await click('[data-role=owner]');
 assert.equal(who(),'owner');assert(q('[data-role=member].role-dot'));assert(!q('.main-nav .has-unread'));
 assert(!q('.home-messages'));assert.match(all(),/设置收款信息/);assert.match(text(),/开车/);
 await click('.find-button');assert.doesNotMatch(q('.finder').textContent,/我的囤货|我的发货单|合并付款|我参与的/);
 await click('.finder .icon-only');await click('.car-card');assert(!q('.claim-section'));assert(q('[data-key=manage]'));
 await click('[data-area=bill]');assert.match(text(),/收款管理/);assert(!q('#app [data-key=member]'));
 await click('[data-role=member]');assert.match(text(),/我的账单/);assert(!q('#app [data-key=owner]'));
 await click('[data-area=ship]');assert(!q('#app [data-key=owner]'));assert.match(text(),/我的囤货/);
 await click('[data-role=owner]');assert.match(text(),/发货管理/);assert.doesNotMatch(text(),/我的囤货|我的发货单/);
 await click('[data-area=mail]');assert.match(text(),/车主消息/);assert(!q('.message-open'));
 await click('[data-role=member]');assert(q('.message-open'));assert.match(text(),/车员消息/);
 await click('[data-role=owner]');await w.reloadRole('m');assert.equal(who(),'owner');
 await w.reloadRole('n');assert.equal(who(),'member');
 await w.direct('car1');assert.equal(who(),'owner');await w.direct('car0');assert.equal(who(),'member');
 assert(q('.claim-section'));assert(!q('[data-key=manage]'));
});

const settle=()=>new Promise(resolve=>setImmediate(resolve));
function augment(w,custom){
 const original=w.stub.rpc;
 w.stub.rpc=async(name,params)=>{
  const op=params.p_action;
  if(!Object.hasOwn(custom,op))return original(name,params);
  return {data:await custom[op](params.p,async()=>(await original(name,params)).data)};
 };
}
test('D2.6 member tasks open payable bills and mutually exclusive deadlines, including the 72-hour boundary',async t=>{
 const {w,q,many,click}=mount();t.after(()=>w.close());
 const now=Date.now();w.Date.now=()=>now;
 const cards=[0,3*86400000,-1,3*86400000+1,null].map((ms,i)=>({id:'item'+i,owner_uid:'own',owner_name:'车主',car_title:'车',car_id:'car0',set_no:1,member_name:'成员'+i,arrived_at:now-44444,storage_due_at:ms==null?null:new Date(now+ms).toISOString()}));
 augment(w,{'stock.list':()=>cards});
 await w.dashboard('member');await settle();
 assert.deepEqual(many('.todo-item strong').map(n=>n.textContent),['2','2','1','1']);
 await click('[data-todo=pay]');assert.equal(q('.order-tools [aria-current]').dataset.key,'OPEN');assert.equal(many('.order-row').length,2);
 await click('[data-area=home]');await click('[data-todo=soon]');
 assert.equal(q('#stock-filter').value,'SOON');
 assert.deepEqual(many('.ship-stock input').map(n=>n.value),['item0','item1']);
 await click('[data-area=home]');await click('[data-todo=expired]');
 assert.deepEqual(many('.ship-stock input').map(n=>n.value),['item2']);
 const filter=q('#stock-filter');filter.value='ALL';filter.dispatchEvent(new w.Event('change'));
 assert.equal(many('.ship-stock input').length,5);
});
test('D2.6 owner counts reviews per proof and parcels per action, filtering unchanged on refresh and empty lists',async t=>{
 const {w,q,many,click,text}=mount();t.after(()=>w.close());
 let parcels;
 augment(w,{
  'bills.list':async(p,next)=>{
   assert.equal(p.view,'owner');
   const bills=await next();
   return [...bills,{...bills[1],id:'bill4'},{...bills[1],id:'bill5',kind:'SHIPPING'}];
  },
  'batch.list':()=>[{id:'batch1',status:'PENDING_REVIEW',user_name:'甲',submitted_cents:4000,bills:['bill1','bill4'].map(bill_id=>({bill_id,title:bill_id,amount_cents:2000}))}],
  'parcel.list':async(p,next)=>{
   assert.equal(p.view,'owner');
   const [base]=await next();
   return parcels??=[['OPEN','PAID'],['OPEN','NO_PAYMENT'],['PACKED','PAID'],['CANCELLED','PAID'],['SHIPPED','PAID'],['OPEN','PENDING_REVIEW'],['QUOTE',null],['OPEN','UNPAID']].map(([state,bill_status],i)=>({...base,state,bill_status,id:'o'+i}));
  }
 });
 await w.dashboard('owner');await settle();
 assert.deepEqual(many('.todo-item strong').map(n=>n.textContent),['2','2','2','1']);
 await click('[data-todo=review]');assert.equal(q('.order-tools [aria-current]').dataset.key,'PENDING_REVIEW');
 assert.equal(many('.order-row').length,2);assert.match(text(),/合并付款/);assert.match(text(),/bill5/);
 await click('[data-key=ALL]');assert.equal(many('.order-row').length,7);
 await click('[data-area=home]');await click('[data-todo=pack]');
 assert.equal(q('#ship-filter').value,'待打包');assert.equal(many('.ship-parcel').length,2);
 assert.match(text(),/核对并打包/);assert.doesNotMatch(text(),/登记发货/);
 parcels=[parcels[2]];await click('[data-area=home]');await click('[data-todo=send]');
 assert.equal(q('#ship-filter').value,'已打包');assert.equal(many('.ship-parcel').length,1);assert.match(text(),/登记发货/);
 parcels=[];await click('.page-title .icon-only');assert.equal(q('#ship-filter').value,'已打包');assert.match(text(),/暂无符合/);
 await click('[data-area=home]');assert.equal(q('[data-todo=pack] strong').textContent,'0');
 await click('[data-todo=pack]');assert.match(text(),/暂无符合/);
});
test('D2.6 own joined car stays in member mode through finder, detail, bills and arrivals even with identical nicknames',async t=>{
 const {w,q,many,click,input,find,text}=mount();t.after(()=>w.close());
 const claims=['m','other'].map((user_uid,i)=>({user_uid,user_name:'星星',claim_id:'own'+i,member_ids:[i?'月':'星'],set_no:1}));
 augment(w,{
  list:async(p,next)=>(await next()).map(c=>({...c,is_participant:true})),
  detail:async(p,next)=>({...await next(),is_participant:true,return_rule:'before_formed',claims:claims.map(({user_uid,...cl})=>({...cl,id:cl.claim_id,is_mine:user_uid==='m',status:'ACTIVE'}))}),
  'progress.list':async(p,next)=>({...await next(),claims})
 });
 await w.draw('member');assert.equal(many('.car-card').length,3);assert.match(text(),/我创建并参与的/);
 await click(q('[data-car-id=car1]').closest('button'));assert(q('[data-role=member][aria-pressed=true]'));assert(!q('[data-key=manage]'));
 assert.equal(many('button').filter(b=>b.textContent==='退车').length,1);
 await click('.table-switch button');assert(!q('[data-key=manage]'));
 await click(many('.car-related .workflow-link').find(b=>b.textContent==='车次账单'));assert(q('[data-role=member][aria-pressed=true]'));await click('.context-back button');
 await click('[data-key=arrival]');assert.match(text(),/我的到货/);assert.equal(many('.d1-arrival-row').length,1);assert.match(q('.d1-arrival-row').textContent,/第1套 · 星/);
 assert(!q('.d1-progress-actions'));await find('到货','下单');input('#find-tool','冬季');await click('.finder-item');assert.match(text(),/我的到货/);
 await click('[data-role=owner]');assert.equal(many('.car-card').length,1);await click('.car-card');assert(q('[data-key=manage]'));
 await click('[data-key=arrival]');assert.equal(many('.d1-arrival-row').length,2);assert(q('.d1-progress-actions'));
});
test('D2.6 failed counts are not zeros, load independently and cannot overwrite another role',async t=>{
 const {w,q,many,click}=mount();t.after(()=>w.close());
 let fail=true,resolve;
 augment(w,{'stock.list':()=>{if(fail)throw Error('offline');return new Promise(done=>resolve=done)}});
 await w.dashboard('member');await settle();
 assert.deepEqual(many('.todo-item strong').map(n=>n.textContent),['2','—','—','1']);assert(!q('.home-tasks .quiet').hidden);
 fail=false;await click('[data-area=home]');await click('[data-role=owner]');resolve([]);await settle();
 assert.deepEqual(many('.todo-item strong').map(n=>n.textContent),['1','2','1','0']);
});
test('D3.1 due alerts appear without reloading, do not resurface across roles or replace forms',async t=>{
 const {w,q,click}=mount();t.after(()=>w.close());
 let records=[],delayed;
 augment(w,{'notifications.listRole':({view})=>view==='owner'?{rows:[],other_unread:true}:
  delayed?new Promise(done=>{delayed=done}):{rows:records,other_unread:false}});
 await w.dashboard('member');assert(!q('.home-messages'));
 records=[{kind:'STOCK_SOON',id:'n1',payload:{arrival_id:'a'},created_at:new Date().toISOString()}];
 await w.refreshScheduled();assert.match(q('.home-messages').textContent,/3 天内到期/);
 records=[];await w.refreshScheduled();assert(!q('.home-messages'));
 delayed=true;const pending=w.refreshScheduled();await click('[data-role=owner]');
 delayed({rows:[{kind:'STOCK_EXPIRED',id:'n2',payload:{arrival_id:'b'}}]});await pending;
 assert(!q('.home-messages'));assert(q('[data-role=owner][aria-pressed=true]'));
 delayed=null;await click('[data-role=member]');await click('[data-area=ship]');
 const form=q('#stock-filter');records=[{id:'n3',kind:'BILL_OVERDUE',payload:{bill_id:'bill1'}}];
 await w.refreshScheduled();assert(form);assert.equal(q('#stock-filter'),form);assert(q('.has-unread'));
});

test('D3.2 stock and shipping screens and finder no longer expose extensions',async t=>{
 const {w,q,click,calls}=mount();t.after(()=>w.close());
 for(const view of ['member','owner']){
  await w.draw(view);assert(!q('[data-todo=extend]'));
  await click('[data-area=ship]');assert(!q('[data-key=extensions]'));assert.doesNotMatch(q('#app').textContent,/延期|审批/);
  await click('.find-button');assert.doesNotMatch(q('.finder').textContent,/延期审批|囤货延期|延期记录/);
  q('.finder').close();
 }
 assert(!calls.some(x=>x.startsWith('extension.')));
});
test('D3.2 carrier hints work offline and handle ambiguous, multiple, and edited tracking numbers',t=>{
 const {w,calls}=mount();t.after(()=>w.close());
 const form=w.trackingForm({}),input=form.nodes.querySelector('#ship-tracking'),company=form.nodes.querySelector('#ship-carrier');
 const type=value=>{input.value=value;input.dispatchEvent(new w.Event('input'))};
 const prior=calls.length;
 for(const [number,name] of [
  ['运单号： ｓｆ 0000 0000 00000','顺丰速运'],['yt0000000000000','圆通速递'],['JT0000000000000','极兔速递'],
  ['JDX000000000000','京东物流'],['DPK000000000000','德邦快递'],['EE000000000CN','中国邮政 EMS'],
  ['ZTO000000000000','中通快递'],['YD000000000000','韵达快递'],['STO000000000000','申通快递']
 ]){
  type(number);assert.equal(company.value,name);assert.equal(form.validate(),'');
 }
 type('770000000000000');assert.equal(company.value,'');assert(form.validate());
 form.nodes.querySelector('.carrier-options button').click();assert.equal(company.value,'申通快递');
 const paste=new w.Event('paste',{cancelable:true});
 Object.defineProperty(paste,'clipboardData',{value:{getData:()=> 'SF0000000000000\nYT0000000000000'}});
 input.dispatchEvent(paste);assert(paste.defaultPrevented);assert.equal(input.value,'');assert(form.validate());
 type('SF0000000000000 YT0000000000000');assert(form.validate());
 assert.equal(calls.length,prior);
});
test('D3.3 quiet foreground keeps authentication checks without business polling, then refreshes on use and return',async t=>{
 const {w,d,calls,q,click}=mount({clock:true});t.after(()=>w.close());
 let restores=0,expired=false;
 w.mockAuth({restore:async()=>{restores++;return expired?null:{user:{id:'m'}};}});
 await w.draw('member');await settle();calls.length=0;
 for(let i=0;i<60;i++)await w.minute();
 assert.equal(restores,60);assert.deepEqual(calls,[]);
 d.dispatchEvent(new w.Event('pointerdown'));d.dispatchEvent(new w.Event('wheel'));
 await w.minute();await settle();await w.minute();
 assert.deepEqual(calls,['notifications.listRole']);
 const visibility=value=>{Object.defineProperty(d,'visibilityState',{value,configurable:true});d.dispatchEvent(new w.Event('visibilitychange'));};
 visibility('hidden');await w.minute();assert.equal(restores,62);
 visibility('visible');await settle();visibility('visible');await settle();
 assert.equal(calls.length,2);
 await click('[data-area=mail]');assert.equal(calls.length,3);
 expired=true;await w.minute();assert(q('#email'));assert(!q('.main-nav'));assert.equal(calls.length,3);
});
test('D3.3 reuses pictures across sections, refreshes on revision, TTL, change of account and failure',async t=>{
 const {w,calls,click,q}=mount({clock:true});t.after(()=>w.close());
 let revision=1,fail=false;
 augment(w,{list:async(p,next)=>(await next()).map(c=>({...c,revision})),
  detail:async(p,next)=>{
   const car=await next();if(fail&&p.id==='car0')throw Error('offline');
   return {...car,revision,face:'data:image/jpeg;base64,AA=='};
  }});
 const count=()=>calls.filter(x=>x==='detail').length;
 await w.draw('member');await settle();assert.equal(count(),2);
 await click('[data-key=owners]');await click('[data-key=joined]');assert.equal(count(),2);
 await w.draw();await settle();assert.equal(count(),2);
 revision++;await w.draw();await settle();assert.equal(count(),4);
 for(let i=0;i<5;i++)await w.minute();
 await w.draw();await settle();assert.equal(count(),6);
 fail=true;await w.reloadRole('other');await settle();assert.equal(count(),8);
 assert.match(q('[data-car-id=car0]').textContent,/失败/);
 fail=false;await w.draw();await settle();assert.equal(count(),9);assert(q('[data-car-id=car0] img'));
});
test('D3.3 finder and table use current data, refresh still fetches detail, member shipments defer fee rules',async t=>{
 const {w,calls,q,click,find}=mount({clock:true});t.after(()=>w.close());
 await w.draw('member');await settle();calls.length=0;
 await find('排表','排表');assert.deepEqual(calls,[]);
 await click('.finder-item');assert.deepEqual(calls,['detail']);
 await click('.table-switch button:last-child');assert.equal(q('.seat-table th').textContent,'成员');
 await click('.table-switch button:first-child');assert.equal(q('.seat-table th').textContent,'套数');
 assert.deepEqual(calls,['detail']);await click('.back-line [aria-label=刷新]');assert.deepEqual(calls,['detail','detail']);
 await click('[data-area=ship]');await click('[data-key=member]');
 await click('[data-area=mail]');await click('.message-open');
 assert(!calls.includes('rules.get'));assert(q('.receive-parcel'));
 await click('[data-area=ship]');await click('[data-role=owner]');assert(calls.includes('rules.get'));
});
test('D3.4 ordinary namesakes, automatic board reload, dirty quantities and role changes',async t=>{
 const {w,q,many,click,text}=mount({clock:true});t.after(()=>w.close());
 let rev=1,rule='before_formed',release;
 augment(w,{
  detail:async(p,next)=>({...await next(),revision:rev,return_rule:rule,claims:[
   {id:'mine',user_name:'星星',member_ids:['星'],set_no:1,status:'ACTIVE',is_mine:true},
   {id:'theirs',user_name:rev===1?'星星':'其他人',member_ids:['月'],set_no:1,status:'ACTIVE',is_mine:false}]}),
  'board.check':()=>release===null?new Promise(r=>{release=r}):{revision:rev,closed:false}
 });
 const buttons=()=>many('button').filter(b=>b.textContent==='退车');
 await w.draw('member');await click('.car-card');assert.equal(buttons().length,1);
 assert.match(buttons()[0].parentNode.textContent,/mine/);assert.match(q('.seat-table').textContent,/星星（我）/);
 rev++;rule='no_return';await w.minute();await w.probe();
 assert.equal(buttons().length,0);assert.match(text(),/其他人/);
 await click('[aria-label=星增加数量]');rev++;await w.minute();await w.probe();
 assert.equal(q('.claim-quantity').textContent,'1');assert(!q('.board-hint').hidden);
 release=null;await w.minute();const wait=w.probe();await click('[data-role=owner]');assert(q('.action-dialog[open]'));await click('.action-dialog .primary');
 release({revision:8,closed:false});await wait;assert(q('[data-role=owner][aria-pressed=true]'));assert(!q('.seat-table'));
});
test('E1.0 orders group by account, per-card filters, bills and receipts, history, switch and search',async t=>{
 const {w,q,many,click,input,find,text}=mount();t.after(()=>w.close());
 const base={title:'春季特典',car_id:'car0',artist:'测试团',status:'ACTIVE',person:'同名',set_no:1,created_at:new Date().toISOString()};
 const paid={name:'月',stage:'DONE',parcel_id:'parcel1',bill_id:'bill3',bill_status:'PAID',cents:2000};
 const rows=[
  {...base,id:'alpha',person_ref:'p1',cards:[paid,{name:'云',stage:'WAITING',cents:1000,bill_id:'bill0',bill_status:'UNPAID'}]},
  {...base,id:'beta',person_ref:'p2',cards:[{name:'海',stage:'OPEN',cents:3000}]},
  {...base,id:'past',person_ref:'p2',status:'CANCELLED',cancel_reason:'CUTOFF',cards:[{...paid,stage:'HISTORY',resolution:'PENDING'}]}];
 const seen=[];
 augment(w,{'orders.list':({view})=>{seen.push(view);return view==='member'?rows.slice(0,1):rows}});
 await w.draw('member');await click('[data-area=orders]');assert.equal(q('h1').textContent,'我的小卡');
 assert.equal(many('.order-row').length,1);assert.match(text(),/未到货/);
 await click('[data-role=owner]');assert.equal(q('h1').textContent,'订单管理');
 await click('[data-key=person]');assert.equal(many('.ledger-group').length,2);
 assert.match(text(),/同名 · p1/);assert.match(text(),/同名 · p2/);
 assert.deepEqual(many('.ledger-summary strong').map(n=>n.textContent.replace(/[^0-9.]/g,'')),['3','30.00','20.00','10.00']);
 const change=v=>{const f=q('#orders-status');f.value=v;f.dispatchEvent(new w.Event('change'))};
 change('HISTORY');assert.match(text(),/截车取消/);assert.doesNotMatch(text(),/私下处理/);assert(q('.ledger-summary').hidden);
 change('ACTIVE');input('#orders-search','云');assert.equal(many('.order-row').length,1);assert.equal(q('.ledger-summary strong').textContent,'1 张');
 assert.deepEqual(seen,['member','owner']);
 await click('[data-role=member]');await click('.order-row summary');
 await click(many('.ledger-actions button').find(b=>b.textContent.startsWith('发货单')));assert.match(text(),/SF1234/);
 await find('未到货','未到货的小卡');assert.equal(q('#orders-status').value,'WAITING');
 await click('.order-row summary');await click(many('.ledger-actions button').find(b=>b.textContent.startsWith('卡款账单')));
 assert.match(text(),/账单详情/);
});
test('D3.4 deadline refresh uses server time even immediately after a revision check',async t=>{
 const {w,q,click,text}=mount({clock:true});t.after(()=>w.close());
 const tasks=[],later=w.setTimeout;
 w.setTimeout=(fn,ms,...args)=>{
  if(ms===15000||ms===60100){tasks.push({fn,ms});return 900+tasks.length;}
  return later(fn,ms,...args);
 };
 let closed=false,checks=0;
 augment(w,{
  detail:async(p,next)=>({...await next(),revision:1,server_now:closed?'2030-01-01T00:01:00Z':'2030-01-01T00:00:00Z',cutoff:'2030-01-01T00:01:00Z'}),
  'board.check':()=>{checks++;return {revision:1,closed}}
 });
 await w.draw('member');await click('.car-card');assert(q('.claim-quantity'));
 await w.minute();tasks.find(x=>x.ms===15000).fn();await settle();
 assert.equal(checks,1);closed=true;
 tasks.find(x=>x.ms===60100).fn();await settle();
 assert.equal(checks,2);assert(!q('.claim-quantity'));assert.match(text(),/此车次已截车/);
});
test('E1.0.1 progress choices follow car and person, search keeps the precise stages and amounts',async t=>{
 const {w,q,many,click,input}=mount();t.after(()=>w.close());
 const stages=['OPEN','FORMED','WAITING','STOCK','REQUESTED','PACKED','SENT','DONE','HISTORY'];
 const rows=stages.map((stage,i)=>({person:'车员'+(i%2),person_ref:'p'+i%2,id:'order'+i,
  title:i<3?'春季':'夏季',car_id:i<3?'car0':'car1',set_no:i+1,status:i===8?'CANCELLED':'ACTIVE',
  created_at:new Date().toISOString(),cards:[{name:'成员'+i,stage,cents:300,bill_id:'bill3',bill_status:'PAID'}]}));
 augment(w,{'orders.list':()=>rows});
 const set=(id,v)=>{const n=q('#orders-'+id);n.value=v;n.dispatchEvent(new w.Event('change'))};
 const labels=()=>many('#orders-status option').map(x=>x.textContent);
 await w.draw('owner');await click('[data-area=orders]');
 assert.deepEqual(labels(),['有效订单','未到货','囤货中','待发货','待收货','已完成','取消与变动']);
 set('status','DISPATCH');assert.equal(many('.order-row').length,2);
 assert.match(q('.ledger-summary').textContent,/6\.00/);
 input('#orders-search','已打包');assert.equal(many('.order-row').length,1);
 input('#orders-search','');set('car','car0');assert.deepEqual(labels(),['有效订单','未到货']);
 assert.equal(q('#orders-status').value,'ACTIVE');assert.equal(many('.order-row').length,3);
 set('car','car1');set('person','p1');assert.deepEqual(labels(),['有效订单','囤货中','待发货','已完成']);
 await click('.ledger-bar .quiet');assert.equal(labels().length,7);
 await click('[data-role=member]');assert.equal(labels()[0],'有效车位');
 set('status','WAITING');assert.equal(many('.order-row').length,3);
});
test('E1.0.1 four billing tabs, conditional alerts, refresh and search of resolved records',async t=>{
 const {w,q,many,click,input}=mount();t.after(()=>w.close());
 let show=true;
 augment(w,{'bills.list':async(p,next)=>{
  const bills=await next();bills[0].overdue=show;
  return [...bills,{...bills[0],id:'cancel',status:'CANCELLED',overdue:false,private_resolution:show?'PENDING':null}];
 }});
 await w.draw('owner');await click('[data-area=bill]');
 assert(!q('#bill-filter'));assert.deepEqual(many('.order-tools .section-link').map(b=>b.firstChild.textContent),['全部','待收款','待核款','已核款']);
 assert.equal(many('.bill-notices button').length,1);
 await click('[data-bill-focus=OVERDUE]');assert.equal(many('.order-row').length,1);
 await click('.page-title .icon-only');assert(q('[data-bill-focus=OVERDUE][aria-pressed=true]'));
 await click('[data-bill-focus=OVERDUE]');assert(!q('[data-bill-focus=PRIVATE]'));
 input('#bill-search','已取消');
 assert.equal(many('.order-row').length,1);assert.match(q('.order-row').textContent,/已取消/);
 input('#bill-search','');await click('[data-key=OPEN]');assert.equal(many('.order-row').length,2);
 input('#bill-search','驳回');assert.equal(many('.order-row').length,1);
 input('#bill-search','');await click('.summary-fold summary');await click(many('.bill-metric')[1]);
 assert.equal(many('.order-row').length,3);await click('[data-bill-focus=DUE]');
 show=false;await click('[data-role=member]');assert(q('.bill-notices').hidden);
 assert.deepEqual(many('.order-tools .section-link').map(b=>b.firstChild.textContent),['全部','待付款','待核款','已付款']);
 input('#bill-search','已取消');assert.equal(many('.order-row').length,1);
});
test('E1.0.1 parcels combine fee stages while retaining exact row actions and receipt',async t=>{
 const {w,q,many,click,input}=mount();t.after(()=>w.close());
 augment(w,{'parcel.list':async(p,next)=>{
  const [base,sent]=await next();
  return [base,sent,{...base,state:'PACKED',id:'pack'},...['UNPAID','PENDING_REVIEW','REJECTED'].map(bill_status=>({...base,id:bill_status,bill_status}))];
 }});
 const labels=()=>many('#ship-filter option').map(o=>o.textContent);
 await w.draw('owner');await click('[data-area=ship]');
 assert.deepEqual(labels(),['全部进度','补邮中','待打包','待发货','已发货']);
 q('#ship-filter').value='补邮中';q('#ship-filter').dispatchEvent(new w.Event('change'));
 assert.equal(many('.order-row').length,3);
 input('#ship-search','补邮未通过');assert.equal(many('.order-row').length,1);
 await click('[data-role=member]');await click('[data-key=member]');
 assert.deepEqual(labels(),['全部进度','补邮中','待发货','待收货']);
});
test('E1.8.2 车次收款入口只在点击时按车次读取，不需要账单',async t=>{
 const {w,q,many,click,find}=mount();t.after(()=>w.close());
 const opened=[];
 augment(w,{'payment.get':p=>{opened.push(p.carId);return {label:'模拟方式'}}});
 await w.draw('member');await click('.car-card');
 assert(q('.car-related .car-payment'));
 await click('[data-key=info]');assert.equal(many('.car-payment').length,1);
 assert(!q('.section-body .car-payment'));assert.deepEqual(opened,[]);
 await click('.car-payment');assert.deepEqual(opened,['car0']);
 assert.match(q('dialog').textContent,/模拟方式/);q('dialog .primary').click();await settle();
 await click('[data-key=board]');assert(q('.car-payment'));
 await find('收款码','车次信息与单价');assert(q('.finder-item'));
 await click('.finder .icon-only');await click('[data-role=owner]');await click('.car-card');
 assert(!q('.car-payment'));await click('[data-key=info]');assert.match(q('.section-body').textContent,/设置 \/ 查看收款信息/);
});
test('E1.0.2 titles use publication order, not claim order or the active filter, and never expose the car ID',async t=>{
 const {w,q,many,click,input,find,calls}=mount();t.after(()=>w.close());
 const names=['yzy2.0','wm','yzy2.0'];
 const rows=[2,0,1,2].map((j,i)=>({id:'deadbeef-'+i,car_id:'car'+j,title:names[j],artist:'团',
  person:'甲',person_ref:'p',set_no:i+1,status:'ACTIVE',created_at:new Date().toISOString(),
  cards:[{stage:'WAITING',name:'月',cents:400}]}));
 augment(w,{list:async(p,next)=>(await next()).map((c,i)=>({...c,title:names[i],is_participant:true})),
  'orders.list':()=>rows});
 await w.draw('member');await settle();calls.length=0;
 await click('[data-area=orders]');
 assert.deepEqual(many('#orders-car option').map(n=>n.textContent),['全部车次','yzy2.0（1）','yzy2.0（2）','wm']);
 assert(!calls.includes('list'));assert(!q('.order-row summary').textContent.includes('deadbeef'));
 input('#orders-search','yzy2.0（2）');assert.equal(many('.order-row').length,1);
 await click('[data-key=person]');assert.match(q('.order-row summary').textContent,/yzy2.0（2）/);
 await click('[data-role=owner]');assert.equal(q('#orders-car option[value=car2]').textContent,'yzy2.0（1）');
 await click('[data-role=member]');await find('搜索车次','搜索车次');
 assert(!q('.finder').textContent.includes('car0'));assert.match(q('.finder').textContent,/yzy2.0（1）/);
});
test('E1.0.2 shipping charge summaries hide legacy IDs while details, search and carrier numbers stay usable',async t=>{
 const {w,q,many,click,input}=mount();t.after(()=>w.close());
 const id='aabb1234-0000-4000-8000-000000000000',parcel='ccdd5678-0000-4000-8000-000000000000';
 augment(w,{'bills.list':async(p,next)=>{
  const [base]=await next();
  return ['合邮补邮','追加包材差额','自定义'].map((label,i)=>({...base,id:i?'bill'+i:id,
   kind:i===2?'EXTRA':'SHIPPING',title:label+' · ccdd5678',created_at:'2026-12-22T00:00:00Z',
   events:[{type:'POSTAGE_ISSUED',data:{parcel_id:parcel},at:'2026-12-22T00:00:00Z'}]}));
 },'notifications.listRole':()=>({rows:[{kind:'BILL_OVERDUE',id:'n',payload:{bill_id:id,label:'合邮补邮 · ccdd5678 · aabb1234'},created_at:'2026-12-22T00:00:00Z'}]}),
 'parcel.list':async(p,next)=>{const data=await next();return [{...data[0],id:parcel},data[1]]}});
 await w.dashboard('member');assert.doesNotMatch(q('.message-open').textContent,/ccdd5678|aabb1234/);
 await click('[data-area=bill]');
 for(const role of ['member','owner']){
  if(role==='owner')await click('[data-role=owner]');
  const summaries=many('.order-row > summary');
  assert.match(summaries[0].textContent,/合邮补邮/);assert.match(summaries[1].textContent,/追加包材差额/);
  assert.doesNotMatch(summaries[0].textContent+summaries[1].textContent,/ccdd5678|aabb1234/);
  assert.match(summaries[2].textContent,/自定义 · ccdd5678/);
  input('#bill-search','aabb1234');assert.equal(many('.order-row').length,1);
  await click('.order-row > summary');assert(!q('.record-number').open);
  await click('.record-number summary');assert.equal(q('.record-number small').textContent,id);
 }
 await click('[data-area=ship]');
 assert.doesNotMatch(q('.order-row > summary').textContent,/ccdd5678/);
 assert.match(q('.order-row > summary').textContent,/星光限定/);
 assert.match(many('.order-row > summary')[1].textContent,/SF1234/);
 input('#ship-search',parcel);assert.equal(many('.order-row').length,1);
});

test('E1.0.2 a failed publication lookup keeps the orders available without guessing their numbers',async t=>{
 const {w,q,many,click}=mount();t.after(()=>w.close());
 await w.draw('member');await settle();
 augment(w,{list:()=>{throw Error('offline')},'orders.list':()=>[1,2].map(i=>({
  id:'order'+i,car_id:'new'+i,title:'wm',person:'甲',person_ref:'p',set_no:1,status:'ACTIVE',
  cards:[{stage:'WAITING',name:'月',cents:400}]}))});
 await click('[data-area=orders]');
 assert.deepEqual(many('#orders-car option').map(n=>n.textContent),['全部车次','wm','wm']);
 assert.equal(many('.order-row').length,2);assert.match(q('.ledger-note').textContent,/重名车次未编号/);
});
test('E1.1 owner selects orders, edits a split and confirms a repeat before issuing once',async t=>{
 const {w,q,many,click,input,text}=mount();t.after(()=>w.close());
 const rows=[0,1,2].map(i=>({id:'ord'+i,ref:i<2?'first':'other',name:i<2?'星（1）':'星（2）',
  cards:[i<2?'月':'云'],cost:400,set:i+1,parcels:[]}));
 const submitted=[];
 augment(w,{'extra.scope':p=>{assert.equal(p.carId,'car1');return rows;},
  'extra.preview':p=>{
   assert.equal(p.method,'card');assert.equal(p.price,101);assert.equal(p.basis,'total');
   assert.equal(p.claimIds.join(','),'ord0,ord2');
   return [0,2].map(i=>({...rows[i],cards:1,orders:[rows[i]],prior:i?1:0,suggested:i?50:51}));
  },'extra.issue':p=>{submitted.push(p);return {count:2,total:101}}});
 await w.draw('member');await click('[data-area=bill]');assert(!q('.bulk-extra'));
 await click('[data-role=owner]');await click('.bulk-extra');
 assert.deepEqual(many('#extra-car option').map(o=>o.textContent),['请选择车次','冬季特典']);
 const change=(selector,v)=>{const e=q(selector);e.value=v;e.dispatchEvent(new w.Event('change'));};
 change('#extra-car','car1');await settle();
 await click('#extra-all');assert.match(text(),/已选 2 人 · 3 张/);
 await click(many('.extra-order')[1]);assert(q('.extra-person').indeterminate);
 input('#extra-search','云');assert.equal(many('.extra-group:not([hidden])').length,1);
 input('#extra-search','');input('#extra-name','国际运费');change('#extra-method','card');change('#extra-basis','total');input('#extra-price','1.01');
 await click('.extra-editor .primary');assert.equal(many('.extra-share').length,2);
 assert.match(q('dialog').textContent,/已有 1 笔同名补款/);
 input('.extra-share','0.50');await click('dialog .primary');assert.match(q('.action-error').textContent,/合计/);
 input('.extra-split + .extra-split input','0.51');await click('dialog .primary');assert.match(q('.action-error').textContent,/同名补款/);
 assert.equal(submitted.length,0);await click('#extra-repeat');await click('dialog .primary');await settle();
 assert.equal(submitted.length,1);assert.equal(submitted[0].amounts.first,50);assert.equal(submitted[0].amounts.other,51);
 assert(submitted[0].allowRepeat);assert.equal(submitted[0].expected.length,2);
 assert.match(text(),/已发起 2 笔补款 · ¥1.01/);
 await click('.extra-editor .primary');assert.equal(q('#bill-search').value,'国际运费');
});
test('E1.1 finder, empty scope, manual amounts and cancellation preserve selections',async t=>{
 const {w,q,click,find,input,text,calls}=mount();t.after(()=>w.close());
 const order={id:'o',ref:'p',set:1,cards:['星'],name:'甲',cost:440,parcels:[]};
 let empty=true;
 augment(w,{'extra.scope':()=>empty?[]:[order],'extra.preview':p=>{
  assert.equal(p.basis,'manual');return [{...order,cards:1,orders:[order],suggested:0,prior:0}];
 }});
 await w.draw('owner');await find('批量补款','批量补款');
 const choose=async()=>{q('#extra-car').value='car1';q('#extra-car').dispatchEvent(new w.Event('change'));await settle();};
 await choose();assert.match(text(),/暂无可补款/);assert(!q('.extra-editor button.primary'));
 empty=false;await choose();await click('.extra-person');input('#extra-name','补卡款');
 q('#extra-method').value='manual';q('#extra-method').dispatchEvent(new w.Event('change'));
 assert(q('#extra-price').parentNode.hidden);await click('.extra-editor .primary');
 input('.extra-share','0.001');await click('dialog .primary');assert.match(q('.action-error').textContent,/两位小数/);
 input('.extra-share','2.78');assert.match(q('.extra-total').textContent,/¥2.78/);await click('dialog .quiet');await settle();
 assert(q('.extra-person').checked);assert(!calls.includes('extra.issue'));
});
test('E1.1 member reminder opens own allocation details and leaves payment open',async t=>{
 const {w,q,click,text}=mount();t.after(()=>w.close());
 let read=false;
 augment(w,{'notifications.listRole':()=>({rows:read?[]:[{kind:'EXTRA_BILL_CREATED',id:'n',payload:{bill_id:'bill0',label:'国际运费'},created_at:'2026-12-22T00:00:00Z'}]}),
 'notifications.read':()=>{read=true;return {ok:true}},
 'bills.list':async(p,next)=>[{...(await next())[0],kind:'EXTRA',title:'国际运费',original_cents:2000,
  events:[{type:'EXTRA_ISSUED',at:'2026-12-22T00:00:00Z',data:{orders:[{cards:['冬'],set:2,cost:300}],method:'card',basis:'total',price:5300,suggested:2100}}]}]});
 await w.dashboard('member');await click('.message-open');assert(read);assert.match(text(),/补款明细 · 按张/);
 assert.match(text(),/第2套 · 冬/);assert.match(text(),/车主调整为 ¥20.00/);assert.match(text(),/上传付款凭证/);
 assert(!q('.bulk-extra'));await click('[data-area=bill]');assert.match(q('.order-row > summary').textContent,/补款/);
});
test('E1.2 owner follow-up selects visible unpaid bills, previews and reports skipped bills',async t=>{
 const {w,q,many,text,input,click,find}=mount();t.after(()=>w.close());
 const rows=['CARD','EXTRA','SHIPPING'].map((kind,i)=>({kind,id:'bill'+i,ref:i===2?'b':'a',
  name:i===2?'星（2）':'星（1）',car:i===1?'夏日':'冬季',car_id:i===1?'summer':'winter',published:'2026-06-01',
  title:['原卡款','国际运费','合邮补邮 · deadbeef'][i],active_cents:100*(i+1),due_at:'2026-07-05T00:00:00Z',
  status:i===1?'REJECTED':'UNPAID',overdue:i===1,updated_at:'2026-07-01T00:00:00Z',
  last_sent:i===2?'2026-07-01T00:00:00Z':null,reminded:i===2}));
 const writes=[];
 augment(w,{'follow.list':()=>rows,'follow.send':p=>{
  writes.push(p);rows[0].reminded=true;rows[0].last_sent='2026-07-03T00:00:00Z';rows.splice(1,1);
  return {count:1,people:1,total:100,skipped:1};
 }});
 const change=(sel,v)=>{q(sel).value=v;q(sel).dispatchEvent(new w.Event('change'));};
 await w.dashboard('owner');await settle();assert.equal(q('[data-todo=collect] strong').textContent,'2');
 await click('[data-todo=collect]');assert.match(text(),/2 人 · 3 笔待收款/);
 assert.match(text(),/今日已提醒/);assert.doesNotMatch(text(),/deadbeef/);
 assert.equal(many('.follow-person-box').length,2);assert(many('.follow-person')[1].disabled);
 await click('#follow-all');assert.equal(many('.follow-item:checked').length,2);
 change('#follow-kind','EXTRA');assert.equal(many('.follow-item').length,1);assert(q('.follow-send').disabled);
 assert.match(text(),/凭证已驳回/);change('#follow-kind','');change('#follow-car','winter');assert.equal(many('.follow-item').length,2);
 await click('[data-key=late]');assert.match(text(),/当前筛选下没有/);change('#follow-car','');
 assert.equal(many('.follow-item').length,1);await click('[data-key=all]');input('#follow-search','国际运费');
 assert.equal(many('.follow-item').length,1);input('#follow-search','');
 await click('.follow-person');await click('.follow-send');
 assert.match(q('dialog').textContent,/1 人 · 2 笔 · ¥3.00/);assert.doesNotMatch(q('dialog').textContent,/合邮补邮/);
 await click('dialog .quiet');await settle();assert.equal(writes.length,0);
 await click('.follow-send');await click('dialog .primary');await settle();
 assert.equal(writes.length,1);assert.equal(writes[0].items.map(b=>b.id).join(','),'bill0,bill1');
 assert.match(text(),/已提醒 1 人 · 1 笔 · ¥1.00，跳过 1 笔/);assert(q('.follow-send').hidden);
 await click('.follow-flags button');assert.match(text(),/返回跟进/);
 await click(many('.panel button').find(b=>b.textContent==='返回跟进'));
 await click('[data-area=bill]');assert(!q('.follow-entry').hidden);
 await click('[data-key=PAID]');assert(q('.follow-entry').hidden);await click('[data-key=ALL]');
 input('#bill-search','卡款0');await click('.follow-entry');assert.equal(many('.follow-item').length,1);
 await find('批量催款','批量催款');
 assert.match(text(),/待收款跟进/);await click('[data-role=member]');assert(!q('.follow-entry'));assert(!q('[data-todo=collect]'));
});
test('E1.2 reminder deep links keep the open subset, support payment and handle stale notices',async t=>{
 const {w,q,many,text,click}=mount();t.after(()=>w.close());
 let read=0,done=false;
 augment(w,{'notifications.listRole':()=>({rows:[{kind:'PAYMENT_REMINDER',id:'notice',created_at:'2026-07-01',
  payload:{label:'车主乙',bill_ids:['bill0','bill1','bill2','bill3']}}]}),
  'notifications.read':p=>{assert.equal(p.view,'member');read++;return {ok:true}},
  'bills.list':async(p,next)=>(await next()).map(b=>({...b,status:done?'PAID':b.status}))});
 await w.dashboard('member');await click('.message-open');
 assert.equal(read,1);assert.match(text(),/付款提醒/);assert.doesNotMatch(text(),/卡款1|卡款3/);
 assert.equal(many('.batch-bill-choice').length,2);assert.match(text(),/合并付款/);
 done=true;await w.dashboard('member');await click('.message-open');assert.match(text(),/无需按这条消息付款/);
 assert(!q('.bill-card'));assert.equal(read,2);
});
test('E1.2 empty owner follow-up never offers an active send',async t=>{
 const {w,q,text,click}=mount();t.after(()=>w.close());
 augment(w,{'bills.list':()=>[],'follow.list':()=>[]});
 await w.dashboard('owner');await settle();assert.equal(q('[data-todo=collect] strong').textContent,'0');
 await click('[data-todo=collect]');assert.match(text(),/没有需要跟进/);assert(q('.follow-send').hidden);
});

test('E1.2.1 cancelled paid postage keeps history and proof without a private task in either role',async t=>{
 const {w,q,many,click,input,text,calls}=mount();t.after(()=>w.close());
 const at='2026-01-15T03:00:00Z';
 augment(w,{'bills.list':async(p,next)=>{
  const bill=(await next())[3];
  return [{...bill,kind:'SHIPPING',title:'合邮补邮',private_resolution:'PENDING',
   original_cents:700,active_cents:700,confirmed_cents:700,confirmed_at:at,
   proofs:[{status:'APPROVED',submitted_cents:700,created_at:at}],
   events:[{type:'POSTAGE_CANCELLED',at,data:{parcel_id:'parcel0'}}]}];
 }});
 for(const role of ['member','owner']){
  await w.draw(role);await click('[data-area=bill]');
  assert.equal(many('.bill-metric').length,3);
  assert.equal(many('.bill-metric strong')[1].textContent,'¥0.00');
  assert(q('.bill-notices').hidden);
  assert.match(q('.order-row summary').textContent,/已确认付款/);
  await click('.order-row summary');
  for(const value of ['历史确认 ¥7.00','查看凭证','发货单已取消','查看发货单'])assert(q('.bill-card').textContent.includes(value),value);
  assert.doesNotMatch(text(),/私下处理|补邮单有变动|上传付款凭证|标记处理/);
  input('#bill-search','待私下处理');assert.equal(many('.order-row').length,0);
  input('#bill-search','合邮补邮');assert.equal(many('.order-row').length,1);
 }
 assert(!calls.some(op=>/resolve|adjustment/.test(op)));
});

test('E1.3 owner edits a legacy code, uploads several files, handles bad images, replaces, saves and clears',async t=>{
 const {w,q,many,input,click,find,calls}=mount();t.after(()=>w.close());
 const jpg=n=>'data:image/jpeg;base64,'+Buffer.from([255,216,255,n,255,217]).toString('base64');
 let saved={codes:[{image:jpg(0),name:''}],label:'原方式',note:'说明',revision:'old'},count=0;
 augment(w,{'payment.get':p=>{calls.push('payment.get');assert.equal(p.ownerUid,'m');return saved},'payment.save':p=>{
  assert.equal(p.revision,saved.revision);assert.equal(p.ownerUid,'m');
  saved=JSON.parse(JSON.stringify({...p,revision:'new'+(++count)}));return {revision:saved.revision};
 },'payment.clear':p=>{assert.equal(p.revision,saved.revision);saved={codes:[],revision:'empty'};return saved}});
 let n=0;
 w.URL.createObjectURL=()=>String(++n);w.URL.revokeObjectURL=()=>{};
 w.Image=class{width=800;height=800;async decode(){await settle()}};
 w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},drawImage(){}});
 w.HTMLCanvasElement.prototype.toDataURL=()=>jpg(n);
 await w.draw('owner');await find('支付宝','设置收款信息');
 const byName=name=>many('#app button').find(b=>b.textContent===name);
 const pick=(selector,...types)=>{
  const file=q(selector);Object.defineProperty(file,'files',{configurable:true,value:types.map(type=>({type,size:32768}))});
  file.dispatchEvent(new w.Event('change'));
 };
 const done=async()=>{for(let i=0;i<12&&byName('保存收款信息').disabled;i++)await settle();assert(!byName('保存收款信息').disabled)};
 assert(q('#payment-image').multiple);assert.equal(q('.code-item img').src,jpg(0));
 input('#code-name-0','微信');pick('#payment-image','image/png','image/jpeg');
 assert(byName('保存收款信息').disabled);assert(q('#code-name-0').disabled);await done();
 assert.equal(many('.code-item').length,3);assert.equal(q('#code-name-0').value,'微信');
 pick('#payment-image','image/jpeg','image/jpeg');assert.match(q('.code-feedback').textContent,/最多 4 张/);
 pick('#code-change-0','text/plain');await done();assert.equal(q('.code-item img').src,jpg(0));
 input('#code-name-1','支付宝');pick('#code-change-1','image/webp');await done();
 assert.equal(q('#code-name-1').value,'支付宝');await click(many('.code-actions button:last-child')[2]);
 assert.equal(count,0);
 byName('保存收款信息').click();await settle();assert.equal(count,1);
 assert.deepEqual(saved.codes,[{name:'微信',image:jpg(0)},{name:'支付宝',image:jpg(3)}]);
 assert.equal(saved.label,'原方式');assert.equal(saved.note,'说明');
 assert.equal(calls.filter(op=>op==='payment.get').length,1);
 await click(byName('移除'));byName('保存收款信息').click();await settle();
 assert.equal(saved.codes[0].name,'支付宝');assert.equal(saved.codes.length,1);
 await click(byName('清除收款信息'));q('.action-dialog .primary').click();await settle();
 assert.equal(many('.code-item').length,0);assert.equal(q('#payment-label').value,'');
});
test('E1.8.2 主页仅凭来源车次查看，关闭时保留筛选，不展示迟到的响应',async t=>{
 const {w,q,click,input,calls}=mount();t.after(()=>w.close());
 await w.draw('member');await settle();calls.length=0;
 const original=w.stub.rpc;let count=0,release;
 w.stub.rpc=async(name,args)=>{
  if(name!=='cl_web_e182')return original(name,args);
  count++;assert.equal(args.p_action,'payment.get');assert.deepEqual(Object.keys(args.p),['carId']);
  assert.equal(args.p.carId,'car0');
  if(count===1)return {error:{message:'内部错误'}};
  if(count===3)await new Promise(resolve=>{release=resolve});
  return {data:{codes:[],note:'测试说明'}};
 };
 await click('.host-link');await settle();input('#profile-query','海边');assert.equal(count,0);
 await click('.host-payment button');await settle();assert.match(q('.host-payment-hint').textContent,/重试/);
 await click('.host-payment button');await settle();assert.match(q('.code-reader').textContent,/测试说明/);
 q('.action-dialog .primary').click();await settle();
 assert.equal(q('#profile-query').value,'海边');assert(!calls.includes('bills.list'));
 q('.host-payment button').click();await settle();q('.host-page').close();release();await settle();
 assert(!q('.action-dialog'));assert.equal(count,3);
});
test('E1.3 member switches labelled codes in car and bill, loading only on demand',async t=>{
 const {w,q,many,click,calls}=mount();t.after(()=>w.close());
 const codes=['微信','支付宝'].map((name,i)=>({name,image:'data:image/jpeg;base64,'+Buffer.from([i]).toString('base64')}));
 augment(w,{'bills.list':async(p,next)=>(await next()).map(b=>({...b,car_id:'car0'})),
  'payment.get':p=>{calls.push('payment.get');if(calls.filter(op=>op==='payment.get').length===1)assert.equal(p.carId,'car0');else assert(p.billId);assert(!p.ownerUid);return {codes,note:'共用说明'}}});
 await w.draw('member');await click('.car-card');
 assert(!calls.includes('payment.get'));
 const switchCode=async()=>{
  assert.equal(many('dialog img').length,1);assert.equal(q('dialog img').src,codes[0].image);
  assert.match(q('.code-reader').textContent,/共用说明/);
  many('.code-tabs button')[1].click();
  assert.equal(q('dialog img').src,codes[1].image);assert.equal(q('.code-tabs [aria-pressed=true]').textContent,'支付宝');
  q('.action-dialog .primary').click();await settle();
 };
 await click('.car-payment');await switchCode();
 await click('[data-area=bill]');assert.equal(calls.filter(op=>op==='payment.get').length,1);
 await click('.order-row summary');await click(many('.bill-card button').find(b=>b.textContent==='查看车主收款信息'));await switchCode();
 assert.equal(calls.filter(op=>op==='payment.get').length,2);
});

test('E1.5 export center shares role-scoped sheets and bill shortcut uses current filter',async t=>{
 const {w,q,many,text,click,calls,exports,input}=mount({exporting:true});t.after(()=>w.close());await w.draw();
 await click('.account summary');
 await click(many('.account-menu button').find(b=>b.textContent==='数据导出'));
 assert.equal(many('.export-choices input').length,7);
 assert(!text().includes('车员汇总'));
 await click('[data-role=owner]');
 await click('.account summary');
 await click(many('.account-menu button').find(b=>b.textContent==='数据导出'));
 assert.equal(many('.export-choices input').length,11);
 await click(many('#app button').find(b=>b.textContent==='清空'));assert(q('#app .primary').disabled);
 await click(many('#app button').find(b=>b.textContent==='全选'));assert(!q('#app .primary').disabled);
 await click('[data-area=bill]');await click('[data-key=OPEN]');
 input('#bill-search','卡款0');assert.equal(many('.order-row').length,1);
 await click('.export-button');
 assert.equal(many('dialog .export-choices input').length,3);
 const confirm=many('dialog button').find(b=>b.textContent==='导出 Excel');confirm.click();
 for(let i=0;i<100&&w.busy();i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(exports.length,1);assert.match(q('#notice').textContent,/1 条记录/);assert(calls.includes('snapshot'));
});

test('E1.6.7 unjoined own car opens for purchase from home and finder without owner controls',async t=>{
 const {w,q,many,click,find,text,calls}=mount();t.after(()=>w.close());
 await w.draw('owner');assert(!q('[data-key=created]'));
 await click('[data-role=member]');assert(q('[data-key=created][aria-current]'));
 assert.match(text(),/冬季特典/);
 const count=calls.filter(x=>x==='list').length;
 await click('[data-key=joined]');assert.doesNotMatch(text(),/冬季特典/);
 await click('[data-key=created]');assert.equal(many('.created-cars .car-card').length,1);
 assert.equal(calls.filter(x=>x==='list').length,count);
 await click('.claim-link');
 assert(q('.claim-section'));assert(!q('[data-key=manage]'));
 await click('.back-line .icon-only');assert(q('.claim-section'));
 await click('[data-key=arrival]');assert(!q('.d1-progress-actions'));
 await click('[data-role=owner]');await click('.car-card');assert(q('[data-key=manage]'));
 await click('[data-role=member]');await find('购买','上自己的车');await click('.finder-item');
 assert(q('.claim-section'));assert(!q('[data-key=manage]'));
 assert(!calls.includes('claims.confirm'));
});

test('E1.6.8 own cars include unjoined and ended cars without mixing joined counts or permissions',async t=>{
 const {w,q,many,click,text}=mount();t.after(()=>w.close());
 let own=[];
 augment(w,{
  list:async(p,next)=>{
   const [other,mine]=await next();
   own=[{...mine,id:'past',cutoff:'2020-01-01T00:00:00Z'},mine,
    {...mine,id:'mine2',is_participant:true},{...mine,id:'gone',set_count:0,title:'已取消测试'}];
   return [...own,other,{...other,id:'invited',is_participant:false,followed_owner_ref:null,is_invited:true}];
  },
  detail:async(p,next)=>own.find(c=>c.id===p.id)||await next()
 });
 await w.draw('member');
 assert.equal(many('.car-card').length,2);
 await click('[data-key=created]');
 assert.deepEqual(many('.car-card-heading strong').map(x=>x.textContent),['冬季特典（2）','冬季特典（1）','冬季特典（3）','已取消测试']);
 assert.deepEqual(many('.claim-link').map(x=>x.textContent),['去上车','去上车','查看排表','查看排表']);
 for(const [i,msg] of [[2,'已截车'],[3,'已取消']]){
  await click(many('.claim-link')[i]);assert(text().includes(msg));
  assert(!q('.claim-section'));assert(!q('[data-key=manage]'));
  await click('.back-line button');assert(q('[data-key=created][aria-current]'));
 }
 await click('[data-key=joined]');assert.equal(many('.car-card').length,2);
 await click('[data-key=invited]');assert.equal(many('.car-card').length,1);
});
test('E1.6.8 member without own cars keeps normal groups',async t=>{
 const {w,q,many}=mount();t.after(()=>w.close());
 augment(w,{list:async(p,next)=>(await next()).filter(c=>!c.is_owner)});
 await w.draw('member');assert(!q('[data-key=created]'));assert.equal(many('.car-card').length,2);
});

test('E1.8.3 定价草稿往返独立、首切手动沿用单价、发布预览核对车规',async t=>{
 const {w,q,many,input,click,text}=mount();t.after(()=>w.close());
 await w.draw('owner');await click('[aria-label="开车"]');
 input('#title','测试');input('#artist','测试团');input('#total','100');input('#desc','测试说明');
 const change=mode=>{q('#mode').value=mode;q('#mode').dispatchEvent(new w.Event('change'));};
 await click(many('button').find(x=>x.textContent.includes('添加成员')));
 const rates=many('[id^=mval]'),names=many('[id^=mname]');
 names[0].value='甲';names[1].value='乙';
 rates[0].value='1.5';rates[1].value='0.5';
 change('manual');assert.deepEqual(rates.map(r=>Number(r.value)),[75,25]);
 rates[0].value='60';rates[1].value='40';
 change('rate');assert.deepEqual(rates.map(r=>r.value),['1.5','0.5']);
 change('manual');assert.deepEqual(rates.map(r=>r.value),['60','40']);
 change('rate');await click('.panel>.primary');
 assert.match(text(),/倍率调价.*75.00.*25.00.*多带可挤.*上车不退.*囤货 30 天.*测试说明/);
 await click('.panel>button');assert.equal(q('#mode').value,'rate');
 rates[0].value='';change('manual');change('rate');assert.equal(rates[0].value,'');
});
function simulatePhotos(w){
 const pending=new Map();
 w.URL.createObjectURL=file=>file.name;w.URL.revokeObjectURL=()=>{};
 w.Image=class {width=400;height=400;decode(){return new Promise((resolve,reject)=>pending.set(this.src,{resolve,reject}));}};
 w.HTMLCanvasElement.prototype.getContext=function(){return {fillRect(){},drawImage:img=>{this.tag=img.src}}};
 w.HTMLCanvasElement.prototype.toDataURL=function(){return 'data:image/jpeg;base64,'+Buffer.from(this.tag).toString('base64')};
 return (input,name)=>{
  Object.defineProperty(input,'files',{configurable:true,value:[new w.File(['test'],name,{type:'image/jpeg'})]});
  input.dispatchEvent(new w.Event('change'));return pending.get(name);
 };
}
test('E1.8.3 选图乱序、旧图失败和等待新图时不允许误发布',async t=>{
 const {w,q,click,input}=mount();t.after(()=>w.close());
 const select=simulatePhotos(w);
 await w.draw('owner');await click('[aria-label="开车"]');
 input('#title','测试');input('#artist','测试团');input('#total','100');input('[id^=mname]','甲');
 const file=q('#face');
 for(const end of ['resolve','reject']){
  const first=select(file,'A'),last=select(file,'B');
  last.resolve();await settle();first[end](Error('旧图失败'));await settle();
  assert(q('.face-preview img').src.endsWith('Qg=='));
 }
 const first=select(file,'C'),last=select(file,'D');
 first.resolve();await settle();q('.panel>.primary').click();await settle();
 assert.match(q('#notice').textContent,/等待图片/);assert(!q('.face-preview img'));
 last.resolve();await settle();await click('.panel>.primary');assert(q('.cover').src.endsWith('RA=='));
 let payload;
 augment(w,{create:p=>{payload=p;return {id:'car1'}}});
 q('.panel>.primary').click();await settle();assert(payload.face.endsWith('RA=='));
});
test('E1.8.3 排表变化保留选择，减套提示，重新预览，切车或截车不恢复',async t=>{
 const {w,q,click,text}=mount({clock:true});t.after(()=>w.close());
 let size=3,closed=false,preview;
 augment(w,{
  detail:async(p,next)=>({...await next(),set_count:size,cutoff:closed?'2000-01-01':'2099-01-01'}),
  'board.check':()=>({revision:42,closed:false}),
  'claims.preview':p=>{preview=p;return {accepted_count:1,price_cents:3000,results:[{kind:'VACANT',set_no:1,member_ids:['星']}]}},
  'claims.confirm':()=>assert.fail('不允许自动提交')
 });
 await w.draw('member');await w.direct('car0');
 const refresh=()=>click('.back-line [aria-label="刷新"]');
 await click('[aria-label="星增加数量"]');await click('[aria-label="星增加数量"]');
 w.performance.now=()=>25000;await w.probe();assert.match(q('.board-hint').textContent,/已保留/);
 await refresh();assert.equal(q('.claim-quantity').textContent,'2');assert.match(q('.claim-total').textContent,/60.00/);
 size=1;await refresh();assert.match(text(),/星 2 → 1/);assert.equal(q('.claim-quantity').textContent,'1');
 assert(!preview);await click('.claim-confirm');await settle();
 assert.equal(preview.quantities.星,1);assert(q('dialog[open]'));
 await click('.claim-dialog-actions .quiet');await w.direct('car2');assert.equal(q('.claim-quantity').textContent,'0');
 await click('[aria-label="星增加数量"]');closed=true;await refresh();assert(!q('.claim-confirm'));assert.match(text(),/已截车/);
});
test('E1.8.3 付款已提交与结果未知分开提示，重复刷新只读不重传',async t=>{
 for(const timeout of [false,true]){
  const {w,q,many,click,text}=mount();t.after(()=>w.close());
  const select=simulatePhotos(w);
  await w.draw('member');await click('[data-area=bill]');
  let writes=0,offline=true;
  augment(w,{
   'proof.submit':()=>{writes++;if(timeout)throw Error('Network timeout');return {id:'ok'}},
   'bills.list':(_,next)=>{if(offline)throw Error('刷新失败');return next()}
  });
  const upload=many('button').find(b=>b.textContent==='上传付款凭证');
  await click(upload);select(q('#bill-proof-file'),'凭证').resolve();await settle();
  await click('dialog .primary');await settle();
  assert(!upload.isConnected);assert.match(text(),timeout?/提交结果待核对/:/凭证已提交.*无需重复提交/);
  assert.equal(q('.panel button').textContent,'只刷新账单');
  q('.panel button').click();await settle();assert.match(q('#notice').textContent,/稍后再刷新/);
  offline=false;await click('.panel button');assert(q('#bill-search'));assert.equal(writes,1);
 }
});

test('E1.9.0 dashboard and car list are separate, five fixed destinations and header messages',async t=>{
 const {w,q,many,click,text,calls}=mount();t.after(()=>w.close());
 const {data:cars}=await w.stub.rpc('cl_web_b2',{p_action:'list'});
 const own=cars.find(c=>c.is_owner);own.formed_count=1;
 await w.dashboard('owner');await settle();
 assert.equal(q('h1').textContent,'工作台');
 assert.deepEqual(many('.main-nav button').map(b=>b.textContent),['工作台','车次','订单','收款','发货']);
 assert(q('.message-button'));assert(!q('.main-nav [data-area=mail]'));
 assert.equal(q('.dashboard-shortcut strong').textContent,'1');
 assert(q('.home-tasks'));assert(q('.dashboard-recent'));
 await click('.dashboard-shortcut');assert.equal(q('[data-key=lock][aria-current]').dataset.key,'lock');
 assert.equal(many('.car-card').length,1);assert(!q('.home-tasks'));assert(!q('.home-messages'));
 await click('[data-area=home]');await click('[data-role=member]');await settle();
 assert.equal(q('h1').textContent,'我的首页');
 assert.deepEqual(many('.main-nav button').map(b=>b.textContent),['首页','车次','小卡','账单','发货']);
 assert(!q('.dashboard-shortcut'));assert(q('.message-button.has-unread'));
 await click('.message-button');assert.equal(q('h1').textContent,'车员消息');assert(q('.message-button[aria-current]'));
 await click('[data-area=car]');assert(!q('.home-tasks'));assert(!q('.home-messages'));
 assert.match(q('[data-key=joined]').textContent,/我参与的车次/);
 assert.match(q('[data-key=created]').textContent,/我创建的车次/);
 assert(!calls.some(x=>/claims.confirm|sets.lock|orders.cancel/.test(x)));
});
test('E1.10 task-first dashboards, direct lock workflow, scoped return, and live card totals',async t=>{
 const {w,q,many,click,text}=mount();t.after(()=>w.close());
 const {data:cars}=await w.stub.rpc('cl_web_b2',{p_action:'list'});
 Object.assign(cars[1],{formed_count:1,locked_count:1,set_count:3,sets:[{no:1,state:'formed'},{no:2,state:'locked'},{no:3,state:'open'}]});
 const stages=['OPEN','FORMED','WAITING','STOCK','REQUESTED','PACKED','SENT','DONE'];
 const orders=[{id:'o1',car_id:'car0',title:cars[0].title,status:'ACTIVE',person:'模拟车主',person_ref:'p',set_no:1,cards:stages.map((stage,i)=>({stage,name:'成员'+i,cents:100}))},
  {id:'o2',car_id:'car0',title:cars[0].title,status:'CANCELLED',person:'模拟车主',person_ref:'p',set_no:2,cards:[{stage:'HISTORY',name:'取消',cents:100}]}];
 augment(w,{'orders.list':()=>orders,'notifications.listRole':({view})=>({rows:[],other_unread:false,transfer_count:view==='owner'?2:1})});
 await w.dashboard('owner');await settle();
 assert.deepEqual(many('.owner-task-grid [data-todo]').map(b=>b.dataset.todo),['lock','review','collect','transfer','pack','send']);
 assert.equal(q('[data-todo=transfer] strong').textContent,'2');
 assert.equal(q('.dashboard-car progress').value,2);assert.equal(q('.dashboard-car progress').max,3);
 assert(q('.identity-pill'));assert(q('.account-menu .find-button'));
 await click('[data-todo=lock]');await click('.car-card');
 assert.equal(q('.car-detail-sections [aria-current]').dataset.key,'manage');assert(q('.lock-area'));
 await click(many('.lock-selection button').find(b=>b.textContent==='选择已成车'));assert.deepEqual(many('.lock-set-choice:checked').map(b=>b.value),['1']);
 await click(many('.lock-selection button').find(b=>b.textContent==='清空'));assert.equal(many('.lock-set-choice:checked').length,0);
 await click('.back-line button');assert(q('[data-key=lock][aria-current]'));
 await click('.car-card');await click('[data-key=board]');await click('.board-next .primary');assert(q('.lock-area'));
 await click('[data-key=arrival]');assert(q('.arrival-page [data-key=arrival][aria-current]'));
 await click('.arrival-page [data-key=board]');assert(q('.seat-table'));
 await click('[data-area=home]');await click('[data-role=member]');await settle();
 assert.equal(q('.overview-total strong').textContent,'8');
 assert.deepEqual(many('.overview-stats strong').map(v=>v.textContent),['3','3','2']);
 assert(q('[data-todo=expired]').hidden);assert.equal(q('[data-todo=transfer] strong').textContent,'1');
 assert(!q('.dashboard-recent'));await click('.overview-link');assert.equal(q('h1').textContent,'我的小卡');
 await click('.progress-filter [data-key=STOCK]');assert.equal(q('#orders-status').value,'STOCK');assert.equal(many('.order-row').length,1);
 await click('[data-area=car]');await click('.car-card');await click('.car-related .workflow-link');
 assert.equal(q('h1').textContent,'本车小卡');assert(q('#orders-car').hidden);assert.equal(q('#orders-car').value,'car0');await click('.context-back button');assert(q('.seat-table'));
 await click('[data-area=home]');await click('[data-todo=receive]');assert(q('.shipping-page [data-key=待收货][aria-current]'));
});

test('E1.10.2 开车表单和预览防止误离开，继续编辑保留原 DOM，确认发布后不再提醒',async t=>{
 const {w,q,many,click,input,calls}=mount();t.after(()=>w.close());
 const buttonNamed=title=>many('button').find(b=>b.textContent.trim()===title);
 const close=async()=>{assert(q('.action-dialog[open]'));await click('.action-dialog .quiet');assert(!q('.action-dialog'));};
 const edited=()=>new w.Event('beforeunload',{cancelable:true});
 await w.draw('owner');await click('[aria-label="开车"]');
 // An untouched empty form can be left without a prompt.
 assert(w.dispatchEvent(edited()));await click('.create-car-page>button');assert(!q('.action-dialog'));
 await click('[aria-label="开车"]');
 const form=q('.create-car-page');input('#title','新车草稿');
 input('#artist','测试团');input('#total','100');input('[id^=mname]','星');
 assert(!w.dispatchEvent(edited()));
 for(const target of ['[data-area=home]','[data-area=car]','[data-area=orders]','[data-area=bill]','[data-area=ship]','.message-button','.brand','[data-role=member]','.profile-entry','.create-car-page>button']){
  calls.length=0;await click(target);
  assert.match(q('.action-dialog').textContent,/尚未发布/);
  await close();assert.equal(q('.create-car-page'),form);assert.equal(q('#title').value,'新车草稿');assert.deepEqual(calls,[]);
 }
 await click('.find-button');input('#find-tool','订单管理');await click('.finder-item');await close();assert.equal(q('.create-car-page'),form);
 await click('.panel>.primary');assert.equal(q('h1').textContent,'确认开车');
 await click('[data-area=home]');await close();assert.equal(q('h1').textContent,'确认开车');
 await click('.panel>button');assert.equal(q('.create-car-page'),form);
 // Save exactly once, then regular navigation must not warn.
 let writes=0;augment(w,{create:()=>{writes++;return {id:'car1'}}});
 await click('.panel>.primary');q('.panel>.primary').click();await settle();assert.match(q('#notice').textContent,/车次已保存至云端/);assert.equal(writes,1);assert(q('.car-overview'));
 assert(w.dispatchEvent(edited()));await click('[data-area=home]');assert(!q('.action-dialog'));
 await click('[data-area=car]');await click('[aria-label="开车"]');
 await click(buttonNamed('＋ 添加成员'));await click('[data-area=home]');assert(q('.action-dialog[open]'));
 await click('.action-dialog .primary');assert(!q('.create-car-page'));assert(w.dispatchEvent(edited()));assert.equal(writes,1);
});
test('E1.10.2 车员选位在车规页也受保护，刷新保留选择，清空或确认放弃后离开',async t=>{
 const {w,q,many,click,calls}=mount();t.after(()=>w.close());
 await w.draw('member');await w.direct('car0');
 await click('[aria-label="星增加数量"]');
 await click('[data-key=info]');assert(!q('.claim-quantity'));assert(!w.dispatchEvent(new w.Event('beforeunload',{cancelable:true})));
 for(const target of ['[data-area=home]','.back-line button','.car-related .workflow-link:first-child','.car-related .workflow-link:nth-child(2)','[data-key=arrival]','[data-role=owner]']){
  calls.length=0;await click(target);
  assert.match(q('.action-dialog').textContent,/车位尚未提交/);
  await click('.action-dialog .quiet');assert(q('[data-key=info][aria-current]'));assert.deepEqual(calls,[]);
 }
 await click('.back-line [aria-label="刷新"]');
 await click('[data-key=board]');assert.equal(q('.claim-quantity').textContent,'1');
 await click('[aria-label="星减少数量"]');assert(w.dispatchEvent(new w.Event('beforeunload',{cancelable:true})));
 await click('[data-area=home]');assert(!q('.action-dialog'));await w.direct('car0');
 await click('[aria-label="星增加数量"]');await click('[data-area=car]');await click('.action-dialog .primary');
 assert(!q('.car-overview'));await w.direct('car2');assert.equal(q('.claim-quantity').textContent,'0');
 assert(!calls.some(x=>/claims.confirm|create/.test(x)));
});

test('E1.10.3 opening a car retries the exact request; refresh failure never retries the write',async t=>{
 const {w,q,many,click,input,text}=mount();t.after(()=>w.close());
 const sent=[];let readFails=true;
 augment(w,{create:p=>{sent.push(JSON.stringify(p));if(sent.length===1)throw Error('network timeout');return {id:'car1'}},
  detail:(p,next)=>{if(readFails)throw Error('network timeout');return next();}});
 await w.draw('owner');await click('[aria-label="开车"]');
 input('#title','重试测试');input('#artist','测试团');input('#total','100');input('[id^=mname]','星');
 await click('.panel>.primary');await click('.panel>.primary');
 assert.match(text(),/开车结果待核对/);assert(!many('.panel button').some(b=>b.textContent.includes('返回修改')));
 await click('[data-area=car]');assert.match(q('.action-dialog').textContent,/可能已经成功/);await click('.action-dialog .quiet');
 await click('.panel>.primary');assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);
 assert.match(text(),/车次已保存至云端/);assert.match(text(),/无需重复提交/);
 readFails=false;await click('.panel>.primary');assert(q('.car-overview'));assert.equal(sent.length,2);
});

test('E1.10.3 single extra bill retries identical payload after unknown result',async t=>{
 const {w,q,many,click,input,text}=mount();t.after(()=>w.close());
 const sent=[];
 augment(w,{'extra.create':p=>{sent.push(JSON.stringify(p));if(sent.length===1)throw Error('Failed to fetch');return {ok:true,bill_id:'extra1'}}});
 await w.draw('owner');await click('[data-area=bill]');
 const open=many('button').find(b=>b.textContent==='创建补款');assert(open);await click(open);
 input('#extra-amount','2.50');input('#extra-title','模拟补款');await click('.action-dialog .primary');
 assert.match(text(),/补款结果待核对/);assert.match(text(),/模拟补款/);
 q('.panel>.primary').click();await settle();
 assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);assert.match(q('#notice').textContent,/补款账单已创建/);
});

test('E1.10.3 bulk supplementary bills keep immutable allocations when retrying a missing receipt',async t=>{
 const {w,q,click,input,text}=mount();t.after(()=>w.close());
 const order={id:'o',ref:'p',set:1,cards:['星'],name:'甲',cost:440,parcels:[]},sent=[];
 augment(w,{'extra.scope':()=>[order],'extra.preview':()=>[{...order,cards:1,orders:[order],suggested:200,prior:0}],
  'extra.issue':p=>{sent.push(JSON.stringify(p));return sent.length===1?null:{count:1,total:200}}});
 await w.draw('owner');await click('[data-area=bill]');await click('.bulk-extra');
 q('#extra-car').value='car1';q('#extra-car').dispatchEvent(new w.Event('change'));await settle();
 await click('.extra-person');input('#extra-name','模拟运费');input('#extra-price','2');
 await click('.extra-editor .primary');await click('dialog .primary');await settle();
 assert.match(text(),/批量补款结果待核对/);assert(!q('#extra-name'));assert.equal(sent.length,1);
 q('.panel>.primary').click();await settle();assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);
 assert.match(text(),/已发起 1 笔补款 · ¥2.00/);
 await click('.extra-editor .primary');assert.equal(q('#bill-search').value,'模拟运费');
});
