'use strict';
const { createHash } = require('node:crypto');
const copy = x => JSON.parse(JSON.stringify(x));
const ensure = (ok, code) => { if (!ok) { const e = new Error(code); e.code = code; throw e; } };
const OPEN = 'OPEN', FORMED = 'FORMED', LOCKED = 'LOCKED', CANCELLED = 'CANCELLED', PARTIAL = 'PARTIAL_CANCELLED';
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const int = (n,min=0) => Number.isSafeInteger(n) && n>=min;
function allocatePrices(total, members, rates) {
  ensure(int(total,1) && members.length && members.length === rates.length && new Set(members).size===members.length, 'INVALID_PRICE');
  const weights = rates.map(x => {
    const s=String(x); ensure(/^\d+(\.\d{1,4})?$/.test(s),'INVALID_RATE');
    const [a,b='']=s.split('.'); return BigInt(a)*10000n+BigInt(b.padEnd(4,'0'));
  });
  const denominator=BigInt(members.length)*10000n;
  ensure(weights.reduce((a,b)=>a+b,0n)===denominator,'RATE_SUM');
  const numerators=weights.map(w=>BigInt(total)*w);
  const parts=numerators.map(v=>Number(v/denominator));
  const rank=members.map((_,i)=>i).sort((i,j)=>{
    const a=numerators[i]%denominator,b=numerators[j]%denominator;
    return a===b?i-j:a>b?-1:1;
  });
  let remain=total-parts.reduce((a,b)=>a+b,0);
  for(let i=0;i<remain;i++) parts[rank[i]]++;
  return members.map((id,i)=>({id,priceCents:parts[i]}));
}
function createCar({id, ownerId, members, setCount, closeAt, squeeze=true, retreat='NO_RETREAT'}) {
  ensure(id&&ownerId&&Array.isArray(members)&&members.length&&new Set(members.map(m=>m.id)).size===members.length&&members.every(m=>m.id&&int(m.priceCents)),'INVALID_CAR');
  ensure(int(setCount,1)&&setCount<=100&&int(closeAt,1),'INVALID_CAR');
  ensure(['NO_RETREAT','BEFORE_FORMED'].includes(retreat),'INVALID_RETREAT');
  return {id,ownerId,members:copy(members),revision:0,closeAt,squeeze,retreat,closed:false,
    sets:Array.from({length:setCount},(_,i)=>({id:`${id}:set:${i+1}`,number:i+1,state:OPEN,groups:[],formedAt:null,lockedAt:null})),history:[]};
}
function splitGroups(members, quantities) {
  ensure(quantities && typeof quantities==='object'&&!Array.isArray(quantities),'INVALID_QUANTITY');
  const ids=members.map(m=>m.id);
  ensure(Object.keys(quantities).every(id=>ids.includes(id)),'UNKNOWN_MEMBER');
  const counts=ids.map(id=>quantities[id]??0);
  ensure(counts.every(q=>int(q)&&q<=100),'INVALID_QUANTITY');
  const max=Math.max(...counts);
  ensure(max>0,'EMPTY_CLAIM');
  return Array.from({length:max},(_,i)=>ids.filter((_,j)=>counts[j]>i));
}
function occupied(s){return new Map(s.groups.flatMap(g=>g.memberIds.map(m=>[m,g])));}
function fits(s,members){const map=occupied(s);return s.state===OPEN&&members.every(m=>!map.has(m));}
function updateFormed(s,car,now){
  if(s.state===OPEN&&occupied(s).size===car.members.length){s.state=FORMED;s.formedAt=now;}
}
function normalizeIds(car, ids){const set=new Set(ids);return car.members.map(m=>m.id).filter(id=>set.has(id));}
function planClaim(car, {userId, quantities, requestId, now}) {
  ensure(userId&&requestId&&int(now),'INVALID_REQUEST');
  ensure(!car.closed&&now<car.closeAt,'CAR_CLOSED');
  const state=copy(car), results=[], events=[];
  const groups=splitGroups(state.members,quantities);
  const sorted=state.sets.slice().sort((a,b)=>a.number-b.number);
  for(let i=0;i<groups.length;i++){
    const memberIds=groups[i];
    let target=sorted.find(s=>fits(s,memberIds)&&s.groups.some(g=>g.userId===userId));
    let kind='APPEND', victim=null, movedTo=null;
    if(!target){target=sorted.find(s=>fits(s,memberIds));kind='VACANT';}
    if(!target&&state.squeeze){
      for(const s of sorted){
        if(s.state!==OPEN)continue;
        const map=occupied(s), collisions=[...new Map(memberIds.map(m=>map.get(m)).filter(Boolean).map(g=>[g.id,g])).values()];
        if(collisions.length!==1||collisions[0].userId===userId)continue;
        const g=collisions[0];
        if(g.memberIds.every(m=>memberIds.includes(m))&&memberIds.some(m=>!map.has(m))){target=s;victim=g;kind='SQUEEZE';break;}
      }
    }
    if(!target){results.push({memberIds,kind:'REJECTED'});continue;}
    if(victim)target.groups=target.groups.filter(g=>g.id!==victim.id);
    const own=target.groups.find(g=>g.userId===userId);
    if(own)own.memberIds=normalizeIds(state,[...own.memberIds,...memberIds]);
    else target.groups.push({id:`${requestId}:${i}`,userId,memberIds,createdAt:now});
    updateFormed(target,state,now);
    if(victim){
      const destination=sorted.find(s=>s.id!==target.id&&fits(s,victim.memberIds));
      if(destination){
        const existing=destination.groups.find(g=>g.userId===victim.userId);
        if(existing){existing.memberIds=normalizeIds(state,[...existing.memberIds,...victim.memberIds]);existing.createdAt=Math.min(existing.createdAt,victim.createdAt);}
        else destination.groups.push(victim);
        updateFormed(destination,state,now);
        movedTo=destination.id;
      }
      events.push({type:movedTo?'SQUEEZED_MOVED':'SQUEEZED_CANCELLED',groupId:victim.id,userId:victim.userId,setId:target.id,memberIds:victim.memberIds,movedTo});
    }
    results.push({memberIds,kind,setId:target.id,victim:victim?{groupId:victim.id,userId:victim.userId,memberIds:victim.memberIds,movedTo}:null});
  }
  const price=new Map(state.members.map(m=>[m.id,m.priceCents]));
  const accepted=results.filter(r=>r.kind!=='REJECTED');
  const priceCents=accepted.flatMap(r=>r.memberIds).reduce((sum,id)=>sum+price.get(id),0);
  const preview={revision:car.revision,results,priceCents,acceptedCount:accepted.flatMap(r=>r.memberIds).length};
  return {preview:{...preview,digest:hash({carId:car.id,userId,requestId,preview})},state,events};
}
function commitClaim(car, request, {revision,digest}){
  ensure(revision===car.revision,'STALE_PREVIEW');
  ensure(!car.history.some(e=>e.requestId===request.requestId),'DUPLICATE_REQUEST');
  const p=planClaim(car,request);
  ensure(p.preview.digest===digest,'STALE_PREVIEW');
  ensure(p.preview.acceptedCount>0,'NO_VALID_GROUP');
  p.state.revision++;
  p.state.history.push({type:'CLAIM',requestId:request.requestId,userId:request.userId,at:request.now,results:p.preview.results},...p.events);
  return {state:p.state,preview:p.preview,events:p.events};
}
function lockSets(car, {ownerId,setIds,now}) {
  ensure(ownerId===car.ownerId,'FORBIDDEN');
  ensure(int(now)&&Array.isArray(setIds)&&setIds.length&&new Set(setIds).size===setIds.length,'INVALID_LOCK');
  const state=copy(car), selected=setIds.map(id=>state.sets.find(s=>s.id===id));
  ensure(selected.every(s=>s&&s.state===FORMED),'NOT_FORMED');
  const prices=new Map(state.members.map(m=>[m.id,m.priceCents])), bills=[];
  for(const s of selected){
    s.state=LOCKED;s.lockedAt=now;
    for(const g of s.groups) bills.push({id:`lock:${s.id}:${g.id}`,carId:state.id,setId:s.id,groupId:g.id,userId:g.userId,amountCents:g.memberIds.reduce((n,m)=>n+prices.get(m),0),memberIds:[...g.memberIds],state:'DUE'});
    state.history.push({type:'LOCK',setId:s.id,userId:ownerId,at:now});
  }
  state.revision++;
  return {state,bills};
}
function cancelOrder(car,{actorId,setId,groupId,now,reason,hasShipped}){
  ensure(int(now)&&typeof reason==='string'&&reason.trim(),'CANCEL_REASON_REQUIRED');
  // Service must explicitly supply shipment check from authoritative card records inside transaction.
  ensure(hasShipped===false,'SHIPPING_CHECK_FAILED');
  const state=copy(car),s=state.sets.find(x=>x.id===setId),g=s?.groups.find(x=>x.id===groupId);
  ensure(s&&g&&s.state!==CANCELLED,'ORDER_NOT_FOUND');
  const isOwner=actorId===state.ownerId;
  ensure(isOwner||(actorId===g.userId&&state.retreat==='BEFORE_FORMED'&&s.state===OPEN),'FORBIDDEN');
  if(s.state===FORMED||s.state===LOCKED||s.state===PARTIAL) s.state=PARTIAL;
  s.groups=s.groups.filter(x=>x.id!==groupId);
  state.history.push({type:'ORDER_CANCELLED',at:now,actorId,setId,group:copy(g),priorState:car.sets.find(x=>x.id===setId).state,reason:reason.trim()});
  state.revision++;
  return state;
}
function closeCar(car,{now}){
  ensure(int(now)&&now>=car.closeAt,'TOO_EARLY');
  if(car.closed)return car;
  const state=copy(car);state.closed=true;
  for(const s of state.sets)if(s.state===OPEN){
    s.state=CANCELLED;state.history.push({type:'CUTOFF_CANCELLED',setId:s.id,groups:copy(s.groups),at:now});s.groups=[];
  }
  state.revision++;return state;
}
module.exports={allocatePrices,createCar,splitGroups,planClaim,commitClaim,lockSets,cancelOrder,closeCar,OPEN,FORMED,LOCKED,CANCELLED,PARTIAL};
