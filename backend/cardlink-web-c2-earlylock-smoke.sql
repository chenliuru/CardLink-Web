-- Synthetic identities only. Run after both incremental migrations.
begin;
do $early$
declare suffix text:=replace(gen_random_uuid()::text,'-',''); own text:='early-own-'||suffix; a text:='early-a-'||suffix; b text:='early-b-'||suffix;
 car uuid; empty_car uuid; cutoff_car uuid; inv uuid; payload jsonb; q jsonb; r jsonb; conf jsonb; p jsonb; first_bill uuid; first_claim uuid; blocked boolean; rev bigint;
begin
 insert into public.cl_beta_allowed(uid) values(own),(a),(b);
 insert into public.cl_profiles(uid,nickname) values(own,'测试车主'),(a,'测试甲'),(b,'测试乙');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 payload:=jsonb_build_object('request_id',gen_random_uuid(),'title','提前锁车回滚测试','artist','测试团','set_count',1,'total_cents',600,'members','[{"name":"1","price_cents":100},{"name":"2","price_cents":200},{"name":"3","price_cents":300}]'::jsonb,'price_mode','manual','seat_rule','squeeze','return_rule','before_formed','cutoff',now()+interval '7 days','storage_days',30,'storage_mode','latest');
 car:=(public.cl_web_b1('create',payload)->>'id')::uuid;
 inv:=(public.cl_web_b2('detail',jsonb_build_object('id',car))->>'invite')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false)::text,true);
 perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 q:=jsonb_build_object('carId',car,'quantities','{"1":1}'::jsonb,'commandId',gen_random_uuid());
 r:=public.cl_web_b2('claims.preview',q);
 perform public.cl_web_b2('claims.confirm',q||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 select revision into rev from public.cl_web_cars where id=car;
 p:=jsonb_build_object('carId',car,'setIds','[1]'::jsonb,'keepOpen',true,'dueAt',now()+interval '7 days','instruction','模拟付款','revision',rev,'commandId',gen_random_uuid());
 r:=public.cl_web_c2('sets.lock',p);
 if r->'billing'->>'issued'<>'1' or r->'billing'->>'amount_cents'<>'100' then raise exception 'Initial early bill wrong %',r;end if;
 if public.cl_web_c2('sets.lock',p) is distinct from r then raise exception 'Initial retry failed';end if;
 if not exists(select 1 from public.cl_web_sets s where s.car_id=car and s.state='locked' and s.accept_vacancies and s.formed_at is null and s.late_pay_seconds=604800) then raise exception 'Early-lock state wrong';end if;
 select x.id into first_bill from public.cl_web_bills x where x.car_id=car and x.user_uid=a;
 select x.id into first_claim from public.cl_web_claims x where x.car_id=car and x.user_uid=a;
 -- Larger combination cannot squeeze a locked claim.
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','is_anonymous',false)::text,true);
 perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 q:=jsonb_build_object('carId',car,'quantities','{"1":1,"2":1}'::jsonb,'commandId',gen_random_uuid());
 r:=public.cl_web_b2('claims.preview',q);if r->>'accepted_count'<>'0' then raise exception 'Locked group squeezed';end if;
 -- Same user adds a card; invoice the new line only, preserving first invoice and claim.
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false)::text,true);
 q:=jsonb_build_object('carId',car,'quantities','{"2":1}'::jsonb,'commandId',gen_random_uuid());
 r:=public.cl_web_b2('claims.preview',q);
 if r->'results'->0->>'auto_locked'<>'true' then raise exception 'Auto billing not previewed';end if;
 conf:=q||jsonb_build_object('revision',r->'revision','digest',r->'digest');
 r:=public.cl_web_b2('claims.confirm',conf);
 if r->'billing'->>'issued'<>'1' or r->'billing'->>'count'<>'1' or public.cl_web_b2('claims.confirm',conf) is distinct from r then raise exception 'Late billing retry wrong %',r;end if;
 if not exists(select 1 from public.cl_web_bills x where x.car_id=car and x.user_uid=a and x.id<>first_bill and x.active_cents=200 and x.due_at=now()+interval '7 days' and x.instruction='模拟付款') then raise exception 'Late terms or price wrong';end if;
 if not exists(select 1 from public.cl_web_bills x where x.id=first_bill and x.active_cents=100) then raise exception 'Original bill changed';end if;
 if (select count(*) from public.cl_web_bill_lines l where l.claim_id=first_claim)<>2 then raise exception 'Duplicate or missing extended claim line';end if;
 blocked:=false;begin perform public.cl_web_b2('orders.cancel',jsonb_build_object('carId',car,'claimId',first_claim,'reason','测试','commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='FORBIDDEN';end;
 if not blocked then raise exception 'Locked user self cancelled';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','is_anonymous',false)::text,true);
 q:=jsonb_build_object('carId',car,'quantities','{"3":1}'::jsonb,'commandId',gen_random_uuid());
 r:=public.cl_web_b2('claims.preview',q);r:=public.cl_web_b2('claims.confirm',q||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 if r->'billing'->>'issued'<>'1' or not exists(select 1 from public.cl_web_sets s where s.car_id=car and s.formed_at is not null and not s.accept_vacancies and s.state='locked') then raise exception 'Full locked set not sealed';end if;
 if (select sum(active_cents) from public.cl_web_bills x where x.car_id=car)<>600 then raise exception 'Total price mismatch';end if;
 -- Empty sets can be locked with no bill, and only the open-vacancy set accepts claims.
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 empty_car:=(public.cl_web_b1('create',payload||jsonb_build_object('request_id',gen_random_uuid(),'set_count',2))->>'id')::uuid;
 r:=public.cl_web_c2('sets.lock',jsonb_build_object('carId',empty_car,'setIds','[1]'::jsonb,'keepOpen',false,'commandId',gen_random_uuid()));
 if r->'billing'->>'issued'<>'0' then raise exception 'Empty sealed set billed';end if;
 r:=public.cl_web_c2('sets.lock',jsonb_build_object('carId',empty_car,'setIds','[2]'::jsonb,'keepOpen',true,'commandId',gen_random_uuid()));
 if r->'billing'->>'issued'<>'0' then raise exception 'Empty open set billed';end if;
 inv:=(public.cl_web_b2('detail',jsonb_build_object('id',empty_car))->>'invite')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false)::text,true);
 perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 q:=jsonb_build_object('carId',empty_car,'quantities','{"1":1}'::jsonb,'commandId',gen_random_uuid());
 r:=public.cl_web_b2('claims.preview',q);if r->'results'->0->>'set_no'<>'2' then raise exception 'Sealed vacancy reused';end if;
 perform public.cl_web_b2('claims.confirm',q||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 r:=public.cl_web_c2('sets.lock',jsonb_build_object('carId',empty_car,'setIds','[2]'::jsonb,'keepOpen',false,'commandId',gen_random_uuid()));
 if r->'billing'->>'issued'<>'0' or exists(select 1 from public.cl_web_sets s where s.car_id=empty_car and s.accept_vacancies) then raise exception 'Seal failed or duplicate bill';end if;
 -- Cutoff preserves the already locked set, only stops further vacancies.
 cutoff_car:=(public.cl_web_b1('create',payload||jsonb_build_object('request_id',gen_random_uuid()))->>'id')::uuid;
 perform public.cl_web_c2('sets.lock',jsonb_build_object('carId',cutoff_car,'setIds','[1]'::jsonb,'keepOpen',true,'commandId',gen_random_uuid()));
 update public.cl_web_cars set cutoff=now()-interval '1 second' where id=cutoff_car;
 perform public.cl_web_b2('sets.cutoff',jsonb_build_object('carId',cutoff_car));
 if not exists(select 1 from public.cl_web_sets s where s.car_id=cutoff_car and s.state='locked' and not s.accept_vacancies) then raise exception 'Cutoff cancelled locked set';end if;
 if has_function_privilege('authenticated','public.cl_web_c2_bill_late(uuid,text,jsonb)','EXECUTE') or has_function_privilege('anon','public.cl_web_c2_bill_late(uuid,text,jsonb)','EXECUTE') then raise exception 'Late billing helper accessible';end if;
end $early$;
select 'C2 early lock, sealed/open vacancies, automatic late bills and cutoff passed; rollback' as result;
rollback;
