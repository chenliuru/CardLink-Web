'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const read=name=>fs.readFileSync(__dirname+'/../frontend/'+name,'utf8');
function mount(){
 const dom=new JSDOM(read('index.html'),{url:'https://example.test/web-c2/',runScripts:'outside-only'});
 const w=dom.window,d=w.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 w.scrollTo=()=>{};
 const cars=['星光限定','冬季特典','海边散步'].map((title,i)=>({title,id:'car'+i,artist:'测试团',is_owner:i===1,is_participant:i!==1,owner_name:i===1?'车主甲':'车主乙',followed_owner_ref:i!==1?'other':null,total_cents:6000,storage_days:30,seat_rule:'queue',members:[{name:'星',price_cents:3000},{name:'月',price_cents:3000}],sets:[{no:1,state:'open'}],set_count:1,claims:[],cutoff:'2099-10-10T10:00:00Z'}));
 const bills=['UNPAID','PENDING_REVIEW','REJECTED','PAID'].map((status,i)=>({status,id:'bill'+i,title:'卡款'+i,car_title:'星光限定',owner_uid:'same',owner_name:'车主乙',member_name:'车员A',kind:'CARD',active_cents:2000,original_cents:2000,due_at:'2099-12-21T10:00:00Z',events:[]}));
 const parcels=['OPEN','SHIPPED'].map((state,i)=>({id:'parcel'+i,state,owner_name:'海风',user_name:'星星',items:[{car_title:cars[i].title,car_id:cars[i].id,set_no:1,member_name:'星'}],tracking:i?'SF1234':null,charges:[],created_at:'2026-12-01T10:00:00Z',bill_status:'PAID',addable:i?[]:[{}]}));
 const records=[{kind:'SHIP_SENT',id:'notice',payload:{parcel_id:'parcel1'},created_at:'2026-12-04T00:00:00Z'}];
 const calls=[];
 w.stub={rpc:async(name,{p_action:op,p})=>{
  calls.push(op);
  switch(op){
   case 'list':return {data:cars};
   case 'detail':return {data:cars.find(c=>c.id===p.id)};
   case 'notifications.list':return {data:records};
   case 'notifications.read':records.pop();return {data:{ok:true}};
   case 'progress.list':return {data:{is_owner:p.carId==='car1',events:[],arrivals:[],claims:[],next_stages:['ORDERED']}};
   case 'bills.list':return {data:bills.map(b=>({...b,is_owner:p.view==='owner'}))};
   case 'batch.list':return {data:[]};
   case 'stock.list':return {data:[]};
   case 'parcel.list':return {data:parcels};
   case 'rules.get':return {data:{rule:null,regions:[]}};
   case 'payment.get':return {data:{}};
   default:throw Error('Unexpected action '+op);
  }
 }};
 w.eval(['car-flow.js','billing.js','fulfillment.js','shipping.js','navigation.js','app.js'].map(read).join('\n')+'\ndb=window.stub;me={nickname:"星星",uid:"m"};window.draw=home;window.busy=()=>working;tell();');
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
 return {w,d,calls,q,many,text,click,input,find};
}
test('D2.4 fixed navigation, car roles, owner management and section switching',async t=>{
 const {w,q,many,text,click}=mount();t.after(()=>w.close());await w.draw();
 assert.equal(many('.main-nav button').length,4);assert(q('.has-unread'));
 assert.equal(many('.car-card').length,2);assert(!text().includes('冬季特典'));
 await click('[data-key=mine]');assert.equal(many('.car-card').length,1);
 await click('.car-card');assert(q('.seat-table'));assert(!q('.lock-area'));
 await click('[data-key=manage]');assert(q('.lock-area'));assert(q('.expand-area'));assert(q('.reduce-area'));
 await click('[data-key=info]');assert(q('.price-table'));assert(!q('.seat-table'));
 await click('[data-area=car]');assert.equal(many('.car-card').length,1);
 await click('[data-key=joined]');await click('.car-card');assert(!q('[data-key=manage]'));
 await click('.detail-tools button');assert.match(text(),/我的到货/);
});
test('D2.4 finder matches common terms, narrows by owner and chooses the exact car without submitting',async t=>{
 const {w,q,many,text,click,input,find,calls}=mount();t.after(()=>w.close());await w.draw();
 await find('锁车','锁车');assert.equal(many('.finder-item').length,1);await click('.finder-item');assert(q('.lock-area'));
 await find('减套','减少套数');await click('.finder-item');assert(q('.reduce-area').closest('details').open);
 await find('到货','采购');input('#find-tool','海边');await click('.finder-item');
 assert.match(text(),/海边散步/);assert.match(text(),/采购进度/);
 await find('核款','核款工作台');assert(q('[data-key=owner][aria-current]'));
 await find('追加小卡','我的发货单');assert(q('[data-key=member][aria-current]'));
 await find('收款码','设置收款信息');assert(q('#payment-label'));
 assert(!calls.some(x=>/save|submit|review|create|append|pack/.test(x)));
});
test('D2.4 bill rows, due grouping, filter and search, parcel selection and unread deep links',async t=>{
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
