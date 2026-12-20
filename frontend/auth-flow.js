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
return {createFlow};
});
