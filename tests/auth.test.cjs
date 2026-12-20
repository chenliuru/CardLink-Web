const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {makeAuth}=require('../backend/auth/core.cjs');
const phone='13800000000',other='13900000000';
function fixture(overrides={}){
 const challenges=new Map(),calls={send:0,verify:0,ticket:0};
 const service=makeAuth({enabled:true,allowlist:[phone,other],secret:'test-only-secret-'.repeat(3),
 guard:async(action,id,hash)=>{
  let row=challenges.get(id);
  if(action==='reserve'){if(challenges.size>=2)return false; challenges.set(id,{hash,ready:false,attempts:0,used:false});return true;}
  if(!row||row.hash!==hash||row.used)return false;
  if(action==='ready'){row.ready=true;return true;}
  if(action==='attempt'){if(!row.ready||row.attempts>=5)return false; row.attempts++;return true;}
  if(action==='consume'){row.used=true;return true;}
  return false;
 },
 vendor:{send:async()=>{calls.send++;return true;},verify:async(p,id,c)=>{calls.verify++;return c==='123456';}},
 ticket:async uid=>{calls.ticket++;return uid;},
 ...overrides});
 return {service,calls,challenges};
}
test('closed by default and no vendor call',async()=>{const {service,calls}=fixture({enabled:false});await assert.rejects(service({action:'send',phone}),{status:503});assert.equal(calls.send,0);});
test('reject unknown phone before sending',async()=>{const {service,calls}=fixture();await assert.rejects(service({action:'send',phone:'13700000000'}),{status:403});assert.equal(calls.send,0);});
test('real flow uses challenge-bound code, single-use ticket and opaque stable ID',async()=>{
 const {service,calls}=fixture();
 const {challenge}=await service({action:'send',phone});
 await assert.rejects(service({action:'verify',phone:other,challenge,code:'123456'}),{status:429});
 await assert.rejects(service({action:'verify',phone,challenge,code:'999999'}),{status:401});
 const first=await service({action:'verify',phone,challenge,code:'123456'});
 assert.match(first.ticket,/^clp_[a-f0-9]{28}$/);
 await assert.rejects(service({action:'verify',phone,challenge,code:'123456'}),{status:429});
 const next=await service({action:'send',phone});
 assert.equal((await service({action:'verify',phone,challenge:next.challenge,code:'123456'})).ticket,first.ticket);
 assert.equal(calls.ticket,2);
 await assert.rejects(service({action:'send',phone}),{status:429});
 assert.equal(calls.send,2);
});
test('wrong codes exhaust attempt limit',async()=>{const {service,calls}=fixture();const {challenge}=await service({action:'send',phone});for(let i=0;i<5;i++)await assert.rejects(service({action:'verify',phone,challenge,code:'000000'}),{status:401});await assert.rejects(service({action:'verify',phone,challenge,code:'123456'}),{status:429});assert.equal(calls.verify,5);assert.equal(calls.ticket,0);});
test('guard failure prevents paid vendor requests',async()=>{const {service,calls}=fixture({guard:async()=>false});await assert.rejects(service({action:'send',phone}),{status:429});assert.equal(calls.send,0);});
test('failed provider response cannot yield valid ticket',async()=>{const {service,calls}=fixture({vendor:{send:async()=>false,verify:async()=>true}});await assert.rejects(service({action:'send',phone}),{status:502});assert.equal(calls.ticket,0);});
test('parallel verification consumes challenge once',async()=>{const {service,calls}=fixture();const {challenge}=await service({action:'send',phone});const results=await Promise.allSettled(Array.from({length:2},()=>service({action:'verify',phone,challenge,code:'123456'})));assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(calls.ticket,1);});
