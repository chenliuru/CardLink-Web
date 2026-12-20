import config from '../config/index';

let legacyAuth;
function getLegacyAuth(){
  if(!legacyAuth) legacyAuth=require('./cloudbase').auth;
  return legacyAuth;
}

function wxLogin(){
  return new Promise((resolve,reject)=>wx.login({success:resolve,fail:reject}));
}
function requestTicket(code){
  return new Promise((resolve,reject)=>wx.request({
    url: config.ticketUrl,
    method: 'POST',
    data: { code },
    success(res){
      if(res.statusCode===200 && res.data && res.data.ticket) resolve(res.data.ticket);
      else reject(new Error('获取微信登录票据失败'));
    },
    fail: reject
  }));
}

export async function ensureLogin(){
  // Native CloudBase calls carry the current WeChat identity to the ordinary
  // cloud function. This path avoids putting AppSecret or a custom ticket URL
  // in the mini program and is used by the deployed V1.6 API.
  if(config.useNativeCloudFunction){
    if(!wx.cloud||typeof wx.cloud.callFunction!=='function') throw new Error('微信云函数尚未初始化');
    const result=await wx.cloud.callFunction({name:config.functionName,data:{action:'auth.bootstrap',p:{}}});
    const payload=result?.result;
    if(!payload?.ok||!payload.data?.uid) throw new Error(payload?.message||payload?.code||'微信身份校验失败');
    return {uid:payload.data.uid};
  }
  if(!config.enabled || !config.ticketUrl) throw new Error('小程序登录配置尚未完成');
  const auth=getLegacyAuth();
  if(auth.hasLoginState()) return auth.currentUser;
  const result=await wxLogin();
  if(!result.code) throw new Error('微信登录未返回临时凭证');
  const ticket=await requestTicket(result.code);
  await auth.setCustomSignFunc(()=>Promise.resolve(ticket));
  await auth.signInWithCustomTicket();
  return auth.currentUser;
}
