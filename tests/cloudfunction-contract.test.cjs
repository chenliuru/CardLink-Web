'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {validateRequest}=require('../backend/cloudfunctions/cardlink-api/contract.cjs');
test('cloud function validates V1.6 claim preview and confirm payloads',()=>{
  assert.equal(validateRequest({action:'claims.preview',p:{carId:'c1',quantities:{m1:1},commandId:'cmd'}}).ok,true);
  assert.equal(validateRequest({action:'claims.confirm',p:{carId:'c1',quantities:{m1:1},commandId:'cmd',revision:2,digest:'abc'}}).ok,true);
  assert.equal(validateRequest({action:'claims.confirm',p:{carId:'c1',quantities:{m1:1},commandId:'cmd',revision:2}}).code,'STALE_PREVIEW');
  assert.equal(validateRequest({action:'claims.preview',p:{carId:'c1',quantities:[],commandId:'cmd'}}).code,'INVALID_QUANTITY');
});
test('unknown actions and missing fields fail closed',()=>{
  assert.equal(validateRequest({action:'debug.dropAll',p:{}}).code,'UNKNOWN_ACTION');
  assert.equal(validateRequest({action:'cars.publish',p:{title:'x'}}).code,'INVALID_PAYLOAD');
});
test('billing and proof actions keep stable payload names',()=>{
  assert.equal(validateRequest({action:'payments.submit',p:{billIds:['b1'],method:'WECHAT',actualAmountCents:100,proofFileId:'cloud://p',commandId:'c1'}}).ok,true);
  assert.equal(validateRequest({action:'sets.reduce',p:{carId:'c1',targetCount:3,reason:'缩减',commandId:'c4'}}).ok,true);
  assert.equal(validateRequest({action:'sets.reduce',p:{carId:'c1',reason:'缩减',commandId:'c4'}}).code,'INVALID_REDUCE');
  assert.equal(validateRequest({action:'payments.review',p:{receiptId:'r1',approve:false,commandId:'c2'}}).ok,true);
  assert.equal(validateRequest({action:'files.begin',p:{purpose:'PAYMENT_PROOF',mimeType:'image/png',sizeBytes:20,commandId:'c3'}}).ok,true);
  assert.equal(validateRequest({action:'payments.submit',p:{billIds:[],method:'WECHAT',actualAmountCents:100,proofFileId:'cloud://p',commandId:'c1'}}).code,'INVALID_PAYMENT');
});
