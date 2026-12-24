'use strict';
// Optional visual smoke test: CANVAS_MODULE=/path/to/@napi-rs/canvas
// CJK_FONT=/path/to/NotoSansCJK-Regular.ttc node tests/e17-native-canvas.cjs
// No app dependencies added. This tests real rasterization, not browser download.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createCanvas,loadImage,GlobalFonts}=require(process.env.CANVAS_MODULE||'@napi-rs/canvas');
if(process.env.CJK_FONT)assert.ok(GlobalFonts.registerFromPath(process.env.CJK_FONT,'Noto Sans CJK SC'));
if(process.env.CJK_FONT_BOLD)assert.ok(GlobalFonts.registerFromPath(process.env.CJK_FONT_BOLD,'Noto Sans CJK SC'));
const snapshot=vm.runInNewContext(fs.readFileSync('frontend/snapshot.js','utf8')+'\nCardLinkSnapshot');
const base={is_owner:true,title:'模拟车次 · 冬日特别版小卡拼车（仅用于验收）',server_now:'2026-12-24T00:00:00Z',cutoff:'2026-12-25T00:00:00Z',set_count:7,
 members:['甲','乙','丙','丁','戊'].map((name,i)=>({name:'成员'+name,price_cents:1200+300*i})),
 sets:[{no:1,state:'open'},{no:2,state:'formed'},{no:3,state:'locked',accept_vacancies:true},{no:4,state:'locked',accept_vacancies:false},{no:5,state:'cancelled'},{no:6,state:'partial_cancelled'},{no:7,state:'open'}],
 claims:[{status:'ACTIVE',set_no:1,member_ids:['成员甲','成员乙']},{status:'ACTIVE',set_no:2,member_ids:['成员甲','成员乙','成员丙','成员丁','成员戊']},{status:'ACTIVE',set_no:3,member_ids:['成员甲']}]};
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cardlink-native-'));
(async()=>{
 for(const [name,car] of [['normal',base],['long',{...base,title:'中文长标题'.repeat(24),members:base.members.map(m=>({...m,name:m.name+'超长成员名称'.repeat(10)})),claims:[]}],['closed',{...base,server_now:base.cutoff}]]) {
  for(const kind of ['board','vacancy']){
   const model=snapshot.build(car,kind);
   for(let i=0;i<model.pages.length;i++){
    const canvas=snapshot.paint(createCanvas(1,1),model,i);
    const buf=canvas.toBuffer('image/png');
    assert.equal(buf.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    const image=await loadImage(buf);
    assert.equal(image.width,1280);assert.equal(image.height,canvas.height);
    assert.ok(buf.length>1000&&image.height<1500);
    // The title in this fixture starts with Chinese. Verify actual dark glyph pixels.
    const {data}=canvas.getContext('2d').getImageData(48,85,96,48);
    let ink=0;for(let j=0;j<data.length;j+=4)if(data[j]<100&&data[j+1]<100&&data[j+2]<100&&data[j+3]>0)ink++;
    assert.ok(ink>100,'missing Chinese title ink');
    fs.writeFileSync(path.join(dir,name+'-'+kind+'-'+(i+1)+'.png'),buf);
   }
  }
 }
 console.log('PASS native Canvas PNG: normal, long titles/members, cutoff, both types, all pages. Local previews: '+dir);
})().catch(e=>{console.error(e);process.exit(1)});
