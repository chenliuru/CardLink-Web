-- Verified CloudBase B2 integration regression; run after migration inside a rollback transaction.
begin;
do $test$
declare suffix text:=replace(gen_random_uuid()::text,'-',''); own text:='follow-owner-'||suffix; own2 text:='follow-other-'||suffix; mem text:='follow-member-'||suffix; viewer text:='follow-viewer-'||suffix; fresh text:='follow-fresh-'||suffix; old_id uuid; first_id uuid; new_id uuid; other_id uuid; first_inv uuid; new_inv uuid; q jsonb; r jsonb; d jsonb; v jsonb; list_rows jsonb; claim_uuid uuid; blocked boolean;
begin
insert into public.cl_beta_allowed(uid) values(own),(own2),(mem),(viewer),(fresh);insert into public.cl_profiles(uid,nickname) values(own,'同名车主'),(own2,'同名车主'),(mem,'测试车员'),(viewer,'浏览账号'),(fresh,'新车员');
perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
v:=jsonb_build_object('request_id',gen_random_uuid(),'title','历史车主回滚测试','artist','测试团','set_count',2,'total_cents',1000,'members','[{"name":"1","rate_units":10000},{"name":"2","rate_units":10000}]'::jsonb,'price_mode','rate','seat_rule','squeeze','return_rule','before_formed','cutoff',now()+interval '7 days','storage_days',30,'storage_mode','latest');
old_id:=(public.cl_web_b1('create',v)->>'id')::uuid;first_id:=(public.cl_web_b1('create',v||jsonb_build_object('request_id',gen_random_uuid()))->>'id')::uuid;
update public.cl_web_cars set created_at=now()-interval '2 days' where id in (old_id,first_id);
first_inv:=(public.cl_web_b2('detail',jsonb_build_object('id',first_id))->>'invite')::uuid;
perform set_config('request.jwt.claims',jsonb_build_object('sub',own2,'role','authenticated','is_anonymous',false)::text,true);other_id:=(public.cl_web_b1('create',v||jsonb_build_object('request_id',gen_random_uuid()))->>'id')::uuid;
perform set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated','is_anonymous',false)::text,true);perform public.cl_web_b2('join',jsonb_build_object('invite',first_inv));
d:=public.cl_web_b2('detail',jsonb_build_object('id',first_id));if d->>'invite' is distinct from first_inv::text then raise exception 'Viewer cannot share';end if;
perform set_config('request.jwt.claims',jsonb_build_object('sub',mem,'role','authenticated','is_anonymous',false)::text,true);perform public.cl_web_b2('join',jsonb_build_object('invite',first_inv));
q:=jsonb_build_object('carId',first_id,'quantities','{"1":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',q);perform public.cl_web_b2('claims.confirm',q||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
d:=public.cl_web_b2('detail',jsonb_build_object('id',first_id));claim_uuid:=(d->'claims'->0->>'id')::uuid;
perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);new_id:=(public.cl_web_b1('create',v||jsonb_build_object('request_id',gen_random_uuid()))->>'id')::uuid;new_inv:=(public.cl_web_b2('detail',jsonb_build_object('id',new_id))->>'invite')::uuid;
perform public.cl_web_b2('orders.cancel',jsonb_build_object('carId',first_id,'claimId',claim_uuid,'reason','test','commandId',gen_random_uuid()));
perform set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated','is_anonymous',false)::text,true);if exists(select 1 from jsonb_array_elements(public.cl_web_b2('list')) x where x->>'id'=new_id::text) then raise exception 'Viewer incorrectly followed';end if;
blocked:=false;begin perform public.cl_web_b2('detail',jsonb_build_object('id',new_id));exception when others then blocked:=sqlerrm like '无权查看%';end;if not blocked then raise exception 'Viewer accessed unrelated car';end if;
perform set_config('request.jwt.claims',jsonb_build_object('sub',mem,'role','authenticated','is_anonymous',false)::text,true);list_rows:=public.cl_web_b2('list');
if not exists(select 1 from jsonb_array_elements(list_rows) x where x->>'id'=new_id::text and x->>'is_followed_new'='true' and x->>'is_participant'='false' and x->>'is_invited'='false') then raise exception 'New follower car missing %',list_rows;end if;
if exists(select 1 from jsonb_array_elements(list_rows) x where x->>'id' in (old_id::text,other_id::text)) then raise exception 'Old or other owner leaked';end if;
d:=public.cl_web_b2('detail',jsonb_build_object('id',new_id));if d->>'invite' is distinct from new_inv::text then raise exception 'Follower cannot share';end if;
if exists(select 1 from public.cl_web_car_access a where a.car_id=new_id and a.user_uid=mem) then raise exception 'Browse created invitation record';end if;
perform set_config('request.jwt.claims',jsonb_build_object('sub',fresh,'role','authenticated','is_anonymous',false)::text,true);
blocked:=false;begin perform public.cl_web_b2('join',jsonb_build_object('id',new_id));exception when others then blocked:=sqlerrm='邀请链接无效';end;if not blocked then raise exception 'raw car id authorized';end if;
perform public.cl_web_b2('join',jsonb_build_object('invite',new_inv));d:=public.cl_web_b2('detail',jsonb_build_object('id',new_id));if d->>'invite' is distinct from new_inv::text then raise exception 'Shared invitation broken';end if;
perform set_config('request.jwt.claims',jsonb_build_object('sub',mem,'role','authenticated','is_anonymous',false)::text,true);
q:=jsonb_build_object('carId',new_id,'quantities','{"2":1}'::jsonb,'commandId',gen_random_uuid());r:=public.cl_web_b2('claims.preview',q);if r->>'accepted_count'<>'1' then raise exception 'Followed preview rejected';end if;perform public.cl_web_b2('claims.confirm',q||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
if not exists(select 1 from jsonb_array_elements(public.cl_web_b2('list')) x where x->>'id'=new_id::text and x->>'is_participant'='true') then raise exception 'Successful claim missing';end if;
blocked:=false;begin perform public.cl_web_b2('sets.expand',jsonb_build_object('carId',new_id,'addCount',1,'commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='FORBIDDEN';end;if not blocked then raise exception 'Follow granted owner powers';end if;
end $test$;
select 'follow and share regression passed; rollback' as result;
rollback;
