'use strict';
const assert=require('node:assert/strict'),{JSDOM}=require('jsdom'),fs=require('node:fs');
module.exports=async({db,rpc,id,user,c1,rates,recipient,a,b,c,d,e})=>{
 const admin=async sql=>{await db.exec('reset role');const r=await db.query(sql);await db.exec('set role authenticated');return r.rows};
 const denied=async(fn,pattern)=>{
  await db.exec('savepoint guard');
  await assert.rejects(fn(),pattern);
  await db.exec('rollback to guard;release guard');
 };
 const ext=(op,p)=>rpc('extension.'+op,p),history=view=>ext('list',{view});
 const request=(ids,days=8)=>ext('request',{ids,days,reason:'等下一车'});
 const feed=async view=>(await rpc('notifications.listRole',{view},'cl_web_c24')).rows;

 const stock=()=>rpc('stock.list');
 const read=file=>fs.readFileSync(__dirname+'/../frontend/'+file,'utf8');
 const dom=new JSDOM(read('index.html'),{url:'https://example.test/web-c2/',runScripts:'outside-only'});
 const w=dom.window,doc=w.document,q=s=>doc.querySelector(s);
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false};
 w.scrollTo=()=>{};
 w.stub={rpc:async(name,{p_action,p})=>({data:name==='cl_web_b2'?[]:await rpc(p_action,p,name)})};
 w.eval(['car-flow.js','billing.js','fulfillment.js','shipping.js','navigation.js','app.js'].map(read).join('\n')+
  '\ndb=window.stub;me={nickname:"测试"};window.ui={shippingPage,extensionsPage,inboxPage,home,working:()=>working};');
 const click=async(el,dialog=false)=>{
  assert(el);el.click();if(dialog){assert(q('dialog'));return;}
  for(let i=0;i<300&&w.ui.working();i++)await new Promise(done=>setTimeout(done,5));
  assert(!w.ui.working(),q('#notice').textContent);
 };
 const press=label=>[...doc.querySelectorAll('button')].find(x=>x.textContent===label);
 // Use separate transactions so the database clock crosses the deadline with no client RPC.
 const timed=id();
 await user('n');
 await admin(`insert into cl_web_bills(id,car_id,owner_uid,user_uid,title,original_cents,active_cents,status,due_at)
   values('${timed}','${c1}','o','n','模拟计时',100,100,'UNPAID',clock_timestamp()+interval '1 second')`);
 const delivery=await admin(`select id from cl_web_notifications where payload->>'bill_id'='${timed}' and deliver_at>now()`);
 assert.equal(delivery.length,1);
 assert(!(await feed('member')).some(r=>r.id===delivery[0].id));
 await rpc('notifications.readAll',{view:'member'},'cl_web_c24');
 await new Promise(resolve=>setTimeout(resolve,1150));
 assert.equal((await feed('member'))[0].id,delivery[0].id);
 await admin(`delete from cl_web_bills where id='${timed}'`);
 assert(!(await feed('member')).some(r=>r.id===delivery[0].id));
 console.log('PASS D3.1 real clock transition with no client or worker, future message survives read-all');
 await db.exec('begin');
 try{
  await user('m');
  for(const query of ['select * from cl_web_extensions','select cl_web_d3_job()',"select cl_web_d3_remind(null)","select cl_web_d3('o','extension.list','{}')"])
   await denied(()=>db.query(query),/permission/);
  for(const [ids,days] of [[[a,d],2],[[a,a],2],[[e],1],[[],3],[[a],0],[[a],91],[[a],1.5]])
   await denied(()=>request(ids,days),/车主|重复|自己|整数/);
  await admin(`update cl_web_arrivals set storage_due_at=now()+interval '72 hours' where id='${a}'`);
  await admin(`update cl_web_arrivals set storage_due_at=now()+interval '73 hours' where id in ('${b}','${c}','${d}')`);
  const statuses=['UNPAID','REJECTED','PAID','CANCELLED','PENDING_REVIEW','NO_PAYMENT'];
  await admin(`insert into cl_web_bills(car_id,owner_uid,user_uid,title,original_cents,active_cents,status,due_at)
   values ${statuses.map(s=>`('${c1}','o','m','模拟${s}',100,100,'${s}',now()-interval '1 second')`).join(',')}`);
  const queued=await admin("select kind,deliver_at>now() as future from cl_web_notifications where not suspended and recipient_uid='m'");
  assert.equal(queued.length,10);
  assert.equal(queued.filter(x=>x.future).length,7);
  assert.equal((await rpc('notifications.list',{},'cl_web_c24')).length,3);
  assert.deepEqual((await feed('member')).map(r=>r.kind).sort(),['BILL_OVERDUE','BILL_OVERDUE','STOCK_SOON']);
  assert.equal((await feed('owner')).length,0);
  await w.ui.inboxPage('member');
  await click(q('[aria-label*="查看囤货"]'));
  assert.equal(q('.focus-stock input').value,a);
  await w.ui.inboxPage('member');await click(q('[aria-label*="查看账单"]'));
  assert.match(q('#app').textContent,/账单详情/);
  await rpc('notifications.readAll',{view:'member'},'cl_web_c24');
  assert.equal((await feed('member')).length,0);
  const scheduled=()=>admin("select id from cl_web_notifications where not suspended and recipient_uid='m' and deliver_at>now() and read_at is null");
  assert.equal((await scheduled()).length,7);
  const future=(await scheduled())[0].id;
  assert.equal((await rpc('notifications.read',{view:'member',notificationId:future},'cl_web_c24')).marked,0);
  await admin(`update cl_web_notifications set deliver_at=now()-interval '1 second' where id='${future}'`);
  assert.equal((await feed('member'))[0].id,future);
  await admin(`update cl_web_notifications set deliver_at=now()+interval '1 day' where id='${future}'`);
  await admin(`update cl_web_bills set due_at=now()-interval '1 minute' where status='UNPAID'`);
  await admin(`update cl_web_arrivals set storage_due_at=now()-interval '1 hour' where id='${a}'`);
  assert.deepEqual((await feed('member')).map(r=>r.kind).sort(),['BILL_OVERDUE','STOCK_EXPIRED']);
  await admin("update cl_web_bills set status='PENDING_REVIEW' where status='UNPAID'");
  assert.deepEqual((await feed('member')).map(r=>r.kind),['STOCK_EXPIRED']);
  console.log('PASS D3.1 scheduled delivery before login, 72h boundary, overdue states, dedup after read, changed deadlines, inbox to bill and stock');
  await w.ui.shippingPage('stock');
  for(const x of [a,b])q('.ship-stock input[value="'+x+'"]').click();
  await click(press('申请延期'),true);
  q('#extend-days').value='0';press('提交申请').click();assert.match(q('.action-error').textContent,/整数/);
  q('#extend-days').value='7';q('#extend-reason').value='等下一车';
  await click(press('提交申请'));assert.equal(doc.querySelectorAll('.extension-card').length,2);
  const entries=await history('member'),one=entries.find(r=>r.arrival_id===a),two=entries.find(r=>r.arrival_id===b);
  assert.equal(one.reason,'等下一车');assert.equal(Date.parse(one.requested_until)-Date.parse(one.created_at),7*86400000);
  assert.equal(Date.parse(two.requested_until)-Date.parse(two.prior_due),7*86400000);
  await denied(()=>request([a,c]),/待审批/);
  assert.equal((await history('member')).length,2);
  await denied(()=>ext('approve',{id:one.id}),/无权/);
  await user('p');assert.deepEqual(await history('owner'),[]);
  await denied(()=>ext('reject',{id:one.id,reason:'拒绝'}),/无权/);
  await user('o');assert.equal((await ext('count')).count,2);
  await rpc('notifications.readAll',{view:'member'},'cl_web_c24');
  assert.equal((await feed('owner')).length,2);
  await w.ui.inboxPage('owner');await click(q('[aria-label*="查看延期记录"]'));
  assert(q('.extension-card.focus-stock'));
  await click([...doc.querySelectorAll('.extension-card')].find(x=>x.textContent.includes('套 · A')).querySelector('.primary'),true);
  await click(press('确认通过延期'));
  await denied(()=>ext('approve',{id:one.id}),/已处理/);
  await denied(()=>ext('reject',{id:two.id}),/驳回原因/);
  await click(press('驳回'),true);q('#action-reason').value='请先合邮';await click(press('确认驳回'));
  assert.equal((await ext('count')).count,0);assert.equal((await feed('owner')).length,0);
  await user('m');
  assert.deepEqual((await feed('member')).map(x=>x.kind).sort(),['STORAGE_APPROVED','STORAGE_REJECTED']);
  await w.ui.inboxPage('member');await click(q('[aria-label*="已驳回"]'));
  assert.match(q('.focus-stock').textContent,/请先合邮/);
  assert.equal((await stock()).find(r=>r.id===b).storage_due_at,two.prior_due);
  await admin(`update cl_web_arrivals set storage_due_at=now() where id='${a}'`);
  const card=(await stock()).find(r=>r.id===a);
  assert.equal(card.storage_due_at,one.requested_until);assert.equal(card.original_due_at,one.prior_due);
  await request([b,c]);const next=(await history('member')).filter(x=>x.state==='PENDING');
  await ext('withdraw',{id:next.find(x=>x.arrival_id===b).id});
  await admin(`delete from cl_web_arrivals where id='${c}'`);
  assert.deepEqual((await history('member')).map(x=>x.state).sort(),['APPROVED','REJECTED','VOID','WITHDRAWN']);
  await request([b]);await user('o');await rpc('rules.save',{...rates,base_cents:0,remote_cents:0,catalog:[]});
  await user('m');await rpc('parcel.create',{...recipient,ids:[b],stockIds:[a,b],quantities:[],expectedCents:0,payCents:0,ruleRevision:1});
  assert.equal((await history('member')).filter(x=>x.state==='VOID').length,2);
  await denied(()=>request([b]),/同一车主/);
  console.log('PASS D3 DOM + PostgreSQL: multi-card request, ownership, approval, rejection, history, withdrawal, recalculation, undo and reservation');
 }finally{w.close();await db.exec('rollback');}
};
