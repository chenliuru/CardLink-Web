'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const sql=read('backend/cardlink-web-c2-4.sql'),ui=read('frontend/billing.js'),app=read('frontend/app.js');

test('C2.4 private payment settings are owner-scoped and image bytes are protected',()=>{
 for(const token of ['cl_web_payment_settings','cl_web_notifications','payment.save','payment.clear','payment.get','notifications.list','notifications.read','revoke all on table public.%I','grant execute on function public.cl_web_c24'])assert.ok(sql.includes(token),token);
 assert.match(sql,/owner_uid<>actor then raise exception '无权查看收款信息'/);
 assert.match(sql,/image_bytes bytea check/);
 assert.doesNotMatch(sql,/on conflict\(owner_uid\)/);
 assert.match(sql,/update public\.cl_web_payment_settings as s/);
 assert.match(sql,/if not found then\s+insert into public\.cl_web_payment_settings/);
});
test('C2.4 merged payment keeps original bills and enforces same owner pending review',()=>{
 for(const token of ['cl_web_payment_batches','cl_web_payment_batch_lines','batch.preview','batch.submit','batch.review','PENDING_REVIEW','已有待核款凭证','跨车主账单不能合并','BATCH_PROOF_SUBMITTED','BATCH_PROOF_APPROVED','BATCH_PROOF_REJECTED'])assert.ok(sql.includes(token),token);
 assert.match(sql,/update public\.cl_web_bills x set status='PENDING_REVIEW'/);
 assert.match(sql,/update public\.cl_web_bills x set status='PAID'/);
 assert.match(sql,/from public\.cl_web_bills x where x\.id=any\(bill_ids\) and x\.user_uid=actor/);
 for(const token of ['合并付款','batch-bill-choice','batch.submit','batch.review','通过','重新上传凭证'])assert.ok(ui.includes(token),token);
});
test('C2.4 extra bill derives participant from an existing owner bill',()=>{
 assert.match(sql,/sourceBillId/);
 assert.match(sql,/select x\.car_id,x\.user_uid into car_id,user_uid/);
 assert.match(sql,/values\(car_id,actor,user_uid,'EXTRA'/);
 for(const token of ['创建补款','extra.create','sourceBillId'])assert.ok(ui.includes(token),token);
});
test('C2.4 frontend exposes owner settings and member payment info without changing login',()=>{
 for(const token of ['收款信息','paymentSettingsPage','查看车主收款信息','设置收款信息','c24Rpc','notifications.list','notifications.read'])assert.ok(ui.includes(token)||app.includes(token),token);
 assert.doesNotMatch(app,/cloud\.callFunction/);
});
test('C2.4 member bills expose owner identity and payment details for review bills',()=>{
 assert.match(read('backend/cardlink-web-c1.sql'),/'owner_uid',x\.owner_uid/);
 assert.match(ui,/\['UNPAID','REJECTED','PENDING_REVIEW'\]\.includes\(b\.status\)/);
 assert.match(ui,/const billActive=b=>\['UNPAID','REJECTED','PENDING_REVIEW','PAID'\]\.includes\(b\.status\)/);
 assert.match(ui,/查看车主收款信息/);
});
test('C2.4 bill metrics are clickable and due bills are grouped by owner',()=>{
 for(const token of ['bill-metric','bill-owner-group','onFilter','按车主分组','合并本组待付款'])assert.ok(ui.includes(token),token);
 assert.match(ui,/f==='DUE'/);
 assert.match(ui,/scope\|\|root/);
});
test('C2.4 owner entry and participated cars are grouped by owner',()=>{
 assert.match(read('frontend/navigation.js'),/设置收款信息/);
 assert.match(app,/设置 \/ 查看收款信息/);
 assert.match(ui,/viewOwnerPaymentForCar/);
 assert.match(app,/车主收款信息/);
 assert.match(app,/participatedOwners/);
 assert.match(app,/car\.followed_owner_ref\|\|car\.id/);
 assert.doesNotMatch(app,/car\.followed_owner_ref\|\|[^;]*car\.owner_name/);
 assert.match(app,/activeCars=owner\.cars\.filter\(car=>Number\(car\.set_count\)>0\)/);
});
