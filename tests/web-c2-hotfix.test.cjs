const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const path=require('node:path');const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const app=read('frontend/app.js'),sql=read('backend/cardlink-web-b2.sql'),b1=read('backend/cardlink-web-b1.sql');
function reduceHarness(){
 const calls=[],dialogs=[];
 const el=(tag,props={},...children)=>({tag,props,children:children.flat(Infinity).filter(x=>x!=null),append(...xs){this.children.push(...xs.filter(x=>x!=null));}});
 const ctx=vm.createContext({el,input:(id,value,type,attrs)=>({id,value,type,...attrs}),button:(label,click)=>({label,click}),askDialog:async x=>{dialogs.push(x);return '测试取消';},b2Rpc:async (action,params)=>{calls.push({action,params});return {target_count:0,set_ids:[1]};},crypto:{randomUUID:()=> 'test'},detail:async()=>{},tell:()=>{}});
 vm.runInContext(app.slice(app.indexOf('function reduceForm('),app.indexOf('function expandForm(')),ctx);
 return {ctx,calls,dialogs};
}
test('one-set owner can cancel the whole car; zero sends revision and confirmation',async()=>{
 const {ctx,calls,dialogs}=reduceHarness(),c={id:'a',set_count:1,is_owner:true,revision:5,sets:[{no:1,state:'open'}],claims:[]};
 const form=ctx.reduceForm(c,'a',false),target=form.children.find(x=>x?.id==='reduce-target');
 assert.equal(target.min,0);assert.equal(target.value,'0');
 await form.children.find(x=>x?.label==='取消整个车次').click();
 assert.equal(calls[0].action,'sets.reduce');assert.equal(calls[0].params.targetCount,0);assert.equal(calls[0].params.revision,5);
 assert.equal(dialogs[0].confirmLabel,'确认取消整个车次');
 assert.equal(ctx.reduceForm({...c,set_count:0},'a'),null);
 assert.equal(ctx.reduceForm({...c,is_owner:false},'a'),null);
});
test('cancelled car is visibly closed and backend prevents new claims or expansion',()=>{
 assert.match(app,/c\.set_count===0.*此车次已取消/);
 assert.match(app,/c\.set_count<=0\|\|\(Date\.parse\(c\.server_now\)\|\|Date\.now\(\)\)>=new Date\(c\.cutoff\)/);
 assert.match(sql,/car\.set_count=0 or now\(\)>=car\.cutoff/);
 assert.match(sql,/car\.set_count=0 or clock_timestamp\(\)>=car\.cutoff/);
 assert.match(sql,/reduce_target<0/);assert.match(sql,/CAR_CANCELLED/);
 assert.match(b1,/check\(set_count between 0 and 100\)/);assert.match(b1,/cnt not between 1 and 100/);
 assert.match(app,/车主可随时锁定尚未锁车的套数/);
});
