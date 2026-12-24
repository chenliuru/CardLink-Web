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
  const a=snapshot.build(c,'vacancy');assert.equal(a.count,0);assert.equal(a.pages.length,0);
 }
 assert.throws(()=>snapshot.build({...mock(),is_owner:false},'board'),/仅车主/);
 assert.throws(()=>snapshot.build({...mock(),server_now:null},'board'),/时间/);
});
test('六人团前四名已满时只生成 E、F 缺位页，普通排表保持两页',()=>{
 const c={...mock(),members:Array.from('ABCDEF',(name,i)=>({name,price_cents:100+i})),
  sets:[{no:8,state:'locked',accept_vacancies:true}],set_count:1,
  claims:[{status:'ACTIVE',set_no:8,member_ids:['A','B','C','D']}]};
 const v=copy(snapshot.build(c,'vacancy'));
 assert.equal(v.pages.length,1);assert.equal(v.count,2);
 const members=c.members.map(m=>({name:m.name,price:m.price_cents}));
 assert.deepEqual(v.pages[0].members,members.slice(4));
 assert.deepEqual(v.pages[0].rows.map(r=>r.no),[8]);
 const board=copy(snapshot.build(c,'board'));
 assert.equal(board.pages.length,2);assert.equal(board.count,2);
 assert.deepEqual(board.pages.flatMap(p=>p.members),members);
 c.claims[0].member_ids.push('E','F');c.sets[0].state='formed';
 assert.equal(snapshot.build(c,'vacancy').pages.length,0);
});
test('稀疏缺位跨成员及套数分页不重不漏，页内没有空白行列',()=>{
 const names=Array.from('ABCDEFGH');
 const sets=Array.from({length:23},(_,i)=>({no:i+1,state:'open'}));
 const expected=[],claims=[];
 for(const {no} of sets){
  const free=no<=11?['A','C','D','F']:no===12?['A','H']:['H'];
  expected.push(...free.map(name=>no+name));
  claims.push({set_no:no,status:'ACTIVE',member_ids:names.filter(n=>!free.includes(n))});
 }
 const c={...mock(),sets,claims,set_count:sets.length,members:names.map((name,i)=>({name,price_cents:i+1}))};
 const v=snapshot.build(c,'vacancy'),seen=[];
 assert.equal(v.pages.length,4);
 for(const p of v.pages){
  assert.ok(p.rows.length<=10&&p.members.length<=4&&p.count>0);
  const start=seen.length;
  p.members.forEach((m,i)=>{
   assert.equal(m.price,names.indexOf(m.name)+1);
   assert.ok(p.rows.some(r=>r.cells[i]==='可认领'));
  });
  for(const r of p.rows){
   assert.ok(r.cells.includes('可认领'));
   r.cells.forEach((cell,i)=>{if(cell==='可认领')seen.push(r.no+p.members[i].name)});
  }
  assert.equal(p.count,seen.length-start);
 }
 assert.equal(v.count,expected.length);assert.deepEqual(seen.sort(),expected.sort());
 const drawn=[],ctx={fillRect(){},fillText(t){drawn.push(t)},measureText(t){return {width:t.length*20}}};
 snapshot.paint({getContext:()=>ctx},v,0);
 assert.ok(drawn.some(t=>t.includes('本页空位 40 张')&&t.includes('全车可认领空位 57 张')));
});
test('成车图只认满员的有效套，区分提前锁车、封存、取消及截车',()=>{
 const c=mock();
 c.sets.push({no:6,state:'formed'},{no:7,state:'locked',accept_vacancies:true},{no:8,state:'locked',accept_vacancies:false});
 c.set_count=7;
 for(const set_no of [2,3,4,5,6,7,8])c.claims.push({status:'ACTIVE',set_no,member_ids:[5,2].includes(set_no)?['A']:['A','B']});
 c.claims.push({status:'MOVED',set_no:2,member_ids:['B']});
 c.claims.push({status:'CANCELLED',set_no:2,member_ids:['B']});
 const a=copy(snapshot.build({...c,server_now:c.cutoff},'formed'));
 assert.deepEqual(a.pages.flatMap(p=>p.rows.map(r=>r.no)),[3,6,7,8]);
 assert.equal(a.total,4);assert.equal(a.locked,3);
 assert.doesNotMatch(JSON.stringify(a),/秘密|private-car-id/);
 assert.equal(snapshot.build({...c,set_count:0},'formed').pages.length,0);
 assert.throws(()=>snapshot.build({...c,is_owner:false},'formed'),/仅车主/);
});
test('成车图按原套号分页，不因成员多而重复计数，图片标注全车锁车进度',()=>{
 const c=mock();
 c.members=Array.from('ABCDEFGH',name=>({name,price_cents:123}));
 c.sets=Array.from({length:23},(_,i)=>({no:2*i+1,state:i%2?'locked':'formed'}));
 c.set_count=23;
 c.claims=c.sets.map(s=>({status:'ACTIVE',set_no:s.no,member_ids:c.members.map(m=>m.name)}));
 const a=copy(snapshot.build(c,'formed'));
 assert.deepEqual(a.pages.map(p=>p.rows.length),[10,10,3]);
 assert.deepEqual(a.pages.flatMap(p=>p.rows.map(r=>r.no)),c.sets.map(s=>s.no));
 const drawn=[],ctx={fillRect(){},fillText(t){drawn.push(t)},measureText(t){return {width:t.length*20}}};
 snapshot.paint({getContext:()=>ctx},a,2);
 assert.ok(drawn.includes('第45套')&&drawn.includes('待锁车')&&drawn.includes('已锁车'));
 assert.ok(drawn.some(t=>t.includes('成车 23 套')&&t.includes('待锁车 12 套')&&t.includes('已锁车 11 套')&&t.includes('3 / 3')));
 assert.ok(!drawn.some(t=>t.includes('空位')));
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
 assert.match(w.document.querySelector('.snapshot-status').textContent,/本页空位 3 张 · 全车空位 3 张/);
 w.document.querySelector('dialog button').click();assert.equal(w.document.querySelector('dialog'),null);
 w.testCar={...mock(),server_now:mock().cutoff};await w.openSnapshot('private-car-id');
 const toggle=value=>{const s=w.document.querySelector('#snapshot-type');s.value=value;s.dispatchEvent(new w.Event('change'))};
 const link=w.document.querySelector('.snapshot-download');
 toggle('vacancy');
 assert.match(w.document.querySelector('.snapshot-status').textContent,/没有可认领空位/);
 assert.ok(link.hidden&&!link.hasAttribute('href')&&!link.hasAttribute('download'));
 assert.ok(w.document.querySelector('#snapshot-page').hidden);
 assert.ok(!w.document.querySelector('.snapshot-preview').hasAttribute('src'));
 toggle('board');assert.ok(!link.hidden&&link.hasAttribute('href'));
 toggle('formed');assert.match(w.document.querySelector('.snapshot-status').textContent,/暂无已满员/);
 assert.ok(link.hidden&&!link.hasAttribute('href')&&!link.hasAttribute('download'));
 assert.ok(!w.document.querySelector('.snapshot-preview').hasAttribute('src'));
 toggle('board');assert.ok(!link.hidden&&link.hasAttribute('href'));
 assert.equal(w.getCalls(),2);w.document.querySelector('dialog button').click();
 w.setRole('member');await assert.rejects(w.openSnapshot('private-car-id'),/车主/);assert.equal(w.getCalls(),2);
 w.setRole('owner');w.testCar={...mock(),is_owner:false};await assert.rejects(w.openSnapshot('private-car-id'),/车主/);assert.equal(w.document.querySelector('dialog'),null);
 dom.window.close();
});
