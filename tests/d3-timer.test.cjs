'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const root=__dirname+'/../backend/cloudfunctions/cardlink-web-d3-reminders/';
test('D3 timer only invokes the fixed database job and propagates errors',async()=>{
 const calls=[],exports={};
 let error=null;
 const sdk={SYMBOL_CURRENT_ENV:'current',init:({env})=>{
  assert.equal(env,'current');
  return {rdb:()=>({rpc:async(name,params)=>{calls.push([name,Object.keys(params)]);return {data:{ok:true},error}}})};
 }};
 vm.runInNewContext(fs.readFileSync(root+'index.js','utf8'),{exports,require:name=>{assert.equal(name,'@cloudbase/node-sdk');return sdk}});
 const trigger=require(root+'config.json').triggers[0],event={Type:'Timer',TriggerName:trigger.name};
 assert.equal(trigger.config,'0 */5 * * * * *');
 await assert.rejects(exports.main({}),/定时触发/);
 assert.equal((await exports.main({...event,uid:'untrusted'})).ok,true);
 assert.deepEqual(calls,[['cl_web_d3_job',[]]]);
 error={message:'模拟执行失败'};await assert.rejects(exports.main(event),/模拟执行失败/);
});
