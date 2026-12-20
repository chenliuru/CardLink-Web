'use strict';
const {randomUUID}=require('node:crypto');
const {validateRequest}=require('./contract.cjs');
const ENV=process.env.TCB_ENV||process.env.CLOUDBASE_ENV||'redundant-crayfish-d5cmyf12f507e';
let app;
function cloudApp(){if(app)return app;const cloudbase=require('@cloudbase/node-sdk');app=cloudbase.init({env:ENV});return app;}
function actorOf(event){return event?.userInfo?.openId||event?.userInfo?.uid||event?.openId||'';}
function fail(code,message){const error=new Error(message||code);error.code=code;throw error;}
async function rows(table,filter){let query=cloudApp().rdb().from(table).select('*');for(const [key,value] of Object.entries(filter||{}))query=query.eq(key,value);const result=await query;if(result.error)fail('DATABASE_ERROR','数据库操作失败');return result.data||[];}
async function one(table,filter){const items=await rows(table,filter);return items[0]||null;}
async function insert(table,row){const result=await cloudApp().rdb().from(table).insert(row).select('*');if(result.error)fail('DATABASE_ERROR','数据库操作失败');return result.data?.[0]||result.data||row;}
async function update(table,filter,patch){let query=cloudApp().rdb().from(table).update(patch);for(const [key,value] of Object.entries(filter||{}))query=query.eq(key,value);const result=await query;if(result.error)fail('DATABASE_ERROR','数据库操作失败');return result.data||[];}
async function command(actor,action,commandId,work){if(!commandId)return work();const previous=await one('cl_v16_commands',{command_id:commandId,actor_uid:actor});if(previous)return previous.response;const response=await work();await insert('cl_v16_commands',{command_id:commandId,actor_uid:actor,action,response});return response;}
async function listBills(actor){const mine=await rows('cl_v16_bills',{user_uid:actor});const owned=await rows('cl_v16_bills',{owner_uid:actor});const map=new Map([...mine,...owned].map(item=>[item.id,item]));return [...map.values()].map(item=>({...item,canPay:item.user_uid===actor&&['UNPAID','REJECTED'].includes(item.status),canReview:item.owner_uid===actor}));}
async function listPayments(actor){const mine=await rows('cl_v16_payment_receipts',{user_uid:actor});const owned=await rows('cl_v16_payment_receipts',{owner_uid:actor});const map=new Map([...mine,...owned].map(item=>[item.id,item]));return [...map.values()].map(item=>{const result={...item};delete result.proof_file_id;result.canReview=item.owner_uid===actor;return result;});}
async function submitPayment(actor,p){
  const bills=(await rows('cl_v16_bills')).filter(item=>p.billIds.includes(item.id));
  if(bills.length!==p.billIds.length)fail('BILL_NOT_FOUND','账单不存在');
  if(bills.some(item=>item.user_uid!==actor))fail('FORBIDDEN','只能提交本人的账单');
  if(new Set(bills.map(item=>item.owner_uid)).size!==1)fail('CROSS_OWNER_MERGE','只能合并同一车主的账单');
  if(bills.some(item=>!['UNPAID','REJECTED'].includes(item.status)))fail('BILL_NOT_PAYABLE','账单当前不能付款');
  const existing=(await rows('cl_v16_payment_receipts')).find(item=>item.status==='PENDING'&&item.bill_ids.some(id=>p.billIds.includes(id)));if(existing)fail('PAYMENT_PENDING','存在待审核凭证');
  const expected=bills.reduce((sum,item)=>sum+Number(item.amount_cents),0);if(expected!==p.actualAmountCents)fail('AMOUNT_MISMATCH','实际付款金额与账单不一致');
  const receipt=await insert('cl_v16_payment_receipts',{id:randomUUID(),command_id:p.commandId,owner_uid:bills[0].owner_uid,user_uid:actor,kind:bills.every(item=>item.kind==='CARD')?'CARD':'EXTRA',bill_ids:p.billIds,method:String(p.method).toUpperCase(),expected_amount_cents:expected,actual_amount_cents:p.actualAmountCents,proof_file_id:p.proofFileId,status:'PENDING',created_at:new Date().toISOString()});
  for(const bill of bills)await update('cl_v16_bills',{id:bill.id},{status:'PENDING_REVIEW'});
  return receipt;
}
async function reviewPayment(actor,p){
  const receipt=await one('cl_v16_payment_receipts',{id:p.receiptId});if(!receipt||receipt.owner_uid!==actor)fail('FORBIDDEN','仅对应车主可审核');if(receipt.status!=='PENDING')fail('PAYMENT_ALREADY_REVIEWED','凭证已处理');
  const bills=(await rows('cl_v16_bills')).filter(item=>receipt.bill_ids.includes(item.id));if(bills.length!==receipt.bill_ids.length)fail('BILL_NOT_FOUND','关联账单不存在');
  if(p.approve){if(receipt.actual_amount_cents!==receipt.expected_amount_cents)fail('AMOUNT_MISMATCH','金额不一致');for(const bill of bills)await update('cl_v16_bills',{id:bill.id},{status:'PAID',paid_at:new Date().toISOString()});await update('cl_v16_payment_receipts',{id:receipt.id},{status:'APPROVED',reviewed_at:new Date().toISOString(),reason:null});}
  else{if(!String(p.reason||'').trim())fail('REVIEW_REASON_REQUIRED','驳回必须填写原因');for(const bill of bills)await update('cl_v16_bills',{id:bill.id},{status:'REJECTED'});await update('cl_v16_payment_receipts',{id:receipt.id},{status:'REJECTED',reason:String(p.reason).trim(),reviewed_at:new Date().toISOString()});}
  return {ok:true,receiptId:receipt.id,status:p.approve?'APPROVED':'REJECTED'};
}
exports.main=async event=>{
  const request=validateRequest(event);if(!request.ok)return request;
  const actor=actorOf(event);if(!actor)return {ok:false,code:'UNAUTHENTICATED',message:'请先登录'};
  const {action,p}=request;
  try{
    const data=await command(actor,action,p.commandId,async()=>{
      if(action==='auth.bootstrap')return {uid:actor};
      if(action==='bills.list')return listBills(actor);
      if(action==='payments.list')return listPayments(actor);
      if(action==='payments.get'){const receipt=await one('cl_v16_payment_receipts',{id:p.receiptId});if(!receipt||![receipt.user_uid,receipt.owner_uid].includes(actor))fail('FORBIDDEN','无权查看凭证');return {...receipt,proofFileId:receipt.proof_file_id};}
      if(action==='payments.submit')return submitPayment(actor,p);
      if(action==='payments.review')return reviewPayment(actor,p);
      if(action==='files.begin'){const uploadToken=randomUUID();return {uploadToken,cloudPath:`cardlink/${actor}/payment-proofs/${uploadToken}`};}
      if(action==='files.finalize'){if(!String(p.fileId).startsWith('cloud://'))fail('IMAGE_UPLOAD_FAILED','Storage file ID 无效');return insert('cl_v16_file_objects',{file_id:p.fileId,owner_uid:actor,purpose:'PAYMENT_PROOF',mime_type:'image/*',size_bytes:1,storage_status:'FINALIZED',created_at:new Date().toISOString(),finalized_at:new Date().toISOString()});}
      if(action==='files.resolve'){const file=await one('cl_v16_file_objects',{file_id:p.fileId});if(!file)fail('FILE_NOT_FOUND','文件不存在');const receipts=await rows('cl_v16_payment_receipts',{proof_file_id:p.fileId});if(!receipts.some(item=>item.user_uid===actor||item.owner_uid===actor))fail('FORBIDDEN','无权查看凭证文件');const result=await cloudApp().getTempFileURL({fileList:[{fileID:p.fileId,maxAge:300}]});return {fileId:p.fileId,url:result.fileList?.[0]?.tempFileURL||''};}
      return {ok:false,code:'NOT_IMPLEMENTED',message:'该 V1.6 动作尚未部署事务实现',action};
    });
    return {ok:true,data};
  }catch(error){return {ok:false,code:error.code||'DATABASE_ERROR',message:error.message||'云端操作失败'};}
};
