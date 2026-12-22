-- D3.2 rollback rehearsal, including existing pending and approved requests.
do $preview$
declare
 registrations bigint:=(select count(*) from public.cl_web_extensions);
 scheduled bigint:=(select count(*) from public.cl_web_notifications where deliver_at is not null and not suspended);
begin
 begin

declare
 ship text:=pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure);
 feed text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 old_row text:=$row$(to_jsonb(x)||jsonb_build_object('pending',exists(select from public.cl_web_extensions e where e.arrival_id=x.id and e.state='PENDING'),
     'original_due_at',(select e.prior_due from public.cl_web_extensions e where e.arrival_id=x.id and e.state='APPROVED' order by e.requested_until limit 1)))$row$;
 old_check text:=' perform public.cl_web_d3_remind(actor);';
begin
 set local lock_timeout='4s';
 if position('cl_web_d3(actor,p_action,p)' in ship)=0 or position('n.deliver_at' in feed)=0
  or not exists(select from pg_trigger where tgname='cl_d31_stock' and tgrelid='public.cl_web_arrivals'::regclass)
  then raise exception '需要 D3.1，请核对接口';end if;
 if cardinality(string_to_array(ship,old_row))=3 and cardinality(string_to_array(feed,old_check))=2 then
  execute replace(ship,old_row,'to_jsonb(x)');
  execute replace(feed,old_check,'');
 elsif position(old_row in ship)>0 or position(old_check in feed)>0 or not exists(
   select from pg_constraint where conrelid='public.cl_web_extensions'::regclass and conname='cl_d32_retired')
  then raise exception '囤货或消息接口版本不匹配';end if;

 -- Cached D3 clients must never create or approve a request after retirement.
 create or replace function public.cl_web_d3(actor text,op text,p jsonb) returns jsonb
 language plpgsql set search_path=pg_catalog,public as $disabled$
 begin
  if op='extension.count' then return '{"count":0}'::jsonb;end if;
  if op='extension.list' then return '[]'::jsonb;end if;
  raise exception '囤货延期申请已取消，请刷新页面';
 end $disabled$;
 revoke all on function public.cl_web_d3(text,text,jsonb) from public,anon,authenticated;
 lock table public.cl_web_extensions in access exclusive mode;
 update public.cl_web_extensions set state='VOID',decision_note='囤货延期申请功能已取消',handled_at=clock_timestamp()
  where state='PENDING';
 if not exists(select from pg_constraint where conrelid='public.cl_web_extensions'::regclass and conname='cl_d32_retired') then
  alter table public.cl_web_extensions add constraint cl_d32_retired check(state<>'PENDING');
 end if;
 update public.cl_web_notifications set suspended=true
  where kind in ('STORAGE_REQUEST','STORAGE_APPROVED','STORAGE_REJECTED') and not suspended;

 -- Only the approved floor still matters when a latest-arrival car recalculates.
 create or replace function public.cl_web_d3_guard() returns trigger
 language plpgsql security definer set search_path=pg_catalog,public as $floor$
 begin
  if tg_op='DELETE' then return old;end if;
  if tg_table_name='cl_web_arrivals' then
   new.storage_due_at:=greatest(new.storage_due_at,(select max(requested_until) from public.cl_web_extensions
    where arrival_id=old.id and state='APPROVED'));
  end if;
  return new;
 end $floor$;
 drop trigger if exists cl_d3_reservation on public.cl_web_d2_items;
 drop trigger if exists cl_d3_claim on public.cl_web_claims;

  if exists(select from public.cl_web_extensions where state='PENDING')
    or registrations<>(select count(*) from public.cl_web_extensions)
    or scheduled<>(select count(*) from public.cl_web_notifications where deliver_at is not null and not suspended)
    then raise exception '历史记录或提醒检查失败';end if;
  raise sqlstate 'P3201';
 end;
 exception when sqlstate 'P3201' then null;
 end;
 if exists(select from pg_constraint where conrelid='public.cl_web_extensions'::regclass and conname='cl_d32_retired')
   then raise exception '预演回滚异常，或 D3.2 已执行';end if;
end $preview$;
