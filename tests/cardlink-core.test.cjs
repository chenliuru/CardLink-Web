'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const api=require('../shared/cardlink-core');
const ids=['1','2','3','4','5','6'];
const members=api.allocatePrices(18000,ids,[1.2,1,1,1.2,.8,.8]);
let seq=0;
function car(n=3, opts={}){return api.createCar({id:'demo',ownerId:'owner',members,setCount:n,closeAt:10000,...opts});}
function request(userId,group,now=100){const quantities={};for(const id of group)quantities[id]=(quantities[id]||0)+1;return {userId,quantities,requestId:'r'+(++seq),now};}
function claim(state,userId,group,now){const req=request(userId,group,now);const p=api.planClaim(state,req);return api.commitClaim(state,req,p.preview).state;}
function seed(){let s=car();for(let i=0;i<6;i++)s=claim(s,'person'+i,[ids[i]],i+1);for(const [u,m] of [['小七','3'],['小熊','6'],['小林','1'],['芋圆','4']])s=claim(s,u,[m]);return s;}
test('prices use cents; rounding sum strict; reject imbalance',()=>{
 assert.deepEqual(members.map(m=>m.priceCents),[3600,3000,3000,3600,2400,2400]);
 assert.deepEqual(api.allocatePrices(10000,['a','b','c'],[1,1,1]).map(m=>m.priceCents),[3334,3333,3333]);
 assert.throws(()=>api.allocatePrices(18000,ids,[1,1,1,1,1,0.9]),{code:'RATE_SUM'});
});
test('split repeated selection 11255 -> 125 / 15; reject zero',()=>{
 assert.deepEqual(api.splitGroups(members,{'1':2,'2':1,'5':2}),[['1','2','5'],['1','5']]);
 assert.throws(()=>api.splitGroups(members,{}),{code:'EMPTY_CLAIM'});
});
test('initial history: prior vacant seat wins; 1235 takes third set',()=>{
 const s=seed();assert.equal(s.sets[0].state,api.FORMED);assert.equal(s.sets[1].groups.find(g=>g.userId==='小林').memberIds[0],'1');
 assert.equal(s.sets[2].groups.length,0);
 const req=request('me','1235'),p=api.planClaim(s,req);
 assert.equal(p.preview.results[0].setId,s.sets[2].id);assert.equal(p.preview.results[0].kind,'VACANT');
 assert.equal(s.sets[2].groups.length,0); // preview has no side effects
});
test('123456/156 keeps single-victim rule; second group rejected',()=>{
 const s=seed(),req=request('me','123456156'),p=api.planClaim(s,req);
 assert.deepEqual(p.preview.results.map(r=>r.kind),['VACANT','REJECTED']);
 assert.equal(p.preview.priceCents,18000);assert.equal(p.preview.acceptedCount,6);
 const r=api.commitClaim(s,req,p.preview);
 assert.equal(r.state.sets[2].state,api.FORMED);
 assert.throws(()=>api.commitClaim(r.state,req,p.preview),{code:'STALE_PREVIEW'});
});
test('123456/125 fills third and squeezes second, 3 sets formed, batch lock creates unique bills',()=>{
 const s=seed(),base=api.lockSets(s,{ownerId:'owner',setIds:[s.sets[0].id],now:200});
 assert.equal(base.bills.reduce((a,b)=>a+b.amountCents,0),18000);
 const req=request('me','123456125',201),p=api.planClaim(base.state,req);
 assert.deepEqual(p.preview.results.map(r=>r.kind),['VACANT','SQUEEZE']);
 assert.equal(p.preview.results[1].victim.userId,'小林');assert.equal(p.preview.results[1].victim.movedTo,null);
 const state=api.commitClaim(base.state,req,p.preview).state;
 assert.deepEqual(state.sets.map(s=>s.state),[api.LOCKED,api.FORMED,api.FORMED]);
 const r=api.lockSets(state,{ownerId:'owner',setIds:state.sets.slice(1).map(s=>s.id),now:300});
 assert.equal(r.bills.reduce((a,b)=>a+b.amountCents,0),36000);
 assert.equal(new Set(r.bills.map(b=>b.id)).size,r.bills.length);
 assert.throws(()=>api.lockSets(r.state,{ownerId:'owner',setIds:[r.state.sets[1].id],now:400}),{code:'NOT_FORMED'});
 assert.throws(()=>api.lockSets(state,{ownerId:'intruder',setIds:[state.sets[1].id],now:400}),{code:'FORBIDDEN'});
});
test('entire victim group required, extra seat must be empty, no squeeze in formed set',()=>{
 let s=car(1);s=claim(s,'A','15');s=claim(s,'B','2');
 for(const group of ['15','125','1235','13'])assert.equal(api.planClaim(s,request('me',group)).preview.acceptedCount,0);
 assert.equal(api.planClaim(s,request('me','135')).preview.results[0].kind,'SQUEEZE');
 s=claim(s,'C','346');assert.equal(s.sets[0].state,api.FORMED);
 assert.equal(api.planClaim(s,request('me','123456')).preview.acceptedCount,0);
});
test('same actor append has priority; displaced group moves whole when possible',()=>{
 let s=car(2);s=claim(s,'A','1');s=claim(s,'B','2');s=claim(s,'C','2');
 let req=request('A','5');assert.equal(api.planClaim(s,req).preview.results[0].kind,'APPEND');
 s=api.commitClaim(s,req,api.planClaim(s,req).preview).state;
 assert.deepEqual(s.sets[0].groups.find(g=>g.userId==='A').memberIds,['1','5']);
 // A occupies 1 on set1, while set2 has a competing 6. Cancel X's 6 on set1.
 let w=car(2);w=claim(w,'A','1');w=claim(w,'X','6');w=claim(w,'Y','6');
 const x=w.sets[0].groups.find(g=>g.userId==='X');
 w=api.cancelOrder(w,{actorId:'owner',setId:w.sets[0].id,groupId:x.id,now:300,reason:'test',hasShipped:false});
 const moveReq=request('me','16',301),p=api.planClaim(w,moveReq),mov=p.preview.results[0];
 assert.equal(mov.kind,'SQUEEZE');assert.equal(mov.victim.userId,'A');assert.equal(mov.victim.movedTo,w.sets[1].id);
 const next=api.commitClaim(w,moveReq,p.preview).state;
 assert.deepEqual(next.sets[1].groups.find(g=>g.userId==='A').memberIds,['1']);
});
test('cancellation preserves group history, protects closed sets, denies shipped and unauthorized removal',()=>{
 let s=car(1);s=claim(s,'A','1');
 const group=s.sets[0].groups[0],opts={setId:s.sets[0].id,groupId:group.id,now:200,reason:'协商',hasShipped:false};
 assert.throws(()=>api.cancelOrder(s,{...opts,actorId:'A'}),{code:'FORBIDDEN'});
 assert.throws(()=>api.cancelOrder(s,{...opts,actorId:'owner',hasShipped:true}),{code:'SHIPPING_CHECK_FAILED'});
 s=claim(s,'B','23456');
 const r=api.cancelOrder(s,{...opts,actorId:'owner'});
 assert.equal(r.sets[0].state,api.PARTIAL);assert.deepEqual(r.history.at(-1).group,group);
 assert.equal(api.planClaim(r,request('me','1')).preview.acceptedCount,0);
 let self=car(1,{retreat:'BEFORE_FORMED'});self=claim(self,'A','1');self=api.cancelOrder(self,{...opts,actorId:'A',groupId:self.sets[0].groups[0].id});
 assert.equal(self.sets[0].groups.length,0);assert.equal(self.sets[0].state,api.OPEN);
});
test('cutoff cancels unformed only, cannot reopen, stale preview rejected',()=>{
 const s=seed(),req=request('me','25'),p=api.planClaim(s,req);
 const closed=api.closeCar(s,{now:10000});
 assert.deepEqual(closed.sets.map(s=>s.state),[api.FORMED,api.CANCELLED,api.CANCELLED]);
 assert.throws(()=>api.commitClaim(closed,req,p.preview),{code:'STALE_PREVIEW'});
 assert.throws(()=>api.planClaim(closed,request('me','1',10001)),{code:'CAR_CLOSED'});
 assert.deepEqual(api.closeCar(closed,{now:10001}),closed);
});
