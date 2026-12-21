(function(root,factory){const api=factory(); if(typeof module==='object'&&module.exports)module.exports=api;else root.CardLinkAuthFlow=api;})(typeof globalThis==='object'?globalThis:this,function(){
'use strict';
function normalize(email){return String(email||'').trim().toLowerCase();}
function createFlow(auth,clock=Date.now){
 let challenge=null, nextSend=0, busy=false;
 async function exclusive(work){if(busy)throw Error('操作正在进行');busy=true;try{return await work();}finally{busy=false;}}
 return {
  send(email,consent){return exclusive(async()=>{const address=normalize(email);if(!consent)throw Error('请先同意邮箱验证说明');if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))throw Error('请输入有效邮箱');if(clock()<nextSend)throw Error('请稍后再获取验证码');challenge=null;const {data,error}=await auth.signInWithOtp({email:address,options:{shouldCreateUser:true}});if(error||typeof data?.verifyOtp!=='function')throw Error('验证码未能发送，请稍后重试');challenge={address,verify:data.verifyOtp};nextSend=clock()+60000;});},
  verify(email,token,consent){return exclusive(async()=>{if(!consent||!challenge||normalize(email)!==challenge.address)throw Error('请先为当前邮箱获取验证码');if(!/^\d{6}$/.test(String(token).trim()))throw Error('请输入6位验证码');const {error}=await challenge.verify({token:String(token).trim()});if(error)throw Error('验证码不正确或已过期');challenge=null;});},
  clear(){challenge=null;}, remaining(){return Math.max(0,Math.ceil((nextSend-clock())/1000));}
 };
}
// The CloudBase SDK alone stores/exchanges authentication credentials. The app only
// remembers whether there was a successful login, so a lost session can be recovered
// before presenting OTP again. Never store a token, email or code ourselves.
function createSessionManager(auth,{storage,storageKey='cardlink:had-session',clock=Date.now}={}){
 let pending=null,remembered=false;
 function remember(value){remembered=value;try{if(value)storage?.setItem(storageKey,'1');else storage?.removeItem(storageKey);}catch{}}
 try{remembered=storage?.getItem(storageKey)==='1';}catch{}
 function hadSession(){try{return storage?storage.getItem(storageKey)==='1':remembered;}catch{return remembered;}}
 const terminal=new Set(['invalid_refresh_token','refresh_token_expired','refresh_token_not_found','session_not_found','session_expired','session_revoked','no_session','auth_session_missing','user_not_found','invalid_grant']);
 function codeOf(error){return String(error?.code||'').toLowerCase();}
 function valid(session){return !!session?.user&&!session.user.is_anonymous;}
 function almostExpired(session){
  const expiry=Number(session?.expires_at);
  if(Number.isFinite(expiry)&&expiry>0)return (expiry>1e12?expiry:expiry*1000)-clock()<300000;
  const remaining=Number(session?.expires_in);return session?.expires_in!=null&&Number.isFinite(remaining)&&remaining<300;
 }
 async function read(work){try{return await work();}catch(error){return {error};}}
 function fail(){remember(false);throw Error('暂时无法恢复登录状态，请检查网络后重试。');}
 async function restoreOnce(){
  const initial=await read(()=>auth.getSession());
  const first=initial?.data?.session;
  const reason=codeOf(initial?.error);
  if(terminal.has(reason)){remember(false);return null;}
  if(initial?.error&&reason!=='token_expired')fail();
  if(!initial?.error&&valid(first)&&!almostExpired(first)){remember(true);return first;}
  if(!first&&!initial?.error&&!hadSession())return null;
  if(first&&!valid(first)){remember(false);return null;}
  if(typeof auth.refreshSession!=='function'){if(first&&!initial?.error&&valid(first))return first;fail();}
  // SDK owns the refresh token and refresh operation. No manual token copying.
  const refreshed=await read(()=>auth.refreshSession());
  if(refreshed?.error){
   if(terminal.has(codeOf(refreshed.error))){remember(false);return null;}
   fail();
  }
  const session=refreshed?.data?.session;
  if(valid(session)){remember(true);return session;}
  // A non-error response with no authenticated session is an actual signed-out result.
  remember(false);return null;
 }
 return {restore(){if(!pending)pending=restoreOnce().finally(()=>pending=null);return pending;},forget(){remember(false);}};
}
return {createFlow,createSessionManager};
});
