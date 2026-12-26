'use strict';
const assert=require('node:assert/strict'),{JSDOM}=require('jsdom'),fs=require('node:fs');
module.exports=async({db,rpc,id,user})=>{
 const read=file=>fs.readFileSync(__dirname+'/../frontend/'+file,'utf8');
 const dom=new JSDOM(read('index.html'),{url:'https://example.test/web-c2/',runScripts:'outside-only'});
 const w=dom.window,d=w.document;
 const call=(action,p={})=>rpc('notifications.'+action,{view:'member',...p},'cl_web_c24');
 const rows=()=>Array.from(d.querySelectorAll('.home-messages .status span'),n=>n.textContent);
 const mark=()=>d.querySelector('.home-messages .status button').click();
 const wait=async(test)=>{for(let n=0;n<300&&!test();n++)await new Promise(resolve=>setTimeout(resolve,4));assert(test())};
 let fail=false,carLoads=0,insertNew=false,marked=0,lastCommand;
 const all=()=>d.querySelector('.home-messages .read-all');
 w.stub={rpc:async(name,{p_action,p})=>{
  if(name==='cl_web_b2'){carLoads++;return {data:[]}}
  if(fail&&p_action==='notifications.read')return {error:{message:'模拟写入失败'}};
  if(p_action==='notifications.readAll'){
   if(fail)return {error:{message:'模拟批量失败'}};
   marked++;lastCommand=p.commandId;
   const data=await rpc(p_action,p,name);
   if(insertNew){
    insertNew=false;
    await db.exec("reset role;insert into cl_web_notifications(recipient_uid,kind) values ('m','刚到的消息');set role authenticated");
   }
   return {data};
  }
  return {data:await rpc(p_action,p,name)};
 }};
 try{
  await db.exec(`begin; reset role;
   insert into cl_web_notifications(recipient_uid,kind,created_at,read_at)
    select 'm','模拟'||n,now()-n*interval '1 minute',case when n<=57 then now() end from generate_series(1,63) n;
   insert into cl_web_notifications(recipient_uid,kind) values ('n','其他账号');
   set role authenticated`);
  await user('n');const foreign=(await call('list'))[0].id;
  await user('m');await call('read',{notificationId:foreign,commandId:id()});
  assert.equal((await call('list',{limit:1}))[0].kind,'模拟1');
  const outstanding=()=>call('list',{limit:5,unreadOnly:true});
  assert.deepEqual((await outstanding()).map(n=>n.kind),['模拟58','模拟59','模拟60','模拟61','模拟62']);
  w.eval(['car-flow.js','billing.js','navigation.js','app.js'].map(read).join('\n')+'\ndb=window.stub;me={nickname:"测试"};window.draw=dashboard;');
  await w.draw();assert.equal(rows().length,5);assert.equal(rows()[0],'模拟58');
  fail=true;mark();assert(!rows().includes('模拟58'));await wait(()=>rows().length===5);assert.equal(rows()[0],'模拟58');
  assert.match(d.querySelector('#notice').textContent,/模拟写入失败/);
  fail=false;mark();await wait(()=>rows().length===5);assert.deepEqual(rows(),['模拟59','模拟60','模拟61','模拟62','模拟63']);
  assert.equal(carLoads,1);
  await w.draw();assert.equal(rows()[0],'模拟59');
  for(let n=0;n<5;n++)mark();
  await wait(()=>d.querySelector('.home-messages').getAttribute('aria-busy')==='false');
  assert.equal(rows().length,0);assert(d.querySelector('.home-messages').hidden);
  assert.deepEqual(await outstanding(),[]);
  await w.draw();assert.equal(d.querySelector('.home-messages'),null);
  await user('n');assert.equal((await outstanding())[0].id,foreign);
  await db.exec('reset role');
  assert.equal((await db.query("select count(*)::int as n from cl_web_notifications where recipient_uid='m' and read_at is not null")).rows[0].n,63);
  await db.exec(`insert into cl_web_notifications(recipient_uid,kind,created_at)
    select 'm','批量'||n,now()-n*interval '1 minute' from generate_series(1,126) n;
   set role authenticated`);
  await user('m');await w.draw();
  assert.equal(all().textContent,'全部已读');assert.equal(rows().length,5);
  fail=true;all().click();await wait(()=>!all().disabled);
  assert.match(d.querySelector('#notice').textContent,/模拟批量失败/);assert.equal(rows().length,5);
  fail=false;insertNew=true;const button=all();button.click();button.click();
  assert(all().disabled);assert(d.querySelector('.home-messages .status button').disabled);
  await wait(()=>rows()[0]==='刚到的消息');assert.equal(marked,1);assert.equal(rows().length,1);
  assert.match(d.querySelector('#notice').textContent,/126 条/);
  assert.equal((await call('readAll',{commandId:lastCommand})).marked,126);
  assert.equal((await outstanding()).length,1);
  await w.draw();assert.deepEqual(rows(),['刚到的消息']);
  all().click();await wait(()=>d.querySelector('.home-messages').hidden);
  assert.deepEqual(await outstanding(),[]);await w.draw();assert(!all());
  assert.equal((await call('readAll',{recipient_uid:'n'})).marked,0);
  await user('n');assert.equal((await outstanding())[0].id,foreign);
  await db.exec('reset role');
  const stats=await db.query("select count(*)::int as total,count(read_at)::int as seen,count(*) filter(where read_at=now())::int as original from cl_web_notifications where recipient_uid='m'");
  assert.deepEqual(stats.rows[0],{total:190,seen:190,original:63});
  console.log('PASS D2.3.4 read all: 126 unread, privacy, duplicate click, retry, later arrivals, write error, empty state, old timestamps');
  console.log('PASS D2.3.3 notifications: filter before limit, backfill, rapid taps, restore on error, reload, no unread, per-user scope and retained history');
 }finally{await db.exec('rollback');w.close()}
};
