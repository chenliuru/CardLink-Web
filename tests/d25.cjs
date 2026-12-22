'use strict';
const assert=require('node:assert/strict');
module.exports=async({db,rpc,id,user})=>{
 const call=(op,view,p={})=>rpc('notifications.'+op,{view,...p},'cl_web_c24');
 const list=view=>call('listRole',view);
 await db.exec('begin; reset role');
 try{
  const a=id(),b=id();
  await db.exec(`insert into cl_web_notifications(recipient_uid,kind,created_at)
    select 'm','SHIP_SENT',now()-interval '1 day' from generate_series(1,61);
    insert into cl_web_notifications(recipient_uid,kind) select 'm','SHIP_REQUEST' from generate_series(1,103);
    insert into cl_web_notifications(recipient_uid,kind) values('n','SHIP_REQUEST');
    set role authenticated`);
  await user('m');
  const members=await list('member'),owners=await list('owner');
  assert.equal(members.rows.length,5);assert.equal(owners.rows.length,5);
  assert(members.other_unread&&owners.other_unread);
  assert(members.rows.every(x=>x.kind==='SHIP_SENT'));assert(owners.rows.every(x=>x.kind==='SHIP_REQUEST'));
  assert.equal((await call('read','owner',{notificationId:members.rows[0].id})).marked,0);
  for(const view of [undefined,'bogus']){
   await db.exec('savepoint role_guard');
   await assert.rejects(call('readAll',view),/身份/);
   await db.exec('rollback to role_guard');
  }
  assert.equal((await call('readAll','owner',{commandId:a})).marked,103);
  assert.equal((await call('readAll','owner',{commandId:a})).marked,103);
  assert.deepEqual((await list('owner')).rows,[]);
  assert.equal((await list('member')).other_unread,false);
  assert.equal((await call('readAll','member',{commandId:b})).marked,61);
  await user('n');assert.equal((await list('owner')).rows.length,1);
  console.log('PASS D2.5 role feeds before limit, opposite badge, idempotent role read-all, missing/invalid role, single-read and account isolation');
 }finally{await db.exec('rollback');}
};
