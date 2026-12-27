'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fixture=require('./ledger-fixture.cjs'),{randomUUID:id}=require('node:crypto');

test('E1.10.5 cross-set all-or-nothing, locked-open billing, identity labels, stale preview and legal squeeze priority',async t=>{
 const {db,sql,one,login,rpc,b2}=await fixture(t);
 for(const n of ['e12','e13','e15','e16a','e16b','e163','e165','e18','e182'])await db.exec(sql(n));
 const baseline=await one("select pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure) v");
 await db.exec(sql('e1105-preview'));
 assert.equal(await one("select pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure) v"),baseline);
 assert.equal(await one("select to_regprocedure('public.cl_web_e1105_plan(uuid,text,jsonb)') v"),null);
 await db.exec(sql('e1105'));const installed=await one("select pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure) v");
 await db.exec(sql('e1105'));assert.equal(await one("select pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure) v"),installed);
 await db.exec("insert into cl_profiles values('c','馒头'),('d','馒头'),('e','成员E');insert into cl_beta_allowed values('c'),('d'),('e');");
 const members=Array.from({length:6},(_,i)=>({name:String(i+1),price_cents:(i+1)*100}));
 const make=async(n,rule='squeeze')=>{
  await login('o');
  const data=await rpc('b1','create',{request_id:id(),title:'模拟跨套',artist:'测试团',set_count:n,total_cents:2100,members,price_mode:'manual',seat_rule:rule,return_rule:'before_formed',cutoff:'2099-01-01',storage_days:30,storage_mode:'separate'});
  const cid=data.id,detail=await b2('detail',{id:cid});
  for(const u of ['a','b','c','d','e']){await login(u);await b2('join',{invite:detail.invite});}
  return cid;
 };
 const seed=(cid,s,u,cards)=>db.query("insert into cl_web_claims(car_id,set_no,user_uid,member_ids,request_id) values($1,$2,$3,$4::jsonb,$5)",[cid,s,u,JSON.stringify(cards),id()]);
 const pre=async(cid,u,quantities)=>{await login(u);const p={carId:cid,quantities,commandId:id()};const plan=await b2('claims.preview',p);return {p:{...p,revision:plan.revision,digest:plan.digest},plan};};
 const commit=async(p)=>b2('claims.confirm',p);
 const positions=r=>r.results.map(x=>[x.kind,x.set_no??null,x.member_ids,Boolean(x.auto_locked)]);
 const active=cid=>one("select coalesce(jsonb_agg(jsonb_build_array(set_no,user_uid,member_ids) order by set_no,user_uid),'[]') v from cl_web_claims where car_id=$1 and status='ACTIVE'",cid);
 const car=await make(4);
 await seed(car,1,'c',['1','2']);await seed(car,2,'c',['1','3']);await seed(car,2,'d',['5']);await seed(car,3,'d',['1','2','3','4','5']);
 await login('o');await rpc('c2','sets.lock',{carId:car,setIds:[2],keepOpen:true,dueAt:'2099-01-01'});await rpc('c2','sets.lock',{carId:car,setIds:[4],keepOpen:false,dueAt:'2099-01-01'});
 // Both whole placements blocked (s3 lacks 2/3/4, s4 sealed); squeeze cannot cover member1.
 let {p,plan}=await pre(car,'e',{'2':1,'3':1,'4':1});
 assert.equal(plan.accepted_count,3);assert.equal(plan.price_cents,900);
 assert.deepEqual(positions(plan),[['VACANT',1,['3','4'],false],['VACANT',2,['2'],true]]);
 assert(plan.results.every(x=>x.split===true));assert.doesNotMatch(JSON.stringify(plan),/"uid"|"steps"/);
 assert.equal(await one("select count(*)::int v from cl_web_claims where car_id=$1 and user_uid='e'",car),0);
 const result=await commit(p);assert.deepEqual(positions(result),positions(plan));
 assert.deepEqual(await commit(p),result);
 assert.doesNotMatch(JSON.stringify(result),/_claim_request/);
 await assert.rejects(commit({...p,quantities:{'2':1,'3':1}}),/INVALID_REQUEST/);
 assert.equal(await one("select count(*)::int v from cl_web_bill_lines l join cl_web_claims h on h.id=l.claim_id where h.car_id=$1 and h.user_uid='e'",car),1);
 assert.equal(await one("select sum(l.amount_cents)::int v from cl_web_bill_lines l join cl_web_claims h on h.id=l.claim_id where h.car_id=$1 and h.user_uid='e'",car),200);
 const detail=await b2('detail',{id:car});const named=detail.claims.filter(x=>x.user_name==='馒头'&&x.status==='ACTIVE');
 assert.equal(new Set(named.filter(x=>x.set_no!==3&&x.member_ids.includes('1')).map(x=>x.board_name_no)).size,1);
 assert.equal(new Set(named.map(x=>x.board_name_no)).size,2);
 assert.equal(detail.claims.find(x=>x.is_mine).board_name_no,null);
 assert.doesNotMatch(JSON.stringify(detail),/"user_uid"|"uid"/);
 let reject=await pre(car,'e',{'2':1,'3':1,'6':1});
 assert.equal(reject.plan.accepted_count,0);assert.deepEqual(reject.plan.results,[{member_ids:['2','3','6'],kind:'REJECTED'}]);
 const unchanged=await active(car);await assert.rejects(commit(reject.p),/NO_VALID_GROUP/);assert.deepEqual(await active(car),unchanged);
 let stale=await pre(car,'a',{'6':1});let other=await pre(car,'b',{'6':1});await commit(other.p);await login('a');await assert.rejects(commit(stale.p),/STALE_PREVIEW/);
 // Legal squeeze: the third and fifth sets are less occupied than first; tie chooses third.
 const sq=await make(5);
 for(const [s,u,c] of [[1,'a',['1','2','3']],[2,'a',['1','2','3','4']],[3,'b',['1']],[4,'b',['1','2']],[5,'c',['1']]])await seed(sq,s,u,c);
 let choice=await pre(sq,'d',{'1':1,'2':1,'3':1,'4':1,'5':1,'6':1});
 assert.equal(choice.plan.results[0].kind,'SQUEEZE');assert.equal(choice.plan.results[0].set_no,3);
 assert.equal(choice.plan.results[0].victim.move_to_set,null);
 const actual=await commit(choice.p);assert.deepEqual(positions(actual),positions(choice.plan));
 assert.equal(await one("select count(*)::int v from cl_web_claims where car_id=$1 and set_no=3 and user_uid='b' and status='SQUEEZED'",sq),1);
 assert.equal(await one("select state v from cl_web_sets where car_id=$1 and set_no=3",sq),'formed');
 // Reproduce the reported third vs sixth behavior: only the sixth has five
 // available seats among legal candidates. The locked-open fourth is not squeezable.
 const six=await make(7);
 for(const [set,u,cards] of [[6,'a',['1']],[3,'b',['1','2']],[1,'a',['1','2','3']],[2,'b',['1','2','3','4','5']],[4,'c',['1']],[5,'a',['1']],[5,'b',['2']]])await seed(six,set,u,cards);
 await login('o');await rpc('c2','sets.lock',{carId:six,setIds:[4],keepOpen:true,dueAt:'2099-01-01'});
 await rpc('c2','sets.lock',{carId:six,setIds:[7],keepOpen:false,dueAt:'2099-01-01'});
 const all=Object.fromEntries(members.map(m=>[m.name,1]));
 const dPreview=await pre(six,'d',all),ePreview=await pre(six,'e',all);
 assert.deepEqual(positions(dPreview.plan),positions(ePreview.plan));
 assert.equal(dPreview.plan.results[0].set_no,6);assert.equal(dPreview.plan.results[0].vacant_before,5);
 assert.equal(dPreview.plan.results[0].victim.user_name,'星');
 const two=await pre(six,'e',Object.fromEntries(members.map(m=>[m.name,2])));
 assert.deepEqual(two.plan.results.map(x=>[x.kind,x.set_no,x.vacant_before]),[['SQUEEZE',6,5],['SQUEEZE',3,4]]);
 assert.deepEqual(positions(await commit(two.p)),positions(two.plan));
 assert.equal(await one("select count(*)::int v from cl_web_claims where car_id=$1 and user_uid='e' and status='ACTIVE'",six),2);
 await login('d');await assert.rejects(commit(dPreview.p),/STALE_PREVIEW/);
 // More empty seats are not enough: a set requiring two victims is illegal.
 const blocked=await make(3);
 await seed(blocked,1,'a',['1']);await seed(blocked,1,'b',['2']);
 await seed(blocked,2,'a',['1','2','3']);await seed(blocked,3,'b',['1','2','3','4']);
 const legal=await pre(blocked,'e',all);
 assert.equal(legal.plan.results[0].set_no,2);assert.equal(legal.plan.results[0].vacant_before,3);
 // Relocate the displaced full group without splitting. A second set has
 // member 2 occupied (so incoming combination cannot fit), but member 1 open.
 const move=await make(2);
 await seed(move,1,'a',['1']);await seed(move,2,'b',['2','4']);
 const relocation=await pre(move,'e',{'1':1,'2':1,'3':1});
 assert.equal(relocation.plan.results[0].set_no,1);
 assert.equal(relocation.plan.results[0].victim.move_to_set,2);
 assert.deepEqual(positions(await commit(relocation.p)),positions(relocation.plan));
 assert.deepEqual(await one("select member_ids v from cl_web_claims where car_id=$1 and set_no=2 and user_uid='a' and status='ACTIVE'",move),['1']);
 // Whole vacancy still takes priority over squeezing; quantities reserve seats across layers.
 const repeated=await make(3);
 await seed(repeated,1,'a',['1']);await seed(repeated,2,'a',['1']); // third is whole vacant
 let multi=await pre(repeated,'e',{'1':2,'2':2});
 assert.equal(multi.plan.results[0].kind,'VACANT');assert.equal(multi.plan.results[0].set_no,3);
 assert.equal(multi.plan.results[1].kind,'SQUEEZE');assert.equal(multi.plan.results[1].set_no,1);
 assert.deepEqual(positions(await commit(multi.p)),positions(multi.plan));
 assert.equal(await one("select count(*)::int v from cl_web_claims h cross join lateral jsonb_array_elements_text(h.member_ids) m where h.car_id=$1 and h.user_uid='e' and h.status='ACTIVE' and m='1'",repeated),2);
 // Existing own combination merges only new cards in the earliest own set.
 const own=await make(3);
 await seed(own,1,'b',['1']);await seed(own,2,'e',['2']);await seed(own,3,'e',['3']);
 const append=await pre(own,'e',{'4':1,'5':1});
 assert.equal(append.plan.results[0].set_no,2);
 await commit(append.p);
 assert.deepEqual(await one("select member_ids v from cl_web_claims where car_id=$1 and user_uid='e' and set_no=2 and status='ACTIVE'",own),['2','4','5']);
 // Queue rule never squeezes, but complete cross-set free seats can be used.
 const queue=await make(2,'queue');
 await seed(queue,1,'a',['1','4']);await seed(queue,2,'a',['2','3']);
 const cross=await pre(queue,'e',{'1':1,'2':1,'3':1,'4':1});
 assert.deepEqual(positions(cross.plan),[['VACANT',1,['2','3'],false],['VACANT',2,['1','4'],false]]);
 assert.equal(cross.plan.results.every(r=>r.split),true);
 await commit(cross.p);
 assert.equal(await one("select count(*)::int v from cl_web_claims where car_id=$1 and status='SQUEEZED'",queue),0);
 // Equal-size or partially covered victims are never displaced. Failure leaves all seats intact.
 const equal=await make(1);
 await seed(equal,1,'a',['1','2']);
 for(const q of [{'1':1,'2':1},{'1':1,'3':1}]){
  const r=await pre(equal,'e',q);assert.equal(r.plan.accepted_count,0);
 }
 // Each requested layer must either fit completely or be rejected. If only a
 // smaller layer fits, the rejected layer must not reserve its partially available cards.
 const partial=await make(2,'queue');
 await seed(partial,1,'a',['2','5']);await seed(partial,2,'b',['2']);
 const layers=await pre(partial,'e',{'1':2,'2':1,'5':2});
 assert.deepEqual(positions(layers.plan),[['REJECTED',null,['1','2','5'],false],['VACANT',2,['1','5'],false]]);
 assert.equal(layers.plan.price_cents,600);
 assert.deepEqual(positions(await commit(layers.p)),positions(layers.plan));
 const bad=await make(2);
 await login('e');
 for(const q of [{'unknown':1},{'1':-1},{'1':1.5},{'1':3},{'1':null},[],{'1':0}]){
  await assert.rejects(b2('claims.preview',{carId:bad,quantities:q}),/INVALID_QUANTITY|EMPTY_CLAIM/);
 }
 // Seeded model checks: independent seat-by-seat representation, varied
 // board shapes, owners, quantities and creation order. Check the entire
 // persisted board as well as every preview row, not just the chosen set.
 await t.test('48 deterministic generated boards: preview vs reference vs final seats',async()=>{
  let state=291227;const next=n=>(state=(Math.imul(state,1664525)+1013904223)>>>0)%n;
  const names=members.map(m=>m.name), users=['a','b','c','d','e'];
  const occupied=(set,card)=>users.find(u=>set.cards.get(u)?.has(card));
  const free=(set,card)=>!occupied(set,card);
  const freeCount=set=>names.filter(m=>free(set,m)).length;
  const add=(set,u,cards)=>{const group=set.cards.get(u)||new Set();cards.forEach(c=>group.add(c));set.cards.set(u,group);};
  const canonical=board=>board.flatMap((set,i)=>users.flatMap(u=>{
   const held=set.cards.get(u);return held?.size?[[i+1,u,names.filter(m=>held.has(m))]]:[];
  }));
  const reference=(board,rule,q)=>{
   const results=[];
   for(let i=1;i<=Math.max(...Object.values(q));i++){
    const picks=names.filter(n=>q[n]>=i);
    const open=board.filter(set=>freeCount(set)>0);
    const fits=(set,ids)=>ids.every(m=>free(set,m));
    const whole=open.filter(set=>fits(set,picks)).sort((a,b)=>Number(b.cards.has('e'))-Number(a.cards.has('e'))||a.no-b.no)[0];
    if(whole){add(whole,'e',picks);results.push(['VACANT',whole.no,picks,false,null,null]);continue;}
    const candidates=[];
    if(rule==='squeeze')for(const set of open){
     const touched=[...new Set(picks.map(m=>occupied(set,m)).filter(Boolean))];
     if(touched.length!==1||touched[0]==='e')continue;
     const who=touched[0],held=[...set.cards.get(who)];
     if(!held.every(m=>picks.includes(m))||!picks.some(m=>free(set,m)))continue;
     candidates.push({set,who,held,free:freeCount(set)});
    }
    candidates.sort((a,b)=>b.free-a.free||a.set.no-b.set.no);
    if(candidates.length){
     const {set,who,held,free:vacancies}=candidates[0];
     set.cards.delete(who);const dest=open.find(s=>s!==set&&fits(s,held));
     if(dest)add(dest,who,held);add(set,'e',picks);
     results.push(['SQUEEZE',set.no,picks,false,vacancies,dest?.no??null]);continue;
    }
    const placement=new Map();
    for(const m of picks){
     const possible=open.filter(s=>free(s,m)).sort((a,b)=>
      Number(placement.has(b.no)||b.cards.has('e'))-Number(placement.has(a.no)||a.cards.has('e'))||a.no-b.no);
     if(!possible.length){placement.clear();break;}
     const set=possible[0];placement.set(set.no,[...(placement.get(set.no)||[]),m]);
    }
    if(!placement.size){results.push(['REJECTED',null,picks,false,null,null]);continue;}
    for(const [no,ids] of [...placement].sort(([a],[b])=>a-b)){
     add(board[no-1],'e',ids);results.push(['VACANT',no,ids,true,null,null]);
    }
   }
   return results;
  };
  const stats={VACANT:0,SQUEEZE:0,REJECTED:0,split:0};
  for(let i=0;i<48;i++){
   const count=2+next(5),rule=i%3===0?'queue':'squeeze',cid=await make(count,rule);
   const board=Array.from({length:count},(_,j)=>({no:j+1,cards:new Map()}));
   for(const set of board){
    const density=2+next(5);
    for(const m of names)if(next(7)<density)add(set,users[next(users.length)], [m]);
    // Insert in reverse set/group order on alternating cases; ids are irrelevant.
    if(!freeCount(set))await db.query("update cl_web_sets set state='formed',formed_at=now() where car_id=$1 and set_no=$2",[cid,set.no]);
   }
   for(const set of i%2?[...board].reverse():board)for(const [u,held] of [...set.cards].reverse())await seed(cid,set.no,u,names.filter(m=>held.has(m)));
   const q=Object.fromEntries(names.map(m=>[m,next(Math.min(count,3)+1)]));
   if(!Object.values(q).some(Boolean))q['1']=1;
   const expected=reference(board,rule,q),expectedBoard=canonical(board);
   expected.forEach(r=>{stats[r[0]]++;if(r[3])stats.split++;});
   const actual=await pre(cid,'e',q);
   const rows=r=>r.results.map(x=>[x.kind,x.set_no??null,x.member_ids,Boolean(x.split),x.vacant_before??null,x.victim?.move_to_set??null]);
   assert.deepEqual(rows(actual.plan),expected,'scenario '+i);
   const accepted=expected.filter(r=>r[0]!=='REJECTED').flatMap(r=>r[2]);
   assert.equal(actual.plan.accepted_count,accepted.length,'count '+i);
   assert.equal(actual.plan.price_cents,accepted.reduce((sum,m)=>sum+Number(m)*100,0),'price '+i);
   if(accepted.length){
    const committed=await commit(actual.p);
    assert.deepEqual(positions(committed),positions(actual.plan),'confirmed '+i);
    assert.deepEqual(await commit(actual.p),committed,'retry '+i);
   }else await assert.rejects(commit(actual.p),/NO_VALID_GROUP/);
   assert.deepEqual(await active(cid),expectedBoard,'persisted seats '+i);
   assert.equal(await one("select count(*)::int v from (select set_no,name from cl_web_claims h cross join lateral jsonb_array_elements_text(h.member_ids) m(name) where car_id=$1 and status='ACTIVE' group by set_no,name having count(*)>1) dup",cid),0,'duplicate '+i);
  }
  for(const [key,value] of Object.entries(stats))assert(value>0,'generated scenarios did not exercise '+key);
 });
 // Private planning functions cannot be invoked directly by a client.
 await db.exec('set role authenticated');await assert.rejects(one("select public.cl_web_e1105_plan($1,'o','{\"1\":1}'::jsonb) v",car),/permission denied/);
 await login('p');await assert.rejects(b2('claims.preview',{carId:car,quantities:{'6':1}}),/无权/);
 await db.exec('reset role');
});
