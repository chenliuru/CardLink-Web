-- B2 hotfix integration regression. Run only in a test transaction with administrator access.
-- No fixtures survive the rollback. B1 and B2 migrations must already exist.
begin;
do $test$
declare
 suffix text:=replace(gen_random_uuid()::text,'-','');
 own text:='fix-owner-'||suffix; a text:='fix-A-'||suffix; b text:='fix-B-'||suffix; c text:='fix-C-'||suffix;
 cid uuid; cid2 uuid; inv uuid; p jsonb; v jsonb; r jsonb; d jsonb; q jsonb; blocked boolean; first_id uuid; cmd uuid;
begin
 insert into public.cl_beta_allowed(uid) values(own),(a),(b),(c);
 insert into public.cl_profiles(uid,nickname) values(own,'测试车主'),(a,'测试A'),(b,'测试B'),(c,'测试C');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 v:=jsonb_build_object('request_id',gen_random_uuid(),'title','B2修复回滚测试','artist','测试团','description','测试','set_count',1,'total_cents',4000,'members','[{"name":"1","rate_units":10000},{"name":"2","rate_units":10000},{"name":"3","rate_units":10000},{"name":"4","rate_units":10000}]'::jsonb,'price_mode','rate','seat_rule','squeeze','return_rule','before_formed','cutoff',now()+interval '7 days','storage_days',30,'storage_mode','latest');
 cid:=(public.cl_web_b1('create',v)->>'id')::uuid;
 d:=public.cl_web_b2('detail',jsonb_build_object('id',cid)); inv:=(d->>'invite')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false)::text,true);
 perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 p:=jsonb_build_object('carId',cid,'quantities','{"1":1,"2":0,"3":0,"4":0}'::jsonb,'commandId',gen_random_uuid());
 r:=public.cl_web_b2('claims.preview',p); if r->>'accepted_count'<>'1' or r->'results'->0->>'set_no'<>'1' then raise exception 'preview failed %',r;end if;
 p:=p||jsonb_build_object('revision',r->'revision','digest',r->'digest');
 blocked:=false;begin perform public.cl_web_b2('claims.confirm',p||jsonb_build_object('digest','wrong'));exception when others then blocked:=sqlerrm='STALE_PREVIEW';end;if not blocked then raise exception 'stale confirmation was accepted';end if;
 r:=public.cl_web_b2('claims.confirm',p);
 if public.cl_web_b2('claims.confirm',p)<>r then raise exception 'idempotency failed';end if;
 d:=public.cl_web_b2('detail',jsonb_build_object('id',cid));if jsonb_array_length(d->'claims')<>1 or d->'claims'->0->'member_ids'<>'["1"]'::jsonb then raise exception 'claim persistence failure %',d;end if;
 first_id:=(d->'claims'->0->>'id')::uuid;
 p:=jsonb_build_object('carId',cid,'quantities','{"1":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',p);if r->>'accepted_count'<>'0' then raise exception 'duplicate own card wrongly accepted %',r;end if;
 p:=jsonb_build_object('carId',cid,'quantities','{"3":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',p);perform public.cl_web_b2('claims.confirm',p||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 d:=public.cl_web_b2('detail',jsonb_build_object('id',cid));if d->'claims'->0->'member_ids'<>'["1","3"]'::jsonb then raise exception 'append failure %',d;end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','is_anonymous',false)::text,true);perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 p:=jsonb_build_object('carId',cid,'quantities','{"2":1,"4":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',p);perform public.cl_web_b2('claims.confirm',p||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 d:=public.cl_web_b2('detail',jsonb_build_object('id',cid));if d->'sets'->0->>'state'<>'formed' then raise exception 'formation failure %',d;end if;
 blocked:=false;begin perform public.cl_web_b2('sets.lock',jsonb_build_object('carId',cid,'setIds','[1]'::jsonb,'commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='FORBIDDEN';end;if not blocked then raise exception 'member locked a set';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 perform public.cl_web_b2('sets.lock',jsonb_build_object('carId',cid,'setIds','[1]'::jsonb,'commandId',gen_random_uuid()));
 d:=public.cl_web_b2('detail',jsonb_build_object('id',cid));if d->'sets'->0->>'state'<>'locked' then raise exception 'lock failure';end if;
 perform public.cl_web_b2('orders.cancel',jsonb_build_object('carId',cid,'claimId',first_id,'reason','测试取消','commandId',gen_random_uuid()));
 d:=public.cl_web_b2('detail',jsonb_build_object('id',cid));if d->'sets'->0->>'state'<>'partial_cancelled' then raise exception 'cancel failure';end if;
 v:=v||jsonb_build_object('request_id',gen_random_uuid(),'total_cents',6000,'members','[{"name":"1","rate_units":10000},{"name":"2","rate_units":10000},{"name":"3","rate_units":10000},{"name":"4","rate_units":10000},{"name":"5","rate_units":10000},{"name":"6","rate_units":10000}]'::jsonb);
 cid2:=(public.cl_web_b1('create',v)->>'id')::uuid;d:=public.cl_web_b2('detail',jsonb_build_object('id',cid2));inv:=(d->>'invite')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false)::text,true);perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 p:=jsonb_build_object('carId',cid2,'quantities','{"1":1,"5":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',p);perform public.cl_web_b2('claims.confirm',p||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','is_anonymous',false)::text,true);perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 p:=jsonb_build_object('carId',cid2,'quantities','{"2":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',p);perform public.cl_web_b2('claims.confirm',p||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated','is_anonymous',false)::text,true);perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 p:=jsonb_build_object('carId',cid2,'quantities','{"1":1,"2":1,"5":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',p);if r->>'accepted_count'<>'0' then raise exception 'illegal squeeze multiple victims %',r;end if;
 p:=jsonb_build_object('carId',cid2,'quantities','{"1":1,"3":1,"5":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',p);if r->'results'->0->>'kind'<>'SQUEEZE' then raise exception 'legal 135 squeeze rejected %',r;end if;perform public.cl_web_b2('claims.confirm',p||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 d:=public.cl_web_b2('detail',jsonb_build_object('id',cid2)); if not exists(select 1 from jsonb_array_elements(d->'claims') cl where cl->>'status'='ACTIVE' and cl->'member_ids'='["1","3","5"]'::jsonb) then raise exception 'squeeze persistence failed %',d;end if;
end $test$;
select 'B2 claim hotfix integration passed; rolling back test fixtures' as result;
rollback;
