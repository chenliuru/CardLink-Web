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
test('D1 corrective migration adds the missing business-key index and keeps the newest legacy duplicate',()=>{
 const fix=read('backend/cardlink-web-d1-fix.sql');
 assert.match(fix,/delete from public\.cl_web_arrivals a[\s\S]*using public\.cl_web_arrivals b/);
 assert.match(fix,/create unique index if not exists cl_web_arrivals_claim_member_uidx/);
 assert.match(fix,/cl_web_arrivals_claim_member_key/);
 assert.match(fix,/Backfill cards for cars that reached ARRIVED/);
 assert.match(fix,/on conflict on constraint cl_web_arrivals_claim_member_key do update/);
});
test('D1 progress is sequential and ARRIVED bulk-creates per-card arrivals',()=>{
 const fix=read('backend/cardlink-web-d1-fix.sql');
 for(const token of ["stage_order text[]:=array['ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED','CLOSED']",'采购进度必须按顺序记录',"if stage='ARRIVED' then",'jsonb_array_elements_text(claim.member_ids)'])assert.ok(fix.includes(token),token);
 assert.match(fix,/current_stage/);
});
test('D1 frontend exposes owner progress and member arrival views',()=>{
 for(const token of ['下单与到货','记录下单与到货进度','标记到货','我的到货','d1Rpc','progress.list','arrival.mark'])assert.ok(ui.includes(token)||app.includes(token),token);
 assert.match(app,/fulfillmentEntry\(c\)/);
 assert.match(html,/fulfillment\.js\?v=e1-10-0-20261226/);
 assert.match(ui,/记录下一节点/);
 assert.match(ui,/d1-partial-choice/);
 assert.match(ui,/nextStages/);
 assert.match(ui,/next_stage/);
});
test('D1.2 progress supports controlled skip and latest-node undo',()=>{
 const sql2=read('backend/cardlink-web-d1-2.sql');
 for(const token of ['add column if not exists active boolean','progress.skip','progress.undo','只能跳过运输中的部分到货节点','当前没有可撤回的采购节点','coalesce(note,\'\')'])assert.ok(sql2.includes(token),token);
 for(const token of ['skipFulfillmentProgress','undoFulfillmentProgress','撤回最近节点','d1-progress-actions','可选部分到货','d1-partial-choice'])assert.ok(ui.includes(token),token);
});

test('D1.4 requires a private order screenshot and lets participants view it',()=>{
 const sql3=read('backend/cardlink-web-d1-3.sql');
 for(const token of ['cl_web_fulfillment_proofs','orderproof.get','已下单必须上传 JPEG 下单截图','image_bytes','order_proof'])assert.ok(sql3.includes(token),token);
 for(const token of ['d1-order-proof-file','orderProof','查看下单截图'])assert.ok(ui.includes(token),token);
 assert.match(sql3,/无权查看下单截图/);
});


test('D1.4.1 ends procurement at ARRIVED and hides legacy CLOSED',()=>{
 const sql4=read('backend/cardlink-web-d1-3.sql');
 assert.match(sql4,/stage_order text\[\]:=array\['ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED'\]/);
 assert.match(sql4,/stage='CLOSED' and coalesce\(active,true\)/);
 assert.doesNotMatch(sql4,/stage not in \('ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED','CLOSED'\)/);
 assert.match(sql4,/下一阶段为发货进度/);
 assert.doesNotMatch(ui,/删除采购完成节点/);
 assert.match(ui,/下一阶段为发货进度/);
});
