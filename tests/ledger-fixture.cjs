'use strict';
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{randomUUID:id}=require('node:crypto');
const sql=n=>require('node:fs').readFileSync(__dirname+'/../backend/cardlink-web-'+n+'.sql','utf8');
module.exports=async function ledgerFixture(t){
 const db=new PGlite();t.after(()=>db.close());
 const one=async(q,...p)=>(await db.query(q,p)).rows[0].v;
 const login=u=>one("select set_config('test.uid',$1,false) v",u);
 const rpc=(fn,action,p={})=>one('select public.cl_web_'+fn+'($1,$2::jsonb) v',action,JSON.stringify({commandId:id(),...p}));
 const b2=(op,p)=>rpc('b2',op,p);
 await db.exec(`
 create role anon; create role authenticated; create schema auth;
 create function auth.uid() returns text language sql as $$select current_setting('test.uid')$$;
 create function auth.role() returns text language sql as $$select 'authenticated'::text$$;
 create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
 create table cl_profiles(uid text primary key,nickname text);
 create table cl_beta_allowed(uid text primary key);
 insert into cl_profiles values ('o','星'),('a','星'),('b','星'),('p','另一车主');
 insert into cl_beta_allowed select uid from cl_profiles;`);
 for(const n of 'b1 b2 c1 c2 c2-earlylock c2-4 d1 d1-fix d1-2 d1-3 d1-4-2 d2 d2-1 d2-1-1 d2-2 d2-3 d2-3-2 d2-3-3 d2-3-4 d2-5 d2-7 d2-7-1 d3 d3-1 d3-2 e1-preview'.split(' '))await db.exec(sql(n));
 assert.equal(await one("select to_regprocedure('public.cl_web_e1(text,jsonb)') v"),null);
 await db.exec(sql('e1'));await db.exec(sql('e1'));
 assert(sql('e11-preview').includes(sql('e11').split('do $e11$\n')[1].split('end $e11$;')[0]));
 await db.exec(sql('e11-preview'));
 assert.equal(await one("select to_regprocedure('public.cl_web_e11(text,jsonb)') v"),null);
 await db.exec(sql('e11'));await db.exec(sql('e11'));
 return {db,one,login,rpc,b2,sql};
};
