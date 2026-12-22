'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const app=read('frontend/app.js'),billing=read('frontend/billing.js'),sql=read('backend/cardlink-web-c1.sql');
test('C1 ledger derives amounts from server locked claims and preserves unique historical lines',()=>{
 for(const token of ['s.locked_at is not null',"s.state in ('locked','partial_cancelled')","cl.status='ACTIVE'","(m.value->>'price_cents')::bigint",'unique(claim_id,member_name)','cl_web_c1_eligible(cid,selected_sets)','账单范围已变化，请重新预览','pg_advisory_xact_lock','FOR UPDATE'.toLowerCase()])assert.ok(sql.includes(token),token);
});
test('C1 bill authorization does not follow invitation access and preserves cancellation events',()=>{
 for(const token of ["x.owner_uid=actor","x.user_uid=actor","revoke all on table public.%I from public, anon, authenticated","'CLAIM_CANCELLED'","'PRIVATE_RESOLVED'","'MANUAL_PAID'","expected is distinct from b.active_cents","when b.status in ('PAID','PENDING_REVIEW') then b.status"])assert.ok(sql.includes(token),token);
 assert.doesNotMatch(sql,/cl_web_car_access|cl_web_faces/);
});
test('C1 UI metrics exclude cancelled liabilities and distinguish historical confirmation',()=>{
 const ctx=vm.createContext({});vm.runInContext(billing,ctx);
 const bills=[{status:'PAID',active_cents:600,confirmed_cents:1200,private_resolution:'PENDING'},{status:'UNPAID',active_cents:400},{status:'CANCELLED',active_cents:0},{status:'NO_PAYMENT',active_cents:0},{status:'PENDING_REVIEW',active_cents:200}];
 assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("billTotals(bills)",Object.assign(ctx,{bills})))),{due:600,confirmed:1200,active:1200,pending:1});
});
test('C1 client retains car detail and adds role scoped bill pages without payment provider',()=>{
 const nav=read('frontend/navigation.js');
 assert.match(nav,/\['bill',owner\?'核款':'我的账单',\(\)=>billsPage\(view\)\]/);
 assert.match(nav,/\['账单','我的账单',.*?=>billsPage\('member'\)/);
 assert.match(nav,/\['车主管理','核款工作台',.*?=>billsPage\('owner'\)/);
 assert.ok(app.includes('billingCarControls(c,byMember)'));
 assert.ok(app.includes("billRpc('sets.lock'"));
 assert.doesNotMatch(billing,/billingIssuePage|billRpc\('bills\.issue/);
 assert.ok(billing.includes("expectedCents:b.active_cents"));
 assert.doesNotMatch(billing,/navigator\.share|paymentProvider|proofFile/);
});
