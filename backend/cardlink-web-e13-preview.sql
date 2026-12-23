-- E1.3. Rehearse in a subtransaction, including permission checks.
do $preview$
declare before_fn oid:=to_regprocedure('public.cl_web_e13(text,jsonb)');
begin
 begin
begin
 set local lock_timeout='4s';
 perform 'public.cl_web_e12(text,jsonb)'::regprocedure;
 alter table public.cl_web_payment_settings
  add column if not exists code_names text[] not null default '{}',
  add column if not exists extra_codes bytea[] not null default '{}',
  add column if not exists code_revision uuid;

 -- An old single-image editor cannot safely overwrite labelled codes.
 create or replace function public.cl_web_e13_guard() returns trigger
 language plpgsql set search_path=pg_catalog,public as $guard$
 begin
  if old.code_revision is not null and new.code_revision is not distinct from old.code_revision
   then raise exception '请刷新页面后再编辑收款信息';end if;
  return new;
 end $guard$;
 revoke all on function public.cl_web_e13_guard() from public,anon,authenticated;
 drop trigger if exists cl_e13_guard on public.cl_web_payment_settings;
 create trigger cl_e13_guard before update on public.cl_web_payment_settings
  for each row execute function public.cl_web_e13_guard();

 create or replace function public.cl_web_e13(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $rpc$
 declare
  actor text:=auth.uid()::text; target text; cmd uuid; op text; result jsonb;
  s public.cl_web_payment_settings%rowtype; revision text; next_revision uuid;
  caption text; note text; codes jsonb:='[]'; item jsonb; data text; raw bytea; i int;
  names text[]:='{}'; pictures bytea[]:='{}'; writing boolean;
 begin
  if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
   or coalesce(auth.jwt()->>'is_anonymous','false')='true'
   or not exists(select from public.cl_beta_allowed a join public.cl_profiles u on u.uid=a.uid where a.uid=actor)
   then raise exception '请使用已开通的内测账号登录';end if;
  if coalesce(p_action,'') not in ('payment.get','payment.save','payment.clear') then raise exception '未知收款操作';end if;
  writing:=p_action<>'payment.get';
  if not writing and p->>'billId' is not null then
   select b.owner_uid into target from public.cl_web_bills b where b.id=(p->>'billId')::uuid
    and actor in (b.owner_uid,b.user_uid);
   if not found then raise exception '无权查看收款信息';end if;
  else
   if (p->>'ownerUid') is distinct from actor or p->>'billId' is not null then raise exception '无权操作收款信息';end if;
   target:=actor;
  end if;
  if writing then
   cmd:=(p->>'commandId')::uuid;
   if cmd is null then raise exception '缺少操作编号';end if;
   perform pg_advisory_xact_lock(hashtextextended('cl-web-c24:'||actor||':'||cmd::text,0));
   select x.response,x.action into result,op from public.cl_web_c24_commands x where x.actor_uid=actor and x.command_id=cmd;
   if found then
    if op<>'e13.'||p_action then raise exception '请重新打开收款设置';end if;
    return result;
   end if;
   perform pg_advisory_xact_lock(hashtextextended('cl-web-payment:'||actor,0));
   select * into s from public.cl_web_payment_settings x where x.owner_uid=target for update;
  else
   select * into s from public.cl_web_payment_settings x where x.owner_uid=target;
  end if;
  revision:=coalesce(s.code_revision::text,extract(epoch from s.updated_at)::text,'empty');
  if not writing then
   if s.image_bytes is not null then
    pictures:=array_prepend(s.image_bytes,s.extra_codes);
    for i in 1..cardinality(pictures) loop
     codes:=codes||jsonb_build_array(jsonb_build_object('name',coalesce(s.code_names[i],''),
      'image','data:image/jpeg;base64,'||replace(encode(pictures[i],'base64'),chr(10),'')));
    end loop;
   end if;
   return jsonb_build_object('label',coalesce(s.payment_label,''),'note',coalesce(s.payment_note,''),
    'codes',codes,'revision',case when actor=target then revision end);
  end if;
  if p->>'revision' is distinct from revision then raise exception '收款信息已变动，请重新打开设置';end if;
  if p_action='payment.clear' then
   delete from public.cl_web_payment_settings x where x.owner_uid=actor;
  else
   caption:=btrim(coalesce(p->>'label',''));note:=btrim(coalesce(p->>'note',''));
   if char_length(caption)>120 or char_length(note)>1000 then raise exception '收款信息过长';end if;
   if jsonb_typeof(p->'codes') is distinct from 'array' then raise exception '请检查收款码列表';end if;
   if jsonb_array_length(p->'codes')>4 then raise exception '最多保存 4 张收款码';end if;
   for item in select value from jsonb_array_elements(p->'codes') loop
    if char_length(btrim(coalesce(item->>'name','')))>24 then raise exception '收款码名称最多 24 字';end if;
    data:=coalesce(item->>'image','');
    if char_length(data)>450000 or data !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
     then raise exception '收款码图片无效或过大';end if;
    raw:=decode(substring(data from 24),'base64');
    if octet_length(raw) not between 4 and 337500 or substring(raw from 1 for 3)<>decode('ffd8ff','hex')
     or substring(raw from octet_length(raw)-1 for 2)<>decode('ffd9','hex')
     then raise exception '收款码图片无效或过大';end if;
    pictures:=array_append(pictures,raw);
    names:=array_append(names,btrim(coalesce(item->>'name','')));
   end loop;
   next_revision:=gen_random_uuid();
   update public.cl_web_payment_settings x set payment_label=caption,payment_note=note,
    image_bytes=pictures[1],extra_codes=pictures[2:4],code_names=names,code_revision=next_revision,updated_at=now()
    where x.owner_uid=actor;
   if not found then
    insert into public.cl_web_payment_settings(owner_uid,payment_label,payment_note,image_bytes,extra_codes,code_names,code_revision)
     values(actor,caption,note,pictures[1],pictures[2:4],names,next_revision);
   end if;
  end if;
  result:=jsonb_build_object('ok',true,'revision',coalesce(next_revision::text,'empty'));
  insert into public.cl_web_c24_commands(actor_uid,command_id,action,response) values(actor,cmd,'e13.'||p_action,result);
  return result;
 end $rpc$;
 revoke all on function public.cl_web_e13(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e13(text,jsonb) to authenticated;
 if has_function_privilege('anon','public.cl_web_e13(text,jsonb)','execute')
  or not has_function_privilege('authenticated','public.cl_web_e13(text,jsonb)','execute')
  or has_function_privilege('authenticated','public.cl_web_e13_guard()','execute')
  or has_table_privilege('authenticated','public.cl_web_payment_settings','select')
  or has_table_privilege('anon','public.cl_web_payment_settings','select')
  then raise exception '收款码权限异常';end if;
 end;
 if not exists(select from pg_trigger where tgrelid='public.cl_web_payment_settings'::regclass and tgname='cl_e13_guard')
  then raise exception '收款码保护未安装';end if;
 raise sqlstate 'P1301';
 exception when sqlstate 'P1301' then null;
 end;
 if to_regprocedure('public.cl_web_e13(text,jsonb)')::oid is distinct from before_fn
  then raise exception '收款码预演未回滚';end if;
end $preview$;
