'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const B=require('../shared/cardlink-billing');
function seed(){const ledger=B.createLedger();B.createCardBill(ledger,{id:'b1',carId:'car1',setId:'s1',groupId:'g1',userId:'member',ownerId:'owner',memberIds:['m1'],amountCents:21000,dueAt:100});B.createCardBill(ledger,{id:'b2',carId:'car1',setId:'s2',groupId:'g2',userId:'member',ownerId:'owner',memberIds:['m2'],amountCents:6000,dueAt:100});return ledger;}
test('member submits one proof for same-owner bills and owner approves exact total',()=>{
 const ledger=seed();const receipt=B.submitPayment(ledger,{userId:'member',billIds:['b1','b2'],method:'wechat',actualAmountCents:27000,proofFileId:'cloud://proofs/r1.png',commandId:'cmd1',now:10});
 assert.equal(receipt.expectedAmountCents,27000);assert.deepEqual(ledger.bills.map(bill=>bill.status),['PENDING_REVIEW','PENDING_REVIEW']);
 assert.equal(B.visibleReceipts(ledger,{userId:'member'}).length,1);assert.equal(B.visibleReceipts(ledger,{userId:'owner'}).length,1);
 B.reviewPayment(ledger,{ownerId:'owner',receiptId:receipt.id,approve:true,now:20});assert.deepEqual(ledger.bills.map(bill=>bill.status),['PAID','PAID']);
 assert.throws(()=>B.reviewPayment(ledger,{ownerId:'owner',receiptId:receipt.id,approve:true}),{code:'PAYMENT_ALREADY_REVIEWED'});
});
test('cross-owner merge, local paths and repeated pending submission are rejected',()=>{
 const ledger=seed();B.createCardBill(ledger,{id:'b3',carId:'car2',setId:'s1',groupId:'g3',userId:'member',ownerId:'other',memberIds:['m1'],amountCents:100,dueAt:null});
 assert.throws(()=>B.submitPayment(ledger,{userId:'member',billIds:['b1','b3'],method:'wechat',actualAmountCents:21100,proofFileId:'cloud://proofs/a',commandId:'cmd2'}),{code:'CROSS_OWNER_MERGE'});
 assert.throws(()=>B.submitPayment(ledger,{userId:'member',billIds:['b1'],method:'wechat',actualAmountCents:21000,proofFileId:'/tmp/a.png',commandId:'cmd3'}),{code:'IMAGE_UPLOAD_FAILED'});
 const first=B.submitPayment(ledger,{userId:'member',billIds:['b1'],method:'wechat',actualAmountCents:21000,proofFileId:'cloud://proofs/a',commandId:'cmd4'});
 assert.deepEqual(B.submitPayment(ledger,{userId:'member',billIds:['b1'],method:'wechat',actualAmountCents:21000,proofFileId:'cloud://proofs/a',commandId:'cmd4'}),first);
 assert.throws(()=>B.submitPayment(ledger,{userId:'member',billIds:['b1'],method:'wechat',actualAmountCents:21000,proofFileId:'cloud://proofs/b',commandId:'cmd5'}),{code:'PAYMENT_PENDING'});
});
test('rejected proof reopens bills and owner-only proof resolution protects files',()=>{
 const ledger=seed();const receipt=B.submitPayment(ledger,{userId:'member',billIds:['b1'],method:'alipay',actualAmountCents:21000,proofFileId:'cloud://proofs/r1',commandId:'cmd6'});
 B.reviewPayment(ledger,{ownerId:'owner',receiptId:receipt.id,approve:false,reason:'截图模糊'});assert.equal(ledger.bills[0].status,'REJECTED');
 assert.equal(B.resolveProof(ledger,{userId:'member',receiptId:receipt.id}).fileId,'cloud://proofs/r1');assert.throws(()=>B.resolveProof(ledger,{userId:'other',receiptId:receipt.id}),{code:'FORBIDDEN'});
 assert.throws(()=>B.reviewPayment(ledger,{ownerId:'owner',receiptId:receipt.id,approve:false}),{code:'PAYMENT_ALREADY_REVIEWED'});
});
