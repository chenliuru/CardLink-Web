'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {test}=require('node:test');
const root=path.join(__dirname,'..');
function read(file){return fs.readFileSync(path.join(root,file),'utf8');}
test('V1.6 mini program routes include claim and car creation',()=>{
 const app=JSON.parse(read('miniprogram/app.json'));
 assert.ok(app.pages.includes('pages/group-detail/index'));
 assert.ok(app.pages.includes('pages/car-create/index'));
 assert.ok(app.pages.includes('pages/bills/index'));
 assert.ok(app.pages.includes('pages/payment-submit/index'));
 assert.ok(app.pages.includes('pages/payment-review/index'));
 const detail=read('miniprogram/pages/group-detail/index.js');
 const service=read('miniprogram/services/cardlink.js');
 assert.match(detail,/claimPreview/); assert.match(detail,/claimConfirm/);
 assert.match(service,/'claims\.preview'/); assert.match(service,/'claims\.confirm'/);
 const create=read('miniprogram/pages/car-create/index.js');
 assert.match(create,/publishCar/); assert.match(service,/'cars\.publish'/);
 assert.match(service,/'payments\.submit'/); assert.match(service,/'payments\.review'/); assert.match(service,/uploadProof/);
});
test('mini program has no credential material and cloud function keeps guarded implementation',()=>{
 const config=read('miniprogram/config/index.js');
 assert.doesNotMatch(config,/['\"](?:sk|pk)_[A-Za-z0-9]{16,}/);
 const fn=read('backend/cloudfunctions/cardlink-api/index.js');
 assert.match(fn,/exports\.main/);
 assert.match(fn,/actorOf/);
 assert.match(fn,/cl_v16_bills/);
 assert.match(fn,/NOT_IMPLEMENTED/);
});
