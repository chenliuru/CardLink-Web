'use strict';
// Exercise the actual D2 scripts and dialogs with the same PostgreSQL functions used by the integration suite.
const assert=require('node:assert/strict'),{JSDOM}=require('jsdom'),fs=require('node:fs');
module.exports=async function d2UI(user,rpc,arrive,remove=false,custom=false){
 const read=file=>fs.readFileSync(__dirname+'/../frontend/'+file,'utf8');
 const dom=new JSDOM(read('index.html'),{url:'https://example.test/web-c2/',runScripts:'outside-only'});
 const w=dom.window,d=w.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false};
 w.scrollTo=()=>{};
 w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},fillText(){}});
 w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,'+Buffer.from('ffd8ffe000104a46494600ffd9','hex').toString('base64');
 w.stub={rpc:async(name,{p_action,p})=>{
  if(p_action==='detail')return {data:{}};
  try{return {data:await rpc(p_action,p,name)}}catch(e){return {error:{message:e.message}}}
 }};
 const q=s=>d.querySelector(s);
 const tick=()=>new Promise(resolve=>setTimeout(resolve,5));
 async function until(fn){for(let i=0;i<300;i++){if(fn())return;await tick()}throw Error('DOM timeout: '+d.body.textContent.slice(-400))}
 async function click(name){
  const area=q('dialog')||d.body;
  const b=[...area.querySelectorAll('button')].find(b=>b.textContent===name);
  assert(b&&!b.disabled,'Missing '+name+' '+area.textContent.slice(-320));b.click();
  await until(()=>!!q('dialog')||!w.busy());
 }
 try{
  w.eval(['car-flow.js','billing.js','fulfillment.js','shipping.js','app.js'].map(read).join('\n')+'\ndb=window.stub;window.draw=shippingPage;window.busy=()=>working;');
  await user('o');await w.draw('owner');await click('设置规则');
  q('#ship-base').value='6';q('#ship-remote').value='12';if(custom){
   assert.equal(q('#ship-mode').value,'custom');
   await click('添加材料');await click('添加材料');
   q('#material-name-1').value='卡套';q('#ship-price-1').value='0.5';
   q('#material-name-2').value='卡套';q('#ship-price-2').value='2';
   await click('保存规则');assert.match(q('.action-error').textContent,/重复/);
   q('#material-name-2').value='硬卡砖';await click('添加材料');d.querySelectorAll('.ship-rule-row button')[2].click();
  }else{
   q('#ship-unit').value='0.50';q('#ship-mode').value='card';q('#ship-mode').dispatchEvent(new w.Event('change'));
  }
  q('.ship-zones input[value="新疆"]').click();await click('保存规则');await until(()=>!w.busy());
  assert(d.body.textContent.includes(custom?'卡套 · ¥0.50 / 件':'¥0.50 / 张'));
  await user('m');await w.draw('stock');const groups=d.querySelectorAll('.ship-group');assert.equal(groups.length,2);
  const group=[...groups].find(g=>g.querySelectorAll('.ship-stock').length===3);
  assert.equal(group.querySelectorAll('.ship-car').length,2);
  group.querySelector('.ship-stock input').click();
  if(custom)group.querySelectorAll('.ship-stock input')[1].click();
  await click(custom?'申请发货 · 已选 2 张':'申请发货 · 已选 1 张');
  if(custom){
   q('#ship-region').value='新疆';q('#ship-region').dispatchEvent(new w.Event('change'));
   q('button[aria-label="增加卡套"]').click();assert.match(q('.ship-cost').textContent,/¥12.50/);
   q('button[aria-label="增加卡套"]').click();assert.match(q('.ship-cost').textContent,/¥13.00/);
   q('button[aria-label="减少卡套"]').click();q('#ship-memo').value='两张共用一个卡套';
   await click('提交申请并模拟付款');await until(()=>!w.busy());
   assert.match(q('.ship-materials').textContent,/卡套 × 1/);assert.match(d.body.textContent,/待核款/);
   await click('追加小卡');q('dialog .ship-stock input').click();assert.match(q('.ship-reprice').textContent,/无需付款/);
   await click('确认追加');await until(()=>!w.busy());assert.equal(q('.ship-charges'),null);
   await arrive();await w.draw('member');await click('追加小卡');q('dialog .ship-stock input').click();
   q('button[aria-label="增加硬卡砖"]').click();assert.match(q('.ship-reprice').textContent,/本次模拟支付¥2.00/);
   await click('确认追加并模拟付款');await until(()=>!w.busy());
   assert.match(q('.ship-charges').textContent,/差额单 1 · ¥2.00/);
   await click('移除小卡');q('dialog .ship-stock input').click();
   assert.match(q('.ship-reprice').textContent,/费用不变/);
   q('button[aria-label="减少硬卡砖"]').click();assert.match(q('.ship-reprice').textContent,/减少 ¥2.00/);
   await click('返回');await until(()=>!w.busy());
  }else{
  assert.match(q('.ship-left').textContent,/还有 2 张/);
  q('#ship-add-all').click();q('#ship-region').value='新疆';q('#ship-region').dispatchEvent(new w.Event('change'));
  assert.match(q('.ship-cost').textContent,/¥13.50/);
  if(!arrive){q('#ship-add-all').click();assert.match(q('.ship-cost').textContent,/¥12.50/);}
  assert(q('#ship-recipient').readOnly&&q('#ship-phone').readOnly);assert.equal(q('#ship-address').value,'模拟街道一号');
  await click('提交申请并模拟付款');await until(()=>!w.busy());
  if(!arrive){
   assert.match(q('.ship-offer').textContent,/还有 2 张可一起寄/);
   await click('追加小卡');
   assert.match(q('dialog').textContent,/全选可追加的 2 张/);
   assert.doesNotMatch(q('dialog').textContent,/新到货/);
   q('dialog .ship-check input').click();
   assert.match(q('.ship-reprice').textContent,/¥12.50 → ¥13.50/);
   await click('确认追加并模拟付款');await until(()=>!w.busy());
   assert.equal(q('.ship-offer'),null);assert.equal(d.querySelectorAll('.ship-added').length,2);
   const orders=await rpc('parcel.list',{view:'member'});
   assert.equal(orders.length,1);assert.equal(orders[0].charges.length,2);
   assert.deepEqual(orders[0].charges.map(b=>b.cents),[1250,100]);
   console.log('PASS D2.1.1 UI: submit one, append two previously omitted across cars, same parcel, separate proofs');
  }
  if(remove){
   await click('移除小卡');await click('确认移除');assert.match(q('.action-error').textContent,/勾选/);
   const checks=[...d.querySelectorAll('dialog .ship-stock input')];
   assert.equal(checks.length,3);checks.forEach(x=>x.click());
   await click('确认移除');assert.match(q('.ship-reprice').textContent,/至少保留/);
   checks[0].click();checks[1].click();assert.match(q('.ship-reprice').textContent,/¥13.50 → ¥13.00/);
   await click('确认移除');await until(()=>!w.busy());
   assert.match(q('.ship-manifest').textContent,/2 张小卡/);
   assert.match(q('.ship-price').textContent,/¥13.00/);
   await click('我的囤货');assert(q('.ship-stock input[value="'+checks[2].value+'"]'));
   await click('我的发货单');
  }
  assert.match(d.body.textContent,/待核款/);assert.doesNotMatch(d.body.textContent,/去补邮|上传付款凭证/);
  if(arrive){
   await arrive();await w.draw('member');await click('追加小卡');
   await click('确认追加');assert.match(q('.action-error').textContent,/至少/);
   q('dialog .ship-stock input').click();
   assert.match(q('.ship-reprice').textContent,/¥13.50 → ¥14.00/);
   await click('确认追加并模拟付款');await until(()=>!w.busy());
   assert.match(q('.ship-charges').textContent,/差额单 1 · ¥0.50/);
   assert.equal(q('.ship-offer'),null);
  }
  }
  await user('o');await w.draw('owner');
  if(q('.ship-charges')){
   assert.equal(q('.ship-offer'),null);
   await click('补邮核款');await click('核款通过');await click('确认通过');await until(()=>!w.busy());
   await click('‹ 返回发货单');assert.doesNotMatch(d.body.textContent,/核对并打包/);
  }
  await click('补邮核款');await click('核款通过');
  if(q('#action-reason'))q('#action-reason').value='模拟核对差额';
  await click('确认通过');await until(()=>!w.busy());
  await click('‹ 返回发货单');
  if(remove){
   assert.doesNotMatch(q('.ship-actions').textContent,/移除小卡/);
   await user('m');await w.draw('member');
   await click('移除小卡');q('dialog .ship-stock input').click();
   assert.match(q('.ship-reprice').textContent,/0.50 差额待核对/);
   await click('确认移除');await until(()=>!w.busy());
   assert.doesNotMatch(q('.ship-actions').textContent,/移除小卡/);
   assert.match(q('.bill-warning').textContent,/差额待处理/);
   await click('追加小卡');q('dialog .ship-stock input').click();
   assert.match(q('.ship-reprice').textContent,/抵扣.*¥0.50/);
   await click('确认追加');await until(()=>!w.busy());
   assert(q('.ship-charges'));
   await user('o');await w.draw('owner');
  }
  await click('核对并打包');
  if(custom){
   assert.match(q('dialog').textContent,/两张共用一个卡套/);
   assert.match(q('dialog .ship-materials').textContent,/卡套 × 1.*硬卡砖 × 1/);
   console.log('PASS D2.3 UI: custom prices, share or split sleeves, add at zero cost, pay for new materials, remove preview, packing note');
  }
  assert.equal(d.querySelectorAll('dialog .ship-stock input').length,arrive?4:remove?2:3);
  for(const x of d.querySelectorAll('dialog .ship-stock input'))x.click();
  await click('已核对并打包');await until(()=>!w.busy());
  if(remove){
   await user('m');await w.draw('member');assert.doesNotMatch(q('.ship-actions').textContent,/移除小卡|追加小卡/);
   await user('o');await w.draw('owner');
  }
  await click('登记发货');q('#ship-carrier').value='测试快递';q('#ship-tracking').value='DEMO1000';
  await click('确认发货');await until(()=>!w.busy());
  await user('m');await w.draw('member');assert.match(d.body.textContent,/DEMO1000/);
  await w.draw('stock');assert.equal(d.querySelectorAll('.ship-stock').length,remove?2:1);
  if(remove){console.log('PASS D2.2 UI remove before and after payment, stock, offset, updated checklist and shipping');return;}
  console.log(arrive?'PASS D2.1 DOM + database: append during review, two proofs, all-item pack and ship':'PASS D2 DOM + database: rules, namesakes, add all missed, cross-car fees, billing, pack and ship');
 }finally{w.close();}
};
