'use strict';
const {PGlite}=require('@electric-sql/pglite'),{randomUUID:id}=require('node:crypto'),assert=require('node:assert/strict'),fs=require('node:fs');
let db=new PGlite();
const user=uid=>db.query("select set_config('test.uid',$1,false)",[uid]);
const rpc=async(action,p={},name='cl_web_d2')=>(await db.query('select public.'+name+'($1,$2::jsonb) result',[action,JSON.stringify({commandId:id(),...p})])).rows[0].result;
const list=view=>rpc('parcel.list',{view}),stock=()=>rpc('stock.list'),preview=ids=>rpc('parcel.preview',{ids});
const [c1,c2,c3,k1,k2,k3,k4,a,b,c,d,e]=Array.from({length:12},()=>id());
const recipient={province:'新疆',recipient:'模拟收件人',phone:'00000000000',address:'模拟街道一号'};
const rates={revision:0,regions:['新疆'],base_cents:600,remote_cents:1200,unit_cents:50,per_card:true,days:7};
const sql=name=>fs.readFileSync(__dirname+'/../backend/cardlink-web-'+name+'.sql','utf8');
async function main(current=false){
 await db.exec(`
 create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns text language sql as $$select current_setting('test.uid')$$;
 create function auth.role() returns text language sql as $$select 'authenticated'::text$$;
 create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
 create table cl_profiles(uid text primary key,nickname text);
 create table cl_beta_allowed(uid text primary key);
 create table cl_web_cars(id uuid primary key,owner_uid text,title text,storage_mode text,storage_days int,members jsonb,set_count int default 1);
 create table cl_web_claims(id uuid primary key,car_id uuid,user_uid text,set_no int,status text,member_ids jsonb,created_at timestamptz default now(),cancelled_at timestamptz,cancel_reason text);
 create table cl_web_sets(id uuid primary key,car_id uuid,set_no int,state text,locked_at timestamptz,late_pay_seconds int,late_pay_instruction text,accept_vacancies boolean);
 insert into cl_profiles values ('o','同名车主'),('p','同名车主'),('m','车员一'),('n','车员二');
 insert into cl_beta_allowed select uid from cl_profiles;
 insert into cl_web_cars values ('${c1}','o','车次一','latest',30),('${c2}','o','车次二','separate',30),('${c3}','p','车次三','separate',30);
 insert into cl_web_claims values ('${k1}','${c1}','m',1,'ACTIVE','["A","B","未到货"]'),('${k2}','${c2}','m',1,'ACTIVE','["C"]'),('${k3}','${c3}','m',1,'ACTIVE','["D"]'),('${k4}','${c1}','n',2,'ACTIVE','["E"]');`);
 for(const name of ['c1','c2','c2-4','d1','d1-fix','d1-2','d1-3','d1-4-2','d2','d2','d2-1','d2-1','d2-1-1','d2-1-1','d2-2','d2-2'])await db.exec(sql(name));
 await db.exec(`insert into cl_web_arrivals(id,car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at) values
 ('${a}','${c1}','${k1}','o','m','A','2025-01-05','2025-02-04'),
 ('${b}','${c1}','${k1}','o','m','B','2025-01-01','2025-02-04'),
 ('${c}','${c2}','${k2}','o','m','C','2025-01-04','2025-02-03'),
 ('${d}','${c3}','${k3}','p','m','D','2025-01-03','2025-02-02'),
 ('${e}','${c1}','${k4}','o','n','E','2025-01-02','2025-02-04');
 set role authenticated`);
 const arrive=async()=>{const f=id();await db.exec(`reset role;
 insert into cl_web_arrivals(id,car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at)
 values ('${f}','${c1}','${k1}','o','m','未到货',now()+interval '1 second',now()+interval '30 days');set role authenticated`);return f;};
 if(current){
  await db.exec('reset role');await db.exec(sql('d2-3'));await db.exec(sql('d2-3'));await db.exec(sql('d2-3-2'));await db.exec(sql('d2-3-2'));await db.exec(sql('d2-3-3'));await db.exec(sql('d2-3-3'));await db.exec(sql('d2-3-4'));await db.exec(sql('d2-3-4'));await db.exec('set role authenticated');
  await db.exec('reset role');await db.exec(sql('d2-5-preview'));
  assert.equal((await db.query("select position('notifications.listRole' in pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure)) as n")).rows[0].n,0);
  await db.exec(sql('d2-5'));await db.exec(sql('d2-5'));await db.exec('set role authenticated');
  await db.exec('reset role');await db.exec(sql('d2-7-preview'));await db.exec(sql('d2-7'));await db.exec(sql('d2-7'));await db.exec('set role authenticated');
  await db.exec('reset role');await db.exec(sql('d2-7-1-preview'));await db.exec(sql('d2-7-1'));await db.exec(sql('d2-7-1'));await db.exec('set role authenticated');
  await require('./d25.cjs')({db,rpc,id,user});
  await require('./d271.cjs')({db,rpc,id,user});
  await require('./d233.cjs')({db,rpc,id,user});
  await db.exec('reset role');await db.exec(sql('d3-preview'));
  assert.equal((await db.query("select to_regclass('cl_web_extensions') as t")).rows[0].t,null);
  await db.exec(sql('d3'));await db.exec(sql('d3'));await db.exec('set role authenticated');
  await db.exec('reset role');await db.exec(sql('d3-1-preview'));await db.exec(sql('d3-1'));await db.exec(sql('d3-1'));await db.exec('set role authenticated');
  await require('./d3.cjs')({sql,db,rpc,id,user,c1,c2,rates,recipient,a,b,c,d,e});
  await db.exec('reset role');await db.exec(sql('d3-2'));await db.exec('set role authenticated');
  await db.exec('reset role; update cl_web_notifications set read_at=now();set role authenticated');
  await require('./d235.cjs')({db,rpc,id,user,c1,c2,rates,recipient,a,b,c});
  await require('./d232.cjs')({db,rpc,id,user,c1,c2,rates,recipient,a,b,c});
  for(const [arrival,remove,custom] of [[arrive,false,true],[arrive,false,false],[null,true,false],[null,false,false]]){
   await db.exec('begin');
   await require('./d2-ui.cjs')(user,rpc,arrival,remove,custom);
   await db.exec('rollback');
  }
  await require('./d23.cjs')({user,rpc,db,id,rates,recipient,a,b,c,d,e});
  return;
 }
 await require('./d21.cjs')({user,rpc,db,id,arrive,rates,recipient,a,b,c,d,e});
 await require('./d22.cjs')({user,rpc,db,id,rates,recipient,a,b,c,d,e});
 await user('o');await rpc('rules.save',rates);
 await assert.rejects(rpc('rules.save',rates),/规则已变化/);
 await assert.rejects(db.query('select * from cl_web_d2_parcels'),/permission/);
 await assert.rejects(db.query("select * from cl_web_d2_stock('n',null)"),/permission/);
 await user('m');assert.equal((await stock()).length,4);
 await assert.rejects(preview([a,d]),/同车主/);
 await assert.rejects(preview([a,e]),/同车主|只能为自己/);
 await assert.rejects(preview([a,a]),/重复/);
 const offer=await preview([a,c]);assert.equal(offer.cards.length,3);
 const req={...recipient,ids:[a,c],stockIds:offer.stockIds,expectedCents:1300,ruleRevision:1};
 await assert.rejects(rpc('parcel.create',{...req,stockIds:[a,c]}),/清单已变化/);
 await assert.rejects(rpc('parcel.create',{...req,expectedCents:1200}),/金额/);
 await assert.rejects(rpc('parcel.create',{...req,ruleRevision:2}),/规则已变化/);
 await assert.rejects(rpc('parcel.create',{...req,address:'未提供的地址'}),/模拟收件信息/);
 const cmd={...req,commandId:id()};const order=await rpc('parcel.create',cmd);
 assert.deepEqual(await rpc('parcel.create',cmd),order);
 await assert.rejects(rpc('parcel.create',req),/同车主/);
 assert.equal(order.total_cents,1300);
 const ref={id:order.id,revision:1};assert.equal((await stock()).length,2);
 assert.equal((await list('member'))[0].items.length,2);
 assert(!JSON.stringify(await list('member')).includes(recipient.phone));
 await assert.rejects(rpc('parcel.pack',{...ref,ids:[a,c]}),/仅车主/);
 await user('n');assert.equal((await list('member')).length,0);
 await assert.rejects(rpc('parcel.address',ref),/无权/);
 await user('p');await assert.rejects(rpc('parcel.address',ref),/无权/);
 await user('o');assert.equal((await rpc('parcel.address',ref)).phone,recipient.phone);
 await assert.rejects(rpc('parcel.pack',{...ref,ids:[a,c]}),/核款/);
 await db.exec('reset role');
 await assert.rejects(db.exec(`delete from cl_web_arrivals where id='${a}'`),/发货/);
 await assert.rejects(db.exec(`update cl_web_claims set status='CANCELLED' where id='${k1}'`),/发货/);
 await db.exec('set role authenticated');
 console.log('PASS D2 same-owner selection, omissions, idempotent billing, address isolation, undo and cancellation guards');
 const bill={billId:order.bill_id,expectedCents:1300};
 const image='data:image/jpeg;base64,'+Buffer.from('ffd8ffe000104a46494600ffd9','hex').toString('base64');
 for(const decision of ['REJECTED','APPROVED']){
  await user('m');
  const proof=await rpc('proof.submit',{...bill,image},'cl_web_c2');
  await user('o');
  assert.equal((await list('owner'))[0].bill_status,'PENDING_REVIEW');
  await rpc('proof.review',{...bill,proofId:proof.proof_id,decision,note:'模拟'},'cl_web_c2');
 }
 await assert.rejects(rpc('parcel.pack',{...ref,ids:[a]}),/逐张/);
 await rpc('parcel.pack',{...ref,ids:[a,c]});
 const way={...ref,revision:2,carrier:'模拟快递',tracking:'TEST001'};
 await rpc('parcel.ship',way);
 await rpc('parcel.correct',{...way,revision:3,tracking:'TEST002'});
 await assert.rejects(rpc('parcel.cancel',{...ref,revision:4,reason:'x'}),/已结束/);
 await user('m');const sent=(await list('member'))[0];
 assert.equal(sent.state,'SHIPPED');assert.equal(sent.tracking,'TEST002');
 assert.equal(Date.parse((await stock()).find(x=>x.id===b).storage_due_at),Date.parse('2025-02-01T00:00Z'));
 await assert.rejects(preview([a]),/同车主/);
 console.log('PASS D2 C2 proof rejection & resubmission, full checklist, dispatch, correction, deadline recalculation');
 await user('o');await rpc('rules.save',{...rates,revision:1,per_card:false});
 await user('m');
 const second=await rpc('parcel.create',{...recipient,province:'北京',ids:[b],stockIds:[b],ruleRevision:2,expectedCents:650});
 assert.equal(second.total_cents,650);
 await rpc('parcel.edit',{...recipient,province:'北京',address:'模拟街道二号',id:second.id,revision:1});
 await assert.rejects(rpc('parcel.cancel',{id:second.id,revision:1,reason:'x'}),/刷新/);
 await rpc('parcel.cancel',{id:second.id,revision:2,reason:'重新合邮'});
 assert.equal((await stock()).length,2);
 const third=await rpc('parcel.create',{...recipient,ids:[d],stockIds:[d],ruleRevision:0});
 assert.equal(third.bill_id,null);
 await user('p');await rpc('rules.save',{...rates,remote_cents:0,unit_cents:0});
 const free=await rpc('parcel.fee',{id:third.id,revision:1,ruleRevision:1});
 assert.equal(free.total_cents,0);
 await rpc('parcel.pack',{id:third.id,revision:2,ids:[d]});
 console.log('PASS D2 flat packaging, address edit, cancellation release, missing rules and free shipping');
 // Upgrade with a live D2.2 bill. Changing today's rates must not change its tariff.
 await user('o');await rpc('rules.save',{...rates,revision:2});
 await user('m');const x=await arrive();
 const legacy=await rpc('parcel.create',{...recipient,ids:[b],stockIds:[b,x],ruleRevision:3,expectedCents:1250});
 const old=await list('member');
 await db.exec('reset role');await db.exec(sql('d2-3'));await db.exec(sql('d2-3-2'));await db.exec(sql('d2-3-2'));await db.exec('set role authenticated');
 assert.deepEqual(await list('member'),old.map(s=>({...s,catalog:null,quantities:null})));
 await user('o');await rpc('rules.save',{...rates,revision:3,catalog:[{name:'新卡套',unit_cents:300}]});
 await user('m');const oldParcel=(await list('member')).find(s=>s.id===legacy.id);
 const more=await rpc('parcel.append',{id:legacy.id,revision:oldParcel.revision,charges:oldParcel.charges,ids:[x],
  expectedCents:1300,payCents:50,image:'data:image/jpeg;base64,'+Buffer.from('ffd8ffe000104a46494600ffd9','hex').toString('base64')});
 assert.equal(more.pay_cents,50);assert.deepEqual((await list('member')).find(s=>s.id===legacy.id).charges.map(b=>[b.cents,b.status]),[[1250,'UNPAID'],[50,'PENDING_REVIEW']]);
 console.log('PASS D2.2 to D2.3 migration: historical parcels unchanged, open old tariff and separate new payment');
 const prior=await list('member');
 await db.exec('reset role');await db.exec(sql('d2-7-preview'));await db.exec('set role authenticated');
 assert.deepEqual(await list('member'),prior);
 await db.exec('reset role');await db.exec(sql('d2-7'));await db.exec('set role authenticated');
 assert.deepEqual(await list('member'),prior.map(x=>({...x,received_at:null})));
 assert.equal((await rpc('parcel.pendingReceipt')).count,1);
 await rpc('parcel.receive',{id:sent.id,revision:sent.revision});
 assert.equal((await rpc('parcel.pendingReceipt')).count,0);
 assert((await list('member')).find(x=>x.id===sent.id).received_at);
 console.log('PASS D2.7 preflight rollback, unmodified historical shipments, confirmed pre-upgrade parcel');
 const afterReceipt=await list('member');
 await db.exec('reset role');
 for(const name of ['d2-3-3','d2-3-4','d2-5','d2-7-1-preview','d2-7-1','d2-7-1-history','d2-7-1-history'])await db.exec(sql(name));
 const countNotices=async()=>(await db.query("select count(*)::int as total from cl_web_notifications where kind='SHIP_RECEIVED'")).rows[0].total;
 assert.equal(await countNotices(),1);
 await db.exec('set role authenticated');
 assert.deepEqual(await list('member'),afterReceipt);
 await user('o');
 const event=(await rpc('notifications.listRole',{view:'owner'},'cl_web_c24')).rows.find(x=>x.kind==='SHIP_RECEIVED');
 assert.equal(event.payload.parcel_id,sent.id);
 assert.equal(event.created_at,afterReceipt.find(x=>x.id===sent.id).received_at);
 assert((await list('owner')).find(x=>x.id===event.payload.parcel_id).received_at);
 assert.equal((await rpc('notifications.read',{view:'owner',notificationId:event.id},'cl_web_c24')).marked,1);
 await db.exec('reset role');await db.exec(sql('d2-7-1-history'));
 assert.equal(await countNotices(),1);
 assert((await db.query("select read_at from cl_web_notifications where kind='SHIP_RECEIVED'")).rows[0].read_at);
 console.log('PASS D2.7.1 historical receipt once, correct owner and completed parcel, original timestamp, retry preserves read');
}
main().then(async()=>{await db.close();db=new PGlite();await main(true)}).catch(e=>{console.error(e.message,e.where,e.detail,e.stack);process.exitCode=1}).finally(()=>db.close());
