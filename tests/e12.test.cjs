'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID:id}=require('node:crypto');
const ledgerFixture=require('./ledger-fixture.cjs');
test('E1.2 owner scope, per-account reminders, fresh checks, payment withdrawal and read isolation',async t=>{
 const {db,one,login,rpc,sql}=await ledgerFixture(t);
 assert(sql('e12-preview').includes(sql('e12').split('do $e12$\n')[1].split('end $e12$;')[0]));
 await db.exec(sql('e12-preview'));
 assert.equal(await one("select to_regprocedure('public.cl_web_e12(text,jsonb)') v"),null);
 await db.exec(sql('e12'));await db.exec(sql('e12'));
 const car=id(),other=id(),card=id(),extra=id(),shipping=id(),cancel=id(),review=id(),paid=id(),foreign=id(),privateBill=id();
 await db.exec(`insert into cl_web_cars(id,invite,owner_uid,request_id,title,artist,description,set_count,total_cents,members,price_mode,seat_rule,return_rule,cutoff,storage_days,storage_mode)
 select x::uuid,gen_random_uuid(),u,gen_random_uuid(),'限定','团','',4,300,'[{"name":"A","price_cents":300}]','manual','queue','before_formed',now()+interval '1 day',30,'separate'
 from (values ('${car}','o'),('${other}','p')) as q(x,u);`);
 for(const [bill,who,kind,status,amount] of [[card,'a','CARD','UNPAID',300],[extra,'a','EXTRA','REJECTED',151],
   [shipping,'b','SHIPPING','UNPAID',90],[cancel,'b','CARD','CANCELLED',0],[review,'a','CARD','PENDING_REVIEW',200],
   [paid,'b','EXTRA','PAID',120],[foreign,'a','CARD','UNPAID',200],[privateBill,'a','CARD','UNPAID',200]]){
  await db.query(`insert into cl_web_bills(id,car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,private_resolution)
   values($1,$2,$3,$4,$5,'测试费用',$6,$6,$7,now()+$8::interval,$9)`,
   [bill,bill===foreign?other:car,bill===foreign?'p':'o',who,kind,amount,status,bill===extra?'-1 day':'1 day',bill===privateBill?'PENDING':'NONE']);
 }
 await db.exec('set role authenticated');
 const list=()=>rpc('e12','follow.list');
 const send=(rows,commandId=id())=>rpc('e12','follow.send',{items:rows.map(({id,active_cents,due_at,status,updated_at})=>({id,active_cents,due_at,status,updated_at})),commandId});
 const reminders=async view=>(await rpc('c24','notifications.listRole',{view})).rows.filter(n=>n.kind==='PAYMENT_REMINDER');
 await login('o');const rows=await list();
 assert.deepEqual(new Set(rows.map(x=>x.id)),new Set([card,extra,shipping]));
 assert.equal(rows.filter(x=>x.overdue).length,1);
 assert.equal(new Set(rows.map(x=>x.ref)).size,2);assert.equal(new Set(rows.map(x=>x.name)).size,2);
 assert.doesNotMatch(JSON.stringify(rows),/user_uid|owner_uid|phone|image|address/);
 await assert.rejects(one("select public.cl_web_e12_remove(array['x']) v"),/permission denied/);
 await login('a');assert.deepEqual(await list(),[]);await assert.rejects(send(rows),/无权/);
 await login('o');
 await assert.rejects(send([...rows,{id:foreign}]),/无权/);
 await assert.rejects(send([...rows,rows[0]]),/重复/);
 const changed=rows.map(x=>({...x,active_cents:x.active_cents+1}));
 assert.equal((await send(changed)).skipped,3);
 const command=id(),ok={people:2,count:3,total:541,skipped:0};
 assert.deepEqual(await send(rows,command),ok);assert.deepEqual(await send(rows,command),ok);
 await assert.rejects(send(changed,command),/重新预览/);
 assert.deepEqual(await send(rows),{count:0,total:0,people:0,skipped:3});
 assert((await list()).every(x=>x.reminded&&x.last_sent));
 assert.equal((await rpc('c2','bills.list',{view:'owner'})).flatMap(b=>b.events).filter(e=>e.type==='PAYMENT_REMINDER').length,3);
 await login('a');
 const feed=await reminders('member');assert.equal(feed.length,1);
 assert.deepEqual(new Set(feed[0].payload.bill_ids),new Set([card,extra]));
 await rpc('c24','notifications.readAll',{view:'owner'});assert.equal((await reminders('member')).length,1);
 await rpc('c2','proof.submit',{billId:extra,expectedCents:151,image:'data:image/jpeg;base64,/9j/2Q=='});
 assert.deepEqual((await reminders('member'))[0].payload.bill_ids,[card]);
 await login('o');assert.equal((await list()).length,2);
 await db.exec(`reset role;update cl_web_bills set status='PAID' where id='${card}';
  update cl_web_bill_events set created_at=now()-interval '26 hours' where event_type='PAYMENT_REMINDER';set role authenticated`);
 await login('a');assert.deepEqual(await reminders('member'),[]);
 await login('o');assert.equal((await list()).length,1);
 assert.deepEqual(await send(rows),{people:1,count:1,total:90,skipped:2});
 await login('b');const next=await reminders('member');assert.equal(next.length,1);assert.deepEqual(next[0].payload.bill_ids,[shipping]);
 await rpc('c24','notifications.readAll',{view:'member'});assert.deepEqual(await reminders('member'),[]);
 await db.exec('reset role;set role anon');await assert.rejects(list(),/permission denied/);
});
