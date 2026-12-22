'use strict';
const assert=require('node:assert/strict');
module.exports=async({user,rpc,db,id,rates,recipient,a,b,c,d,e})=>{
 const image='data:image/jpeg;base64,'+Buffer.from('ffd8ffe000104a46494600ffd9','hex').toString('base64');
 const member=async()=>{await user('m');return (await rpc('parcel.list',{view:'member'}))[0]};
 const stock=()=>rpc('stock.list');
 const catalog=[{name:'卡套',unit_cents:50},{name:'纸板',unit_cents:80},{name:'贴纸',unit_cents:0}];
 const set=rule=>rpc('rules.save',{...rates,catalog,...rule});
 const create={...recipient,ids:[a,b],stockIds:[a,b,c],quantities:[1,0,2],expectedCents:1250,payCents:1250,ruleRevision:1,image,commandId:id()};
 const adjust=(s,ids,quantities,expectedCents,payCents=0)=>({id:s.id,revision:s.revision,charges:s.charges,ids,quantities,expectedCents,payCents,image});
 await user('m');
 await assert.rejects(rpc('parcel.create',{...create,ruleRevision:0}),/联系车主/);
 await assert.rejects(set({}),/车主/);
 await assert.rejects(db.query("select public.cl_web_d23_cost('[]','[]')"),/permission/);
 await user('o');
 for(const bad of [[...catalog,{name:' 卡套 ',unit_cents:50}],[{name:' ',unit_cents:0}],[{name:'板',unit_cents:-1}],[{name:'卡',unit_cents:1.2}],Array(31).fill(catalog[0])]){
  await assert.rejects(set({catalog:bad}),/包材/);
 }
 await set({});
 const rule=(await rpc('rules.get')).rule;
 assert.deepEqual(rule.catalog,catalog);assert.equal(rule.per_card,false);assert.equal(rule.unit_cents,0);
 await user('m');
 for(const quantities of [undefined,[1],[0,1,2,3],[-1,0,0],[1.5,0,0],['1',0,0],[1000,0,0]])await assert.rejects(rpc('parcel.create',{...create,quantities}),/包材/);
 for(const bad of [{image:null},{image:'invalid'},{payCents:0},{payCents:undefined},{expectedCents:1200},{quantities:[2,0,2]}]){
  await assert.rejects(rpc('parcel.create',{...create,...bad}),/凭证|金额/);
  assert.equal((await stock()).length,4);assert.equal(await member(),undefined);
 }
 const result=await rpc('parcel.create',create);
 assert.deepEqual(await rpc('parcel.create',create),result);
 let s=await member();assert.equal(s.material,50);assert.equal(s.bill_status,'PENDING_REVIEW');assert.equal(s.charges.length,1);
 await user('o');
 await set({revision:1,catalog:[{name:'改价',unit_cents:900}],remote_cents:2000});
 await assert.rejects(rpc('parcel.pack',{id:s.id,revision:s.revision,ids:[a,b]}),/核款/);
 const add={...adjust(s,[c],[1,1,2],1330,80),commandId:id()};
 await assert.rejects(rpc('parcel.append',add),/申请车员/);
 await user('m');
 for(const bad of [{ids:[e]},{ids:[d]},{quantities:[0,1,2]},{image:'invalid'},{payCents:60},{charges:[]}]){
  await assert.rejects(rpc('parcel.append',{...add,...bad}),/追加|包材|凭证|金额|状态/);
  assert.deepEqual(await member(),s);
 }
 const plus=await rpc('parcel.append',add);assert.equal(plus.pay_cents,80);assert.deepEqual(await rpc('parcel.append',add),plus);
 s=await member();assert.deepEqual(s.catalog,catalog);assert.deepEqual(s.quantities,[1,1,2]);
 assert.equal(s.postage,1200);assert.deepEqual(s.charges.map(x=>x.cents),[1250,80]);
 assert(s.charges.every(x=>x.status==='PENDING_REVIEW'));
 const bills=await rpc('bills.list',{view:'member'},'cl_web_c2');
 assert.equal(bills.length,2);assert(bills.every(x=>x.proofs.length===1&&x.proofs[0].submitted_cents===x.active_cents));
 await assert.rejects(rpc('parcel.remove',adjust(s,[c],[2,0,2],1300)),/增减方向/);
 await rpc('parcel.remove',adjust(s,[c],[1,0,2],1250));
 s=await member();assert.equal(s.charges[1].credit,80);assert((await stock()).some(x=>x.id===c));
 await assert.rejects(rpc('parcel.append',{...adjust(s,[c],[3,0,2],1350,20),image:null}),/凭证/);
 assert.deepEqual(await member(),s);
 const delta=await rpc('parcel.append',adjust(s,[c],[3,0,2],1350,20));
 assert.equal(delta.offset_cents,80);assert.equal(delta.pay_cents,20);
 s=await member();assert.deepEqual(s.charges.map(x=>x.cents).sort((a,b)=>a-b),[20,80,1250]);
 console.log('PASS D2.3 database: catalog validation, access, frozen prices, proof rollback, retries, partial credit and incremental payment');
 await user('p');await set({catalog:[],remote_cents:0});await user('m');
 const free=await rpc('parcel.create',{...create,commandId:id(),ids:[d],stockIds:[d],expectedCents:0,payCents:0,image:null,quantities:[]});
 assert.equal(free.total_cents,0);await user('p');await rpc('parcel.pack',{id:free.id,revision:1,ids:[d]});
 console.log('PASS D2.3 free order, empty material list and packing without proof');
};
