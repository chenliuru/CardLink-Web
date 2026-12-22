'use strict';
const assert=require('node:assert/strict');
module.exports=async({user,rpc,db,id,rates,recipient,a,b,c,d,e})=>{
 const member=async()=>{await user('m');return (await rpc('parcel.list',{view:'member'}))[0]};
 const bills=async()=>{await user('m');return rpc('bills.list',{view:'member'},'cl_web_c2')};
 const stock=async()=>{await user('m');return rpc('stock.list')};
 const change=(s,ids,expectedCents,action='remove',commandId=id())=>rpc('parcel.'+action,{id:s.id,revision:s.revision,charges:s.charges,ids,expectedCents,commandId});
 const pay=async(billId,expectedCents)=>{await user('o');await rpc('bills.manualPaid',{billId,expectedCents,note:'模拟核款'},'cl_web_c1')};
 const image='data:image/jpeg;base64,'+Buffer.from('ffd8ffe000104a46494600ffd9','hex').toString('base64');
 const submit=async(billId,expectedCents)=>{await user('m');return (await rpc('proof.submit',{billId,expectedCents,image},'cl_web_c2')).proof_id};
 const review=async(billId,proofId,expectedCents,decision)=>{await user('o');return rpc('proof.review',{billId,expectedCents,proofId,note:'模拟处理',decision},'cl_web_c2')};
 const pack=async(s,ids)=>{await user('o');return rpc('parcel.pack',{id:s.id,revision:s.revision,ids})};
 async function reject(fn,pattern){
  await db.exec('savepoint t');
  try{await assert.rejects(fn(),pattern)}finally{await db.exec('rollback to t;release t')}
 }
 for(const mode of ['unpaid','flat','free','quote','paid','resolved','review','reject','extra','zero-proof','mixed','cancel']){
  await db.exec('begin');await user('o');
  const settings={...rates,per_card:mode!=='flat',unit_cents:mode==='free'?0:50,remote_cents:mode==='free'?0:1200};
  if(mode!=='quote')await rpc('rules.save',settings);
  const before=await stock(),split=['extra','zero-proof','mixed'].includes(mode),ids=split?[a,b]:[a,b,c];
  const price=mode==='quote'?null:mode==='free'?0:mode==='flat'?1250:split?1300:1350;
  const {bill_id:bid}=await rpc('parcel.create',{...recipient,ids,stockIds:[a,b,c],ruleRevision:mode==='quote'?0:1,expectedCents:price});
  let s=await member();assert(s.can_edit_cards);
  if(mode==='unpaid'){
   await user('n');await reject(()=>change(s,[a],1300),/无权/);
   await user('o');await reject(()=>change(s,[a],1300),/车员/);
   await rpc('rules.save',{...rates,revision:1,remote_cents:6100,unit_cents:900});
   await user('m');
   for(const x of [d,e])await reject(()=>change(s,[b,x],1250),/本单/);
   await reject(()=>change(s,[],1350),/空选/);
   await reject(()=>change(s,[a,a],1250),/重复/);
   await reject(()=>change(s,[a,b,c],1200),/至少保留/);
   await reject(()=>change(s,[b],1200),/金额/);
   assert.equal((await member()).items.length,3);
   const key=id(),result=await change(s,[a,b],1250,'remove',key);
   assert.deepEqual(await change(s,[a,b],1250,'remove',key),result);assert.equal(result.delta_cents,-100);
   await reject(()=>change(s,[b],1250),/刷新/);
   await reject(()=>pack(s,[a,b,c]),/刷新/);
   s=await member();assert.deepEqual(s.items.map(x=>x.id),[c]);
   assert.equal(s.charges[0].cents,1250);
   const restored=await stock();
   for(const i of [a,b])assert.deepEqual(restored.find(x=>x.id===i),before.find(x=>x.id===i));
   await reject(()=>change(s,[a],1200),/本单/);
   await change(s,[a,b],1350,'append');s=await member();
   assert.equal(s.charges.length,1);assert.equal(s.charges[0].cents,1350);
   await change(s,[a],1300);s=await member();await pay(bid,1300);
   await reject(()=>pack(s,[a,b,c]),/逐张/);
   await pack(s,[b,c]);s=await member();assert(!s.can_edit_cards);
   await reject(()=>change(s,[b],1250),/打包/);
   await user('o');await rpc('parcel.ship',{id:s.id,revision:s.revision,carrier:'模拟',tracking:'DEMO123'});
   s=await member();assert.equal(s.state,'SHIPPED');assert.equal(s.items.length,2);
   assert((await stock()).some(x=>x.id===a));await reject(()=>change(s,[b],1250),/结束/);
  }else if(mode==='quote'){
   await change(s,[a,b],null);s=await member();assert.equal(s.bill_id,null);
   await user('o');await rpc('rules.save',settings);
   assert.equal((await rpc('parcel.fee',{id:s.id,revision:s.revision,ruleRevision:1})).total_cents,1250);
  }else if(mode==='flat'||mode==='free'){
   if(mode==='flat')await pay(bid,price);
   s=await member();await change(s,[b,c],price);s=await member();
   assert.equal(s.charges[0].cents,price);assert(!s.charges[0].credit);assert.equal(s.charges.length,1);
   await pack(s,[a]);s=await member();await user('o');
   await rpc('parcel.edit',{...recipient,id:s.id,revision:s.revision});s=await member();
   assert(!s.can_edit_cards);await reject(()=>change(s,[a],price),/打包/);
  }else if(split){
   await pay(bid,1300);s=await member();const extra=(await change(s,[c],1350,'append')).bill_id;
   const proof=mode==='zero-proof'?await submit(extra,50):null;
   s=await member();await change(s,mode==='mixed'?[a,c]:[c],mode==='mixed'?1250:1300);s=await member();
   assert.equal(s.charges[1].cents,0);
   if(proof){
    assert.equal(s.charges[1].credit,50);await reject(()=>pack(s,[a,b]),/核款/);
    await review(extra,proof,0,'REJECTED');s=await member();assert(!s.charges[1].credit);
   }
   assert.equal(s.charges[1].status,'NO_PAYMENT');
   if(mode==='mixed'){
    assert.equal(s.charges[0].credit,50);await change(s,[a,c],1350,'append');s=await member();
    assert.equal(s.charges[0].cents,1300);assert(!s.charges[0].credit);
    assert.equal(s.charges[1].cents,50);assert.equal(s.charges[1].status,'UNPAID');assert.equal(s.charges.length,2);
   }else await pack(s,[a,b]);
  }else if(['review','reject'].includes(mode)){
   const proofId=await submit(bid,1350);await reject(()=>change(s,[a],1300),/状态/);
   s=await member();await change(s,[a],1300);s=await member();assert.equal(s.charges[0].credit,50);
   assert.equal((await bills())[0].proofs[0].submitted_cents,1350);
   await review(bid,proofId,1300,mode==='review'?'APPROVED':'REJECTED');
   const t=(await bills())[0];assert.equal(t.active_cents,1300);
   if(mode==='review'){assert.equal(t.confirmed_cents,1350);assert.equal(t.private_resolution,'PENDING');}
   else {assert.equal(t.status,'REJECTED');assert.equal(t.private_resolution,'NONE');assert(!(await member()).charges[0].credit);await submit(bid,1300);}
  }else if(mode==='cancel'){
   await change(s,[b],1300);s=await member();await rpc('parcel.cancel',{id:s.id,revision:s.revision,reason:'取消测试'});
   s=await member();assert.equal(s.items.length,2);assert.equal((await stock()).length,4);assert(!s.can_edit_cards);
   await reject(()=>change(s,[a],1250),/结束/);
  }else{
   await pay(bid,1350);s=await member();await change(s,[b,c],1250);s=await member();
   assert.equal(s.charges[0].credit,100);assert.equal((await bills())[0].confirmed_cents,1350);
   if(mode==='resolved'){
    const ref={billId:bid,expectedCents:1250};
    await reject(()=>rpc('adjustment.get',ref),/无权/);
    await user('o');const snapshot=await rpc('adjustment.get',ref);assert.equal(snapshot.credit,100);
    await reject(()=>rpc('adjustment.resolve',{...ref,snapshot:{...snapshot,credit:50},note:'旧金额'}),/差额已变化/);
    await reject(()=>rpc('adjustment.resolve',{...ref,snapshot,expectedCents:1300,note:'旧金额'}),/状态已变化/);
    await rpc('adjustment.resolve',{...ref,snapshot,note:'模拟处理'});
    await user('m');await reject(()=>change(s,[b],1300,'append'),/状态/);s=await member();
    assert(!s.charges[0].credit);await change(s,[b],1300,'append');s=await member();assert.equal(s.charges[1].cents,50);
   }else{
    await change(s,[b],1300,'append');s=await member();assert.equal(s.charges[0].credit,50);
    await change(s,[c],1350,'append');s=await member();assert.equal(s.charges.length,1);
    assert(!s.charges[0].credit);assert.equal((await bills())[0].private_resolution,'NONE');
   }
  }
  await db.exec('rollback');console.log('PASS D2.2 remove '+mode);
 }
};
