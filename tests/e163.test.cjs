'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID:id}=require('node:crypto');
const fixture=require('./ledger-fixture.cjs');
test('E1.6.3 transactional notices, expiry, role split, read-all, retries and task counts',async t=>{
 const {db,one,login,rpc,sql}=await fixture(t);
 for(const n of ['e12','e13','e15','e16a','e16b'])await db.exec(sql(n));
 const c=id(),h=id();
 await db.query(`insert into cl_web_cars(id,owner_uid,request_id,title,artist,description,set_count,total_cents,members,price_mode,seat_rule,return_rule,cutoff,storage_days,storage_mode)
 values($1,'o',gen_random_uuid(),'模拟车','团','',1,100,'[{"name":"A","price_cents":100}]','manual','queue','before_formed',now()+interval '1 day',30,'separate')`,[c]);
 await db.query("insert into cl_web_sets(car_id,set_no,state,formed_at) values($1,1,'formed',now())",[c]);
 // A car owner also participating as a member exercises both audiences for one login.
 await db.query(`insert into cl_web_claims(id,car_id,set_no,user_uid,member_ids,request_id) values($1,$2,1,'o','["A"]',gen_random_uuid())`,[h,c]);
 const tr=(action,p)=>rpc('e16b',action,p),feed=(view='member')=>rpc('c24','notifications.listRole',{view});
 const kinds=async view=>(await feed(view)).rows.map(n=>n.kind);
 const make=async()=>{
  await login('o');
  const info={claimId:h,members:['A']},expectedQuote=await tr('quote',info);
  return {...await tr('create',{...info,expectedQuote}),expectedQuote};
 };
 const accept=async x=>{
  await login('b');
  const req={invite:x.invite,expectedQuote:x.expectedQuote,commandId:id()};
  await tr('accept',req);await tr('accept',req);
 };
 // Reproduce the legacy direct grant in addition to the authenticated role.
 await db.exec('grant execute on function public.cl_web_c24(text,jsonb) to anon');
 const permission=role=>one("select has_function_privilege($1::name,'public.cl_web_c24(text,jsonb)','execute') v",role);
 const prior=await make(),def="select pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure) v",old=await one(def);
 const total=()=>one("select count(*)::int v from cl_web_notifications where payload ? 'transfer_id'");
 assert(sql('e163-preview').includes(sql('e163').split('do $upgrade$')[1].split('end $upgrade$;')[0]));
 await db.exec(sql('e163-preview'));assert.equal(await one(def),old);assert.equal(await total(),0);
 assert.equal(await permission('anon'),true);
 await db.exec(sql('e163'));await db.exec(sql('e163'));await db.exec(sql('e163-preview'));
 assert.equal(await permission('anon'),false);assert.equal(await permission('authenticated'),true);
 await db.exec('set role anon');await assert.rejects(feed(),/permission denied/);await db.exec('reset role');
 assert.equal(await total(),1);assert.deepEqual(await kinds(),[]);assert.equal((await feed()).transfer_count,1);
 assert.equal(await one("select has_function_privilege('authenticated','public.cl_web_e163_notice()','execute') v"),false);
 await db.exec('set role authenticated');
 await tr('withdraw',{id:prior.id});assert.equal((await feed()).transfer_count,0);
 const x=await make();
 assert.deepEqual(await kinds(),['TRANSFER_INVITED']);assert.deepEqual(await kinds('owner'),[]);
 await rpc('c24','notifications.readAll',{view:'member'});
 assert.equal((await feed()).transfer_count,1);
 await accept(x);await login('o');
 const owner=await feed('owner');assert.equal(owner.transfer_count,1);assert.equal(owner.other_unread,true);
 assert.equal(owner.rows.length,1);assert.equal(owner.rows[0].kind,'TRANSFER_REVIEW');
 assert.deepEqual(owner.rows[0].payload,{label:'模拟车 · 第1套',transfer_id:x.id});
 assert.equal((await rpc('c24','notifications.read',{view:'member',notificationId:owner.rows[0].id})).marked,0);
 assert.deepEqual(await kinds(),['TRANSFER_ACCEPTED']);
 await rpc('c24','notifications.readAll',{view:'owner'});
 assert.deepEqual(await kinds('owner'),[]);assert.equal((await feed('owner')).transfer_count,1);
 assert.deepEqual(await kinds(),['TRANSFER_ACCEPTED']);
 await login('p');assert.deepEqual(await kinds(),[]);assert.equal((await feed('owner')).transfer_count,0);
 await assert.rejects(tr('approve',{id:x.id,expectedQuote:x.expectedQuote}));
 await login('o');await tr('reject',{id:x.id,note:'请核对'});
 assert.deepEqual(await kinds(),['TRANSFER_REJECTED']);assert.equal((await feed('owner')).transfer_count,0);
 await login('b');assert.deepEqual(await kinds(),['TRANSFER_REJECTED']);
 const y=await make();await accept(y);await login('o');await tr('withdraw',{id:y.id});
 assert.deepEqual(await kinds('owner'),['TRANSFER_CANCELLED']);assert.deepEqual(await kinds(),['TRANSFER_REJECTED']);
 await login('b');assert.deepEqual(await kinds(),['TRANSFER_WITHDRAWN','TRANSFER_REJECTED']);
 await db.exec('reset role');
 assert.equal(await one("select count(*)::int v from cl_web_notifications where kind='TRANSFER_EXPIRED' and not suspended"),0);
 // Model the passage of 48 hours for the invitation and both scheduled boundaries.
 const z=await make();await rpc('c24','notifications.readAll',{view:'member'});
 await db.query("update cl_web_transfers set expires_at=now()-interval '1 second' where id=$1",[z.id]);
 await db.query("update cl_web_notifications set deliver_at=deliver_at-interval '49 hours',expires_at=expires_at-interval '49 hours' where payload->>'transfer_id'=$1",[z.id]);
 assert.deepEqual(await kinds(),['TRANSFER_EXPIRED']);assert.equal((await feed()).transfer_count,0);
 assert.equal((await tr('list',{view:'member'})).find(row=>row.id===z.id).state,'EXPIRED');
});
