const test=require('node:test'),assert=require('node:assert/strict');
const {createFlow}=require('../frontend/auth-flow.js');
function setup(){let now=0,calls=[],bad=false;const auth={async signInWithOtp(p){calls.push(p);return {data:{verifyOtp:async x=>{calls.push(x);return bad?{error:{message:'invalid'}}:{error:null};}}}}};return {flow:createFlow(auth,()=>now),calls,advance:n=>now+=n,bad:()=>bad=true};}
test('web auth validates email and consent, sends and verifies SDK v3 OTP',async()=>{const {flow,calls}=setup();await assert.rejects(flow.send('bad',true));await assert.rejects(flow.send('a@b.com',false));await flow.send(' A@B.COM ',true);assert.equal(calls[0].email,'a@b.com');await assert.rejects(flow.verify('other@b.com','123456',true));await assert.rejects(flow.verify('a@b.com','123',true));await flow.verify('a@b.com','123456',true);assert.deepEqual(calls[1],{token:'123456'});await assert.rejects(flow.verify('a@b.com','123456',true));});
test('web auth prevents immediate resend and keeps challenge when verification rejected',async()=>{const {flow,advance,bad,calls}=setup();await flow.send('a@b.com',true);await assert.rejects(flow.send('a@b.com',true));assert.equal(flow.remaining(),60);bad();await assert.rejects(flow.verify('a@b.com','123456',true));await assert.rejects(flow.verify('a@b.com','123456',true));assert.equal(calls.length,3);advance(60000);await flow.send('a@b.com',true);assert.equal(calls.length,4);});
test('E1.10.4 failed send prevents immediate retry, persists cooldown across reload and preserves normal SDK verification',async()=>{
 let now=100000,calls=0,codeCalls=0;const cache=new Map();
 const storage={getItem:k=>cache.get(k)??null,setItem:(k,v)=>cache.set(k,v)};
 const auth={async signInWithOtp(){calls++;return calls===1?{error:{response:{status:429,data:{error:'rate_limit_exceeded',message:'private a@b.com token-123456'}}}}:{data:{verifyOtp:async()=>{codeCalls++;return {error:null}}}};}};
 const create=()=>createFlow(auth,()=>now,{storage});
 const flow=create();
 await assert.rejects(flow.send('a@b.com',false),/同意/);assert.equal(flow.remaining(),0);
 await assert.rejects(flow.send('a@b.com',true),e=>/频率限制.*rate_limit_exceeded.*HTTP 429/.test(e.message)&&!/a@b.com|123456|private/.test(e.message));
 assert.equal(flow.remaining(),60);assert.deepEqual([...cache.values()],['160000']);
 await assert.rejects(flow.verify('a@b.com','123456',true),/先为当前邮箱/);
 const reopened=create();await assert.rejects(reopened.send('c@b.com',true),/稍后/);assert.equal(calls,1);
 now+=60000;await reopened.send('a@b.com',true);await reopened.verify('a@b.com','123456',true);
 assert.equal(calls,2);assert.equal(codeCalls,1);
});
test('E1.10.4 safe diagnostic categories never reproduce arbitrary error detail',async()=>{
 const cases=[
  [{error:{data:{code:4028,message:'opaque credential'}}},/人机验证.*4028/],
  [{error:{data:{error_description:'captcha_required'}}},/人机验证.*captcha_required/],
  [{error:{status:403,message:'private a@b.com'}},/拒绝.*HTTP 403/],
  [{error:{code:'invalid_email'}},/未接受该邮箱.*invalid_email/],
  [{error:{code:'email_send_failed'}},/邮件服务报告发送失败.*email_send_failed/],
  [{error:{code:'secret-value-abcdef',message:'private a@b.com token-123456'}},/OTP-SERVICE/],
  [{data:{}},/OTP-RECEIPT/],
  [undefined,/OTP-RECEIPT/]
 ];
 for(const [response,expected] of cases){
  const flow=createFlow({signInWithOtp:async()=>response},()=>0);
  await assert.rejects(flow.send('a@b.com',true),e=>expected.test(e.message)&&!/private|a@b.com|secret-value|123456|opaque credential/.test(e.message));
  assert.equal(flow.remaining(),60);
 }
 const net=createFlow({signInWithOtp:async()=>{throw TypeError('Failed to fetch private a@b.com')}},()=>0);
 await assert.rejects(net.send('a@b.com',true),e=>/无法连接/.test(e.message)&&!/private|a@b.com/.test(e.message));
 assert.equal(net.remaining(),60);
});
test('E1.10.4 in-flight send is exclusive, cooldown starts again after completion',async()=>{
 let resolve,now=0,calls=0;const flow=createFlow({signInWithOtp(){calls++;return new Promise(r=>resolve=r)}},()=>now);
 const pending=flow.send('a@b.com',true);
 assert.equal(flow.remaining(),60);await assert.rejects(flow.send('a@b.com',true),/正在进行/);
 now=120000;resolve({error:{code:'rate_limit_exceeded'}});await assert.rejects(pending,/频率限制/);
 assert.equal(flow.remaining(),60);assert.equal(calls,1);
});
test('E1.10.4 login screen disables send while waiting and after failure, shows only safe notice',async t=>{
 const fs=require('node:fs'),{JSDOM}=require('jsdom');
 const read=name=>fs.readFileSync(__dirname+'/../frontend/'+name,'utf8');
 const dom=new JSDOM(read('index.html'),{url:'https://example.test/web-c2/',runScripts:'outside-only'});t.after(()=>dom.window.close());
 const w=dom.window,d=w.document;let resolve,calls=0;
 w.CARDLINK_CONFIG={enabled:true,publishableKey:'mock',env:'test'};
 w.cloudbase={init:()=>({auth:{getSession:async()=>({data:{session:null}}),signInWithOtp(){calls++;return new Promise(r=>resolve=r);}},rdb:()=>({})})};
 w.eval(['auth-flow.js','navigation.js','profile.js','app.js'].map(read).join('\n'));
 await new Promise(r=>setTimeout(r,10));
 const email=d.querySelector('#email'),consent=d.querySelector('#consent'),send=d.querySelector('#otp + button');
 assert(email&&send&&consent);
 email.value='a@b.com';consent.checked=true;send.click();
 assert.equal(send.disabled,true);assert.match(send.textContent,/正在发送/);
 send.click();assert.equal(calls,1);
 resolve({error:{code:4028,message:'private a@b.com token-123456'}});
 await new Promise(r=>setTimeout(r,10));
 assert.equal(send.disabled,true);assert.match(send.textContent,/秒后重发/);
 assert.match(d.querySelector('#notice').textContent,/人机验证.*4028/);
 assert.doesNotMatch(d.querySelector('#notice').textContent,/private|a@b.com|123456/);
 send.click();assert.equal(calls,1);
 assert.match(w.sessionStorage.getItem('cardlink:otp-cooldown:test'),/^\d+$/);
});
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
