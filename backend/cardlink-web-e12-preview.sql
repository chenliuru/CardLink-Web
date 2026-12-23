-- E1.2. Check installation and permissions, then roll back.
do $preview$
declare before_fn oid:=to_regprocedure('public.cl_web_e12(text,jsonb)');
begin
 begin
begin
 set local lock_timeout='4s';
 perform 'public.cl_web_e11(text,jsonb)'::regprocedure;
 create index if not exists cl_e12_bill_reminder on public.cl_web_bill_events(bill_id,created_at desc)
  where event_type='PAYMENT_REMINDER';
 create index if not exists cl_e12_unread on public.cl_web_notifications using gin ((payload->'bill_ids'))
  where kind='PAYMENT_REMINDER' and not suspended and read_at is null;

 -- Preserve unrelated bills in a grouped reminder. Never reactivate a read notice.
 create or replace function public.cl_web_e12_remove(ids text[]) returns void
 language sql set search_path=pg_catalog,public as $prune$
  update public.cl_web_notifications n
   set payload=jsonb_set(n.payload,'{bill_ids}',(n.payload->'bill_ids')-ids),
       suspended=jsonb_array_length((n.payload->'bill_ids')-ids)=0
   where n.kind='PAYMENT_REMINDER' and n.read_at is null and not n.suspended
    and (n.payload->'bill_ids') ?| ids
 $prune$;
 revoke all on function public.cl_web_e12_remove(text[]) from public,anon,authenticated;

 create or replace function public.cl_web_e12_changed() returns trigger
 language plpgsql security definer set search_path=pg_catalog,public as $change$
 begin
  perform public.cl_web_e12_remove(array[old.id::text]);
  return null;
 end $change$;
 revoke all on function public.cl_web_e12_changed() from public,anon,authenticated;
 drop trigger if exists cl_e12_changed on public.cl_web_bills;
 create trigger cl_e12_changed after update of status,active_cents,private_resolution,user_uid,due_at on public.cl_web_bills
  for each row when (old.status in ('UNPAID','REJECTED') and
   (new.status is distinct from old.status or new.active_cents is distinct from old.active_cents or
    new.private_resolution is distinct from old.private_resolution or new.user_uid is distinct from old.user_uid
    or new.due_at is distinct from old.due_at))
  execute function public.cl_web_e12_changed();

 create or replace function public.cl_web_e12(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $rpc$
 declare
  actor text:=auth.uid()::text; cmd uuid; cached jsonb; op text; ids uuid[]; eligible uuid[];
  stamp timestamptz; midnight timestamptz; result jsonb; people int; total bigint;
 begin
  if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
   or coalesce(auth.jwt()->>'is_anonymous','false')='true'
   or not exists(select from public.cl_beta_allowed a join public.cl_profiles u on u.uid=a.uid where a.uid=actor)
   then raise exception '请使用已开通的内测账号登录';end if;
  if coalesce(p_action,'') not in ('follow.list','follow.send') then raise exception '未知催款操作';end if;
  if p_action='follow.send' then
   cmd:=(p->>'commandId')::uuid;
   if cmd is null or jsonb_typeof(p->'items') is distinct from 'array' then raise exception '请选择待付款账单';end if;
   perform pg_advisory_xact_lock(hashtextextended('cl-web-c24:'||actor||':'||cmd::text,0));
   select x.response,x.action into cached,op from public.cl_web_c24_commands x where x.actor_uid=actor and x.command_id=cmd;
   if found then
    if op<>'follow.send' or cached->'items' is distinct from p->'items' then raise exception '请重新预览催款';end if;
    return cached->'result';
   end if;
   select array_agg((v->>'id')::uuid order by v->>'id') into ids from jsonb_array_elements(p->'items') t(v);
   if coalesce(cardinality(ids),0)=0 then raise exception '请选择待付款账单';end if;
   -- Serialize with payment, cancellation and competing reminders. Recheck after locking.
   perform from public.cl_web_bills b where b.id=any(ids) and b.owner_uid=actor order by b.id for update;
   if (select count(*) from public.cl_web_bills b where b.id=any(ids) and b.owner_uid=actor)<>cardinality(ids)
    then raise exception '账单重复或无权催款，请刷新';end if;
  end if;
  stamp:=clock_timestamp();
  midnight:=date_trunc('day',stamp at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai';
  if p_action='follow.list' then
   return (with cars as (
    select c.id,c.created_at,c.title||case when count(*) over(partition by c.title)>1 then
     '（'||row_number() over(partition by c.title order by c.created_at,c.id desc)||'）' else '' end as car
    from public.cl_web_cars c where c.owner_uid=actor
   ), unpaid as (
    select b.*,c.car,c.created_at as published,pr.nickname,
     first_value(b.id) over(partition by b.user_uid order by b.created_at,b.id) as ref,
     (select max(e.created_at) from public.cl_web_bill_events e where e.bill_id=b.id and e.event_type='PAYMENT_REMINDER') as last_sent
    from public.cl_web_bills b join cars c on c.id=b.car_id join public.cl_profiles pr on pr.uid=b.user_uid
    where b.owner_uid=actor and b.status in ('UNPAID','REJECTED') and b.active_cents>0 and b.private_resolution<>'PENDING'
   ), items as (
    select id,car_id,car,published,kind,title,active_cents,due_at,status,updated_at,last_sent,ref,
     nickname||case when min(ref::text) over(partition by nickname)<>max(ref::text) over(partition by nickname)
      then '（'||dense_rank() over(partition by nickname order by ref)||'）' else '' end as name,
     last_sent is not null and last_sent>=midnight as reminded,due_at<stamp as overdue
    from unpaid
   ) select coalesce(jsonb_agg(to_jsonb(i) order by i.due_at,i.id),'[]') from items i);
  end if;

  select array_agg(b.id order by b.id),count(distinct b.user_uid),coalesce(sum(b.active_cents),0)
   into eligible,people,total from jsonb_array_elements(p->'items') t(v)
   join public.cl_web_bills b on b.id=(v->>'id')::uuid and b.owner_uid=actor
   join public.cl_web_cars c on c.id=b.car_id and c.owner_uid=actor
   where b.status in ('UNPAID','REJECTED') and b.private_resolution<>'PENDING' and b.active_cents>0
    and b.active_cents=(v->>'active_cents')::bigint and b.due_at=(v->>'due_at')::timestamptz
    and b.status=v->>'status' and b.updated_at=(v->>'updated_at')::timestamptz
    and not exists(select from public.cl_web_bill_events e where e.bill_id=b.id
      and e.event_type='PAYMENT_REMINDER' and e.created_at>=midnight);
  if people>0 then
   perform public.cl_web_e12_remove(eligible::text[]);
   insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at)
    select b.user_uid,'PAYMENT_REMINDER',jsonb_build_object('bill_ids',jsonb_agg(b.id order by b.due_at,b.id),
     'label',pr.nickname),stamp
    from public.cl_web_bills b join public.cl_profiles pr on pr.uid=b.owner_uid
    where b.id=any(eligible) group by b.user_uid,pr.nickname;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data,created_at)
    select b.id,actor,'PAYMENT_REMINDER',jsonb_build_object('amount_cents',b.active_cents),stamp
    from public.cl_web_bills b where b.id=any(eligible);
  end if;
  result:=jsonb_build_object('people',people,'count',coalesce(cardinality(eligible),0),'total',total,
   'skipped',cardinality(ids)-coalesce(cardinality(eligible),0));
  insert into public.cl_web_c24_commands(actor_uid,command_id,action,response)
   values(actor,cmd,p_action,jsonb_build_object('items',p->'items','result',result));
  return result;
 end $rpc$;
 revoke all on function public.cl_web_e12(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e12(text,jsonb) to authenticated;
 if has_function_privilege('anon','public.cl_web_e12(text,jsonb)','execute')
  or not has_function_privilege('authenticated','public.cl_web_e12(text,jsonb)','execute')
  or has_function_privilege('authenticated','public.cl_web_e12_remove(text[])','execute')
  or has_function_privilege('authenticated','public.cl_web_e12_changed()','execute')
  then raise exception '催款接口权限异常';end if;
 end;
 if not exists(select from pg_trigger where tgrelid='public.cl_web_bills'::regclass and tgname='cl_e12_changed')
  then raise exception '催款触发器未安装';end if;
 raise sqlstate 'P1201';
 exception when sqlstate 'P1201' then null;
 end;
 if to_regprocedure('public.cl_web_e12(text,jsonb)')::oid is distinct from before_fn
  then raise exception '催款预演未回滚';end if;
end $preview$;
