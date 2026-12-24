do $preview$
declare original text:=pg_get_functiondef('public.cl_web_e13(text,jsonb)'::regprocedure);
begin
 begin
begin
 perform 'public.cl_web_e13(text,jsonb)'::regprocedure;
 if to_regprocedure('public.cl_web_e182(text,jsonb)') is not null then
  raise exception 'E1.8.2 已存在，请勿重复执行';
 end if;
 create function public.cl_web_e182(p_action text,p jsonb)
 returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $rpc$
 declare
  actor text:=auth.uid()::text; target text;
  s public.cl_web_payment_settings%rowtype;
  pictures bytea[]; codes jsonb:='[]'; i int;
 begin
  if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
   or coalesce(auth.jwt()->>'is_anonymous','false')='true'
   or not exists(select from public.cl_beta_allowed a join public.cl_profiles u on a.uid=u.uid where a.uid=actor)
   then raise exception '请使用已开通的内测账号登录';end if;
  if p_action is distinct from 'payment.get' then raise exception '只允许查看收款信息';end if;
  select c.owner_uid into target from public.cl_web_cars c
   where c.id=(p->>'carId')::uuid and (c.owner_uid=actor
    or exists(select from public.cl_web_car_access a where a.car_id=c.id and a.user_uid=actor)
    or exists(select from public.cl_web_claims h join public.cl_web_cars hc on hc.id=h.car_id
     where h.user_uid=actor and hc.owner_uid=c.owner_uid));
  if not found then raise exception '无权查看此车次';end if;
  select * into s from public.cl_web_payment_settings where owner_uid=target;
  if s.image_bytes is not null then
   pictures:=array_prepend(s.image_bytes,s.extra_codes);
   for i in 1..cardinality(pictures) loop
    codes:=codes||jsonb_build_array(jsonb_build_object('name',coalesce(s.code_names[i],''),
     'image','data:image/jpeg;base64,'||replace(encode(pictures[i],'base64'),chr(10),'')));
   end loop;
  end if;
  return jsonb_build_object('label',coalesce(s.payment_label,''),'note',coalesce(s.payment_note,''),'codes',codes);
 end $rpc$;
 revoke all on function public.cl_web_e182(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e182(text,jsonb) to authenticated;
 if has_function_privilege('anon','public.cl_web_e182(text,jsonb)','execute')
  or not has_function_privilege('authenticated','public.cl_web_e182(text,jsonb)','execute')
  or has_table_privilege('authenticated','public.cl_web_payment_settings','select,insert,update,delete')
  or has_table_privilege('anon','public.cl_web_payment_settings','select,insert,update,delete')
  then raise exception '收款信息权限异常';end if;
 end;
 raise exception using errcode='ZX182',message='rollback';
 exception when sqlstate 'ZX182' then null;
 end;
 if to_regprocedure('public.cl_web_e182(text,jsonb)') is not null
  or original is distinct from pg_get_functiondef('public.cl_web_e13(text,jsonb)'::regprocedure)
  then raise exception '预演回滚异常';end if;
end $preview$;
