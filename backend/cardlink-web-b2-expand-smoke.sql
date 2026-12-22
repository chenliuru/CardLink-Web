-- Run against B1 and B2 schema after sets.expand migration. All fixtures roll back.
begin;
do $test$
declare suffix text:=replace(gen_random_uuid()::text,'-',''); own text:='expand-owner-'||suffix; mem text:='expand-member-'||suffix; cid uuid; inv uuid; q jsonb; r jsonb; d jsonb; before_d jsonb; p jsonb; blocked boolean;
begin
insert into public.cl_beta_allowed(uid) values(own),(mem); insert into public.cl_profiles(uid,nickname) values(own,'测试车主'),(mem,'测试车员');
perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
cid:=(public.cl_web_b1('create',jsonb_build_object('request_id',gen_random_uuid(),'title','追加回滚测试','artist','测试团','set_count',2,'total_cents',1000,'members','[{"name":"1","rate_units":10000},{"name":"2","rate_units":10000}]'::jsonb,'price_mode','rate','seat_rule','squeeze','return_rule','before_formed','cutoff',now()+interval '7 days','storage_days',30,'storage_mode','latest'))->>'id')::uuid;
d:=public.cl_web_b2('detail',jsonb_build_object('id',cid));inv:=(d->>'invite')::uuid;
perform set_config('request.jwt.claims',jsonb_build_object('sub',mem,'role','authenticated','is_anonymous',false)::text,true);perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
q:=jsonb_build_object('carId',cid,'quantities','{"1":1,"2":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',q);perform public.cl_web_b2('claims.confirm',q||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
blocked:=false;begin perform public.cl_web_b2('sets.expand',jsonb_build_object('carId',cid,'addCount',1,'commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='FORBIDDEN';end;if not blocked then raise exception 'nonowner accepted';end if;
perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
perform public.cl_web_b2('sets.lock',jsonb_build_object('carId',cid,'setIds','[1]'::jsonb,'commandId',gen_random_uuid()));
perform public.cl_web_b2('sets.reduce',jsonb_build_object('carId',cid,'setIds','[2]'::jsonb,'reason','test','commandId',gen_random_uuid()));
before_d:=public.cl_web_b2('detail',jsonb_build_object('id',cid));
p:=jsonb_build_object('carId',cid,'addCount',2,'commandId',gen_random_uuid());r:=public.cl_web_b2('sets.expand',p);if r->>'new_count'<>'3' or r->>'from_set'<>'3' or r->>'to_set'<>'4' then raise exception 'counts failed %',r;end if;
if public.cl_web_b2('sets.expand',p)<>r then raise exception 'idempotency failed';end if;
d:=public.cl_web_b2('detail',jsonb_build_object('id',cid));if d->'claims'<>before_d->'claims' or d->'members'<>before_d->'members' or d->>'invite'<>before_d->>'invite' or d->'sets'->0<>before_d->'sets'->0 or d->'sets'->1<>before_d->'sets'->1 or d->'sets'->2->>'state'<>'open' or d->'sets'->3->>'state'<>'open' or jsonb_array_length(d->'sets')<>4 then raise exception 'history or new sets failed %',d;end if;
blocked:=false;begin perform public.cl_web_b2('sets.expand',jsonb_build_object('carId',cid,'addCount',98,'commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='INVALID_EXPAND';end;if not blocked then raise exception 'limit accepted';end if;
update public.cl_web_cars set cutoff=now()-interval '1 minute' where id=cid;
blocked:=false;begin perform public.cl_web_b2('sets.expand',jsonb_build_object('carId',cid,'addCount',1,'commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='CAR_CLOSED';end;if not blocked then raise exception 'closed car reopened';end if;
end $test$;
select 'expand regression passed; rolling back fixtures' as result;
rollback;
