'use strict';
const { makeAuth, SafeError } = require('./core.cjs');
const { randomUUID } = require('node:crypto');
const ENV='redundant-crayfish-d5cmyf12f507e';
const ORIGIN='https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com';
const e=process.env;
let app, authService;
const isSet = value => typeof value==='string' && value.length>0 && value!=='PENDING';
function cloudApp(){
  if(app) return app;
  const key=e.CLOUDBASE_APIKEY;
  if(!isSet(key) || !isSet(e.CARDLINK_CUSTOM_LOGIN_JSON)) throw Error('Missing backend configuration');
  const credentials=JSON.parse(e.CARDLINK_CUSTOM_LOGIN_JSON);
  if(credentials.env_id!==ENV) throw Error('Invalid custom login environment');
  app=require('@cloudbase/node-sdk').init({env:ENV,accessKey:key,credentials});
  return app;
}
async function guard(action,id,hash){
  const res=await cloudApp().rdb().rpc('cl_auth_guard',{p_action:action,p_id:id,p_hash:hash});
  if(res.error || typeof res.data!=='boolean') throw Error('Guard unavailable');
  return res.data;
}
// Only the disabled, non-HTTP console-test path can run the harmless check.
// A probe never reserves a challenge, sends SMS, changes data or returns a signed ticket.
async function diagnose(){
  const result={apiKeyInjected:isSet(e.CLOUDBASE_APIKEY),smsDisabled:e.CARDLINK_AUTH_ENABLED==='false',dbConnected:false,ticketSigning:false};
  if(!result.apiKeyInjected||!result.smsDisabled) return result;
  try{result.dbConnected=await guard('probe',randomUUID(),'0'.repeat(64))===false;}catch{}
  try{const ticket=await cloudApp().auth().createTicket('clp_diagnostic_not_a_user');result.ticketSigning=typeof ticket==='string'&&ticket.length>20;}catch{}
  return result;
}
function createService(){
  if(authService) return authService;
  const key=e.CLOUDBASE_APIKEY, secret=e.CARDLINK_IDENTITY_SECRET;
  const allowlist=(e.CARDLINK_TEST_PHONES||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(e.CARDLINK_AUTH_ENABLED!=='true' || ![key,secret,e.ALIBABA_CLOUD_ACCESS_KEY_ID,e.ALIBABA_CLOUD_ACCESS_KEY_SECRET,e.CARDLINK_CUSTOM_LOGIN_JSON].every(isSet) || !allowlist.length) return makeAuth({});
  // SDKs are loaded only on explicitly enabled, fully configured server instances.
  const RPCClient=require('@alicloud/pop-core').RPCClient;
  const ali=new RPCClient({accessKeyId:e.ALIBABA_CLOUD_ACCESS_KEY_ID,accessKeySecret:e.ALIBABA_CLOUD_ACCESS_KEY_SECRET,endpoint:'https://dypnsapi.aliyuncs.com',apiVersion:'2017-05-25'});
  cloudApp();
  const request=(action,params)=>ali.request(action,params,{method:'POST',timeout:8000});
  authService=makeAuth({enabled:true,secret,allowlist,guard,
    vendor:{
      send:async(phone,challenge)=>{
        const r=await request('SendSmsVerifyCode',{PhoneNumber:phone,CountryCode:'86',SignName:'恒创联众',TemplateCode:'100001',TemplateParam:JSON.stringify({code:'##code##',min:'5'}),OutId:challenge,CodeLength:6,CodeType:1,ValidTime:300,Interval:60,DuplicatePolicy:1,ReturnVerifyCode:false,AutoRetry:0});
        return r.Code==='OK' && r.Success===true && r.Model?.OutId===challenge;
      },
      verify:async(phone,challenge,code)=>{
        const r=await request('CheckSmsVerifyCode',{PhoneNumber:phone,CountryCode:'86',OutId:challenge,VerifyCode:code});
        return r.Code==='OK' && r.Success===true && r.Model?.VerifyResult==='PASS' && r.Model?.OutId===challenge;
      }
    },
    ticket:async uid=>await cloudApp().auth().createTicket(uid)
  });
  return authService;
}
exports.main=async (event)=>{
  if(e.CARDLINK_AUTH_ENABLED==='false' && event?.__cardlink_check==='backend' && !event.httpMethod && !event.headers) return diagnose();
  const origin=Object.entries(event?.headers||{}).find(([k])=>k.toLowerCase()==='origin')?.[1];
  const headers={'Content-Type':'application/json;charset=utf-8','Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','X-Content-Type-Options':'nosniff'};
  const respond=(statusCode,data)=>({statusCode,headers,body:JSON.stringify(data),isBase64Encoded:false});
  if(origin!==ORIGIN) return respond(403,{error:'请求来源不允许'});
  if(event.httpMethod==='OPTIONS') return respond(204,{});
  if(event.httpMethod!=='POST'||typeof event.body!=='string'||event.body.length>2500||event.isBase64Encoded) return respond(400,{error:'无效请求'});
  try{
    let body; try{body=JSON.parse(event.body);}catch{ return respond(400,{error:'无效请求'}); }
    return respond(200,await createService()(body));
  }catch(err){
    // Never include third-party errors, phone, OTP, request headers, keys or ticket in logs/responses.
    if(err instanceof SafeError)return respond(err.status,{error:err.message});
    return respond(503,{error:'登录服务暂不可用，请稍后再试'});
  }
};
