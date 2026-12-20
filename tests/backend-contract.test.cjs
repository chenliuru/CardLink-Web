const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const sql = fs.readFileSync(path.join(root, 'backend/cardlink-beta.sql'), 'utf8');
const billingSql = fs.readFileSync(path.join(root, 'backend/cardlink-v161-billing.sql'), 'utf8');
const web = fs.readFileSync(path.join(root, 'backend/web/beta.js'), 'utf8');

assert.match(sql, /extension_status text not null default 'none'/);
assert.match(sql, /p_action='request_extension'/);
assert.match(sql, /p_action='review_extension'/);
assert.match(sql, /extension_days\+coalesce\(extension_requested_days,0\)/);
assert.match(sql, /'base_due',ar\.storage_until/);
assert.match(sql, /'has_bill',exists\(select 1 from public\.cl_bill_items/);
assert.ok(sql.indexOf('alter table public.cl_claims add column if not exists extension_status') < sql.indexOf('create index if not exists cl_claim_extension_idx'), 'extension index must follow additive columns');
assert.match(web, /requestExtensionForm/);
assert.match(web, /rpc\('request_extension'/);
assert.match(web, /rpc\('review_extension'/);
assert.match(billingSql, /create table if not exists public\.cl_v16_bills/);
assert.match(billingSql, /create table if not exists public\.cl_v16_payment_receipts/);
assert.match(billingSql, /proof_file_id text not null/);
assert.match(billingSql, /create table if not exists public\.cl_v16_commands/);
assert.doesNotMatch(billingSql, /proof text/);

console.log('PASS: cloud web extension contract keeps additive schema, due-date fields and RPC actions aligned');
