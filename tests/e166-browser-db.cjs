'use strict';
// Local subprocess for e166-browser.py. In-memory database, no network listener.
const fixture=require('./ledger-fixture.cjs');
const {createInterface}=require('node:readline');

(async()=>{
 const {db,sql,one}=await fixture({after(){}});
 try{
  // Use the existing nickname RPC against the same temporary local database.
  await db.exec(require('node:fs').readFileSync(__dirname+'/../backend/cardlink-beta.sql','utf8'));
  for(const n of ['e12','e13','e15','e16a','e16b','e163','e165','e18','e182'])await db.exec(sql(n));
  await db.exec("create or replace function auth.uid() returns text language sql as $$select current_setting('request.jwt.claims')::jsonb->>'sub'$$");
  const self=process.argv.includes('--self');
  const setup=self?sql('e167-smoke').split('  -- End of self-claim setup.'):sql('e166-smoke').split('  -- End of shared scenario setup.');
  if(setup.length!==2)throw Error('Missing scenario boundary');
  const extraCar=` perform public.cl_web_b1('create',p||jsonb_build_object('request_id',gen_random_uuid(),'title','另一趟模拟车次'));`;
  await db.exec(setup[0]+(self?extraCar+' end;end $self$;':' end;end $exercise$;'));
  if(process.argv.includes('--guest')){
   await db.exec("insert into cl_beta_allowed(uid) values('test-guest-1');insert into cl_profiles(uid,nickname) values('test-guest-1','模拟受邀车员')");
  }
  const actors=(await db.query("select uid,nickname from cl_profiles where uid like 'test-%'")).rows;
  console.log(JSON.stringify(actors));
  await db.exec('set role authenticated');
  // Serialize each context's identity and RPC as a pair.
  for await(const line of createInterface({input:process.stdin})){
   const [role,name,action,p]=JSON.parse(line);
   const actor=actors.find(x=>x.uid.startsWith('test-'+role+'-'));
   try{
    if(!actor||!/^cl_web_[a-z0-9]+$/.test(name)&&name!=='cl_beta')throw Error('Invalid test request');
    await one("select set_config('request.jwt.claims',$1,false) v",JSON.stringify({sub:actor.uid,role:'authenticated',is_anonymous:false}));
    const data=await one('select public.'+name+'($1,$2::jsonb) v',action,JSON.stringify(p||{}));
    console.log(JSON.stringify({data}));
   }catch(err){console.log(JSON.stringify({error:{message:err.message}}));}
  }
 }finally{await db.close();}
})().catch(err=>{console.error(err.message);process.exitCode=1;});
