'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const sql=read('backend/cardlink-web-c2.sql'),ui=read('frontend/billing.js'),app=read('frontend/app.js');
test('C2 only exposes atomic lock and automatic billing to new UI',()=>{
 assert.match(app,/billRpc\('sets.lock'/);
 assert.doesNotMatch(ui,/billRpc\('bills.issue'|billingIssuePage/);
 assert.ok(sql.indexOf("locked_result:=jsonb_build_object")<sql.indexOf("public.cl_web_c1('bills.issue'"));
 assert.match(sql,/cl_web_c2_commands/);
});
test('C2 private proof storage has direct grants revoked and explicitly scoped read',()=>{
 assert.match(sql,/image_bytes bytea/);
 assert.match(sql,/alter table public.cl_web_payment_proofs enable row level security/);
 assert.match(sql,/revoke all on table public.cl_web_payment_proofs/);
 assert.match(sql,/x.user_uid=actor or x.owner_uid=actor/);
 assert.match(sql,/case when p_action='proof.submit' then x.user_uid=actor else x.owner_uid=actor end/);
 assert.match(sql,/where status='PENDING'/);
 assert.ok(!sql.includes("'image_bytes',"));
});
test('C2 review transitions preserve evidence and stale amounts are rejected',()=>{
 for(const token of ["'PENDING_REVIEW'","'APPROVED'","'REJECTED'","expected is distinct from b.active_cents","confirmed_cents=proof.submitted_cents","'PROOF_REJECTED'"])assert.ok(sql.includes(token),token);
 for(const token of ['上传付款凭证','重新上传凭证','核款通过','驳回凭证',"billRpc('proof.get'","billRpc('proof.submit'","billRpc('proof.review'"])assert.ok(ui.includes(token),token);
});
