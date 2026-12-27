'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../frontend',name),'utf8');
const css=read('style.css'),theme=css.split('/* E1.10.1 —')[1];
function luminance(hex){
 const rgb=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
 return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
}
const contrast=(a,b)=>(Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
test('E1.10.1 theme tokens keep normal text contrast at least 4.5:1',()=>{
 assert.ok(theme);
 const token=k=>{const m=theme.match(new RegExp('--'+k+':(#[a-f0-9]{6})\\b','i'));assert.ok(m,k);return m[1]};
 for(const family of ['lavender','rose','amber','blue','mint']){
  assert.ok(contrast(token(family+'-ink'),token(family))>=4.5,family);
  assert.ok(contrast(token('muted'),token(family))>=4.5,family+' label');
 }
 assert.ok(contrast('#ffffff',token('accent'))>=4.5,'primary button');
 assert.ok(contrast(token('muted'),token('canvas'))>=4.5,'canvas text');
});
test('E1.10.5 retains E1.10.1 palette and updates affected script caches',()=>{
 const html=read('index.html');
 assert.match(html,/style\.css\?v=e1-10-1-20261226/);
 assert.match(html,/封闭内测 E1\.10\.5/);
 for(const file of ['billing','extra','navigation'])assert.ok(html.includes(file+'.js?v=e1-10-3-20261226'),file);
 assert.ok(html.includes('auth-flow.js?v=e1-10-4-20261226'));
 assert.ok(html.includes('app.js?v=e1-10-5-20261227'));
 for(const file of ['fulfillment','profile'])assert.ok(html.includes(file+'.js?v=e1-10-2-20261226'),file);
 for(const id of ['review','pay','collect','soon','expired','transfer','send','receive','pack'])assert.ok(theme.includes('[data-todo='+id+']'),id);
 assert.match(theme,/bill-paid,\.live-tag,\.participation-tag/);
 assert.match(theme,/\.tag\.bill-overdue,\.bill-warning/);
 assert.match(theme,/main-nav \[aria-current\]/);
});
