'use strict';
const assert=require('node:assert/strict'),{JSDOM}=require('jsdom'),fs=require('node:fs');
module.exports=async({db,rpc,id,user,c1,c2,rates,recipient,a,b,c})=>{
 const read=file=>fs.readFileSync(__dirname+'/../frontend/'+file,'utf8');
 const dom=new JSDOM(read('index.html'),{url:'https://example.test/web-c2/',runScripts:'outside-only'});
 const w=dom.window,d=w.document,one=q=>d.querySelector(q),body=()=>one('#app').textContent;
 const call=(op,p)=>rpc(op,p,'cl_web_c24'),unread=()=>call('notifications.list',{unreadOnly:true});
 const image='data:image/jpeg;base64,'+Buffer.from('ffd8ffe000104a4649460001ffd9','hex').toString('base64');
 const seed=async(uid,kind,payload)=>{
  await db.exec('reset role');
  await db.query('insert into cl_web_notifications(recipient_uid,kind,payload) values($1,$2,$3)',[uid,kind,JSON.stringify(payload)]);
  await db.exec('set role authenticated');
 };
 let failRead=false,writes=[];
 w.scrollTo=()=>{};
 w.stub={rpc:async(name,{p_action,p})=>{
  if(name==='cl_web_b2')return {data:[]};
  if(p_action==='notifications.read'){
   writes.push([p.notificationId,one('.panel h1')?.textContent]);
   if(failRead)return {error:{message:'模拟写入失败'}};
  }
  return {data:await rpc(p_action,p,name)};
 }};
 w.eval(['car-flow.js','billing.js','fulfillment.js','shipping.js','navigation.js','app.js'].map(read).join('\n')+'\ndb=window.stub;me={nickname:"测试"};window.draw=home;window.busy=()=>working;');
 const click=async el=>{
  assert(el);el.click();
  for(let i=0;i<300&&w.busy();i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert(!w.busy());
 };
 const tasks=async(view,expected)=>{
  await w.draw(view);
  const counts=()=>Array.from(d.querySelectorAll('.todo-item strong'),n=>n.textContent);
  for(let i=0;i<200&&counts().includes('…');i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.deepEqual(counts(),expected.map(String));
 };
 const visit=async(kind,heading)=>{
  const view=(await db.query("select current_setting('test.uid') as uid")).rows[0].uid==='o'?'owner':'member';
  await w.draw(view);
  const rows=await unread(),idx=rows.findIndex(n=>n.kind===kind);
  assert(idx>=0&&idx<5,kind);
  writes=[];
  await click(d.querySelectorAll('.home-messages .status')[idx].querySelector('.message-open'));
  if(heading)assert.equal(one('.panel h1')?.textContent,heading,one('#notice').textContent||kind);
  assert.deepEqual(writes,heading?[[rows[idx].id,heading]]:[]);
  assert.deepEqual((await unread()).map(n=>n.id),rows.filter((_,i)=>!heading||failRead||i!==idx).map(n=>n.id));
 };
 try{
  const [extra,card,other]=[id(),id(),id()];
  await db.exec('begin;reset role');
  for(const [bid,car,kind,title,n] of [[extra,c1,'EXTRA','指定补款',300],[card,c2,'CARD','合并卡款',500],[other,c1,'CARD','无关账单',400]])
   await db.query("insert into cl_web_bills(id,car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at) values($1,$2,'o','m',$3,$4,$5,$5,'UNPAID',now()+interval '1 day')",[bid,car,kind,title,n]);
  await db.query("update cl_web_arrivals set storage_due_at=now()+interval '1 day' where id=$1",[c]);
  await db.exec('set role authenticated');
  await user('o');await rpc('rules.save',rates);await user('m');
  await tasks('member',[3,1,3]);
  await seed('m','EXTRA_BILL_CREATED',{bill_id:extra});
  await seed('m','SHIP_CANCEL',{parcel_id:id()});
  await visit('SHIP_CANCEL',null);assert.match(one('#notice').textContent,/找不到/);
  failRead=true;await visit('EXTRA_BILL_CREATED','账单详情');assert.match(one('#notice').textContent,/未能标记/);
  failRead=false;await visit('EXTRA_BILL_CREATED','账单详情');
  assert.match(body(),/指定补款/);assert.doesNotMatch(body(),/无关账单|合并卡款|加入合并付款/);
  await click([...d.querySelectorAll('button')].find(b=>b.textContent.includes('返回首页')));
  assert.equal(d.querySelectorAll('.home-messages .message-open').length,1);
  const parcel=await rpc('parcel.create',{...recipient,ids:[a,b],stockIds:[a,b,c],ruleRevision:1,expectedCents:1300,payCents:1300,image});
  const s=(await rpc('parcel.list',{view:'member'}))[0];
  await rpc('parcel.edit',{...recipient,id:s.id,revision:s.revision,memo:'模拟变更'});
  await seed('m','SHIP_FEE',{parcel_id:s.id});
  await visit('SHIP_FEE','合邮补邮单');assert.equal(d.querySelectorAll('.bill-card').length,1);
  await click([...d.querySelectorAll('button')].find(b=>b.textContent==='查看发货单'));
  assert.equal(one('.panel h1').textContent,'发货单详情');assert(body().includes(s.id.slice(0,8)));
  await user('o');await visit('SHIP_REQUEST','发货单详情');
  assert(one('.ship-manifest').open);assert(body().includes(s.id.slice(0,8)));assert.match(body(),/补邮核款/);
  await visit('SHIP_EDIT','发货单详情');assert.match(body(),/车员 · 车员一/);
  const updated=(await rpc('parcel.list',{view:'owner'}))[0];
  await rpc('parcel.edit',{...recipient,id:s.id,revision:updated.revision,memo:'模拟车主修改'});
  await user('m');await visit('SHIP_EDIT','发货单详情');assert.match(body(),/车主 · 同名车主/);
  await user('n');await seed('n','SHIP_SENT',{parcel_id:s.id});
  await visit('SHIP_SENT',null);assert.match(one('#notice').textContent,/找不到/);
  await user('m');assert.equal(s.bill_id,parcel.bill_id);
  console.log('PASS D2.3.5 exact bill, shipping fee and parcel, both roles, missing/inaccessible targets, failed read and unread siblings');
  const submit=()=>call('batch.submit',{billIds:[extra,card],submittedCents:800,image});
  await submit();
  const proof=async()=>({billId:extra,batch:(await rpc('bills.list',{view:'member'},'cl_web_c2')).find(t=>t.id===extra).pending_batch});
  const swap=await rpc('proof.replace',{...await proof(),image:'data:image/jpeg;base64,'+Buffer.from('ffd8ffe000104a4649460002ffd9','hex').toString('base64')},'cl_web_c2');
  const group=async kind=>{
   await visit(kind,'合并付款详情');assert.match(body(),/指定补款/);assert.match(body(),/合并卡款/);assert.doesNotMatch(body(),/无关账单/);
  };
  await tasks('member',[1,1,1]);
  await user('o');await tasks('owner',[2,0,0]);
  await click(one('[data-todo=review]'));
  assert.equal(d.querySelectorAll('.order-row').length,2);
  await group('BATCH_PROOF_SUBMITTED');assert.match(body(),/驳回/);
  await group('BATCH_PROOF_REPLACED');
  await user('m');await rpc('proof.withdraw',await proof(),'cl_web_c2');
  await user('o');await tasks('owner',[1,0,0]);await group('BATCH_PROOF_WITHDRAWN');assert.match(body(),/这份合并凭证已撤回/);assert(!body().includes('驳回'));
  await user('m');const {batch_id}=await submit();assert.notEqual(swap.replacement_id,batch_id);
  await user('o');await call('batch.review',{batchId:batch_id,decision:'APPROVED'});
  await user('m');await group('BATCH_PROOF_APPROVED');assert.match(body(),/已确认付款/);
  console.log('PASS D2.3.5 exact combined payment after replacement, withdrawal, resubmission and approval');
  await user('o');
  const postage=(await rpc('bills.list',{view:'owner'},'cl_web_c2')).find(b=>b.id===s.bill_id);
  await rpc('proof.review',{billId:s.bill_id,proofId:postage.proofs[0].id,expectedCents:postage.active_cents,decision:'APPROVED'},'cl_web_c2');
  const ref=async()=>({id:s.id,revision:(await rpc('parcel.list',{view:'owner'}))[0].revision});
  await tasks('owner',[0,1,0]);
  await rpc('parcel.pack',{...await ref(),ids:[a,b]});await tasks('owner',[0,0,1]);
  await rpc('parcel.ship',{...await ref(),carrier:'模拟快递',tracking:'TEST026'});await tasks('owner',[0,0,0]);
  console.log('PASS D2.6 DOM + database: merged reviews, stock reservation, proof withdrawal, approval, packing and shipping');
 }finally{w.close();await db.exec('rollback')}
};
