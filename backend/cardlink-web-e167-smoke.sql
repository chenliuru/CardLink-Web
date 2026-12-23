-- Self-claim using a single synthetic owner and a new car. Run as one rollback-only block.
do $self$
declare
 u text:='test-owner-'||gen_random_uuid()::text;
 car uuid; p jsonb; r jsonb; v text; bill uuid; paid jsonb; blocked boolean;
begin
 begin
  insert into public.cl_beta_allowed(uid) values(u);
  insert into public.cl_profiles(uid,nickname) values(u,'模拟车主兼车员');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','is_anonymous',false)::text,true);
  p:=jsonb_build_object('request_id',gen_random_uuid(),'title','模拟自购验收','artist','测试团','set_count',1,'total_cents',300,
   'members','[{"name":"甲","price_cents":100},{"name":"乙","price_cents":200}]'::jsonb,
   'price_mode','manual','seat_rule','queue','return_rule','before_formed','cutoff',now()+interval '7 days','storage_days',30,'storage_mode','separate');
  car:=(public.cl_web_b1('create',p)->>'id')::uuid;
  -- End of self-claim setup.
  if public.cl_web_b2('list','{}')#>>'{0,is_participant}' is distinct from 'false' then raise exception 'membership before claim';end if;
  p:=jsonb_build_object('carId',car,'quantities','{"甲":1}'::jsonb,'commandId',gen_random_uuid());
  r:=public.cl_web_b2('claims.preview',p);
  p:=p||jsonb_build_object('revision',r->'revision','digest',r->'digest');
  r:=public.cl_web_b2('claims.confirm',p);
  if public.cl_web_b2('claims.confirm',p) is distinct from r then raise exception 'retry';end if;
  if public.cl_web_b2('list','{}')#>>'{0,is_participant}' is distinct from 'true'
   or public.cl_web_b2('detail',jsonb_build_object('id',car))#>>'{claims,0,is_mine}' is distinct from 'true'
   then raise exception 'claim membership';end if;
  perform public.cl_web_c2('sets.lock',jsonb_build_object('carId',car,'setIds','[1]'::jsonb,'keepOpen',false,
   'dueAt',now()+interval '7 days','instruction','模拟付款','commandId',gen_random_uuid()));
  select id into strict bill from public.cl_web_bills where car_id=car and owner_uid=u and user_uid=u and active_cents=100;
  foreach v in array array['member','owner'] loop
   if jsonb_array_length(public.cl_web_e1('orders.list',jsonb_build_object('view',v)))<>1
    or public.cl_web_c2('bills.list',jsonb_build_object('view',v))#>>'{0,id}' is distinct from bill::text then raise exception 'order or bill';end if;
  end loop;
  paid:=public.cl_web_c2('proof.submit',jsonb_build_object('billId',bill,'expectedCents',100,
    'image','data:image/jpeg;base64,/9j/4AAQSkZJRgD/2Q==','commandId',gen_random_uuid()));
  perform public.cl_web_c2('proof.review',jsonb_build_object('billId',bill,'proofId',paid->'proof_id','expectedCents',100,'decision','APPROVED','commandId',gen_random_uuid()));
  if not exists(select from public.cl_web_bills where id=bill and status='PAID' and confirmed_cents=100) then raise exception 'self payment';end if;
  blocked:=false;
  begin
   perform public.cl_web_b2('orders.cancel',jsonb_build_object('carId',car,'claimId',(select id from public.cl_web_claims where car_id=car),'view','member','reason','模拟','commandId',gen_random_uuid()));
  exception when others then blocked:=sqlerrm='当前认领不可自行取消';end;
  if not blocked then raise exception 'locked member cancellation';end if;
  raise exception using errcode='ZX167',message='rollback';
 exception when sqlstate 'ZX167' then null;
 end;
 if exists(select from public.cl_beta_allowed where uid=u) or exists(select from public.cl_profiles where uid=u)
  or exists(select from public.cl_web_cars where id=car) or exists(select from public.cl_web_bills where owner_uid=u)
  or exists(select from public.cl_web_claims where car_id=car) then raise exception 'rollback check failed';end if;
end $self$;
