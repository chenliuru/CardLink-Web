'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID:id}=require('node:crypto');
const fixture=require('./ledger-fixture.cjs'),E=require('../frontend/export-data.js'),X=require('../frontend/export-xlsx.js');
function sample(){
 return {cars:[{id:'c',title:'测试',members:[{name:'A'},{name:'B'}],sets:[{no:1,state:'locked',accept_vacancies:false},{no:2,state:'cancelled'}]}],
 orders:[{id:'h1',car_id:'c',title:'测试',set_no:1,person_ref:1,person:'星（账号1）',status:'ACTIVE',cards:[{name:'A',cents:100,bill_id:'b1',arrival_id:'a',stage:'STOCK'}]},
 {id:'h2',car_id:'c',title:'测试',set_no:1,person_ref:2,person:'星（账号2）',status:'ACTIVE',cards:[{name:'B',cents:200,stage:'WAITING'}]},
 {id:'h3',car_id:'c',title:'测试',set_no:2,person_ref:1,person:'星（账号1）',status:'CANCELLED',cards:[{name:'A',cents:100,stage:'HISTORY'}]}],
 bills:[{id:'b1',car_id:'c',person_ref:1,person:'星（账号1）',kind:'CARD',status:'PAID',original_cents:100,active_cents:100,confirmed_cents:100,batch_ids:['batch']},
 {id:'b2',car_id:'c',person_ref:1,person:'星（账号1）',kind:'EXTRA',status:'PENDING_REVIEW',original_cents:50,active_cents:50,batch_ids:['batch']},
 {id:'b3',car_id:'c',person_ref:2,person:'星（账号2）',kind:'SHIPPING',status:'UNPAID',original_cents:500,active_cents:500,parcel_id:'p'},
 {id:'b4',car_id:'c',person_ref:1,person:'星（账号1）',kind:'CARD',status:'PAID',original_cents:900,active_cents:0,confirmed_cents:900}],
 parcels:[{id:'p',person_ref:2,person:'星（账号2）',state:'OPEN',pay:'UNPAID',tracking:'0000123456789012345678',items:[{car_id:'c',member_name:'B',set_no:1}]},
 {id:'q',person_ref:2,person:'星（账号2）',state:'CANCELLED',items:[]}]};
}
test('排表按有效认领计算空位，昵称与状态相同不会重复计数',()=>{
 const d=sample();
 d.orders[0].person='空位';d.orders[1].person='已封存';
 d.cars[0].sets.push({no:3,state:'open'},{no:4,state:'locked',accept_vacancies:true},
  {no:5,state:'locked',accept_vacancies:false},{no:6,state:'partial_cancelled'});
 const [board,members]=E.sheets(d,'owner',['board','members'],{history:true});
 assert.deepEqual(board.rows[0].slice(3),['车员：空位','车员：已封存']);
 assert.deepEqual(members.rows[0].slice(2),['车员：空位','已取消','空位','空位','已封存','已取消',1,2]);
 assert.equal(d.orders[0].person,'空位');
});
test('E1.5 export all sheets, namesakes, cents, original history, filtered cards and packing eligibility',()=>{
 const d=sample(),s=E.sheets(d,'owner',E.keys('owner'),{history:true});
 assert.equal(s.length,11);assert.equal(E.keys('member').length,7);
 const sheet=name=>s.find(s=>s.name===name);
 assert.equal(sheet('按套排表').rows[0][3],'星（账号1）');
 assert.equal(sheet('按套排表').rows[1][3],'已取消');
 assert.equal(sheet('按成员排表').rows[0][3],'已取消');
 const rows=sheet('车员汇总').rows;assert.equal(rows.length,2);
 assert.deepEqual(rows[0],['星（账号1）',1,0,0,1,0,0,1,0.5,0,1,0,0.5,9]);
 assert.equal(sheet('打包清单').rows.length,0);
 assert.equal(sheet('囤货记录').rows.length,1);
 assert.equal(E.sheets(d,'owner',['orders'],{scope:{orderCards:[{id:'h2',names:['B']}]}})[0].rows.length,1);
 assert.equal(E.sheets(d,'member',['shipping'],{scope:{parcelIds:['q']}})[0].rows.length,0);
 assert.throws(()=>E.sheets(d,'member',['board']),/无权/);
 assert.throws(()=>E.sheets({},'owner',['orders']),/不完整/);
});
test('E1.5 workbook ZIP, XML text cells, no executable formulas, exact numeric values',()=>{
 const bytes=Buffer.from(X.build([{name:'测试',headers:['车员','金额','快递单号'],rows:[['=HYPERLINK("x")',12.25,'0001234567890123456789']],money:[1]}]));
 assert.equal(bytes.readUInt32LE(0),0x04034b50);assert.equal(bytes.readUInt32LE(bytes.length-22),0x06054b50);
 const contents=bytes.toString('utf8');assert.match(contents,/t="inlineStr"/);assert.match(contents,/<v>12.25<\/v>/);assert.match(contents,/0001234567890123456789/);assert.match(contents,/=HYPERLINK/);assert.doesNotMatch(contents,/<f>/);assert.match(contents,/autoFilter/);assert.match(contents,/state="frozen"/);
});
test('E1.5 isolated SQL snapshot: rollback rehearsal, role isolation, same-nickname peers, no UID/images, no writes',async t=>{
 const {db,one,login,rpc,sql}=await fixture(t);
 await db.exec(sql('e12'));await db.exec(sql('e13'));
 await db.exec(sql('e15-preview'));assert.equal(await one("select to_regprocedure('public.cl_web_e15(text,jsonb)') v"),null);
 await db.exec(sql('e15'));await db.exec(sql('e15'));
 const c=id(),other=id(),h1=id(),h2=id(),h3=id(),b1=id(),b2=id();
 for(const [car,owner] of [[c,'o'],[other,'p']]){
  await db.query("insert into cl_web_cars(id,owner_uid,request_id,title,artist,description,set_count,total_cents,members,price_mode,seat_rule,return_rule,cutoff,storage_days,storage_mode) values($1,$2,gen_random_uuid(),'测试','团','',1,300,'[{\"name\":\"A\",\"price_cents\":100},{\"name\":\"B\",\"price_cents\":200}]','manual','queue','before_formed',now()+interval '1 day',30,'separate')",[car,owner]);
  await db.query("insert into cl_web_sets(car_id,set_no,state) values($1,1,'open')",[car]);
 }
 for(const [h,car,user,member] of [[h1,c,'a','A'],[h2,c,'b','B'],[h3,other,'a','A']])await db.query("insert into cl_web_claims(id,car_id,set_no,user_uid,member_ids,request_id) values($1,$2,1,$3,jsonb_build_array($4::text),gen_random_uuid())",[h,car,user,member]);
 for(const [b,car,owner,user,amt] of [[b1,c,'o','a',100],[b2,other,'p','a',100]])await db.query("insert into cl_web_bills(id,car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at) values($1,$2,$3,$4,'EXTRA','模拟补款',$5,$5,'UNPAID',now())",[b,car,owner,user,amt]);
 await login('o');await db.exec('set role authenticated');
 const get=(view,carId)=>rpc('e15','snapshot',{view,carId});
 const owner=await get('owner');assert.equal(owner.orders.length,2);assert.equal(owner.bills.length,1);assert.equal(owner.cars.length,1);assert.notEqual(owner.orders[0].person_ref,owner.orders[1].person_ref);
 assert.equal(owner.cars[0].sets.length,1);assert(!JSON.stringify(owner).includes('user_uid'));assert(!JSON.stringify(owner).includes('owner_uid'));assert(!JSON.stringify(owner).includes('image_bytes'));
 await assert.rejects(get('owner',other),/无权/);assert.equal((await get('member')).orders.length,0);
 await login('a');const member=await get('member');assert.equal(member.orders.length,2);assert.equal(member.bills.length,2);assert.deepEqual(member.cars[0].sets,[]);
 await login('b');assert.equal((await get('member')).orders.length,1);assert.equal((await get('member')).bills.length,0);
 await assert.rejects(get('member',other),/无权/);await assert.rejects(rpc('e15','save',{view:'member'}),/身份/);
 await login('p');assert.equal((await get('owner')).orders.length,1);
 await db.exec('set role anon');await assert.rejects(get('owner'),/permission denied/);await db.exec('reset role');
 assert.equal(await one("select count(*)::int v from cl_web_claims"),3);
});
