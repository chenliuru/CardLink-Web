-- E1.8 rollback-only rehearsal. No input or output from user accounts.
do $preview$
declare
 previous_d2 text:=pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure);
begin
 begin

begin
 perform 'public.cl_web_d2(text,jsonb)'::regprocedure;
 if to_regclass('public.cl_web_address_books') is not null or to_regprocedure('public.cl_web_e18(text,jsonb)') is not null then
  raise exception 'E1.8 对象已存在，请核对版本，勿重复执行';
 end if;
 create table public.cl_web_address_books(
  user_uid text primary key references public.cl_profiles(uid),
  revision bigint not null check(revision>0),
  entries jsonb not null check(jsonb_typeof(entries)='array' and jsonb_array_length(entries)<=10)
 );
 alter table public.cl_web_address_books enable row level security;
 revoke all on public.cl_web_address_books from public,anon,authenticated;
 create function public.cl_web_e18(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $rpc$
 declare
  actor text:=auth.uid()::text; items jsonb; rev bigint; zones jsonb;
  idx int; entry jsonb; new_id uuid; target text:=p->>'id';
 begin
  if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous','false')='true'
    or not exists(select from public.cl_beta_allowed a join public.cl_profiles u on u.uid=a.uid where a.uid=actor)
   then raise exception '请使用已开通的内测账号登录'; end if;
  if coalesce(p_action,'') not in ('list','add','edit','default','remove') or jsonb_typeof(p) is distinct from 'object'
   then raise exception '地址操作无效'; end if;
  select b.entries,b.revision into items,rev from public.cl_web_address_books b where b.user_uid=actor;
  if not found then items:='[]';rev:=0;end if;
  zones:=public.cl_web_d2('rules.get','{}'::jsonb)->'regions';
  if jsonb_typeof(zones) is distinct from 'array' then raise exception '配送地区暂不可用';end if;
  if p_action<>'list' then
   if p->>'revision' is distinct from rev::text then raise exception '地址簿已更新，请刷新后重试';end if;
   if p_action<>'add' then
    select (pos-1)::int,v into idx,entry from jsonb_array_elements(items) with ordinality as a(v,pos) where v->>'id'=target;
    if not found then raise exception '地址已变更，请刷新后重试';end if;
   end if;
   if p_action in ('add','edit') then
    if not coalesce(zones ? (p->>'province'),false)
      or coalesce(p->>'address','') not in ('模拟街道一号','模拟街道二号','模拟自提点')
      or coalesce(p->>'label','') not in ('家','学校','公司','自提点','其他')
     then raise exception '仅可选择模拟地址和有效地区';end if;
    if exists(select from jsonb_array_elements(items) v where v->>'province'=p->>'province' and v->>'address'=p->>'address'
     and (p_action='add' or v->>'id'<>target)) then raise exception '该地址已保存';end if;
    if p_action='add' then
     if jsonb_array_length(items)>=10 then raise exception '最多保存 10 个地址';end if;
     new_id:=gen_random_uuid();
    else new_id:=target::uuid;end if;
    entry:=jsonb_build_object('id',new_id,'province',p->>'province','address',p->>'address','label',p->>'label');
   end if;
   if p_action='remove' then items:=items-idx;
   elsif p_action='default' or p->'makeDefault'='true'::jsonb then
    if idx is not null then items:=items-idx;end if;
    items:=jsonb_build_array(entry)||items;
   elsif p_action='add' then items:=items||jsonb_build_array(entry);
   else items:=jsonb_set(items,array[idx::text],entry,false);end if;
   if rev=0 then
    insert into public.cl_web_address_books(user_uid,revision,entries) values(actor,1,items) on conflict(user_uid) do nothing;
   else
    update public.cl_web_address_books b set entries=items,revision=rev+1 where b.user_uid=actor and b.revision=rev;
   end if;
   if not found then raise exception '地址簿已更新，请刷新后重试';end if;
   rev:=rev+1;
  end if;
  return jsonb_build_object('entries',items,'revision',rev,'regions',zones);
 end $rpc$;
 revoke all on function public.cl_web_e18(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e18(text,jsonb) to authenticated;
 if has_function_privilege('anon','public.cl_web_e18(text,jsonb)','execute')
  or not has_function_privilege('authenticated','public.cl_web_e18(text,jsonb)','execute')
  or has_table_privilege('authenticated','public.cl_web_address_books','select,insert,update,delete')
  or has_table_privilege('anon','public.cl_web_address_books','select,insert,update,delete')
 then raise exception '地址簿权限异常';end if;
  end;
  raise exception using errcode='ZX018',message='rollback';
 exception when sqlstate 'ZX018' then null;
 end;
 if to_regclass('public.cl_web_address_books') is not null
   or to_regprocedure('public.cl_web_e18(text,jsonb)') is not null
   or previous_d2 is distinct from pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure)
  then raise exception '地址簿预演回滚异常';end if;
end $preview$;
