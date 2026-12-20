begin;
do $$
declare own text:='cl-b1-test-owner-20261220'; mem text:='cl-b1-test-member-20261220'; outsider text:='cl-b1-test-outside-20261220'; v jsonb; d jsonb; req uuid:=gen_random_uuid(); gid uuid; inv uuid; blocked boolean:=false;
begin
 insert into public.cl_beta_allowed(uid) values(own),(mem),(outsider);
 insert into public.cl_profiles(uid,nickname) values(own,'测试车主'),(mem,'测试车员'),(outsider,'测试账号');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 v:=jsonb_build_object('request_id',req,'title','B1验证车','artist','测试团','description','仅测试','set_count',3,'total_cents',18000,'members','[{"name":"1","rate_units":12000},{"name":"2","rate_units":10000},{"name":"3","rate_units":10000},{"name":"4","rate_units":12000},{"name":"5","rate_units":8000},{"name":"6","rate_units":8000}]'::jsonb,'price_mode','rate','seat_rule','squeeze','return_rule','no_return','cutoff',now()+interval '7 days','storage_days',30,'storage_mode','latest','face','data:image/jpeg;base64,YQ==');
 gid:=(public.cl_web_b1('create',v)->>'id')::uuid;
 if gid is null or (public.cl_web_b1('create',v)->>'id')::uuid<>gid then raise exception 'idempotency failed'; end if;
 d:=public.cl_web_b1('detail',jsonb_build_object('id',gid)); inv:=(d->>'invite')::uuid;
 if d->'members'->0->>'price_cents'<>'3600' or d->'members'->5->>'price_cents'<>'2400' or jsonb_array_length(d->'sets')<>3 or d->>'face_id' is null or (d->>'is_owner')::boolean<>true or inv is null then raise exception 'owner detail or price failed: %',d; end if;
 if jsonb_array_length(public.cl_web_b1('list'))<>1 then raise exception 'owner list failed'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','is_anonymous',false)::text,true);
 begin perform public.cl_web_b1('detail',jsonb_build_object('id',gid)); exception when others then blocked:=sqlerrm like '%无权%'; end;
 if not blocked or jsonb_array_length(public.cl_web_b1('list'))<>0 then raise exception 'isolation failed'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',mem,'role','authenticated','is_anonymous',false)::text,true);
 if (public.cl_web_b1('join',jsonb_build_object('invite',inv))->>'id')::uuid<>gid then raise exception 'join failed'; end if;
 d:=public.cl_web_b1('detail',jsonb_build_object('id',gid));
 if d->>'face'<>'data:image/jpeg;base64,YQ==' or d->>'invite' is not null or (d->>'is_owner')::boolean<>false or jsonb_array_length(public.cl_web_b1('list'))<>1 or d ? 'owner_uid' then raise exception 'member scope failed'; end if;
end $$;
select 'B1 smoke passed; test data rolled back' as result;
rollback;
