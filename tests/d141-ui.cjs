'use strict';
// DOM regression using real project scripts, an in-memory RPC adapter and a mock image encoder.
const {JSDOM}=require('jsdom');
const assert=require('node:assert/strict');
const read=name=>require('node:fs').readFileSync(__dirname+'/../frontend/'+name,'utf8');
const dom=new JSDOM(read('index.html'),{runScripts:'outside-only',url:'https://example.test/'});
const w=dom.window,d=w.document;
w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
w.HTMLDialogElement.prototype.close=function(){this.open=false};
const calls=[],image='data:image/jpeg;base64,/9j/2Q==';
const model={is_owner:true,claims:[{claim_id:'a',set_no:1,member_ids:['A','B']}],events:[],arrivals:[],next_stages:['ORDERED']};
w.stub={rpc:async(name,{p_action,p})=>{
 if(p_action==='detail')return {data:{title:'测试车',owner_name:'车主'}};
 if(p_action==='progress.list')return {data:model};
 if(p_action==='orderproof.get')return {data:{image}};
 calls.push({p_action,p});return {data:{}};
}};
const q=selector=>d.querySelector(selector);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const click=async name=>{
 const b=Array.from(d.querySelectorAll('button')).find(b=>b.textContent.includes(name));
 assert(b,'找不到 '+name+'。'+d.body.textContent);
 b.click();await tick();
};
async function main(){
 w.eval([read('fulfillment.js'),read('navigation.js'),read('app.js'),`
 db=window.stub; imageData=async file=>file.encoded;
 window.draw=()=>fulfillmentPage('car');
 `].join('\n'));
 await w.draw();assert(!d.body.textContent.includes('标记到货'));
 await click('记录下一节点');await click('保存进度');
 assert(q('dialog .action-error').textContent.includes('截图'));assert(!calls.length);
 const input=q('#d1-order-proof-file');
 let finish;const first=new Promise(resolve=>{finish=resolve});
 const choose=encoded=>{
  Object.defineProperty(input,'files',{value:[{encoded}],configurable:true});
  input.dispatchEvent(new w.Event('change',{bubbles:true}));
 };
 choose(first);await click('保存进度');assert(q('dialog'));assert(!calls.length);
 choose(image);await tick();finish('old');await tick();
 assert.equal(q('dialog img').src,image);
 await click('保存进度');assert.equal(calls[0].p.orderProof,image);
 Object.assign(model,{current_stage:'ORDERED',events:[{stage:'ORDERED',order_proof:{id:'p'}}],next_stages:['IN_TRANSIT']});
 await w.draw();await click('记录下一节点');await click('保存进度');
 assert.equal(calls[1].p.stage,'IN_TRANSIT');
 Object.assign(model,{current_stage:'IN_TRANSIT',next_stages:['PARTIAL_ARRIVED','ARRIVED']});
 await w.draw();await click('记录下单与到货进度');await click('保存进度');
 assert(q('dialog .action-error').textContent.includes('至少'));
 q('.d1-partial-choice').click();await click('保存进度');
 assert.equal(calls[2].p.arrivals.length,1);assert.equal(calls[2].p.arrivals[0].memberName,'A');
 await click('直接记录全部到货');await click('保存进度');assert.equal(calls[3].p.stage,'ARRIVED');
 Object.assign(model,{current_stage:'ARRIVED',current_event_id:'event',next_stages:[],next_stage:'CLOSED'});
 await w.draw();assert(!q('.d1-progress-actions .primary'));assert(d.body.textContent.includes('下一阶段为发货进度'));
 await click('撤回最近节点');await click('确认撤回');assert.equal(calls[4].p.expectedEventId,'event');
 model.arrivals=[{claim_id:'a',member_name:'A',id:'id1',status:'IN_STORAGE',undo_with_stage:true},{claim_id:'a',member_name:'B',id:'id2',status:'IN_STORAGE',undo_with_stage:false}];
 await w.draw();await click('撤回最近节点');
 assert.match(q('dialog').textContent,/自动登记的 1 张/);
 assert.equal(d.querySelectorAll('.d1-reopen-choice').length,1);
 assert(!q('.d1-reopen-choice').checked);
 q('.d1-reopen-choice').click();await click('确认撤回');
 assert.equal(calls.at(-1).p.reopenIds.join(','),'id2');
 Object.assign(model,{current_stage:'IN_TRANSIT',current_event_id:'transit',next_stages:['PARTIAL_ARRIVED','ARRIVED']});
 await w.draw();await click('重新选择到货卡片');await click('改为待到货');
 assert.match(q('dialog .action-error').textContent,/至少/);
 q('#d1-reopen-all').click();await click('改为待到货');
 assert.equal(calls.at(-1).p_action,'arrival.reopen');
 assert.equal(calls.at(-1).p.reopenIds.join(','),'id1,id2');
 model.arrivals=[];await w.draw();await click('记录下单与到货进度');
 assert.equal(d.querySelectorAll('.d1-partial-choice').length,2);
 q('dialog button.quiet').click();await tick();
 console.log('PASS explicit optional correction, reopen-all, restored partial selection');
 model.is_owner=false;await w.draw();
 assert(!q('.d1-progress-actions'));await click('查看下单截图');assert.equal(q('dialog img').src,image);
 await click('关闭');
 const event=(stage,id,day,active=true)=>({id,stage,created_at:'2026-12-'+day+'T00:00:00Z',note:id,active});
 const history=[
  event('ARRIVED','撤回的全部到货',20,false),
  event('IN_TRANSIT','运输更新',17),
  event('ORDERED','有效订单',12),
  {...event('ORDERED','作废凭证',13,false),order_proof:{id:'old'}},
  event('IN_TRANSIT','运输旧记录',14),
  event('PARTIAL_ARRIVED','首次撤回',18,false),
  event('PARTIAL_ARRIVED','再次撤回',19,false),
  event('CLOSED','旧版结束节点',21)
 ];
 const labels=()=>Array.from(d.querySelectorAll('.d1-timeline-item .tag'),n=>n.textContent);
 for(const is_owner of [true,false]){
  Object.assign(model,{events:history,current_stage:'IN_TRANSIT',current_event_id:'运输更新',is_owner});
  await w.draw();
  assert.deepEqual(labels(),['已下单','当前 · 运输中']);
  assert.equal(d.querySelectorAll('.d1-timeline [aria-current=step]').length,1);
  assert.match(q('.d1-timeline').textContent,/运输更新/);
  assert.doesNotMatch(q('.d1-timeline').textContent,/撤回|作废|旧记录|旧版|查看下单截图/);
  assert.equal(Boolean(q('.d1-progress-actions')),is_owner);
  model.events=[...history,event('PARTIAL_ARRIVED','重新登记',21)];
  model.current_stage='PARTIAL_ARRIVED';model.current_event_id='重新登记';
  await w.draw();assert.deepEqual(labels(),['已下单','运输中','当前 · 部分到货']);
  model.events=[...history,event('ARRIVED','直接到齐',22)];
  model.current_stage='ARRIVED';model.current_event_id='直接到齐';
  await w.draw();assert.deepEqual(labels(),['已下单','运输中','当前 · 全部到货']);
  model.events=history.map(e=>({...e,active:false}));
  model.current_stage=null;model.current_event_id=null;
  await w.draw();assert.equal(labels().length,0);
  assert.match(d.body.textContent,/暂无下单与到货进度/);
 }
 console.log('PASS owner and member timelines hide withdrawn events, preserve current step and handle re-entry, direct arrival and empty history');
 console.log('PASS required proof, image race, transit, partial selection, direct arrival, terminal UI, undo and participant view');
}
main().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>w.close());
