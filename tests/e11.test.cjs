'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const ledgerFixture=require('./ledger-fixture.cjs');
test('E1.1 owner-only extra charges, cent allocation, retry, rollback, notifications and proof review',async t=>{
 const {db,one,login,rpc,b2}=await ledgerFixture(t);
 const car=id(),invite=id(),deadline="now()+interval '1 day'";
 await db.exec(`insert into cl_web_cars(id,invite,owner_uid,request_id,title,artist,description,set_count,total_cents,members,price_mode,seat_rule,return_rule,cutoff,storage_days,storage_mode)
 values ('${car}','${invite}','o',gen_random_uuid(),'限定','团','',4,300,'[{"name":"A","price_cents":100},{"name":"B","price_cents":200}]','manual','queue','before_formed',${deadline},30,'separate');
 insert into cl_web_sets(car_id,set_no) select '${car}',generate_series(1,4);
 set role authenticated`);
 const claim=async(u,quantities)=>{
  await login(u);await b2('join',{invite});
  const payload={carId:car,quantities};
  const {revision,digest}=await b2('claims.preview',payload);
  return b2('claims.confirm',{...payload,revision,digest});
 };
 await claim('a',{A:3});await claim('b',{B:2});
 const scope=()=>rpc('e11','extra.scope',{carId:car});
 await assert.rejects(scope(),/仅车主/);
 await login('o');assert.deepEqual(await scope(),[]);
 await rpc('c2','sets.lock',{carId:car,setIds:[1,2],keepOpen:true,dueAt:'2099-01-01'});
 const rows=await scope();
 assert.equal(rows.length,4);assert.equal(new Set(rows.map(x=>x.name)).size,2);
 assert.doesNotMatch(JSON.stringify(rows),/user_uid|owner_uid|recipient|phone|address/);
 const claimIds=rows.filter(r=>r.cards.includes('A')||r.set===1).map(r=>r.id);
 const params={claimIds,carId:car,title:'国际运费',instruction:'模拟分摊',dueAt:'2099-01-01',method:'card',basis:'total',price:100};
 const preview=(p={})=>rpc('e11','extra.preview',{...params,...p});
 const plan=await preview();
 const sorted=p=>p.map(x=>x.suggested).sort((a,b)=>a-b);
 assert.deepEqual(sorted(plan),[33,67]);
 assert.deepEqual(sorted(await preview({method:'value',price:101})),[50,51]);
 assert.deepEqual(sorted(await preview({method:'person',basis:'unit'})),[100,100]);
 assert.deepEqual(sorted(await preview({method:'card',basis:'unit'})),[100,200]);
 assert.deepEqual(sorted(await preview({method:'manual',basis:'manual'})),[0,0]);
 await assert.rejects(preview({claimIds:[...claimIds,claimIds[0]]}),/重复/);
 await assert.rejects(preview({claimIds:[id()]}),/失效/);
 await assert.rejects(preview({method:'parcel'}),/没有关联包裹/);
 await assert.rejects(preview({price:0.2}),/金额/);
 await assert.rejects(preview({dueAt:'2020-01-01'}),/截止/);
 const [a,b]=[plan.find(r=>r.cards===2),plan.find(r=>r.cards===1)];
 const amounts={[a.ref]:65,[b.ref]:35},cmd=id(),request={...params,commandId:cmd,expected:plan,amounts};
 const issue=(p={})=>rpc('e11','extra.issue',{...request,...p});
 const bills=async view=>(await rpc('c2','bills.list',{view})).filter(x=>x.kind==='EXTRA');
 await assert.rejects(issue({amounts:{...amounts,[a.ref]:64}}),/合计/);
 await assert.rejects(issue({amounts:{...amounts,[b.ref]:-5}}),/金额/);
 await assert.rejects(issue({amounts:{...amounts,[id()]:1}}),/核对/);
 assert.equal((await bills('owner')).length,0);
 await login('p');await assert.rejects(issue(),/仅车主/);await login('o');
 assert.deepEqual(await issue(),{count:2,total:100});assert.deepEqual(await issue(),{count:2,total:100});
 await assert.rejects(issue({title:'其他'}),/重新预览/);
 await assert.rejects(issue({commandId:id()}),/变化/);
 const again=await preview();assert(again.every(x=>x.prior===1));
 await assert.rejects(issue({commandId:id(),expected:again}),/同名补款/);
 assert.deepEqual(await issue({commandId:id(),expected:again,allowRepeat:true,amounts:{[a.ref]:0,[b.ref]:100}}),{count:1,total:100});
 assert.equal((await bills('owner')).length,3);
 await login('a');
 const [mine]=await bills('member');assert.equal(mine.active_cents,65);
 assert.equal(mine.events[0].data.orders.length,2);assert.equal(mine.instruction,'模拟分摊');
 assert.equal((await bills('member')).length,1);
 const messages=async view=>(await rpc('c24','notifications.listRole',{view})).rows.filter(x=>x.kind==='EXTRA_BILL_CREATED');
 assert.equal((await messages('member'))[0].payload.bill_id,mine.id);
 assert.deepEqual(await messages('owner'),[]);
 const proof=()=>rpc('c2','proof.submit',{billId:mine.id,expectedCents:65,image:'data:image/jpeg;base64,/9j/2Q=='});
 const first=await proof();await login('o');
 const review=(proofId,decision)=>rpc('c2','proof.review',{billId:mine.id,expectedCents:65,proofId,decision,note:'模拟核款'});
 await review(first.proof_id,'REJECTED');await login('a');
 assert.equal((await bills('member'))[0].status,'REJECTED');
 const second=await proof();await login('o');await review(second.proof_id,'APPROVED');
 await login('a');assert.equal((await bills('member'))[0].status,'PAID');
 await login('o');
 const parcel=id();
 await db.exec(`reset role;insert into cl_web_d2_parcels(id,owner_uid,user_uid,state,province,recipient,phone,address)
 values('${parcel}','o','a','OPEN','上海','模拟收件人','00000000000','模拟街道');`);
 for(const o of a.orders){
  const arrival=id();
  await db.exec(`insert into cl_web_arrivals(id,car_id,claim_id,owner_uid,user_uid,member_name,storage_due_at)
    values('${arrival}','${car}','${o.id}','o','a','A',now()+interval '30 days');
    insert into cl_web_d2_items(parcel_id,arrival_id,reserved_id,car_id,claim_id,car_title,set_no,member_name,arrived_at)
    values('${parcel}','${arrival}','${arrival}','${car}','${o.id}','限定',${o.set},'A',now());`);
 }
 await db.exec('set role authenticated');
 const pack={method:'parcel',claimIds:a.orders.map(o=>o.id),basis:'unit',title:'包裹分摊'};
 const expected=await preview(pack);assert.equal(expected[0].weight,1);
 await db.exec('reset role;update cl_web_d2_items set reserved_id=null;set role authenticated;');
 await assert.rejects(issue({...pack,commandId:id(),expected,amounts:{[a.ref]:100}}),/没有关联包裹/);
 await db.exec('reset role;set role anon');await assert.rejects(scope(),/permission denied/);
});
