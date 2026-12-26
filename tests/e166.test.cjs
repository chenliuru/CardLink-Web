'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fixture=require('./ledger-fixture.cjs');

test('E1.6.6/7 three-party transfer, owner self-claim and complete rollback',async t=>{
 const {db,sql,one}=await fixture(t);
 for(const n of ['e12','e13','e15','e16a','e16b','e163','e165'])await db.exec(sql(n));
 // Exercise the same transaction-local subjects as the CloudBase smoke script.
 await db.exec("create or replace function auth.uid() returns text language sql as $$select current_setting('request.jwt.claims')::jsonb->>'sub'$$");
 await db.exec(sql('e166-smoke'));
 await db.exec(sql('e167-smoke'));
 for(const table of ['cars','transfers','bills','arrivals','d2_parcels','payment_batches','payment_proofs','notifications','payment_settings']){
  assert.equal(await one('select count(*)::int v from cl_web_'+table),0,table);
 }
 assert.equal(await one('select count(*)::int v from cl_beta_allowed'),4);
});

test('E1.6.6 transfer labels and mixed batch review stay scoped to the owner',async t=>{
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM('<main id="app"></main>',{runScripts:'outside-only'});
 t.after(()=>dom.window.close());
 const w=dom.window,d=w.document;
 const code=require('node:fs').readFileSync(__dirname+'/../frontend/billing.js','utf8');
 w.eval(code+`
 window.stateLabel=billStateLabel;
 window.openBills=messageBillPage;
 billRpc=(...args)=>window.billRpc(...args);c24Rpc=(...args)=>window.c24Rpc(...args);
 billCard=(...args)=>window.billCard(...args);batchCard=(...args)=>window.batchCard(...args);
 `);
 assert.equal(w.stateLabel({status:'CANCELLED',active_cents:0,events:[{type:'TRANSFER_OUT',data:{remaining_cents:0}}]}),'已转出');
 assert.equal(w.stateLabel({status:'CANCELLED',active_cents:0,events:[{type:'TRANSFER_OUT',data:{active_cents:10}}]}),'已取消');
 assert.equal(w.stateLabel({status:'PAID',events:[{type:'TRANSFER_OUT'}]}),'已确认付款');
 const bill={id:'1',is_owner:true,status:'PENDING_REVIEW',events:[{type:'TRANSFER_IN',data:{transfer_id:'t'}}]};
 const batch=(id,ids)=>({id,status:'PENDING_REVIEW',bills:ids.map(bill_id=>({bill_id}))});
 w.el=(tag,attrs,...items)=>{
  const n=d.createElement(tag);
  for(const [key,value] of Object.entries(attrs))n.setAttribute(key,value);
  for(const v of items.flat(Infinity))if(v!=null)n.append(v);
  return n;
 };
 w.billRpc=async()=>[bill];
 w.c24Rpc=async()=>[batch('mixed',['1','2']),batch('other',['3','4'])];
 w.billCard=b=>'bill '+b.id;
 w.batchCard=b=>'batch '+b.id;
 w.setMainArea=()=>{};
 w.messageDetail=(title,allLabel,showAll,refresh,content)=>d.body.replaceChildren(content);
 const open=view=>w.openBills({kind:'TRANSFER_BILLS',payload:{transfer_id:'t'}},view);
 await open('owner');
 assert.match(d.body.textContent,/整笔合并付款.*batch mixed/);
 assert.doesNotMatch(d.body.textContent,/batch other|bill 2/);
 w.c24Rpc=()=>assert.fail('member must not request owner batches');
 await open('member');
 assert.equal(d.body.textContent,'bill 1');
});
