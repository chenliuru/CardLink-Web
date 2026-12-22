'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
test('D2.3.1 ordinary, combined and overdue shipping bills use the selected preview and preserve the amount',async()=>{
 const read=name=>fs.readFileSync(__dirname+'/../frontend/'+name,'utf8');
 const dom=new JSDOM(read('index.html'),{url:'https://example.test/web-c2/',runScripts:'outside-only'});
 const w=dom.window,d=w.document,q=sel=>d.querySelector(sel),tick=()=>new Promise(resolve=>setTimeout(resolve,0));
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false};
 const calls=[],jpeg='data:image/jpeg;base64,/9j/3Q==';
 w.stub={rpc:async(_,{p_action,p})=>{calls.push({p_action,p});return {data:{total_cents:330}}}};
 try{
  w.eval(['car-flow.js','billing.js','app.js'].map(read).join('\n')+'\ndb=window.stub;window.draw=billCard;window.batch=submitBatch;imageData=async()=>'+JSON.stringify(jpeg)+';');
  for(const kind of ['CARD','SHIPPING','BATCH']){
   calls.length=0;
   const b={kind,id:'demo',title:'模拟单',owner_name:'车主',overdue:true,active_cents:330,original_cents:330,status:'UNPAID',due_at:new Date().toISOString()};
   const refresh=async()=>{};
   if(kind==='BATCH'){
    const scope=d.createElement('div');
    scope.innerHTML='<input type="checkbox" class="batch-bill-choice" data-bill-id="a" checked><input type="checkbox" class="batch-bill-choice" data-bill-id="b" checked>';
    const pending=w.batch([],refresh,scope);await tick();await submit();await pending;
   }else{
    const card=w.draw(b,'member',refresh);
    [...card.querySelectorAll('button')].find(x=>x.textContent==='上传付款凭证').click();await submit();
   }
   const {p_action,p}=calls.at(-1);assert.equal(p_action,kind==='BATCH'?'batch.submit':'proof.submit');
   assert.equal(p.image,jpeg);assert.equal(p.expectedCents??p.submittedCents,330);
  }
  async function submit(){
   const input=q('dialog input[type=file]');
   assert(q('dialog').textContent.includes('¥3.30'));
   Object.defineProperty(input,'files',{value:[new w.File(['test'],'模拟付款.png',{type:'image/png'})]});
   input.dispatchEvent(new w.Event('change',{bubbles:true}));await tick();
   assert.equal(q('.payment-preview img').src,jpeg);q('dialog .primary').click();await tick();
  }
 }finally{w.close()}
});
