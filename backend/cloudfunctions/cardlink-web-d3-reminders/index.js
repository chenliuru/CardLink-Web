'use strict';
// Timer only. No recipient or candidate supplied by a caller.
exports.main=async event=>{
 if(event?.Type!=='Timer'||event.TriggerName!=='cardlinkD3Reminders')throw Error('仅支持定时触发');
 const sdk=require('@cloudbase/node-sdk');
 const app=sdk.init({env:sdk.SYMBOL_CURRENT_ENV});
 const {data,error}=await app.rdb().rpc('cl_web_d3_job',{});
 if(error||!data?.ok)throw Error(error?.message||'提醒任务未完成');
 return {ok:true};
};
