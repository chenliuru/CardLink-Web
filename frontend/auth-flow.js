(function(root,factory){const api=factory(); if(typeof module==='object'&&module.exports)module.exports=api;else root.CardLinkAuthFlow=api;})(typeof globalThis==='object'?globalThis:this,function(){
'use strict';
function normalize(email){return String(email||'').trim().toLowerCase();}
// Describe only known error categories and numeric codes, never raw SDK messages,
// request bodies, addresses, tokens, or other credentials.
function otpSendError(error,missingReceipt=false){
 const fields=[error,error?.data,error?.response?.data,error?.cause];
 const primitive=v=>typeof v==='string'||typeof v==='number'?String(v).slice(0,120):'';
 const codes=fields.flatMap(e=>[e?.code,e?.error,e?.error_code,e?.errorCode].map(primitive)).filter(Boolean);
 const description=fields.flatMap(e=>[e?.message,e?.error_description,e?.errorDescription]).map(v=>typeof v==='string'?v.slice(0,600):'').join(' ');
 const status=[error?.status,error?.statusCode,error?.response?.status,...codes].map(Number).find(n=>Number.isInteger(n)&&n>=400&&n<=599);
 const known=['captcha_required','captcha_invalid','rate_limit_exceeded','over_request_rate_limit','over_email_send_rate_limit','otp_disabled','email_provider_disabled','email_send_failed','invalid_email','invalid_email_address','user_not_found','network_error','unauthorized','forbidden','invalid_api_key'];
 const match=known.find(code=>codes.some(c=>c.toLowerCase()===code)||new RegExp('\\b'+code+'\\b','i').test(description));
 const numeric=codes.find(c=>/^-?\d{3,7}$/.test(c));
 const tag=[match,numeric,status&&!numeric?'HTTP '+status:null].filter(Boolean).join(' / ');
 const suffix=tag?'（'+tag+'）':'';
 if(missingReceipt)return Error('邮件服务未返回完整发送凭证（OTP-RECEIPT）。请先查看邮箱，等待一分钟后再试。');
 if(match==='captcha_required'||match==='captcha_invalid'||numeric==='4028')return Error('认证服务要求人机验证'+suffix+'。如有安全验证窗口，请完成验证；否则暂停重试并联系管理员。');
 if(status===429||['rate_limit_exceeded','over_request_rate_limit','over_email_send_rate_limit'].includes(match)||/too many requests|rate limit|频率过高|发送过于频繁/i.test(description))
  return Error('验证码发送受到频率限制'+suffix+'。请勿连续点击，等待限频解除后再试。');
 if(['otp_disabled','email_provider_disabled','unauthorized','forbidden','invalid_api_key'].includes(match)||status===401||status===403)
  return Error('认证服务拒绝了发码请求'+suffix+'。请联系内测管理员核对邮箱认证配置。');
 if(['invalid_email','invalid_email_address'].includes(match))return Error('认证服务未接受该邮箱'+suffix+'。请检查邮箱格式。');
 if(match==='email_send_failed')return Error('邮件服务报告发送失败'+suffix+'。请等待一分钟后再试；持续失败请联系内测管理员。');
 if(match==='user_not_found')return Error('认证服务未找到该账号'+suffix+'。请联系内测管理员核对账号。');
 if(match==='network_error'||/failed to fetch|network error|load failed|timeout|timed out|连接失败|网络异常/i.test(description)||error?.name==='AbortError')
  return Error('暂时无法连接邮件认证服务'+suffix+'。请检查网络，稍后再试。');
 return Error('验证码未能发送'+(suffix||'（OTP-SERVICE）')+'。邮件认证服务暂未返回成功，请等待一分钟后再试；持续失败请反馈此错误提示。');
}
function createFlow(auth,clock=Date.now,{storage,storageKey='cardlink:otp-cooldown'}={}){
 let challenge=null, nextSend=0, busy=false;
 try{const saved=Number(storage?.getItem(storageKey));if(Number.isFinite(saved)&&saved>clock())nextSend=Math.min(saved,clock()+60000);}catch{}
 function cooldown(){nextSend=clock()+60000;try{storage?.setItem(storageKey,String(nextSend));}catch{}}
 async function exclusive(work){if(busy)throw Error('操作正在进行');busy=true;try{return await work();}finally{busy=false;}}
 return {
  send(email,consent){return exclusive(async()=>{
   const address=normalize(email);
   if(!consent)throw Error('请先同意邮箱验证说明');
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))throw Error('请输入有效邮箱');
   if(clock()<nextSend)throw Error('请稍后再获取验证码');
   challenge=null;cooldown();
   let response;
   try{response=await auth.signInWithOtp({email:address,options:{shouldCreateUser:true}});}
   catch(error){throw otpSendError(error);}
   finally{cooldown();}
   if(response?.error)throw otpSendError(response.error);
   if(typeof response?.data?.verifyOtp!=='function')throw otpSendError(null,true);
   challenge={address,verify:response.data.verifyOtp};
  });},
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
 function fail(){throw Error('暂时无法恢复登录状态，请检查网络后重试。');}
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
