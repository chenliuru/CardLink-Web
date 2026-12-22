'use strict';
const assert=require('node:assert/strict');
module.exports=async({user,rpc,db,id,arrive,rates,recipient,a,b,c,d,e})=>{
 const member=async()=>{await user('m');return (await rpc('parcel.list',{view:'member'}))[0]};
 const append=(s,ids,expectedCents,cmd=id())=>rpc('parcel.append',{id:s.id,revision:s.revision,charges:s.charges,ids,expectedCents,commandId:cmd});
 const paid=async(billId,expectedCents)=>{await user('o');await rpc('bills.manualPaid',{billId,expectedCents,note:'模拟核款'},'cl_web_c1')};
 async function reject(fn,pattern){
  await db.exec('savepoint t');
  try{await assert.rejects(fn(),pattern)}finally{await db.exec('rollback to t;release t')}
 }
 for(const mode of ['unpaid','paid','flat','quote','free','cancel']){
  await db.exec('begin');await user('o');
  const settings={...rates,per_card:mode!=='flat',unit_cents:mode==='free'?0:50,remote_cents:mode==='free'?0:1200};
  if(mode!=='quote')await rpc('rules.save',settings);
  await user('m');
  const first=await rpc('parcel.create',{...recipient,ids:[a],stockIds:[a,b,c],ruleRevision:mode==='quote'?0:1,
    expectedCents:mode==='quote'?null:mode==='free'?0:1250});
  const initial=await member(); assert.deepEqual(initial.addable.map(x=>x.id).sort(),[b,c].sort());
  const f=await arrive();
  // The earlier cards stay at their original timestamps. Only f was registered later.
  let s=await member();assert.deepEqual(s.addable.map(x=>x.id).sort(),[b,c,f].sort());
  if(mode==='unpaid'){
   // A second parcel reserves a previously omitted card. Stale selections must fail atomically.
   const other=await rpc('parcel.create',{...recipient,ids:[b],stockIds:[b,c,f],ruleRevision:1,expectedCents:1250});
   const readOriginal=async()=> (await rpc('parcel.list',{view:'member'})).find(x=>x.id===first.id);
   assert.deepEqual((await readOriginal()).addable.map(x=>x.id).sort(),[c,f].sort());
   await reject(()=>append(s,[b,c],1350),/仅可追加/);
   assert.equal((await readOriginal()).items.length,1);
   await rpc('parcel.cancel',{id:other.id,revision:1,reason:'改为合邮'});
   assert.deepEqual((await readOriginal()).addable.map(x=>x.id).sort(),[b,c,f].sort());
   console.log('PASS D2.1.1 earlier cards, occupied card blocked, cancellation restores eligibility');
   await user('n');await reject(()=>append(s,[c],1300),/无权/);
   await user('o');await reject(()=>append(s,[c],1300),/车员/);
   await rpc('rules.save',{...rates,revision:1,remote_cents:2500,unit_cents:900});
   await user('m');
   for(const x of [a,d,e])await reject(()=>append(s,[x],1300),/仅可追加/);
   await reject(()=>append(s,[c,c],1350),/重复/);
   await reject(()=>append(s,[],1250),/空选/);
   await reject(()=>append(s,[c],1250),/金额/);
   const key=id(),added=await append(s,[c,f],1350,key);
   assert.deepEqual(await append(s,[c,f],1350,key),added);
   assert.equal(added.bill_id,first.bill_id);assert.equal(added.delta_cents,100);
   await reject(()=>append(s,[f],1300),/刷新/);
   s=await readOriginal();assert.equal(s.items.length,3);assert.equal(s.charges.length,1);
   assert.equal(s.charges[0].cents,1350);assert.equal(s.material,150);
   await reject(()=>append(s,[c],1400),/仅可追加/);
   await user('o');await reject(()=>rpc('parcel.pack',{id:s.id,revision:1,ids:[a]}),/刷新/);
   await reject(()=>paid(first.bill_id,1250),/金额/);
  }else if(mode==='paid'||mode==='cancel'){
   await paid(first.bill_id,1250);await user('m');
   await reject(()=>append(s,[c],1300),/状态/);s=await member();
   const diff=await append(s,[c],1300);
   assert.notEqual(diff.bill_id,first.bill_id);s=await member();
   assert.equal(s.charges[0].status,'PAID');assert.equal(s.charges[0].cents,1250);
   assert.equal(s.charges[1].cents,50);
   const inc=await append(s,[f],1350);assert.equal(inc.bill_id,diff.bill_id);s=await member();
   assert.equal(s.charges.length,2);assert.equal(s.charges[1].cents,100);
   const ref={id:s.id,revision:s.revision,reason:'模拟取消',ids:[a,c,f]};
   await reject(()=>rpc('parcel.cancel',ref),/车主/);await user('o');
   await reject(()=>rpc('parcel.pack',ref),/核款/);
   if(mode==='cancel'){
    await rpc('parcel.cancel',ref);s=await member();assert.equal(s.state,'CANCELLED');
    assert.equal(s.charges[1].status,'CANCELLED');assert.equal((await rpc('stock.list')).length,5);
    const bills=await rpc('bills.list',{view:'member'},'cl_web_c2');
    assert.equal(bills.find(x=>x.id===first.bill_id).private_resolution,'PENDING');
   }else{
    await paid(diff.bill_id,100);await reject(()=>rpc('parcel.pack',{...ref,ids:[a]}),/逐张/);
    await rpc('parcel.pack',ref);s=await member();assert.equal(s.state,'PACKED');
    assert.deepEqual(s.addable,[]);await reject(()=>append(s,[b],1400),/打包/);
   }
  }else{
   if(mode==='flat')await paid(first.bill_id,1250);
   s=await member();const res=await append(s,[f,c],mode==='quote'?null:mode==='free'?0:1250);
   s=await member();assert.equal(s.items.length,3);
   if(mode==='quote'){
    assert.equal(res.bill_id,null);await user('o');await rpc('rules.save',settings);
    const fee=await rpc('parcel.fee',{id:s.id,revision:s.revision,ruleRevision:1});
    assert.equal(fee.total_cents,1350);
   }else{
    assert.equal(s.charges.length,1);assert.equal(res.delta_cents,0);
    assert.equal(s.bill_status,mode==='free'?'NO_PAYMENT':'PAID');
   }
  }
  await db.exec('rollback');console.log('PASS D2.1 append '+mode);
 }
};
