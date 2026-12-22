-- Rehearse the exact migration in a subtransaction. No persistent data or DDL.
do $preview$
declare baseline text:=pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure);
begin
 begin

declare
 f text:=pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure);
 l text:=$l$if p_action='list' then$l$;
 d text:=$d$return (to_jsonb(car)-'owner_uid'-'request_id'-'invite')||jsonb_build_object($d$;
 m text:=$m$'user_name',pr.nickname,'member_ids',cl.member_ids$m$;
 a text:=$a$if cancel_set_no is null then raise exception 'ORDER_NOT_FOUND'; end if;$a$;
begin
 set local lock_timeout='4s';
 if not exists(select from pg_constraint where conrelid='public.cl_web_extensions'::regclass and conname='cl_d32_retired')
 then raise exception '需要 D3.2';end if;

 -- Schedule the inbox message in the original transaction. The D3.1 inbox
 -- filters both reads and mark-all by deliver_at. No recurring cloud timer.
 create unique index if not exists cl_e1_claim_notice on public.cl_web_notifications((payload->>'claim_id'))
  where kind='CUTOFF_CANCELLED';
 create or replace function public.cl_web_e1_schedule(cid uuid, only_claim uuid)
 returns void language sql set search_path=pg_catalog,public as $plan$
  insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at,deliver_at)
   select h.user_uid,'CUTOFF_CANCELLED',jsonb_build_object('car_id',c.id,'claim_id',h.id,
     'label',c.title||' · 第'||h.set_no||'套'),c.cutoff,c.cutoff
   from public.cl_web_claims h join public.cl_web_cars c on h.car_id=c.id
   join public.cl_web_sets s on s.car_id=h.car_id and s.set_no=h.set_no
   where (cid is null or c.id=cid) and (only_claim is null or h.id=only_claim)
    and h.status='ACTIVE' and s.state='open' and s.locked_at is null
   on conflict ((payload->>'claim_id')) where kind='CUTOFF_CANCELLED' do update
    set created_at=excluded.created_at,deliver_at=excluded.deliver_at,payload=excluded.payload,suspended=false
    where cl_web_notifications.deliver_at is distinct from excluded.deliver_at or cl_web_notifications.suspended
 $plan$;
 revoke all on function public.cl_web_e1_schedule(uuid,uuid) from public,anon,authenticated;
 create or replace function public.cl_web_e1_alert() returns trigger
 language plpgsql set search_path=pg_catalog,public as $alert$
 begin
  if tg_table_name='cl_web_claims' then
   if new.status='ACTIVE' then perform public.cl_web_e1_schedule(new.car_id,new.id);
   elsif new.cancel_reason is distinct from 'CUTOFF' or new.status<>'CANCELLED' then
    update public.cl_web_notifications set suspended=true
     where kind='CUTOFF_CANCELLED' and payload->>'claim_id'=new.id::text and not suspended;
   end if;
  elsif tg_table_name='cl_web_sets' then
   update public.cl_web_notifications n set suspended=true from public.cl_web_claims h
    where h.car_id=new.car_id and h.set_no=new.set_no and h.status='ACTIVE'
     and n.kind='CUTOFF_CANCELLED' and n.payload->>'claim_id'=h.id::text and not n.suspended;
  else perform public.cl_web_e1_schedule(new.id,null);
  end if;
  return new;
 end $alert$;
 revoke all on function public.cl_web_e1_alert() from public,anon,authenticated;
 create or replace trigger cl_e1_claim after insert or update of status,set_no on public.cl_web_claims
  for each row execute function public.cl_web_e1_alert();
 create or replace trigger cl_e1_set after update of state on public.cl_web_sets
  for each row when (old.state='open' and new.state<>'open') execute function public.cl_web_e1_alert();
 create or replace trigger cl_e1_deadline after update of cutoff on public.cl_web_cars
  for each row when (old.cutoff<>new.cutoff) execute function public.cl_web_e1_alert();
 perform public.cl_web_e1_schedule(null,null);

 -- The existing claim/lock routines already enforce the deadline. Materialize overdue
 -- open sets on the first relevant read without keeping the database awake.
 create or replace function public.cl_web_e1_close(person text, target uuid) returns void
 language plpgsql set search_path=pg_catalog,public as $close$
 declare car record; changed boolean; missed record;
 begin
  for car in select c.id,c.owner_uid,c.title,c.cutoff from public.cl_web_cars c
   where c.cutoff<=now() and (target is null or c.id=target)
   and (target is not null or c.owner_uid=person or exists(
    select from public.cl_web_claims h where h.car_id=c.id and h.user_uid=person))
   and exists(select from public.cl_web_sets s where s.car_id=c.id and (s.state='open' or s.accept_vacancies))
   order by c.id for update of c
  loop
   update public.cl_web_sets set accept_vacancies=false where car_id=car.id and accept_vacancies;
   changed:=found;
   for missed in update public.cl_web_claims h set status='CANCELLED',cancelled_at=car.cutoff,cancel_reason='CUTOFF'
    where h.car_id=car.id and h.status='ACTIVE' and exists(select from public.cl_web_sets s
     where s.car_id=car.id and s.set_no=h.set_no and s.state='open' and s.locked_at is null)
    returning h.id,h.user_uid,h.set_no
   loop
    insert into public.cl_web_claim_events(car_id,claim_id,event_type,actor_uid,payload,created_at)
     values(car.id,missed.id,'CUTOFF_CANCELLED',car.owner_uid,jsonb_build_object('set_no',missed.set_no),car.cutoff);
   end loop;
   update public.cl_web_sets set state='cancelled' where car_id=car.id and state='open' and locked_at is null;
   if found or changed then
    update public.cl_web_cars set revision=revision+1 where id=car.id;
   end if;
  end loop;
 end $close$;
 revoke all on function public.cl_web_e1_close(text,uuid) from public,anon,authenticated;

 -- Insert after the existing authorization gates. Fail closed if the baseline changed.
 if position('cl_web_e1_close(actor,null)' in f)=0 then
  if cardinality(string_to_array(f,l))<>2 or cardinality(string_to_array(f,d))<>2
   or cardinality(string_to_array(f,m))<>2 or cardinality(string_to_array(f,a))<>2
   then raise exception '车次接口不匹配，请核对 B2';end if;
  f:=replace(f,l,l||' perform public.cl_web_e1_close(actor,null);');
  f:=replace(f,d,$before$if car.cutoff<=now() then
     perform public.cl_web_e1_close(actor,car.id);
     select c.* into car from public.cl_web_cars c where c.id=(p->>'id')::uuid;
    end if;
    $before$||d||$after$'server_now',now(),'is_participant',exists(select from public.cl_web_claims h where h.car_id=car.id and h.user_uid=actor),$after$);
  f:=replace(f,m,m||$mine$,'is_mine',cl.user_uid=actor,
    'cutoff_cancelled',cl.status='CANCELLED' and cl.cancel_reason='CUTOFF'$mine$);
  f:=replace(f,a,a||$guard$
    if reason='CUTOFF' then raise exception '请填写具体取消原因';end if;
    if p ? 'revision' and (p->>'revision')::bigint is distinct from car.revision then
     raise exception '排表已变化，请刷新后重新确认';end if;
    if chosen_state='open' and car.cutoff<=clock_timestamp() then raise exception '已截车，请刷新排表';end if;
    if p->>'view'='member' and not (actor=victim_user and car.return_rule='before_formed' and chosen_state='open')
     then raise exception '当前认领不可自行取消';end if;
    $guard$);
  execute f;
 end if;

 create or replace function public.cl_web_e1(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $rpc$
 declare actor text:=auth.uid()::text; mode text:=p->>'view'; cid uuid;
 begin
  if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
   or coalesce(auth.jwt()->>'is_anonymous','false')='true'
   or not exists(select from public.cl_beta_allowed x join public.cl_profiles u on u.uid=x.uid where x.uid=actor)
   then raise exception '请使用已开通的内测账号登录';end if;
  if p_action='board.check' then
   cid:=(p->>'id')::uuid;
   if not exists(select from public.cl_web_cars c where c.id=cid and (c.owner_uid=actor
    or exists(select from public.cl_web_car_access x where x.car_id=cid and x.user_uid=actor)
    or exists(select from public.cl_web_claims h join public.cl_web_cars hc on hc.id=h.car_id
     where h.user_uid=actor and hc.owner_uid=c.owner_uid))) then raise exception '无权查看此车次';end if;
   perform public.cl_web_e1_close(actor,cid);
   return (select jsonb_build_object('revision',c.revision,'closed',c.cutoff<=now()) from public.cl_web_cars c where c.id=cid);
  end if;
  if p_action is distinct from 'orders.list' or coalesce(mode,'') not in ('owner','member') then raise exception '请选择订单身份';end if;
  perform public.cl_web_e1_close(actor,null);
  -- Group by account, but expose only a representative claim id, never a login id.
  return (with mine as (
   select h.*,c.title,c.artist,c.owner_uid,c.revision,c.return_rule,c.members,c.cutoff,s.state,s.locked_at,
    case when mode='owner' then h.user_uid else c.owner_uid end as peer
   from public.cl_web_claims h join public.cl_web_cars c on c.id=h.car_id
   join public.cl_web_sets s on s.car_id=h.car_id and s.set_no=h.set_no
   where (mode='owner' and c.owner_uid=actor) or (mode='member' and h.user_uid=actor)
  ), orders as (
   select h.id,h.car_id,h.title,h.artist,h.revision,h.set_no,h.state,h.locked_at,h.status,h.created_at,
    h.cancelled_at,h.cancel_reason,pr.nickname as person,
    first_value(h.id) over(partition by h.peer order by h.created_at,h.id) as person_ref,
    h.status='ACTIVE' and (mode='owner' or (h.state='open' and h.return_rule='before_formed' and h.cutoff>now()))
     and not exists(select from public.cl_web_d2_items i where i.claim_id=h.id and i.reserved_id is not null) as can_cancel,
    (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'name',v.name,'cents',coalesce(bl.amount_cents,(price.item->>'price_cents')::bigint),
      'bill_id',b.id,'bill_status',b.status,'resolution',b.private_resolution,
      'arrival_id',ar.id,'arrived_at',ar.arrived_at,'due_at',ar.storage_due_at,
      'parcel_id',sh.id,'shipped_at',sh.shipped_at,'received_at',sh.received_at,
      'stage',case when h.status<>'ACTIVE' then 'HISTORY' when sh.received_at is not null then 'DONE'
       when ar.status='SHIPPED' then 'SENT' when sh.state='PACKED' then 'PACKED'
       when sh.id is not null then 'REQUESTED' when ar.id is not null then 'STOCK'
       when h.locked_at is not null then 'WAITING' when h.state='open' then 'OPEN' else 'FORMED' end
     )) order by v.ord)
     from jsonb_array_elements_text(h.member_ids) with ordinality v(name,ord)
     left join jsonb_array_elements(h.members) price(item) on price.item->>'name'=v.name
     left join public.cl_web_bill_lines bl on bl.claim_id=h.id and bl.member_name=v.name
     left join public.cl_web_bills b on b.id=bl.bill_id and b.user_uid=h.user_uid and b.owner_uid=h.owner_uid
     left join public.cl_web_arrivals ar on ar.claim_id=h.id and ar.member_name=v.name and ar.user_uid=h.user_uid
     left join public.cl_web_d2_items i on i.reserved_id=ar.id
     left join public.cl_web_d2_parcels sh on sh.id=i.parcel_id and sh.user_uid=h.user_uid and sh.owner_uid=h.owner_uid
    ) as cards
   from mine h join public.cl_profiles pr on pr.uid=h.peer
  ) select coalesce(jsonb_agg(to_jsonb(o) order by o.created_at desc,o.id),'[]'::jsonb) from orders o);
 end $rpc$;
 revoke all on function public.cl_web_e1(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e1(text,jsonb) to authenticated;

  if position('is_mine' in pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure))=0
   or not has_function_privilege('authenticated','public.cl_web_e1(text,jsonb)','execute')
   or has_function_privilege('anon','public.cl_web_e1(text,jsonb)','execute')
   or has_function_privilege('authenticated','public.cl_web_e1_close(text,uuid)','execute')
   then raise exception 'E1 接口或权限异常'; end if;
  raise sqlstate 'P3401';
 end;
 exception when sqlstate 'P3401' then null;
 end;
 if baseline<>pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure)
  then raise exception '预演未回滚';end if;
end $preview$;
