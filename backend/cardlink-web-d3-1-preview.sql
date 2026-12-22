-- D3.1 rollback rehearsal
do $preview$
begin
 begin

declare
 feed text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 gate text:='where n.recipient_uid=actor';
 visible text:=$filter$where n.recipient_uid=actor and not n.suspended
  and (n.deliver_at is null or n.deliver_at<=now())
  and (n.expires_at is null or n.expires_at>now())$filter$;
 row_id uuid;
begin
 if cardinality(string_to_array(feed,visible))=4 then return;end if;
 if cardinality(string_to_array(feed,gate))<>4 or position('public.cl_web_d3_remind(actor)' in feed)=0
  or position('STORAGE_REQUEST' in feed)=0 then raise exception '需要 D3 消息接口';end if;
 set local lock_timeout='4s';
 alter table public.cl_web_notifications add column deliver_at timestamptz,
   add column expires_at timestamptz, add column suspended boolean not null default false;
 create index cl_d31_subject on public.cl_web_notifications((payload->>'arrival_id')) where kind in ('STOCK_SOON','STOCK_EXPIRED');
 create index cl_d31_bill on public.cl_web_notifications((payload->>'bill_id')) where kind='BILL_OVERDUE';

 -- Only an expired application needs housekeeping. Alerts are already stored.
 create or replace function public.cl_web_d3_remind(person text) returns void
 language plpgsql set search_path=pg_catalog,public as $expire$
 begin
  with expired as (
   update public.cl_web_extensions set state='VOID',handled_at=now(),decision_note='申请的新期限已过，请重新申请'
    where state='PENDING' and requested_until<=now() and (person is null or user_uid=person or owner_uid=person)
    returning id
  ) update public.cl_web_notifications set read_at=now() where kind='STORAGE_REQUEST' and read_at is null
    and payload->>'extension_id' in (select id::text from expired);
 end $expire$;
 if exists(select from pg_roles where rolname='service_role') then
  revoke execute on function public.cl_web_d3_job() from service_role;
 end if;

 create or replace function public.cl_web_d31_schedule(subject uuid,bill boolean) returns void
 language plpgsql set search_path=pg_catalog,public as $schedule$
 declare person text; deadline timestamptz; caption text; key text; body jsonb;
 begin
  if subject is null then return;end if;
  if bill then
   update public.cl_web_notifications set suspended=true
    where kind='BILL_OVERDUE' and payload->>'bill_id'=subject::text and not suspended;
   select user_uid,due_at,title||' · '||left(id::text,8) into person,deadline,caption
    from public.cl_web_bills where id=subject and status in ('UNPAID','REJECTED') and active_cents>0;
  else
   update public.cl_web_notifications set suspended=true
    where kind in ('STOCK_SOON','STOCK_EXPIRED') and payload->>'arrival_id'=subject::text and not suspended;
   select a.user_uid,x.storage_due_at,x.car_title||' · 第'||x.set_no||'套 · '||x.member_name into person,deadline,caption
    from public.cl_web_arrivals a cross join lateral public.cl_web_d2_stock(a.user_uid,a.owner_uid) x
    where a.id=subject and x.id=a.id;
  end if;
  if person is null then return;end if;
  key:=subject::text||'/'||extract(epoch from deadline)::numeric(25,6)::text;
  body:=jsonb_build_object(case when bill then 'bill_id' else 'arrival_id' end,subject,
    'deadline',deadline,'label',caption,'notice_key',key);
  -- Reopening an unpaid bill or releasing a reservation must not undo a previous read.
  insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at,deliver_at,expires_at)
  select person,q.kind,body,greatest(now(),q.start_at),q.start_at,q.stop_at
  from (values ('STOCK_SOON',deadline-interval '72 hours',deadline),
    ('STOCK_EXPIRED',deadline,null),('BILL_OVERDUE',deadline,null)) q(kind,start_at,stop_at)
  where (q.kind='BILL_OVERDUE')=bill and (q.stop_at is null or q.stop_at>now())
  on conflict (recipient_uid,kind,(payload->>'notice_key')) where kind in ('STOCK_SOON','STOCK_EXPIRED','BILL_OVERDUE')
  do update set suspended=false,deliver_at=excluded.deliver_at,expires_at=excluded.expires_at,payload=excluded.payload;
 end $schedule$;
 revoke all on function public.cl_web_d31_schedule(uuid,boolean) from public,anon,authenticated;

 create or replace function public.cl_web_d31_change() returns trigger
 language plpgsql security definer set search_path=pg_catalog,public as $change$
 declare aid uuid;
 begin
  if tg_table_name='cl_web_d2_items' then
   if tg_op<>'INSERT' then perform public.cl_web_d31_schedule(old.reserved_id,false);end if;
   if tg_op<>'DELETE' then perform public.cl_web_d31_schedule(new.reserved_id,false);end if;
  elsif tg_table_name='cl_web_claims' then
   for aid in select id from public.cl_web_arrivals where claim_id=old.id order by id loop
    perform public.cl_web_d31_schedule(aid,false);
   end loop;
  else
   perform public.cl_web_d31_schedule(case when tg_op='DELETE' then old.id else new.id end,tg_table_name='cl_web_bills');
  end if;
  return null;
 end $change$;
 revoke all on function public.cl_web_d31_change() from public,anon,authenticated;
 create trigger cl_d31_stock after insert or delete or update of storage_due_at,status on public.cl_web_arrivals
  for each row execute function public.cl_web_d31_change();
 create trigger cl_d31_bill after insert or delete or update of due_at,status,active_cents on public.cl_web_bills
  for each row execute function public.cl_web_d31_change();
 create trigger cl_d31_item after insert or delete or update of reserved_id on public.cl_web_d2_items
  for each row execute function public.cl_web_d31_change();
 create trigger cl_d31_claim after update of status,member_ids on public.cl_web_claims
  for each row execute function public.cl_web_d31_change();
 execute replace(feed,gate,visible);
 -- Include pre-upgrade deadlines. Suppress any previously orphaned reminders.
 update public.cl_web_notifications set suspended=true where kind in ('STOCK_SOON','STOCK_EXPIRED','BILL_OVERDUE');
 for row_id in select id from public.cl_web_arrivals where status='IN_STORAGE' order by id loop
  perform public.cl_web_d31_schedule(row_id,false);
 end loop;
 for row_id in select id from public.cl_web_bills where status in ('UNPAID','REJECTED') and active_cents>0 order by id loop
  perform public.cl_web_d31_schedule(row_id,true);
 end loop;

  raise sqlstate 'P3101';
 end;
 exception when sqlstate 'P3101' then null;
 end;
 if exists(select from pg_trigger where tgname='cl_d31_stock') then raise exception '预演回滚异常';end if;
end $preview$;
