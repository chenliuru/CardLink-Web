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
    "b2Rpc('orders.cancel'", "billRpc('sets.lock'", "b2Rpc('sets.reduce'", '实时排表', '分批锁车', '减少套数',
    "class:'claim-stepper'", '预览上车', '当前排表'
  ]) assert.ok(app.includes(token), `missing UI token: ${token}`);
  assert.match(app, /const claimBox=c\.is_owner\?null:claimForm\(c,byMember,selection\);/);
  assert.doesNotMatch(app.slice(app.indexOf('function claimForm(')), /button\('预览排位'/);
});

function harness({plans,confirmReplies=[],latest}){
  const vm=require('node:vm'), calls=[],notices=[],refreshed=[];
  const node=(tag,props={},...children)=>({
    tag,...props,children:children.flat(Infinity).filter(x=>x!=null),disabled:!!props.disabled,textContent:'',
    append(...items){this.children.push(...items.flat(Infinity).filter(x=>x!=null));},
    replaceChildren(...items){this.children=items.map(x=>typeof x==='object'&&x!==null?x:String(x));},
    addEventListener(){},focus(){},showModal(){this.open=true;},close(){this.open=false;}
  });
  const find=(n,p)=>n&&typeof n==='object'?(p(n)?n:n.children?.map(x=>find(x,p)).find(Boolean)):undefined;
  const text=n=>typeof n==='object'&&n?String(n.textContent||'')+(n.children||[]).map(text).join(' '):String(n??'');
  let uuid=0;
  const c={id:'test',set_count:2,sets:[{no:1,state:'open'},{no:2,state:'open'}],members:[{name:'1',price_cents:3000},{name:'2',price_cents:2500}],claims:[]};
  const ctx=vm.createContext({el:node,button:(label,fn,cls)=>node('button',{class:cls,onClick:fn},label),cash:n=>'¥'+(n/100).toFixed(2),crypto:{randomUUID:()=>String(++uuid)},
    b2Rpc:async(action,p)=>{calls.push({action,p});if(action==='claims.preview'){const res=plans.shift();if(res instanceof Error)throw res;return res;}if(action==='detail')return latest||c;if(action==='claims.confirm'){const res=confirmReplies.shift();if(res instanceof Error)throw res;return res||{results:[{member_ids:['1'],kind:'VACANT',set_no:1}]};}throw Error(action);},
    detail:async(id)=>refreshed.push(id),tell:s=>notices.push(s)
  });
  vm.runInContext(app.slice(app.indexOf('function setLabel('),app.indexOf('async function detail('))+app.slice(app.indexOf('function claimBoard(c)')),ctx);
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
  const confirm=h.button('预览上车'),plus=h.byAria('1增加数量'),minus=h.byAria('1减少数量');
  assert.equal(confirm.disabled,true);assert.equal(minus.disabled,true);
  assert.equal(h.byAria('1上车数量').textContent,'0');
  plus.onClick();plus.onClick();minus.onClick();
  assert.equal(h.byAria('1上车数量').textContent,'1');assert.equal(confirm.disabled,false);
  assert.match(h.text(h.form),/¥30.00/);
  await confirm.onClick();
  assert.equal(h.dialog.open,true);assert.equal(h.calls.length,1);assert.equal(h.calls[0].action,'claims.preview');
  assert.ok(h.button('确认上车'));assert.match(h.text(h.dialog),/可上车 1 张/);assert.doesNotMatch(h.text(h.dialog),/\b(?:null|undefined)\b/);
  await h.button('确认上车').onClick();
  assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','claims.confirm']);
  assert.equal(h.calls[1].p.commandId,h.calls[0].p.commandId);
  assert.equal(h.calls[1].p.revision,1);assert.equal(h.dialog.open,false);
  assert.equal(h.refreshed.length,1);assert.match(h.notices.at(-1),/上车成功/);
});

test('fully rejected claim shows the latest live board and cannot submit',async()=>{
  const latest={id:'test',sets:[{no:1,state:'open'}],members:[{name:'1',price_cents:3000},{name:'2',price_cents:2500}],claims:[{set_no:1,user_name:'小林',status:'ACTIVE',member_ids:['1']}]};
  const h=harness({plans:[plan(2,[failed],0,0)],latest});
  h.byAria('1增加数量').onClick();h.byAria('2增加数量').onClick();await h.button('预览上车').onClick();
  assert.doesNotMatch(h.text(h.dialog),/\b(?:null|undefined)\b/);assert.match(h.text(h.dialog),/上车失败/);assert.match(h.text(h.dialog),/当前排表/);assert.match(h.text(h.dialog),/小林/);assert.match(h.text(h.dialog),/空位/);
  assert.equal(h.button('确认上车'),undefined);assert.equal(h.button('确认可上车的组合'),undefined);
  assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','detail']);
  await h.button('返回调整').onClick();
  assert.equal(h.dialog.open,false);assert.equal(h.byAria('1上车数量').textContent,'1');
});

