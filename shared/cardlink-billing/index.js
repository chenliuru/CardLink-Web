'use strict';

const {createHash}=require('node:crypto');
const copy=value=>JSON.parse(JSON.stringify(value));
const ensure=(ok,code)=>{if(!ok){const error=new Error(code);error.code=code;throw error;}};
const BILL_UNPAID='UNPAID',BILL_PENDING='PENDING_REVIEW',BILL_PAID='PAID',BILL_REJECTED='REJECTED',BILL_CANCELLED='CANCELLED';
const RECEIPT_PENDING='PENDING',RECEIPT_APPROVED='APPROVED',RECEIPT_REJECTED='REJECTED';
const id=(prefix,seed)=>`${prefix}_${createHash('sha256').update(String(seed)).digest('hex').slice(0,24)}`;
const cents=value=>Number.isSafeInteger(value)&&value>0;
function createLedger(seed={}){
  return {bills:copy(seed.bills||[]),receipts:copy(seed.receipts||[]),history:copy(seed.history||[])};
}
function createCardBill(ledger,{id:billId,carId,setId,groupId,userId,ownerId,memberIds,amountCents,dueAt=null,createdAt=Date.now()}){
  ensure(billId&&carId&&setId&&groupId&&userId&&ownerId&&Array.isArray(memberIds)&&memberIds.length&&cents(amountCents),'INVALID_BILL');
  ensure(!ledger.bills.some(item=>item.id===billId),'DUPLICATE_BILL');
  const bill={id:billId,kind:'CARD',carId,setId,groupId,userId,ownerId,memberIds:[...memberIds],amountCents,status:BILL_UNPAID,dueAt,overdue:false,createdAt,paidAt:null};
  ledger.bills.push(bill);return bill;
}
function createExtraBill(ledger,{commandId,billId,carId,userId,ownerId,title,amountCents,dueAt=null,createdAt=Date.now()}){
  ensure(commandId&&carId&&userId&&ownerId&&typeof title==='string'&&title.trim()&&cents(amountCents),'INVALID_BILL');
  const previous=ledger.history.find(item=>item.type==='EXTRA_BILL'&&item.commandId===commandId);
  if(previous)return copy(ledger.bills.find(item=>item.id===previous.billId));
  const bill={id:billId||id('bill',commandId),kind:'EXTRA',carId,userId,ownerId,title:title.trim(),amountCents,status:BILL_UNPAID,dueAt,overdue:false,createdAt,paidAt:null};
  ledger.bills.push(bill);ledger.history.push({type:'EXTRA_BILL',commandId,billId:bill.id,at:createdAt,actorId:ownerId});return bill;
}
function markOverdue(ledger,now=Date.now()){
  for(const bill of ledger.bills)if(bill.status!==BILL_PAID&&bill.status!==BILL_CANCELLED&&bill.dueAt&&now>bill.dueAt)bill.overdue=true;
  return ledger;
}
function visibleBills(ledger,{userId,ownerId}){
  ensure(userId,'UNAUTHENTICATED');
  return ledger.bills.filter(bill=>bill.userId===userId||bill.ownerId===userId||bill.ownerId===ownerId).map(bill=>{
    const result=copy(bill);result.canReview=bill.ownerId===userId;result.canPay=bill.userId===userId&&bill.status!==BILL_PAID&&bill.status!==BILL_CANCELLED;return result;
  });
}
function visibleReceipts(ledger,{userId,ownerId}){
  ensure(userId,'UNAUTHENTICATED');
  return ledger.receipts.filter(receipt=>receipt.userId===userId||receipt.ownerId===userId||receipt.ownerId===ownerId).map(receipt=>{const result=copy(receipt);delete result.proofFileId;result.canReview=receipt.ownerId===userId;return result;});
}
function submitPayment(ledger,{userId,billIds,method,actualAmountCents,proofFileId,commandId,now=Date.now()}){
  ensure(userId&&commandId&&Array.isArray(billIds)&&billIds.length&&new Set(billIds).size===billIds.length,'INVALID_PAYMENT');
  ensure(['WECHAT','ALIPAY','OTHER'].includes(String(method||'').toUpperCase()),'INVALID_PAYMENT_METHOD');
  ensure(cents(actualAmountCents)&&proofFileId&&typeof proofFileId==='string'&&!/^(\/|file:\/\/|wxfile:\/\/)/.test(proofFileId),'IMAGE_UPLOAD_FAILED');
  const duplicate=ledger.receipts.find(item=>item.commandId===commandId);if(duplicate)return copy(duplicate);
  const bills=billIds.map(item=>ledger.bills.find(bill=>bill.id===item));
  ensure(bills.every(Boolean),'BILL_NOT_FOUND');
  ensure(bills.every(bill=>bill.userId===userId),'FORBIDDEN');
  ensure(new Set(bills.map(bill=>bill.ownerId)).size===1,'CROSS_OWNER_MERGE');
  ensure(!ledger.receipts.some(receipt=>receipt.status===RECEIPT_PENDING&&receipt.billIds.some(item=>billIds.includes(item))),'PAYMENT_PENDING');
  ensure(bills.every(bill=>[BILL_UNPAID,BILL_REJECTED].includes(bill.status)),'BILL_NOT_PAYABLE');
  const expectedAmountCents=bills.reduce((sum,bill)=>sum+bill.amountCents,0);
  const receipt={id:id('receipt',commandId),commandId,kind:bills.every(bill=>bill.kind==='CARD')?'CARD':'EXTRA',billIds:[...billIds],userId,ownerId:bills[0].ownerId,method:String(method).toUpperCase(),expectedAmountCents,actualAmountCents,proofFileId,status:RECEIPT_PENDING,reason:null,createdAt:now,reviewedAt:null};
  ledger.receipts.push(receipt);bills.forEach(bill=>{bill.status=BILL_PENDING;});ledger.history.push({type:'PAYMENT_SUBMITTED',receiptId:receipt.id,at:now,userId});return copy(receipt);
}
function reviewPayment(ledger,{ownerId,receiptId,approve,reason='',now=Date.now()}){
  ensure(ownerId&&receiptId&&typeof approve==='boolean','INVALID_REVIEW');
  const receipt=ledger.receipts.find(item=>item.id===receiptId);ensure(receipt&&receipt.ownerId===ownerId,'FORBIDDEN');ensure(receipt.status===RECEIPT_PENDING,'PAYMENT_ALREADY_REVIEWED');
  const bills=receipt.billIds.map(item=>ledger.bills.find(bill=>bill.id===item));ensure(bills.every(Boolean),'BILL_NOT_FOUND');
  if(!approve){ensure(typeof reason==='string'&&reason.trim(),'REVIEW_REASON_REQUIRED');receipt.status=RECEIPT_REJECTED;receipt.reason=reason.trim();bills.forEach(bill=>{if(bill.status===BILL_PENDING)bill.status=BILL_REJECTED;});}
  else{ensure(receipt.actualAmountCents===receipt.expectedAmountCents,'AMOUNT_MISMATCH');receipt.status=RECEIPT_APPROVED;receipt.reason=null;bills.forEach(bill=>{ensure(bill.status===BILL_PENDING,'BILL_STATE_CHANGED');bill.status=BILL_PAID;bill.paidAt=now;});}
  receipt.reviewedAt=now;ledger.history.push({type:'PAYMENT_REVIEWED',receiptId,at:now,ownerId,approve,reason:receipt.reason});return copy(receipt);
}
function resolveProof(ledger,{userId,receiptId}){
  const receipt=ledger.receipts.find(item=>item.id===receiptId);ensure(receipt&&(receipt.userId===userId||receipt.ownerId===userId),'FORBIDDEN');return {receiptId,fileId:receipt.proofFileId};
}
module.exports={BILL_UNPAID,BILL_PENDING,BILL_PAID,BILL_REJECTED,BILL_CANCELLED,RECEIPT_PENDING,RECEIPT_APPROVED,RECEIPT_REJECTED,createLedger,createCardBill,createExtraBill,markOverdue,visibleBills,visibleReceipts,submitPayment,reviewPayment,resolveProof};
