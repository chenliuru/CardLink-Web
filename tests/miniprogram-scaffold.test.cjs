'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');

test('mini program scaffold has safe configuration placeholders and required entry files',()=>{
  const config=read('miniprogram/config/index.js');
  const pkg=JSON.parse(read('miniprogram/package.json'));
  assert.match(config,/enabled: false/);
  assert.match(config,/redundant-crayfish-d5cmyf12f507e/);
  assert.equal(pkg.dependencies['@cloudbase/js-sdk'],'2.27.3');
  assert.equal(pkg.dependencies['@cloudbase/adapter-wx_mp'],'1.3.1');
  for(const file of ['miniprogram/app.js','miniprogram/app.json','miniprogram/pages/index/index.wxml','miniprogram/pages/groups/index.wxml','miniprogram/pages/group-detail/index.wxml','backend/auth/wechat-login/index.js']) assert.ok(fs.existsSync(path.join(root,file)),file);
});

test('mini program source contains no server secrets',()=>{
  const files=[];
  function walk(dir){for(const entry of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){const rel=path.join(dir,entry.name);if(entry.isDirectory())walk(rel);else if(/\.(js|json|wxml|wxss)$/.test(entry.name))files.push(rel);}}
  walk('miniprogram');walk('backend/auth/wechat-login');
  const source=files.map(read).join('\n');
  assert.doesNotMatch(source,/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/);
  assert.doesNotMatch(source,/WX_APPSECRET\s*[:=]\s*["'][^"']+["']/);
  assert.doesNotMatch(source,/CLOUDBASE_APIKEY\s*[:=]\s*["'][^"']+["']/);
});
