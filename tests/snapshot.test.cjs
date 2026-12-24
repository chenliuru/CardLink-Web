'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('frontend/snapshot.js','utf8');
const snapshot=vm.runInNewContext(source+'\nCardLinkSnapshot');
const copy=x=>JSON.parse(JSON.stringify(x));
const mock=()=>({id:'private-car-id',is_owner:true,title:'测试分享图',server_now:'2026-12-24T00:00:00Z',cutoff:'2026-12-25T00:00:00Z',set_count:5,
 members:[{name:'A',price_cents:100},{name:'B',price_cents:200}],
 sets:[{no:1,state:'open'},{no:2,state:'locked',accept_vacancies:true},{no:3,state:'locked',accept_vacancies:false},{no:4,state:'cancelled'},{no:5,state:'partial_cancelled'}],
 claims:[{status:'ACTIVE',set_no:1,member_ids:['A'],user_name:'秘密昵称',id:'秘密订单',proof:'秘密凭证'},{status:'MOVED',set_no:1,member_ids:['B']},{status:'ACTIVE',set_no:5,member_ids:['A']}],
 invite:'秘密令牌',owner_name:'秘密车主',face:'秘密图片'});
test('分享图匿名且只把合法开放空位标作可认领',()=>{
 const a=copy(snapshot.build(mock(),'board'));
 assert.equal(a.count,3);
 assert.deepEqual(a.pages[0].rows.map(r=>r.cells),[['已认领','可认领'],['可认领','可认领'],['已封存','已封存'],['已取消','已取消'],['已认领','已取消']]);
 assert.doesNotMatch(JSON.stringify(a),/秘密|private-car-id/);
 const v=copy(snapshot.build(mock(),'vacancy'));assert.deepEqual(v.pages[0].rows.map(r=>r.no),[1,2]);
});
test('截车及取消车不会生成虚假缺位，非车主拒绝',()=>{
 for(const c of [{...mock(),server_now:mock().cutoff},{...mock(),set_count:0}]){
  const a=snapshot.build(c,'vacancy');assert.equal(a.count,0);assert.equal(a.pages[0].rows.length,0);
 }
 assert.throws(()=>snapshot.build({...mock(),is_owner:false},'board'),/仅车主/);
 assert.throws(()=>snapshot.build({...mock(),server_now:null},'board'),/时间/);
});
test('大排表逐页包含全部卡位且绘图尺寸有界',()=>{
 const c=mock();c.members=Array.from({length:30},(_,i)=>({name:'成员'+i,price_cents:123}));c.sets=Array.from({length:100},(_,i)=>({no:i+1,state:'open'}));c.claims=[];
 const a=snapshot.build(c,'board');assert.equal(a.count,3000);assert.equal(a.pages.length,80);
 assert.equal(a.pages.reduce((n,p)=>n+p.rows.length*p.members.length,0),3000);
 const drawn=[];const ctx={fillRect(){},fillText(t){drawn.push(t)},measureText(t){return {width:t.length*26}}};const canvas={getContext:()=>ctx};
 snapshot.paint(canvas,a,79);
 assert.ok(canvas.height<1500&&canvas.width===1280);
 assert.ok(drawn.includes('第100套'));assert.ok(drawn.some(t=>t.includes('快照时间')));
});
test('真实 DOM 分享图入口刷新数据、预览、切换图片及拒绝非车主',async()=>{
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM('<main id="app"><section></section></main>',{runScripts:'outside-only'});
 const w=dom.window;
 const canvas=w.HTMLCanvasElement.prototype;
 canvas.getContext=()=>({fillRect(){},fillText(){},measureText(t){return {width:t.length*25}}});
 canvas.toDataURL=()=> 'data:image/png;base64,TEST';
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 w.eval(`const root=document.querySelector('main');let me={},role='owner',calls=0;
 const preferredRole=()=>role;
 function el(tag,p={},...children){const n=document.createElement(tag);for(const [k,v] of Object.entries(p))if(k==='onClick')n.addEventListener('click',v);else n.setAttribute(k,v);for(const c of children.flat(Infinity))n.append(c);return n}
 function select(id,values,selected){const n=el('select',{id},values.map(([v,t])=>el('option',{value:v},t)));n.value=selected;return n}
 function field(label,input){return [el('label',{for:input.id},label),input]}
 async function b2Rpc(action,p){calls++;if(action!=='detail'||p.id!=='private-car-id')throw Error('Unexpected RPC');return window.testCar;}
 `+source+'\nwindow.openSnapshot=snapshotDialog;window.setRole=v=>role=v;window.getCalls=()=>calls;');
 w.testCar=mock();await w.openSnapshot('private-car-id');
 assert.equal(w.getCalls(),1);
 assert.equal(w.document.querySelector('.snapshot-preview').getAttribute('src'),'data:image/png;base64,TEST');
 assert.match(w.document.querySelector('.snapshot-download').download,/当前排表图/);
 const type=w.document.querySelector('#snapshot-type');type.value='vacancy';type.dispatchEvent(new w.Event('change'));
 assert.match(w.document.querySelector('.snapshot-download').download,/缺位招募图/);
 assert.match(w.document.querySelector('.snapshot-status').textContent,/3 张/);
 w.document.querySelector('dialog button').click();assert.equal(w.document.querySelector('dialog'),null);
 w.setRole('member');await assert.rejects(w.openSnapshot('private-car-id'),/车主/);assert.equal(w.getCalls(),1);
 w.setRole('owner');w.testCar={...mock(),is_owner:false};await assert.rejects(w.openSnapshot('private-car-id'),/车主/);assert.equal(w.document.querySelector('dialog'),null);
 dom.window.close();
});
