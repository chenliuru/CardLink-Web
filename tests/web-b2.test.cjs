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

test('B2 web UI uses server planning and a single quantity-confirmation entry', () => {
  for (const token of [
    "db.rpc('cl_web_b2'", "b2Rpc('claims.preview'", "b2Rpc('claims.confirm'",
    "b2Rpc('orders.cancel'", "b2Rpc('sets.lock'", "b2Rpc('sets.reduce'", '实时排表', '分批锁车', '减少套数',
    "class:'claim-stepper'", '确认认领', '当前排表'
  ]) assert.ok(app.includes(token), `missing UI token: ${token}`);
  assert.match(app, /const claimBox=claimForm\(c,byMember\);/);
  assert.doesNotMatch(app.slice(app.indexOf('function claimForm(')), /button\('预览排位'/);
});

function harness({plans,confirmReplies=[],latest}){
  const vm=require('node:vm'), calls=[],notices=[],refreshed=[];
  const node=(tag,props={},...children)=>({
    tag,...props,children:children.flat(Infinity).filter(x=>x!=null),disabled:!!props.disabled,textContent:'',
    append(...items){this.children.push(...items.flat(Infinity).filter(x=>x!=null));},
    replaceChildren(...items){this.children=items.flat(Infinity).filter(x=>x!=null);},
    addEventListener(){},focus(){},showModal(){this.open=true;},close(){this.open=false;}
  });
  const find=(n,p)=>n&&typeof n==='object'?(p(n)?n:n.children?.map(x=>find(x,p)).find(Boolean)):undefined;
  const text=n=>typeof n==='object'&&n?String(n.textContent||'')+(n.children||[]).map(text).join(' '):String(n??'');
  let uuid=0;
  const c={id:'test',sets:[{no:1,state:'open'},{no:2,state:'open'}],members:[{name:'1',price_cents:3000},{name:'2',price_cents:2500}],claims:[]};
  const ctx=vm.createContext({el:node,button:(label,fn,cls)=>node('button',{class:cls,onClick:fn},label),cash:n=>'¥'+(n/100).toFixed(2),crypto:{randomUUID:()=>String(++uuid)},
    b2Rpc:async(action,p)=>{calls.push({action,p});if(action==='claims.preview'){const res=plans.shift();if(res instanceof Error)throw res;return res;}if(action==='detail')return latest||c;if(action==='claims.confirm'){const res=confirmReplies.shift();if(res instanceof Error)throw res;return res||{results:[{member_ids:['1'],kind:'VACANT',set_no:1}]};}throw Error(action);},
    detail:async(id)=>refreshed.push(id),tell:s=>notices.push(s)
  });
  vm.runInContext(app.slice(app.indexOf('function claimBoard(c)')),ctx);
  ctx.c=c; const form=vm.runInContext("claimForm(c)",ctx);
  const button=label=>find(form,n=>n.tag==='button'&&n.children.includes(label));
  const byAria=label=>find(form,n=>n['aria-label']===label);
  const dialog=find(form,n=>n.tag==='dialog');
  return {form,dialog,c,calls,notices,refreshed,button,byAria,text,find};
}
const plan=(rev,results,n,price)=>({revision:rev,digest:'d'+rev,accepted_count:n,price_cents:price,results});
const good={kind:'VACANT',set_no:1,member_ids:['1']};
const failed={kind:'REJECTED',member_ids:['1','2']};

test('quantity defaults to zero, +/- updates totals, and confirmation computes placement once',async()=>{
  const h=harness({plans:[plan(1,[good],1,3000)]});
  const confirm=h.button('确认认领'),plus=h.byAria('1增加数量'),minus=h.byAria('1减少数量');
  assert.equal(confirm.disabled,true);assert.equal(minus.disabled,true);
  assert.equal(h.byAria('1认领数量').textContent,'0');
  plus.onClick();plus.onClick();minus.onClick();
  assert.equal(h.byAria('1认领数量').textContent,'1');assert.equal(confirm.disabled,false);
  assert.match(h.text(h.form),/¥30.00/);
  await confirm.onClick();
  assert.equal(h.dialog.open,true);assert.equal(h.calls.length,1);assert.equal(h.calls[0].action,'claims.preview');
  assert.ok(h.button('确认提交'));assert.match(h.text(h.dialog),/可认领 1 张/);
  await h.button('确认提交').onClick();
  assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','claims.confirm']);
  assert.equal(h.calls[1].p.commandId,h.calls[0].p.commandId);
  assert.equal(h.calls[1].p.revision,1);assert.equal(h.dialog.open,false);
  assert.equal(h.refreshed.length,1);assert.match(h.notices.at(-1),/认领成功/);
});

test('fully rejected claim shows the latest live board and cannot submit',async()=>{
  const latest={id:'test',sets:[{no:1,state:'open'}],members:[{name:'1',price_cents:3000},{name:'2',price_cents:2500}],claims:[{set_no:1,user_name:'小林',status:'ACTIVE',member_ids:['1']}]};
  const h=harness({plans:[plan(2,[failed],0,0)],latest});
  h.byAria('1增加数量').onClick();h.byAria('2增加数量').onClick();await h.button('确认认领').onClick();
  assert.match(h.text(h.dialog),/认领失败/);assert.match(h.text(h.dialog),/当前排表/);assert.match(h.text(h.dialog),/小林/);assert.match(h.text(h.dialog),/空位/);
  assert.equal(h.button('确认提交'),undefined);assert.equal(h.button('确认可认领的组合'),undefined);
  assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','detail']);
  await h.button('返回调整').onClick();
  assert.equal(h.dialog.open,false);assert.equal(h.byAria('1认领数量').textContent,'1');
});

test('partially successful groups require explicit approval and show rejected group and actual board',async()=>{
  const partial=[good,failed],h=harness({plans:[plan(3,partial,1,3000)],confirmReplies:[{results:partial}]});
  h.byAria('1增加数量').onClick();h.byAria('1增加数量').onClick();h.byAria('2增加数量').onClick();await h.button('确认认领').onClick();
  assert.match(h.text(h.dialog),/部分可认领/);assert.match(h.text(h.dialog),/未排入/);assert.match(h.text(h.dialog),/当前排表/);
  assert.equal(h.button('确认提交'),undefined);assert.equal(h.calls.filter(x=>x.action==='claims.confirm').length,0);
  await h.button('确认可认领的组合').onClick();
  const request=h.calls.find(x=>x.action==='claims.confirm');assert.equal(request.p.digest,'d3');assert.equal(request.p.quantities['1'],2);assert.equal(h.refreshed.length,1);
});

test('stale confirmation displays changed placement and never silently submits it',async()=>{
  const squeeze={kind:'SQUEEZE',set_no:2,member_ids:['1'],victim:{user_name:'小林',member_ids:['1']}};
  const h=harness({plans:[plan(1,[good],1,3000),plan(2,[squeeze],1,3000)],confirmReplies:[new Error('STALE_PREVIEW'),{results:[squeeze]}]});
  h.byAria('1增加数量').onClick();await h.button('确认认领').onClick();await h.button('确认提交').onClick();
  assert.match(h.text(h.dialog),/排表已变化/);assert.match(h.text(h.dialog),/小林/);assert.match(h.text(h.dialog),/当前排表/);
  assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','claims.confirm','claims.preview','detail']);
  await h.button('确认提交').onClick();
  assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','claims.confirm','claims.preview','detail','claims.confirm']);
  assert.equal(h.calls[4].p.revision,2);assert.equal(h.calls[4].p.commandId,'2');
});
