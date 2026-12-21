'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const sql=read('backend/cardlink-web-d1.sql'),ui=read('frontend/fulfillment.js'),app=read('frontend/app.js'),html=read('frontend/index.html');

test('D1 keeps fulfillment tables private and grants only the RPC',()=>{
 for(const token of ['cl_web_fulfillment_events','cl_web_arrivals','cl_web_d1_commands','cl_web_d1(p_action text','progress.list','progress.add','arrival.mark','grant execute on function public.cl_web_d1'])assert.ok(sql.includes(token),token);
 assert.match(sql,/alter table public\.%I enable row level security/);
 assert.match(sql,/revoke all on table public\.%I from public/);
 assert.match(sql,/revoke all on function public\.cl_web_d1\(text,jsonb\) from public,anon,authenticated/);
});
test('D1 only exposes progress to the owner or a participant',()=>{
 assert.match(sql,/if car\.owner_uid<>actor and not exists\(/);
 assert.match(sql,/where x\.car_id=car_id and x\.user_uid=actor/);
 assert.match(sql,/a\.car_id=car_id and \(car\.owner_uid=actor or a\.user_uid=actor\)/);
});
test('D1 arrival records are idempotent and calculate storage deadlines',()=>{
 for(const token of ['unique(claim_id,member_name)','on conflict\(claim_id,member_name\)','storage_due_at','storage_mode=\'latest\'','status=\'IN_STORAGE\''])assert.ok(sql.includes(token),token);
 assert.match(sql,/if not found or not \(claim\.member_ids \? member_name\) then raise exception/);
 assert.match(sql,/perform pg_advisory_xact_lock/);
});
test('D1 frontend exposes owner progress and member arrival views',()=>{
 for(const token of ['打开采购与到货','记录采购进度','标记到货','我的到货','d1Rpc','progress.list','arrival.mark'])assert.ok(ui.includes(token)||app.includes(token),token);
 assert.match(app,/fulfillmentEntry\(c\)/);
 assert.match(html,/fulfillment\.js\?v=d1-fulfillment-20261221/);
});
