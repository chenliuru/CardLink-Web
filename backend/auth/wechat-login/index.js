'use strict';
const https=require('node:https');
const cloudbase=require('@cloudbase/node-sdk');
const ENV=process.env.CARDLINK_ENV||'redundant-crayfish-d5cmyf12f507e';
const isSet=v=>typeof v==='string'&&v.length>0&&v!=='PENDING';
let app;
function cloudApp(){
  if(app)return app;
  if(!isSet(process.env.CLOUDBASE_APIKEY)||!isSet(process.env.CARDLINK_CUSTOM_LOGIN_JSON))throw Error('Missing server configuration');
  const credentials=JSON.parse(process.env.CARDLINK_CUSTOM_LOGIN_JSON);
  if(credentials.env_id!==ENV)throw Error('Invalid custom login environment');
  app=cloudbase.init({env:ENV,accessKey:process.env.CLOUDBASE_APIKEY,credentials});
  return app;
}
function code2Session(code){
  return new Promise((resolve,reject)=>{
    const query=new URLSearchParams({appid:process.env.WX_APPID||'',secret:process.env.WX_APPSECRET||'',js_code:code,grant_type:'authorization_code'});
    https.get('https://api.weixin.qq.com/sns/jscode2session?'+query,(res)=>{
      let raw='';res.setEncoding('utf8');res.on('data',chunk=>{raw+=chunk;});res.on('end',()=>{try{resolve(JSON.parse(raw));}catch(err){reject(err);}});
    }).on('error',reject);
  });
}
function response(status,data){return {statusCode:status,headers:{'Content-Type':'application/json;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(data),isBase64Encoded:false};}
exports.main=async(event)=>{
  if(event?.httpMethod==='OPTIONS')return response(204,{});
  if(event?.httpMethod&&event.httpMethod!=='POST')return response(405,{error:'METHOD_NOT_ALLOWED'});
  if(!isSet(process.env.WX_APPID)||!isSet(process.env.WX_APPSECRET))return response(503,{error:'WECHAT_LOGIN_NOT_CONFIGURED'});
  try{
    const body=typeof event?.body==='string'?JSON.parse(event.body):event||{};
    const code=typeof body.code==='string'?body.code.trim():'';
    if(!code||code.length>256)return response(400,{error:'MISSING_CODE'});
    const session=await code2Session(code);
    if(session.errcode||!session.openid)return response(401,{error:'WECHAT_CODE_INVALID'});
    const ticket=await cloudApp().auth().createTicket(session.openid,{refresh:3600*1000});
    return response(200,{ticket});
  }catch(err){
    console.error('[wechat-login]',err.message);
    return response(503,{error:'LOGIN_SERVICE_UNAVAILABLE'});
  }
};