test('partially successful groups require explicit approval and show rejected group and actual board',async()=>{
  const partial=[good,failed],h=harness({plans:[plan(3,partial,1,3000)],confirmReplies:[{results:partial}]});
  h.byAria('1增加数量').onClick();h.byAria('1增加数量').onClick();h.byAria('2增加数量').onClick();await h.button('预览上车').onClick();
  assert.doesNotMatch(h.text(h.dialog),/\b(?:null|undefined)\b/);assert.match(h.text(h.dialog),/部分组合可上车/);assert.match(h.text(h.dialog),/未排入/);assert.match(h.text(h.dialog),/当前排表/);
  assert.equal(h.button('确认上车'),undefined);assert.equal(h.calls.filter(x=>x.action==='claims.confirm').length,0);
  await h.button('确认可上车的组合').onClick();
  const request=h.calls.find(x=>x.action==='claims.confirm');assert.equal(request.p.digest,'d3');assert.equal(request.p.quantities['1'],2);assert.equal(h.refreshed.length,1);
});

test('stale confirmation displays changed placement and never silently submits it',async()=>{
  const squeeze={kind:'SQUEEZE',set_no:2,member_ids:['1'],victim:{user_name:'小林',member_ids:['1']}};
  const h=harness({plans:[plan(1,[good],1,3000),plan(2,[squeeze],1,3000)],confirmReplies:[new Error('STALE_PREVIEW'),{results:[squeeze]}]});
  h.byAria('1增加数量').onClick();await h.button('预览上车').onClick();await h.button('确认上车').onClick();
  assert.match(h.text(h.dialog),/排表已变化/);assert.match(h.text(h.dialog),/小林/);assert.match(h.text(h.dialog),/当前排表/);
  assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','claims.confirm','claims.preview','detail']);
  await h.button('确认上车').onClick();
  assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','claims.confirm','claims.preview','detail','claims.confirm']);
  assert.equal(h.calls[4].p.revision,2);assert.equal(h.calls[4].p.commandId,'2');
});

test('pricing template retains group/member pricing only, not the car or its orders',()=>{
  const vm=require('node:vm'),source=app.slice(app.indexOf('function pricingTemplate('),app.indexOf('function createForm('));
  const ctx=vm.createContext({});vm.runInContext(source,ctx);
  const rate={id:'old',title:'old title',artist:'TWS',price_mode:'rate',total_cents:10000,set_count:3,members:[{name:'1',rate_units:15000,price_cents:6000},{name:'2',rate_units:10000,price_cents:4000}],face:'data:image/jpeg;base64,test',claims:[{id:'old-claim'}]};
  const run=c=>JSON.parse(JSON.stringify(ctx.pricingTemplate(c)));
  assert.deepEqual(run(rate),{artist:'TWS',price_mode:'rate',total_cents:null,members:[{name:'1',rate_units:15000},{name:'2',rate_units:10000}]});
  assert.deepEqual(run({...rate,price_mode:'manual'}),{artist:'TWS',price_mode:'manual',total_cents:10000,members:[{name:'1',price_cents:6000},{name:'2',price_cents:4000}]});
});
test('append sets is separate from pricing and preserves historical set identifiers',()=>{
  assert.ok(app.includes("b2Rpc('sets.expand'"));
  assert.ok(app.includes("button('复制调价开新车',()=>createForm(null,c))"));
  assert.ok(app.includes("button('复制为新车',()=>createForm(c))"));
  assert.ok(sql.includes("p_action='sets.expand'"));
  assert.ok(sql.includes('max(s.set_no)'));
  assert.ok(sql.includes("clock_timestamp()>=car.cutoff"));
  assert.ok(sql.includes("'sets.cutoff','sets.expand'"));
});
test('list renders picture placeholder and loads permission-checked detail for both groups',()=>{
  assert.ok(app.includes("class:'car-thumb','data-car-id':c.id"));
  assert.ok(app.includes("b2Rpc('detail',{id:holder.dataset.carId})"));
  assert.ok(app.includes("holder.replaceChildren(img)"));
  assert.ok(app.includes("ownerCars.length?carSearch(switchSections"));
  assert.ok(app.includes("groups.participated.forEach("));
  assert.ok(app.includes("participatedOwners.values()"));
  assert.ok(app.includes("owner.cars.map(groupCard)"));
  assert.ok(app.includes("groups.invited.map(groupCard)"));
});

