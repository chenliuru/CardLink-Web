'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const sql = fs.readFileSync(path.join(root, 'backend/cardlink-web-b2.sql'), 'utf8');
const app = fs.readFileSync(path.join(root, 'frontend/app.js'), 'utf8');

test('B2 migration keeps B1 additive and exposes the required RPC actions', () => {
  for (const token of [
    'alter table public.cl_web_cars add column if not exists revision',
    'create table if not exists public.cl_web_claims',
    'create table if not exists public.cl_web_claim_events',
    'create table if not exists public.cl_web_b2_commands',
    'create or replace function public.cl_web_b2(',
    "claims.confirm",
    "p_action='sets.lock'", "p_action='sets.reduce'", "p_action='orders.cancel'", "p_action='sets.cutoff'",
    "raise exception 'STALE_PREVIEW'", "'SQUEEZED_MOVED'", "'SQUEEZED_CANCELLED'",
    "'partial_cancelled'", "'SET_REDUCED'", 'for update', 'cl_web_b2_cutoff_job()', 'CUTOFF_CANCELLED'
  ]) assert.ok(sql.includes(token), `missing SQL token: ${token}`);
});

test('B2 web UI uses server planning, zero defaults, confirmation and lock controls', () => {
  for (const token of [
    "db.rpc('cl_web_b2'", "b2Rpc('claims.preview'", "b2Rpc('claims.confirm'",
    "b2Rpc('orders.cancel'", "b2Rpc('sets.lock'", "b2Rpc('sets.reduce'",  "'0','number'", '实时排表', '分批锁车', '减少套数'
  ]) assert.ok(app.includes(token), `missing UI token: ${token}`);
  assert.match(app, /const requestPreview=async\(\)=>/);
  assert.match(app, /commandId:next\.commandId/);
  assert.match(app, /const claimBox=claimForm\(c\);/);
  assert.match(app, /车主也可以认领自己的成员/);
});
