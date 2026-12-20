'use strict';

const ACTIONS=new Set([
  'auth.bootstrap','cars.publish','cars.clone','cars.get','cars.listMine',
  'claims.preview','claims.confirm','orders.cancel','sets.lock','sets.reduce',
  'sets.cutoff','bills.list','bills.createExtra','payments.list','payments.get','payments.submit','payments.review',
  'cards.markArrived','shipments.create','shipments.setFee','shipments.edit',
  'shipments.cancel','shipments.dispatch','transfers.start','transfers.accept',
  'transfers.review','files.begin','files.finalize','files.resolve','jobs.cutoff',
  'jobs.reminders','notifications.list','notifications.read'
]);
const REQUIRED={
  'cars.publish':['title','totalPriceCents','setCount','closeAt','members'],
  'cars.get':['carId'],'claims.preview':['carId','quantities','commandId'],
  'claims.confirm':['carId','quantities','commandId','revision','digest'],
  'orders.cancel':['carId','setId','groupId','reason','commandId'],
  'sets.lock':['carId','setIds','commandId'],'sets.reduce':['carId','reason','commandId'],'sets.cutoff':['carId','commandId'],
  'bills.createExtra':['carId','title','amountCents','commandId'],
  'payments.get':['receiptId'],'payments.submit':['billIds','method','actualAmountCents','proofFileId','commandId'],
  'payments.review':['receiptId','approve','commandId'],
  'files.begin':['purpose','mimeType','sizeBytes','commandId'],'files.finalize':['uploadToken','fileId','commandId'],'files.resolve':['fileId']
};
function validateRequest(event){
  const action=event?.action,p=event?.p;
  if(!ACTIONS.has(action)) return {ok:false,code:'UNKNOWN_ACTION',message:'未知的 V1.6 操作'};
  if(p===null||typeof p!=='object'||Array.isArray(p)) return {ok:false,code:'INVALID_PAYLOAD',message:'请求参数必须是对象'};
  const required=(REQUIRED[action]||[]).filter(field=>!(action==='claims.confirm'&&['revision','digest'].includes(field)));
  for(const field of required) if(p[field]===undefined||p[field]===null||p[field]==='') return {ok:false,code:'INVALID_PAYLOAD',message:`缺少参数 ${field}`};
  if(action==='claims.preview'||action==='claims.confirm'){
    if(Array.isArray(p.quantities)||typeof p.quantities!=='object') return {ok:false,code:'INVALID_QUANTITY',message:'quantities 必须是成员位数量对象'};
    if(action==='claims.confirm'&&(!Number.isSafeInteger(p.revision)||typeof p.digest!=='string'||!p.digest)) return {ok:false,code:'STALE_PREVIEW',message:'预览凭证无效'};
  }
  if(action==='sets.reduce'&&(!((Number.isSafeInteger(p.targetCount)&&p.targetCount>=1)|| (Array.isArray(p.setIds)&&p.setIds.length)))) return {ok:false,code:'INVALID_REDUCE',message:'必须提供目标套数或套位列表'};
  if(action==='payments.submit'&&(!Array.isArray(p.billIds)||!p.billIds.length||!Number.isSafeInteger(p.actualAmountCents))) return {ok:false,code:'INVALID_PAYMENT',message:'账单和付款金额无效'};
  if(action==='payments.review'&&typeof p.approve!=='boolean') return {ok:false,code:'INVALID_REVIEW',message:'审核结果无效'};
  if(action==='files.begin'&&(!Number.isSafeInteger(p.sizeBytes)||p.sizeBytes<=0)) return {ok:false,code:'INVALID_FILE',message:'文件大小无效'};
  return {ok:true,action,p};
}
module.exports={ACTIONS,validateRequest};
