'use strict';
const ENV=process.env.TCB_ENV||process.env.CLOUDBASE_ENV||'redundant-crayfish-d5cmyf12f507e';
let app;
function cloudApp(){if(app)return app;app=require('@cloudbase/node-sdk').init({env:ENV});return app;}
exports.main=async()=>{
  const result=await cloudApp().rdb().rpc('cl_web_b2_cutoff_job',{});
  if(result?.error)throw new Error(result.error.message||'B2 截车任务失败');
  return {ok:true,data:result?.data||{ok:true}};
};