test('each member quantity is capped at the published number of sets',()=>{
  const h=harness({plans:[]});const plus=h.byAria('1增加数量');
  plus.onClick();plus.onClick();plus.onClick();
  assert.equal(h.byAria('1上车数量').textContent,'2');
  assert.equal(plus.disabled,true);
  assert.equal(h.byAria('2增加数量').disabled,false);
  h.byAria('1减少数量').onClick();
  assert.equal(plus.disabled,false);
  assert.match(h.text(h.form),/每位成员最多选择 2 张/);
});

test('all known owner cars are grouped by stable reference including old and participated cars',()=>{
 const vm=require('node:vm'),ctx=vm.createContext({});
 vm.runInContext(app.slice(app.indexOf('function partitionCars('),app.indexOf('async function home(){')),ctx);
 const result=ctx.partitionCars([
  {id:'owned',is_owner:true},
  {id:'first',owner_name:'同名',followed_owner_ref:'first',is_participant:true,is_invited:true},
  {id:'old',owner_name:'同名',followed_owner_ref:'first',is_followed_new:false},
  {id:'new',owner_name:'同名',followed_owner_ref:'first',is_followed_new:true},
  {id:'invited-new',owner_name:'同名',followed_owner_ref:'first',is_followed_new:true,is_invited:true},
  {id:'other-known',owner_name:'同名',followed_owner_ref:'other-known',is_participant:true},
  {id:'invite',owner_name:'陌生',is_invited:true}]);
 assert.deepEqual(Array.from(result.mine,c=>c.id),['owned']);
 assert.deepEqual(Array.from(result.participated,c=>c.id),['first','other-known']);
 assert.deepEqual(Array.from(result.invited,c=>c.id),['invite']);
 assert.equal(result.owners.length,2);
 assert.deepEqual(Array.from(result.owners[0].cars,c=>c.id),['first','old','new','invited-new']);
 assert.deepEqual(Array.from(result.owners[1].cars,c=>c.id),['other-known']);
});
test('followed car access and invite sharing stay server authorized',()=>{
 assert.ok(sql.includes('h.user_uid=actor and hc.owner_uid<>actor'));
 assert.ok(sql.includes('where c.owner_uid=actor or f.owner_ref is not null'));
 assert.ok(sql.includes('(h.car_id=c.id or hc.owner_uid=c.owner_uid)'));
 assert.doesNotMatch(sql,/h\.created_at<=c\.created_at/);
 assert.ok(sql.includes("'invite',car.invite"));
 assert.ok(sql.includes("where c.invite=(p->>'invite')::uuid"));
 assert.ok(app.includes("const share=c.invite&&c.set_count>0?CardLinkCars.inviteLink"));
 assert.ok(app.includes("button('分享车次',shareCar"));
});

test('closed car shows archival notice instead of a quantity selector',()=>{
 const vm=require('node:vm'),ctx=vm.createContext({el:(tag,props,...children)=>({tag,props,children})});
 vm.runInContext(app.slice(app.indexOf('function claimForm(')),ctx);
 const result=ctx.claimForm({cutoff:'2000-01-01T00:00:00Z',sets:[{state:'open'}]});
 assert.match(result.children[0],/已截车/);
});

function sharingHarness({clipboard='success',legacy=true}={}){
 const vm=require('node:vm'),writes=[],legacyWrites=[],focus=[];
 const node=(tag,props={},...children)=>({tag,...props,children:children.flat(Infinity),textContent:'',hidden:!!props.hidden,
  focus(){focus.push(tag);},select(){this.selected=true;},setSelectionRange(){},remove(){this.removed=true;}});
 const previous={focus(){focus.push('previous');}};
 let buffer;
 const doc={activeElement:previous,body:{append(n){buffer=n;}},execCommand(command){assert.equal(command,'copy');legacyWrites.push(buffer.value);return legacy;}};
 const navigator={share(){throw Error('must not invoke native share');}};
 if(clipboard!=='missing')navigator.clipboard={async writeText(value){writes.push(value);if(clipboard==='denied')throw Error('denied');}};
 const ctx=vm.createContext({el:node,button:(label,fn,cls)=>node('button',{class:cls,onClick:fn},label),navigator,document:doc});
 vm.runInContext(app.slice(app.indexOf('function legacyCopyLink('),app.indexOf('async function detail(')),ctx);
 const link='https://example.test/web-b2/?invite=some-token';
 const box=ctx.shareControl(link),line=box.children[0],share=line.children[0],feedback=line.children[1],manual=box.children[1];
 return {link,box,share,feedback,manual,writes,legacyWrites,focus,get buffer(){return buffer;}};
}

