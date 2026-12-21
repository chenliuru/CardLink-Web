const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const app=read('frontend/app.js'),b2=read('backend/cardlink-web-b2.sql'),sql=read('backend/cardlink-web-c2.sql');
test('owner chooses early lock vacancy policy; vacant sealed slots are not selectable',()=>{
 assert.match(app,/锁车后继续开放空位/);assert.match(app,/锁车并封存空位/);assert.match(app,/封存所选套数的剩余空位/);
 assert.match(app,/s\.state==='locked'&&!s\.accept_vacancies\?'已封存'/);
 assert.match(sql,/keep_open:=coalesce/);assert.match(sql,/chosen\.state='open' and occupied<jsonb_array_length/);
 assert.match(sql,/else issued:=jsonb_build_object\('issued',0/);
});
test('only vacant matches allow locked-open sets; squeeze and displacement stay open-only',()=>{
 assert.ok(b2.includes("(s.state='open' or (s.state='locked' and s.accept_vacancies))"));
 const squeeze=b2.match(/if target_set is null and car\.seat_rule='squeeze' then[\s\S]*?end if;/g);
 assert.equal(squeeze.length,2);
 for(const part of squeeze){assert.match(part,/s\.state='open'/);assert.doesNotMatch(part,/accept_vacancies/);}
 assert.match(b2,/s.state='open' and s.set_no<>target_set/);
 assert.match(b2,/late_billing:=public\.cl_web_c2_bill_late\(car.id,actor,results\)/);
 assert.match(sql,/revoke all on function public\.cl_web_c2_bill_late/);
 assert.match(sql,/now\(\)\+g\.seconds\*interval '1 second'/);
});
