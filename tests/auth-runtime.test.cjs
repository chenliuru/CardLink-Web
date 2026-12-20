const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const env='redundant-crayfish-d5cmyf12f507e';
const origin='https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com';
test('disabled cloud runtime can probe database and signing without SMS or credential disclosure',async()=>{
  const keys=['CARDLINK_AUTH_ENABLED','CLOUDBASE_APIKEY','CARDLINK_CUSTOM_LOGIN_JSON'];
  const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  process.env.CARDLINK_AUTH_ENABLED='false';process.env.CLOUDBASE_APIKEY='mock-service-api-key';process.env.CARDLINK_CUSTOM_LOGIN_JSON=JSON.stringify({env_id:env,private_key:'mock'});
  const origLoad=Module._load;let rpc=0,sign=0;
  Module._load=function(id,...args){
    if(id==='@cloudbase/node-sdk') return {init(config){assert.equal(config.accessKey,'mock-service-api-key');return {rdb:()=>({rpc:async(name,p)=>{rpc++;assert.equal(name,'cl_auth_guard');assert.equal(p.p_action,'probe');return {data:false,error:null};}}),auth:()=>({createTicket:async()=>{sign++;return 'mock-ticket-should-never-be-returned';}})};}};
    if(id==='@alicloud/pop-core')throw new Error('SMS SDK should not be loaded');
    return origLoad.apply(this,[id,...args]);
  };
  try{
    const {main}=require('../backend/auth/index.js');
    const result=await main({__cardlink_check:'backend'});
    assert.deepEqual(result,{apiKeyInjected:true,smsDisabled:true,dbConnected:true,ticketSigning:true});
    assert.equal((await main({httpMethod:'POST',headers:{origin},body:JSON.stringify({action:'send',phone:'13800000000'})})).statusCode,503);
    assert.equal((await main({__cardlink_check:'backend',headers:{origin},httpMethod:'POST',body:'{}'})).statusCode,503);
    assert.equal((await main({httpMethod:'POST',headers:{origin:'https://example.org'},body:'{}'})).statusCode,403);
    assert.equal(rpc,1);assert.equal(sign,1);
  }finally{Module._load=origLoad;for(const k of keys){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}}
});