test('one share control directly copies invite URL with inline success feedback',async()=>{
 const h=sharingHarness();
 assert.equal(h.manual.hidden,true);
 await h.share.onClick();
 assert.deepEqual(h.writes,[h.link]);assert.deepEqual(h.legacyWrites,[]);
 assert.equal(h.feedback.textContent,'邀请链接已复制');assert.equal(h.manual.hidden,true);
 assert.equal((app.match(/button\('分享车次'/g)||[]).length,1);
 assert.doesNotMatch(app,/navigator\.share|分享车次'\),el\('p'|复制邀请链接|shareBox/);
 assert.equal((app.match(/share\?shareControl\(share\):null/g)||[]).length,1);
});

test('sharing falls back to legacy clipboard when modern clipboard is absent or denied',async()=>{
 for(const clipboard of ['missing','denied']){
  const h=sharingHarness({clipboard});await h.share.onClick();
  assert.deepEqual(h.legacyWrites,[h.link]);assert.equal(h.buffer.removed,true);
  assert.equal(h.feedback.textContent,'邀请链接已复制');assert.equal(h.manual.hidden,true);
 }
});

test('clipboard failure reveals selectable invitation URL without falsely reporting success',async()=>{
 const h=sharingHarness({clipboard:'denied',legacy:false});await h.share.onClick();
 assert.equal(h.feedback.textContent,'无法自动复制，请长按下方链接复制。');
 assert.equal(h.manual.value,h.link);assert.equal(h.manual.hidden,false);assert.equal(h.manual.selected,true);
});

test('E1.10.3 ambiguous claim stays on the original command even after another error',async()=>{
 const h=harness({plans:[plan(1,[good],1,3000)],confirmReplies:[new Error('network timeout'),new Error('STALE_PREVIEW'),{results:[good]}]});
 h.byAria('1增加数量').onClick();await h.button('预览上车').onClick();await h.button('确认上车').onClick();
 assert.match(h.text(h.dialog),/上车结果待核对/);assert(!h.button('返回修改'));assert(h.dialog.open);
 await h.button('核对本次上车').onClick();assert.match(h.text(h.dialog),/上车结果待核对/);
 await h.button('核对本次上车').onClick();
 assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','claims.confirm','claims.confirm','claims.confirm']);
 assert.deepEqual(h.calls[1].p,h.calls[2].p);assert.deepEqual(h.calls[1].p,h.calls[3].p);
 assert.equal(h.byAria('1上车数量').textContent,'0');assert.equal(h.refreshed.length,1);
});
test('E1.10.3 leaving ambiguous claim clears selections and only reads board',async()=>{
 const h=harness({plans:[plan(1,[good],1,3000)],confirmReplies:[new Error('network timeout')]});
 h.byAria('1增加数量').onClick();await h.button('预览上车').onClick();await h.button('确认上车').onClick();
 await h.button('返回核对排表').onClick();
 assert.equal(h.byAria('1上车数量').textContent,'0');assert(h.button('预览上车').disabled);
 assert.deepEqual(h.calls.map(x=>x.action),['claims.preview','claims.confirm']);assert.equal(h.refreshed.length,1);
 assert.match(h.notices.at(-1),/不要重复上车/);
});

test('squeeze preview shows actual candidate set, vacancy count and whole-group relocation',async()=>{
 const result={kind:'SQUEEZE',member_ids:['1','2'],set_no:6,vacant_before:5,victim:{user_name:'模拟车员',member_ids:['1'],move_to_set:8}};
 const h=harness({plans:[plan(1,[result],2,5500)],confirmReplies:[{results:[{...result,victim:undefined}]}]});
 h.byAria('1增加数量').onClick();h.byAria('2增加数量').onClick();
 await h.button('预览上车').onClick();
 assert.match(h.text(h.dialog),/第6套 · 挤位前 5 个空位/);
 assert.match(h.text(h.dialog),/整组移至第8套/);
 await h.button('确认上车').onClick();
 assert.equal(h.calls[1].p.digest,'d1');assert.equal(h.dialog.open,false);
});
test('cross-set vacancy rows display actual sets and preserve original quantities',async()=>{
 const results=[{kind:'VACANT',member_ids:['1'],set_no:2,split:true},{kind:'VACANT',member_ids:['2'],set_no:3,split:true}];
 const h=harness({plans:[plan(1,results,2,5500)],confirmReplies:[{results}]});
 h.byAria('1增加数量').onClick();h.byAria('2增加数量').onClick();
 await h.button('预览上车').onClick();
 assert.match(h.text(h.dialog),/跨套补位 1/);assert.match(h.text(h.dialog),/第2套/);assert.match(h.text(h.dialog),/第3套/);
 await h.button('确认上车').onClick();
 assert.equal(h.calls[1].p.quantities['1'],1);assert.equal(h.calls[1].p.quantities['2'],1);assert.equal(h.dialog.open,false);
});
