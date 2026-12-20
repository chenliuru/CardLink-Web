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
  assert.match(app, /commandId:current\.commandId/);
  assert.match(app, /const claimBox=claimForm\(c\);/);
  assert.match(app, /车主也可以认领自己的成员/);
});

test('B2 confirmation sends the user-reviewed preview and stops on changed placement', async () => {
  const vm = require('node:vm');
  const calls=[], buttons=[], inputs=[], notices=[];
  const node=(tag,props,...children)=>({tag,...props,children,append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items}});
  let attempt=0, uuid=0;
  const ctx=vm.createContext({
    el:node, cash:n=>'¥'+n/100,
    input:(id,value,type,extra)=>{const input={id,value,type,...extra,addEventListener(_,fn){this.change=fn;}};inputs.push(input);return input;},
    button:(label,fn)=>{const b={label,fn,disabled:false};buttons.push(b);return b;},
    crypto:{randomUUID:()=>String(++uuid)},
    b2Rpc:async(action,p)=>{
      calls.push({action,p});
      if(action==='claims.preview'){attempt++;return {revision:attempt,digest:'d'+attempt,accepted_count:1,price_cents:3000,results:[{member_ids:['1'],kind:attempt===1?'VACANT':'SQUEEZE',set_no:attempt}]};}
      if(p.revision===1)throw Error('STALE_PREVIEW');
      return {ok:true};
    },detail:async()=>{},tell:s=>notices.push(s)
  });
  vm.runInContext(app.slice(app.indexOf('function claimForm(c)')),ctx);
  vm.runInContext("claimForm({id:'test',sets:[{state:'open'}],members:[{name:'1'}]})",ctx);
  const preview=buttons.find(b=>b.label==='预览排位'),confirm=buttons.find(b=>b.label==='确认认领');
  assert.equal(inputs[0].value,'0');assert.equal(preview.disabled,true);assert.equal(confirm.disabled,true);
  inputs[0].value='1';inputs[0].change();await preview.fn();assert.equal(confirm.disabled,false);
  await confirm.fn();
  assert.deepEqual(calls.map(x=>x.action),['claims.preview','claims.confirm','claims.preview']);
  assert.equal(calls[1].p.revision,1);assert.match(notices.at(-1),/再次确认/);
  await confirm.fn();
  assert.deepEqual(calls.map(x=>x.action),['claims.preview','claims.confirm','claims.preview','claims.confirm']);
  assert.equal(calls[3].p.revision,2);assert.equal(calls[3].p.commandId,'2');
  assert.match(notices.at(-1),/已提交/);
});
