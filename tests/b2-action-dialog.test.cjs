'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../frontend/app.js'),'utf8');
function harness(){
 const body={append(n){this.child=n;}};
 const el=(tag,props={},...children)=>{
  const n={tag,...props,children:children.flat(Infinity).filter(x=>x!=null),listeners:{},textContent:'',value:'',
   addEventListener(type,fn){this.listeners[type]=fn;},focus(){this.focused=true;},
   showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();},remove(){this.removed=true;}};
  return n;
 };
 const ctx=vm.createContext({el,document:{body,activeElement:{isConnected:true,focus(){}}}});
 vm.runInContext(source.slice(source.indexOf('function askDialog('),source.indexOf('function login(){')),ctx);
 const find=(node,fn)=>node&&typeof node==='object'?(fn(node)?node:node.children?.map(x=>find(x,fn)).find(Boolean)):undefined;
 const start=options=>{const promise=ctx.askDialog(options);return {promise,dialog:body.child,button:name=>find(body.child,n=>n.tag==='button'&&n.children.includes(name)),reason:find(body.child,n=>n.tag==='textarea'),error:find(body.child,n=>n.class==='action-error')};};
 return {start};
}
test('management dialog requires a reason, remains open on blank, and returns trimmed input',async()=>{
 const h=harness().start({title:'确认减少套数',message:'减少对应认领',reasonLabel:'减套原因',confirmLabel:'确认减套',danger:true});
 h.button('确认减套').onClick();
 assert.equal(h.dialog.open,true);assert.match(h.error.textContent,/减套原因/);assert.equal(h.reason.focused,true);
 h.reason.value='  供应不足  ';h.reason.listeners.input();assert.equal(h.error.textContent,'');
 h.button('确认减套').onClick();assert.equal(await h.promise,'供应不足');assert.equal(h.dialog.removed,true);
});
test('management dialog cancel and Escape return null; confirmation without reason returns true',async()=>{
 const h=harness();
 const first=h.start({title:'确认追加套数',message:'保留旧套'});first.button('返回').onClick();assert.equal(await first.promise,null);
 const second=h.start({title:'取消认领',message:'保留记录',reasonLabel:'取消原因'});second.dialog.listeners.cancel({preventDefault(){}});assert.equal(await second.promise,null);
 const third=h.start({title:'确认追加套数',message:'保留旧套'});third.button('确认').onClick();assert.equal(await third.promise,true);
});
test('B2 uses app dialogs in all former browser prompt/confirm locations',()=>{
 assert.doesNotMatch(source,/window\.(?:prompt|confirm|alert)\(/);
 for(const title of ['确认减少套数','确认追加套数','复制历史调价']) assert.ok(source.includes("askDialog({title:'"+title+"'"));
 assert.ok(source.includes("askDialog({title:c.is_owner?'确认取消车位':'确认退车'"));
});
