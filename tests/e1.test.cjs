'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{randomUUID:id}=require('node:crypto');
const sql=n=>require('node:fs').readFileSync(__dirname+'/../backend/cardlink-web-'+n+'.sql','utf8');
test('D3.4 / E1.0 roll back preview, isolate namesakes, guard stale boards and reconcile claims through delivery',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const one=async(q,...p)=>(await db.query(q,p)).rows[0].v;
 const login=u=>one("select set_config('test.uid',$1,false) v",u);
 const rpc=(fn,action,p={})=>one('select public.cl_web_'+fn+'($1,$2::jsonb) v',action,JSON.stringify({commandId:id(),...p}));
 const b2=(op,p)=>rpc('b2',op,p),orders=view=>rpc('e1','orders.list',{view});
 await db.exec(`
 create role anon; create role authenticated; create schema auth;
 create function auth.uid() returns text language sql as $$select current_setting('test.uid')$$;
 create function auth.role() returns text language sql as $$select 'authenticated'::text$$;
 create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
 create table cl_profiles(uid text primary key,nickname text);
 create table cl_beta_allowed(uid text primary key);
 insert into cl_profiles values ('o','星'),('a','星'),('b','星'),('p','另一车主');
 insert into cl_beta_allowed select uid from cl_profiles;`);
 for(const n of 'b1 b2 c1 c2 c2-earlylock c2-4 d1 d1-fix d1-2 d1-3 d1-4-2 d2 d2-1 d2-1-1 d2-2 d2-3 d2-3-2 d2-3-3 d2-3-4 d2-5 d2-7 d2-7-1 d3 d3-1 d3-2 e1-preview'.split(' '))await db.exec(sql(n));
 assert.equal(await one("select to_regprocedure('public.cl_web_e1(text,jsonb)') v"),null);
 await db.exec(sql('e1'));await db.exec(sql('e1'));
 const car=id(),invite=id(),deadline="now()+interval '1 day'";
 await db.exec(`insert into cl_web_cars(id,invite,owner_uid,request_id,title,artist,description,set_count,total_cents,members,price_mode,seat_rule,return_rule,cutoff,storage_days,storage_mode)
 values ('${car}','${invite}','o',gen_random_uuid(),'限定','团','',4,300,'[{"name":"A","price_cents":100},{"name":"B","price_cents":200}]','manual','queue','before_formed',${deadline},30,'separate');
 insert into cl_web_sets(car_id,set_no) select '${car}',generate_series(1,4);
 set role authenticated`);
 const detail=()=>b2('detail',{id:car}),check=()=>rpc('e1','board.check',{id:car});
 const claim=async(u,quantities)=>{
  await login(u);await b2('join',{invite});
  const payload={carId:car,quantities};
  const {revision,digest}=await b2('claims.preview',payload);
  return b2('claims.confirm',{...payload,revision,digest});
 };
 await login('p');await assert.rejects(check(),/无权/);
 await assert.rejects(one("select public.cl_web_e1_close('o',null) v"),/permission denied/);
 await assert.rejects(orders('bad'),/身份/);
 await claim('a',{A:3});const prior=await check();
 await claim('b',{B:1});assert((await check()).revision>prior.revision);
 const data=await detail();
 assert.equal(data.claims.filter(h=>h.is_mine).length,1);
 assert.equal(data.claims.filter(h=>!h.is_mine).length,3);
 const victim=data.claims.find(h=>h.set_no===2);
 await assert.rejects(b2('orders.cancel',{carId:car,claimId:victim.id,reason:'无权',view:'member'}),/不可|FORBIDDEN/);
 assert.equal((await orders('member')).length,1);
 assert.deepEqual(await orders('owner'),[]);
 await login('a');
 await assert.rejects(b2('orders.cancel',{carId:car,claimId:victim.id,reason:'旧排表',view:'member',revision:prior.revision}),/变化/);
 await login('o');
 const owner=await orders('owner');
 assert.equal(owner.length,4);assert.equal(new Set(owner.map(x=>x.person_ref)).size,2);
 assert.doesNotMatch(JSON.stringify(owner),/user_uid|owner_uid|address|phone|invite|tracking/);
 await rpc('c2','sets.lock',{carId:car,setIds:[1,2],keepOpen:true,dueAt:'2099-01-01'});
 await claim('o',{B:1});
 assert.equal((await orders('member')).length,1);
 await claim('b',{A:1,B:1});
 assert.equal((await detail()).sets[3].state,'formed');
 await login('a');
 const alerts=async()=> (await rpc('c24','notifications.listRole',{view:'member'})).rows.filter(n=>n.kind==='CUTOFF_CANCELLED');
 assert.equal((await alerts()).length,0);
 await rpc('c24','notifications.readAll',{view:'member'});
 await db.exec(`reset role;update cl_web_cars set cutoff=now()-interval '1 minute' where id='${car}';set role authenticated;`);
 const beforeRead=await alerts();
 assert.equal(beforeRead.length,1);
 assert.equal(beforeRead[0].payload.claim_id,data.claims.find(h=>h.set_no===3).id);
 const closed=await check();assert(closed.closed);
 assert.equal((await check()).revision,closed.revision);
 assert.deepEqual((await detail()).sets.map(s=>s.state),['locked','locked','cancelled','formed']);
 assert.equal((await detail()).claims.filter(h=>h.cutoff_cancelled).length,1);
 assert(!(await detail()).sets.some(s=>s.accept_vacancies));
 await login('a');
 const rows=await orders('member');
 assert.equal(rows.filter(h=>h.cancel_reason==='CUTOFF').length,1);
 assert(rows.find(h=>h.set_no===1).cards[0].bill_id);
 const notices=await rpc('c24','notifications.listRole',{view:'member'});
 assert.equal(notices.rows.filter(n=>n.kind==='CUTOFF_CANCELLED').length,1);
 await assert.rejects(b2('claims.preview',{carId:car,quantities:{A:1}}),/CAR_CLOSED/);
 await b2('list');
 const active=rows.find(h=>h.set_no===1),arr=id(),parcel=id();
 const stage=async()=> (await orders('member')).find(h=>h.id===active.id).cards[0].stage;
 assert.equal(await stage(),'WAITING');
 await db.exec(`reset role;insert into cl_web_arrivals(id,car_id,claim_id,owner_uid,user_uid,member_name,storage_due_at)
 values('${arr}','${car}','${active.id}','o','a','A',now()+interval '30 days');set role authenticated`);
 assert.equal(await stage(),'STOCK');
 await db.exec(`reset role;insert into cl_web_d2_parcels(id,owner_uid,user_uid,state,province,recipient,phone,address) values
 ('${parcel}','o','a','OPEN','上海','模拟收件人','00000000000','模拟街道一号');
 insert into cl_web_d2_items(parcel_id,arrival_id,reserved_id,car_id,claim_id,car_title,set_no,member_name,arrived_at)
 values('${parcel}','${arr}','${arr}','${car}','${active.id}','限定',1,'A',now()); set role authenticated`);
 assert.equal(await stage(),'REQUESTED');
 await login('o');assert.equal((await orders('owner')).find(h=>h.id===active.id).can_cancel,false);
 await login('a');
 for(const [state,expected] of [['PACKED','PACKED'],['SHIPPED','SENT']]){
  await db.exec(`reset role;update cl_web_d2_parcels set state='${state}' where id='${parcel}';${state==='SHIPPED'?"update cl_web_arrivals set status='SHIPPED'":''};set role authenticated`);
  assert.equal(await stage(),expected);
 }
 await rpc('d2','parcel.receive',{id:parcel,revision:1});assert.equal(await stage(),'DONE');
 await login('p');assert.deepEqual(await orders('member'),[]);assert.deepEqual(await orders('owner'),[]);
 await login('unknown');await assert.rejects(orders('member'),/内测账号/);
});
