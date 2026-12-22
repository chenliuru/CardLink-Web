const test=require('node:test'),assert=require('node:assert/strict');
const {createFlow}=require('../frontend/auth-flow.js');
function setup(){let now=0,calls=[],bad=false;const auth={async signInWithOtp(p){calls.push(p);return {data:{verifyOtp:async x=>{calls.push(x);return bad?{error:{message:'invalid'}}:{error:null};}}}}};return {flow:createFlow(auth,()=>now),calls,advance:n=>now+=n,bad:()=>bad=true};}
test('web auth validates email and consent, sends and verifies SDK v3 OTP',async()=>{const {flow,calls}=setup();await assert.rejects(flow.send('bad',true));await assert.rejects(flow.send('a@b.com',false));await flow.send(' A@B.COM ',true);assert.equal(calls[0].email,'a@b.com');await assert.rejects(flow.verify('other@b.com','123456',true));await assert.rejects(flow.verify('a@b.com','123',true));await flow.verify('a@b.com','123456',true);assert.deepEqual(calls[1],{token:'123456'});await assert.rejects(flow.verify('a@b.com','123456',true));});
test('web auth prevents immediate resend and keeps challenge when verification rejected',async()=>{const {flow,advance,bad,calls}=setup();await flow.send('a@b.com',true);await assert.rejects(flow.send('a@b.com',true));assert.equal(flow.remaining(),60);bad();await assert.rejects(flow.verify('a@b.com','123456',true));await assert.rejects(flow.verify('a@b.com','123456',true));assert.equal(calls.length,3);advance(60000);await flow.send('a@b.com',true);assert.equal(calls.length,4);});
const {createSessionManager}=require('../frontend/auth-flow.js');
function sessionFixture(initial){
 let current=initial,cached=new Map(),refreshCalls=0,sessionCalls=0;
 const storage={getItem:k=>cached.get(k)||null,setItem:(k,v)=>cached.set(k,v),removeItem:k=>cached.delete(k)};
 const auth={getSession:async()=>{sessionCalls++;return current;},refreshSession:async()=>{refreshCalls++;return next;}};
 let next={data:{session:{user:{id:'member'},expires_in:7200}},error:null};
 return {manager:createSessionManager(auth,{storage,clock:()=>1000000}),auth,storage,set:v=>current=v,refresh:v=>next=v,counts:()=>({refreshCalls,sessionCalls}),cached};
}
const validSession={data:{session:{user:{id:'member'},expires_in:7200}},error:null};
test('session restoration returns valid saved identity without issuing an OTP or refreshing early',async()=>{
 const f=sessionFixture(validSession);
 assert.equal((await f.manager.restore()).user.id,'member');
 const reopened=createSessionManager(f.auth,{storage:f.storage,clock:()=>1000000});
 assert.equal((await reopened.restore()).user.id,'member');
 assert.equal(f.counts().refreshCalls,0);
 assert.deepEqual([...f.cached.values()],['1']);
});
test('access expiry is automatically renewed without OTP; concurrent resume shares a request',async()=>{
 const f=sessionFixture({data:null,error:{code:'token_expired'}});
 const [a,b]=await Promise.all([f.manager.restore(),f.manager.restore()]);
 assert.equal(a.user.id,'member');assert.equal(b.user.id,'member');
 assert.deepEqual(f.counts(),{refreshCalls:1,sessionCalls:1});
});
test('near-expiry session uses the SDK refresh and remembered null session gets one recovery attempt',async()=>{
 const f=sessionFixture({data:{session:{user:{id:'member'},expires_at:1020}}});
 await f.manager.restore();f.set({data:{session:null},error:null});
 const reopened=createSessionManager(f.auth,{storage:f.storage});
 assert.equal((await reopened.restore()).user.id,'member');
 assert.equal(f.counts().refreshCalls,2);
});
test('revoked or expired refresh token returns login while network failure does not erase prior state',async()=>{
 const f=sessionFixture(validSession);await f.manager.restore();
 f.set({data:null,error:{code:'unreachable'}});await assert.rejects(f.manager.restore(),/暂时无法恢复/);
 assert.deepEqual([...f.cached.values()],['1']);
 f.set({data:null,error:{code:'refresh_token_expired'}});assert.equal(await f.manager.restore(),null);assert.equal(f.cached.size,0);
});
test('logout marker is cleared and anonymous or new sessions do not trigger refresh',async()=>{
 const f=sessionFixture(validSession);await f.manager.restore();f.manager.forget();f.set({data:{session:null},error:null});
 assert.equal(await f.manager.restore(),null);assert.equal(f.counts().refreshCalls,0);
 f.set({data:{session:{user:{id:'anon',is_anonymous:true},expires_in:60}},error:null});
 assert.equal(await f.manager.restore(),null);assert.equal(f.counts().refreshCalls,0);
});
