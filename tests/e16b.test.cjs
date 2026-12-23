'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID:id}=require('node:crypto');
const fixture=require('./ledger-fixture.cjs');
test('E1.6b card invoice transfers: correct cents and deadlines, paid history, stale quotes, proof and owner isolation',async t=>{
 const {db,one,login,rpc,sql}=await fixture(t);
 for(const n of ['e12','e13','e15','e16a'])await db.exec(sql(n));
 const beforeBatch=await one("select pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure) v");
 await db.exec(sql('e16b-preview'));
 assert.equal(await one("select pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure) v"),beforeBatch);
 assert.equal(await one("select count(*)::int v from information_schema.columns where table_name='cl_web_transfers' and column_name='card_quote'"),0);
 assert.equal(await one("select to_regprocedure('public.cl_web_e16b(text,jsonb)') v"),null);
 assert.equal(await one("select has_function_privilege('authenticated','public.cl_web_e16a(text,jsonb)','execute') v"),true);
 await db.exec(sql('e16b'));await db.exec(sql('e16b'));
 assert.equal(await one("select has_function_privilege('authenticated','public.cl_web_e16a(text,jsonb)','execute') v"),false);
 const c=id(),h=id(),h2=id(),h3=id(),h4=id(),h5=id(),price=JSON.stringify([{name:'A',price_cents:100},{name:'B',price_cents:250},{name:'C',price_cents:0}]);
 await db.query("insert into cl_web_cars(id,owner_uid,request_id,title,artist,description,set_count,total_cents,members,price_mode,seat_rule,return_rule,cutoff,storage_days,storage_mode) values($1,'o',gen_random_uuid(),'测试','团','',5,350,$2::jsonb,'manual','queue','before_formed',now()+interval '1 day',30,'separate')",[c,price]);
 for(let n=1;n<=5;n++)await db.query("insert into cl_web_sets(car_id,set_no,state) values($1,$2,'open')",[c,n]);
 for(const [claim,n,names] of [[h,1,['A','B','C']],[h2,2,['A','B']],[h3,3,['A']],[h4,4,['A']],[h5,5,['A']]])await db.query("insert into cl_web_claims(id,car_id,set_no,user_uid,member_ids,request_id) values($1,$2,$3,'a',$4::jsonb,gen_random_uuid())",[claim,c,n,JSON.stringify(names)]);
 await login('o');
 // Distinct lock commands intentionally create different bills. Sets 2..5 are not full.
 for(let i=1;i<=5;i++)await rpc('c2','sets.lock',{carId:c,setIds:[i],keepOpen:true,dueAt:'2099-01-01'});
 const billOf=(claim,member)=>one("select bill_id v from cl_web_bill_lines where claim_id=$1 and member_name=$2",claim,member);
 const b=await billOf(h,'A'),paid=await billOf(h2,'A'),pending=await billOf(h3,'A'),stale=await billOf(h4,'A'),rejected=await billOf(h5,'A');
 const money=bid=>one("select jsonb_build_object('active',active_cents,'original',original_cents,'status',status,'confirmed',confirmed_cents,'due',due_at,'user',user_uid) v from cl_web_bills where id=$1",bid);
 // Artificially set past due in the isolated fixture to test transfer retaining overdue deadline.
 await db.query("update cl_web_bills set due_at='2000-01-01' where id=$1",[b]);
 const image='data:image/jpeg;base64,'+Buffer.from('ffd8ffe000104a46494600ffd9','hex').toString('base64');
 await login('a');const paidProof=await rpc('c2','proof.submit',{billId:paid,expectedCents:350,image});
 await rpc('c2','proof.submit',{billId:pending,expectedCents:100,image});
 const rejectedProof=await rpc('c2','proof.submit',{billId:rejected,expectedCents:100,image});
 await login('o');await rpc('c2','proof.review',{billId:paid,proofId:paidProof.proof_id,expectedCents:350,decision:'APPROVED',note:'模拟核款'});
 await rpc('c2','proof.review',{billId:rejected,proofId:rejectedProof.proof_id,expectedCents:100,decision:'REJECTED',note:'模拟驳回'});
 const transfer=(op,p)=>rpc('e16b',op,p);
 const quote=(claimId,members)=>transfer('quote',{claimId,members});
 async function send(claimId,members){
  await login('a');
  const q=await quote(claimId,members);
  const x=await transfer('create',{claimId,members,expectedQuote:q});
  await login('b');
  const preview=await transfer('invite.preview',{invite:x.invite});
  assert.deepEqual(preview.quote,q);assert(!JSON.stringify(preview).includes(paid));
  await transfer('accept',{invite:x.invite,expectedQuote:q});
  return {...x,q};
 }
 async function approve(x){
  await login('o');
  const p={id:x.id,expectedQuote:x.q,commandId:id()};
  assert.equal((await transfer('approve',p)).state,'APPROVED');
  assert.deepEqual(await transfer('approve',p),{id:x.id,state:'APPROVED'});
  return one("select target_claim v from cl_web_transfers where id=$1",x.id);
 }
 await login('a');await assert.rejects(quote(h3,['A']),/待核款/);
 const before=await money(b);assert.equal(before.active,350);
 const batch=await rpc('c24','batch.submit',{billIds:[stale,rejected],submittedCents:200,image});
 await assert.rejects(quote(h4,['A']),/待核款/);
 await login('o');await rpc('c24','batch.review',{batchId:batch.batch_id,decision:'REJECTED',note:'模拟合并驳回'});
 let x=await send(h,['A','C']);
 assert.equal(x.q.find(v=>v.member==='A').payable_cents,100);
 assert.equal(x.q.find(v=>v.member==='C').payable_cents,0);
 assert.equal((await money(b)).active,350);
 await login('p');await assert.rejects(transfer('approve',{id:x.id,expectedQuote:x.q}),/无权/);
 const target=await approve(x),nb=await billOf(target,'A');
 assert.deepEqual(await money(nb),{active:100,original:100,status:'UNPAID',confirmed:null,due:before.due,user:'b'});
 assert.deepEqual(await money(b),{...before,active:250});
 await login('a');
 await assert.rejects(rpc('c24','batch.submit',{billIds:[b,stale],submittedCents:450,image}),/金额已变化/);
 await assert.rejects(rpc('c2','proof.submit',{billId:b,expectedCents:350,image}),/金额已变化/);
 assert.equal(await billOf(target,'C'),nb);
 assert.equal(await one("select count(*)::int v from cl_web_bill_lines where bill_id=$1 and cancel_reason='TRANSFER'",b),2);
 // Partial approval preserves locked set and its open vacancies.
 assert.deepEqual(await one("select jsonb_build_object('state',state,'accept',accept_vacancies) v from cl_web_sets where car_id=$1 and set_no=1",c),{state:'locked',accept:false});
 // Transfer rest, merges into target's existing locked claim; original bill is cancelled, no new issue.
 x=await send(h,['B']);assert.equal(await approve(x),target);
 assert.equal((await money(b)).active,0);assert.equal((await money(b)).status,'CANCELLED');
 assert.equal(await one("select count(*)::int v from cl_web_c1_eligible($1,null)",c),0);
 // Paid history retains actual payer and confirmed amount; receiver gets zero-priced bill line.
 const paidBefore=await money(paid);
 x=await send(h2,['A']);assert.equal(x.q[0].payment,'SETTLED');assert.equal(x.q[0].payable_cents,0);
 const paidTarget=await approve(x),paidNew=await billOf(paidTarget,'A');
 assert.deepEqual(await money(paid),paidBefore);
 assert.deepEqual(await one("select jsonb_build_object('bill',bill_id,'payer',submitted_by,'status',status,'amount',submitted_cents) v from cl_web_payment_proofs where id=$1",paidProof.proof_id),{bill:paid,payer:'a',status:'APPROVED',amount:350});
 assert.deepEqual(await one("select jsonb_build_object('state',state,'accept',accept_vacancies) v from cl_web_sets where car_id=$1 and set_no=2",c),{state:'locked',accept:true});
 assert.equal((await money(paidNew)).status,'NO_PAYMENT');assert.equal((await money(paidNew)).active,0);
 assert.equal(await one("select amount_cents v from cl_web_bill_lines where claim_id=$1 and member_name='A'",paidTarget),0);
 assert.equal(await one("select count(*)::int v from cl_web_bill_lines l join cl_web_claims h on h.id=l.claim_id where l.bill_id=$1 and l.member_name='A' and h.status='MOVED' and h.user_uid='a'",paid),1);
 await login('b');
 assert(!(await rpc('c1','bills.list',{view:'member'})).some(q=>q.id===paid));
 await assert.rejects(rpc('c2','proof.get',{proofId:paidProof.proof_id}),/无权|不存在/);
 const snap=await rpc('e15','snapshot',{view:'member',carId:c});
 assert(!snap.bills.some(q=>q.id===paid));assert(snap.bills.some(q=>q.id===paidNew));
 // Re-transfer of a settled position: source's free line is retained, no double charge.
 const reQuote=await quote(paidTarget,['A']);assert.equal(reQuote[0].card_cents,100);assert.equal(reQuote[0].payment,'FREE');
 const re=await transfer('create',{claimId:paidTarget,members:['A'],expectedQuote:reQuote});
 await login('p');await transfer('accept',{invite:re.invite,expectedQuote:reQuote});
 const reTarget=await approve({...re,q:reQuote});assert.equal((await money(await billOf(reTarget,'A'))).active,0);
 // Rejected original moves charge, new invoice accepts a fresh proof, not the old rejection.
 x=await send(h5,['A']);const rejectTarget=await approve(x);
 assert.equal((await money(rejected)).status,'CANCELLED');
 assert.equal(await one("select status v from cl_web_payment_proofs where id=$1",rejectedProof.proof_id),'REJECTED');assert.equal((await money(await billOf(rejectTarget,'A'))).status,'UNPAID');
 // Changed state between acceptance and review invalidates the old quote atomically.
 x=await send(h4,['A']);
 await login('o');await rpc('c1','bills.manualPaid',{billId:stale,expectedCents:100,note:'模拟核款'});
 await assert.rejects(transfer('approve',{id:x.id,expectedQuote:x.q}),/费用已变化/);
 assert.equal(await one("select state v from cl_web_transfers where id=$1",x.id),'REVIEW');
 assert.equal(await one("select status v from cl_web_claims where id=$1",h4),'ACTIVE');
 await login('a');await transfer('withdraw',{id:x.id});
 await db.query("insert into cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at) values($1,'o','a','EXTRA','模拟补款',100,100,'UNPAID',now())",[c]);
 await assert.rejects(quote(h4,['A']),/补款联动开发中/);
 await db.exec('set role authenticated');
 await assert.rejects(db.query("select public.cl_web_e16b_move_bills($1,$2,$3,$4)",[x.id,h4,h4,h4]),/permission denied/);
 await db.exec('set role anon');await assert.rejects(transfer('list',{view:'member'}),/permission denied/);
});
