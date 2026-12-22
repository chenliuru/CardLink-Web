'use strict';
const assert=require('node:assert/strict');
// One account acts as both car owner and recipient. A receipt must stay on the owner side.
module.exports=async({db,rpc,id,user})=>{
 const call=(op,view,p={})=>rpc('notifications.'+op,{view,...p},'cl_web_c24');
 const list=async view=>(await call('listRole',view)).rows;
 await db.exec('begin;reset role');
 try{
  const key=id();
  await db.query(`insert into cl_web_d2_parcels(id,owner_uid,user_uid,state,province,recipient,phone,address,carrier,tracking,shipped_at)
    values($1,'m','m','SHIPPED','北京','模拟收件人','00000000000','模拟街道一号','模拟快递','TEST271',now())`,[key]);
  await db.query("insert into cl_web_notifications(recipient_uid,kind,payload) values('m','SHIP_SENT',$1)",[JSON.stringify({parcel_id:key})]);
  await db.exec('set role authenticated');await user('m');
  const before=await list('member');
  assert.equal(before.length,1);
  await rpc('parcel.receive',{id:key,revision:1});
  assert.deepEqual(await list('member'),before);
  const notices=await list('owner');
  assert.equal(notices.length,1);assert.equal(notices[0].kind,'SHIP_RECEIVED');assert.equal(notices[0].payload.parcel_id,key);
  await call('readAll','owner');
  assert.deepEqual(await list('member'),before);
  assert.deepEqual(await list('owner'),[]);
  console.log('PASS D2.7.1 same-account parcel: member dispatch and owner receipt stay separate');
 }finally{await db.exec('rollback');}
};
