-- D3 rollback rehearsal. Executes the reminder scan inside a discarded subtransaction.
do $preview$
declare original regclass:=to_regclass('public.cl_web_extensions');
begin
 begin

declare
 shipping text:=pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure);
 inbox text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 role_key text:=$k$when n.kind in ('SHIP_REQUEST','SHIP_APPEND','SHIP_REMOVE','SHIP_RECEIVED',$k$;
 feed_key text:=$k$elsif p_action='notifications.listRole' then$k$;
 stock_key text:=$k$if p_action='stock.list' then$k$;
 row_key text:='to_jsonb(x) order by x.storage_due_at,x.car_id,x.set_no,x.member_name';
begin
 set local lock_timeout='4s';
 create table if not exists public.cl_web_extensions(
  id uuid primary key default gen_random_uuid(), arrival_id uuid not null, claim_id uuid not null,
  owner_uid text not null, user_uid text not null, owner_name text not null, user_name text not null,
  car_title text not null, set_no int not null, member_name text not null,
  prior_due timestamptz not null, requested_until timestamptz not null, days int not null check(days between 1 and 90),
  reason text not null, decision_note text not null default '', created_at timestamptz not null default now(),
  handled_at timestamptz, state text not null default 'PENDING'
    check(state in ('PENDING','APPROVED','REJECTED','WITHDRAWN','VOID')),
  check(requested_until>prior_due and (state='PENDING')=(handled_at is null))
 );
 alter table public.cl_web_extensions enable row level security;
 revoke all on public.cl_web_extensions from public,anon,authenticated;
 create unique index if not exists cl_d3_pending on public.cl_web_extensions(arrival_id) where state='PENDING';
 create index if not exists cl_d3_dates on public.cl_web_extensions(arrival_id,requested_until) where state='APPROVED';
 create index if not exists cl_d3_owner on public.cl_web_extensions(owner_uid,state,created_at);
 create index if not exists cl_d3_member on public.cl_web_extensions(user_uid,created_at);
 create unique index if not exists cl_d3_once on public.cl_web_notifications(recipient_uid,kind,(payload->>'notice_key'))
   where kind in ('STOCK_SOON','STOCK_EXPIRED','BILL_OVERDUE');

 -- Preserve approved deadlines during latest-arrival recalculation. Close stale applications atomically.
 create or replace function public.cl_web_d3_guard() returns trigger
 language plpgsql security definer set search_path=pg_catalog,public as $fn$
 declare aid uuid; cid uuid; why text;
 begin
  if tg_table_name='cl_web_d2_items' then
   aid:=new.reserved_id; why:='小卡已加入发货单';
  elsif tg_table_name='cl_web_claims' then
   cid:=old.id; why:='认领已取消';
  else
   aid:=old.id;
   if tg_op='DELETE' then why:='到货已撤回';
   else
    new.storage_due_at:=greatest(new.storage_due_at,(select max(requested_until) from public.cl_web_extensions
      where arrival_id=aid and state='APPROVED'));
    if new.storage_due_at=old.storage_due_at and new.status=old.status then return new;end if;
    why:=case when new.status<>'IN_STORAGE' then '小卡已发货' else '囤货期限已变化，请按新期限重新申请' end;
   end if;
  end if;
  with closed as (
   update public.cl_web_extensions set state='VOID',decision_note=why,handled_at=clock_timestamp()
   where state='PENDING' and (arrival_id=aid or claim_id=cid) returning id
  ) update public.cl_web_notifications set read_at=now() where kind='STORAGE_REQUEST' and read_at is null
   and payload->>'extension_id' in (select id::text from closed);
  if tg_op='DELETE' then return old;end if;
  return new;
 end $fn$;
 revoke all on function public.cl_web_d3_guard() from public,anon,authenticated;
 drop trigger if exists cl_d3_arrival on public.cl_web_arrivals;
 create trigger cl_d3_arrival before delete or update of storage_due_at,status on public.cl_web_arrivals
  for each row execute function public.cl_web_d3_guard();
 drop trigger if exists cl_d3_reservation on public.cl_web_d2_items;
 create trigger cl_d3_reservation after insert or update of reserved_id on public.cl_web_d2_items
  for each row when (new.reserved_id is not null) execute function public.cl_web_d3_guard();
 drop trigger if exists cl_d3_claim on public.cl_web_claims;
 create trigger cl_d3_claim after update of status,member_ids on public.cl_web_claims
  for each row when (new.status<>'ACTIVE' or old.member_ids is distinct from new.member_ids)
  execute function public.cl_web_d3_guard();

 create or replace function public.cl_web_d3(actor text,op text,p jsonb) returns jsonb
 language plpgsql set search_path=pg_catalog,public as $fn$
 declare
  role_view text:=p->>'view'; ids uuid[]; who text; n int; item record;
  ext public.cl_web_extensions%rowtype; note text:=btrim(coalesce(p->>'reason',''));
 begin
  if op='extension.count' then
   return jsonb_build_object('count',(select count(*) from public.cl_web_extensions where owner_uid=actor and state='PENDING'));
  elsif op='extension.list' then
   if coalesce(role_view,'') not in ('member','owner') then raise exception '请选择身份';end if;
   return coalesce((select jsonb_agg(to_jsonb(e)-'user_uid'-'owner_uid'-'claim_id'
      order by (state='PENDING') desc,coalesce(handled_at,created_at) desc,id)
    from public.cl_web_extensions e where case when role_view='member' then user_uid else owner_uid end=actor),'[]'::jsonb);
  end if;
  if length(note)>300 then raise exception '原因请控制在 300 字以内';end if;
  if op='extension.request' then
   if coalesce(p->>'days','') !~ '^([1-9]|[1-8][0-9]|90)$' then raise exception '请输入 1 至 90 天的整数';end if;
   n:=(p->>'days')::int;
   if jsonb_typeof(p->'ids') is distinct from 'array' then raise exception '请选择小卡';end if;
   ids:=array(select v::uuid from jsonb_array_elements_text(p->'ids') x(v) order by v::uuid);
   if cardinality(ids)=0 or cardinality(ids)<>(select count(distinct v) from unnest(ids) x(v)) then raise exception '请勿空选或重复选卡';end if;
   select owner_uid into who from public.cl_web_arrivals where id=ids[1] and user_uid=actor;
   if who is null then raise exception '只能申请自己的小卡';end if;
   perform pg_advisory_xact_lock(hashtextextended('cl-d2-stock:'||actor||':'||who,0));
   perform 1 from public.cl_web_arrivals where id=any(ids) and user_uid=actor and owner_uid=who order by id for update;
   if (select count(*) from public.cl_web_d2_stock(actor,who) where id=any(ids))<>cardinality(ids)
    then raise exception '请选择同一车主且仍在囤货的小卡';end if;
   if exists(select 1 from public.cl_web_extensions where arrival_id=any(ids) and state='PENDING')
    then raise exception '所选小卡已有待审批申请，请刷新后重选';end if;
   for item in select x.*,a.claim_id from public.cl_web_d2_stock(actor,who) x join public.cl_web_arrivals a using(id) where x.id=any(ids) loop
    insert into public.cl_web_extensions(arrival_id,claim_id,owner_uid,user_uid,owner_name,user_name,
     car_title,set_no,member_name,prior_due,requested_until,days,reason)
    values(item.id,item.claim_id,who,actor,item.owner_name,(select nickname from public.cl_profiles where uid=actor),
     item.car_title,item.set_no,item.member_name,item.storage_due_at,greatest(item.storage_due_at,now())+n*interval '24 hours',n,note)
    returning * into ext;
    insert into public.cl_web_notifications(recipient_uid,kind,payload) values(who,'STORAGE_REQUEST',
     jsonb_build_object('extension_id',ext.id,'label',ext.user_name||' · '||item.member_name||' · '||n||' 天'));
   end loop;
   return jsonb_build_object('count',cardinality(ids));
  end if;
  if op not in ('extension.approve','extension.reject','extension.withdraw') then raise exception '未知操作';end if;
  select * into ext from public.cl_web_extensions where id=(p->>'id')::uuid
   and case when op='extension.withdraw' then user_uid else owner_uid end=actor;
  if not found then raise exception '无权处理此申请';end if;
  perform pg_advisory_xact_lock(hashtextextended('cl-d2-stock:'||ext.user_uid||':'||ext.owner_uid,0));
  perform 1 from public.cl_web_arrivals where id=ext.arrival_id for update;
  select * into ext from public.cl_web_extensions where id=(p->>'id')::uuid and state='PENDING' for update;
  if not found then raise exception '申请已处理或失效，请刷新';end if;
  if op='extension.reject' and note='' then raise exception '请填写驳回原因';end if;
  if op='extension.approve' and (ext.requested_until<=clock_timestamp() or not exists(
    select 1 from public.cl_web_d2_stock(ext.user_uid,ext.owner_uid) where id=ext.arrival_id and storage_due_at=ext.prior_due))
    then raise exception '申请已过期或囤货有变化，请刷新';end if;
  update public.cl_web_extensions set handled_at=clock_timestamp(),decision_note=note,
   state=case op when 'extension.approve' then 'APPROVED' when 'extension.reject' then 'REJECTED' else 'WITHDRAWN' end
   where id=ext.id returning * into ext;
  update public.cl_web_notifications set read_at=now() where recipient_uid=ext.owner_uid and kind='STORAGE_REQUEST'
   and payload->>'extension_id'=ext.id::text and read_at is null;
  if ext.state='APPROVED' then
   update public.cl_web_arrivals set storage_due_at=ext.requested_until where id=ext.arrival_id;
  end if;
  if ext.state<>'WITHDRAWN' then
   insert into public.cl_web_notifications(recipient_uid,kind,payload) values(ext.user_uid,'STORAGE_'||ext.state,
    jsonb_build_object('extension_id',ext.id,'label',ext.car_title||' · '||ext.member_name));
  end if;
  return jsonb_build_object('state',ext.state);
 end $fn$;
 revoke all on function public.cl_web_d3(text,text,jsonb) from public,anon,authenticated;

 -- Deadline identity is invariant under session time zone changes. Reconcile unread alerts only.
 create or replace function public.cl_web_d3_remind(person text) returns void
 language plpgsql set search_path=pg_catalog,public as $fn$
 begin
  with expired as (
   update public.cl_web_extensions set state='VOID',handled_at=now(),decision_note='申请的新期限已过，请重新申请'
    where state='PENDING' and requested_until<=now() and (person is null or user_uid=person or owner_uid=person)
    returning id
  ) update public.cl_web_notifications set read_at=now() where kind='STORAGE_REQUEST' and read_at is null
    and payload->>'extension_id' in (select id::text from expired);
  with due as materialized (
   select u.user_uid as uid,case when s.storage_due_at<now() then 'STOCK_EXPIRED' else 'STOCK_SOON' end as kind,
    s.id::text||'/'||extract(epoch from s.storage_due_at)::numeric(25,6)::text as k,
    jsonb_build_object('arrival_id',s.id,'deadline',s.storage_due_at,'label',s.car_title||' · 第'||s.set_no||'套 · '||s.member_name) as details
   from (select distinct user_uid from public.cl_web_arrivals where status='IN_STORAGE' and storage_due_at<=now()+interval '72 hours'
    and (person is null or user_uid=person)) u cross join lateral public.cl_web_d2_stock(u.user_uid,null) s
   where s.storage_due_at<=now()+interval '72 hours'
   union all
   select user_uid,'BILL_OVERDUE',id::text||'/'||extract(epoch from due_at)::numeric(25,6)::text,
    jsonb_build_object('bill_id',id,'deadline',due_at,'label',title||' · '||left(id::text,8))
   from public.cl_web_bills where (person is null or user_uid=person)
    and status in ('UNPAID','REJECTED') and active_cents>0 and due_at<now()
  ), retire as (
   update public.cl_web_notifications m set read_at=now()
    where m.kind in ('STOCK_SOON','STOCK_EXPIRED','BILL_OVERDUE') and m.read_at is null
     and (person is null or m.recipient_uid=person)
     and not exists(select from due d where d.uid=m.recipient_uid and d.kind=m.kind and d.k=m.payload->>'notice_key')
  )
  insert into public.cl_web_notifications(recipient_uid,kind,payload)
   select uid,kind,details||jsonb_build_object('notice_key',k) from due order by uid,kind,k
   on conflict do nothing;
 end $fn$;
 revoke all on function public.cl_web_d3_remind(text) from public,anon,authenticated;
 create or replace function public.cl_web_d3_job() returns jsonb
 language plpgsql security definer set search_path=pg_catalog,public as $fn$
 begin
  perform public.cl_web_d3_remind(null);
  return jsonb_build_object('ok',true);
 end $fn$;
 revoke all on function public.cl_web_d3_job() from public,anon,authenticated;
 if exists(select from pg_roles where rolname='service_role') then
  grant execute on function public.cl_web_d3_job() to service_role;
 end if;

 if position('public.cl_web_d3(actor' in shipping)>0 and position('public.cl_web_d3_remind(actor)' in inbox)>0
    and cardinality(string_to_array(inbox,role_key||'''STORAGE_REQUEST'','))=3 then raise sqlstate 'P3002' using message='D3 already applied';end if;
 if cardinality(string_to_array(inbox,role_key))<>3 or cardinality(string_to_array(inbox,feed_key))<>2
   or cardinality(string_to_array(shipping,stock_key))<>2 or cardinality(string_to_array(shipping,row_key))<>3
   or position('cl_beta_allowed' in left(shipping,position(stock_key in shipping)))=0
   or position('STORAGE_REQUEST' in inbox)>0 or position('public.cl_web_d3(' in shipping)>0
   then raise exception '需要 D2.7.1 发货和消息接口，未修改';end if;
 execute replace(replace(inbox,role_key,role_key||'''STORAGE_REQUEST'','),feed_key,
   feed_key||' perform public.cl_web_d3_remind(actor);');
 execute replace(replace(shipping,stock_key,
   $gate$if left(p_action,10)='extension.' then return public.cl_web_d3(actor,p_action,p);end if;
   $gate$||stock_key),row_key,
   $row$(to_jsonb(x)||jsonb_build_object('pending',exists(select from public.cl_web_extensions e where e.arrival_id=x.id and e.state='PENDING'),
     'original_due_at',(select e.prior_due from public.cl_web_extensions e where e.arrival_id=x.id and e.state='APPROVED' order by e.requested_until limit 1)))
     order by x.storage_due_at,x.car_id,x.set_no,x.member_name$row$);

  perform public.cl_web_d3_job();
  raise sqlstate 'P3001';
 end;
 exception when sqlstate 'P3001' then null;
 end;
 if original is distinct from to_regclass('public.cl_web_extensions') then raise exception '预演回滚异常';end if;
end $preview$;
