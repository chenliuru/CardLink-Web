-- D1 corrective migration: enforce per-card idempotency, ordered progress and bulk arrival.
-- Existing data is retained. If a legacy duplicate exists, keep its newest record before
-- creating the business-key index required by ON CONFLICT.
begin;

delete from public.cl_web_arrivals a
using public.cl_web_arrivals b
where a.claim_id=b.claim_id
  and a.member_name=b.member_name
  and (a.created_at,a.id)<(b.created_at,b.id);

create unique index if not exists cl_web_arrivals_claim_member_uidx
  on public.cl_web_arrivals(claim_id,member_name);

do $constraint$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid='public.cl_web_arrivals'::regclass
       and conname='cl_web_arrivals_claim_member_key'
  ) then
    alter table public.cl_web_arrivals
      add constraint cl_web_arrivals_claim_member_key
      unique using index cl_web_arrivals_claim_member_uidx;
  end if;
end $constraint$;

-- Backfill cards for cars that reached ARRIVED before the idempotent RPC fix.
do $backfill$
declare
  car record; claim record; member text; days int; due timestamptz;
begin
  for car in
    select c.id,c.owner_uid,c.storage_days,c.storage_mode,
           (select e.created_at from public.cl_web_fulfillment_events e
             where e.car_id=c.id and e.stage='ARRIVED'
             order by e.created_at desc,e.id desc limit 1) as arrived_at
      from public.cl_web_cars c
     where exists (select 1 from public.cl_web_fulfillment_events e
                    where e.car_id=c.id and e.stage='ARRIVED')
  loop
    days:=greatest(1,least(coalesce(car.storage_days,30),365));
    for claim in select cl.* from public.cl_web_claims cl
      where cl.car_id=car.id and cl.status='ACTIVE' loop
      for member in select jsonb_array_elements_text(claim.member_ids) loop
        due:=car.arrived_at+days*interval '1 day';
        insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at)
          values(car.id,claim.id,car.owner_uid,claim.user_uid,member,car.arrived_at,due)
          on conflict on constraint cl_web_arrivals_claim_member_key do nothing;
      end loop;
    end loop;
    if car.storage_mode='latest' then
      update public.cl_web_arrivals a
         set storage_due_at=(select max(x.arrived_at) from public.cl_web_arrivals x where x.car_id=car.id)+days*interval '1 day'
       where a.car_id=car.id and a.status='IN_STORAGE';
    end if;
  end loop;
end $backfill$;

create or replace function public.cl_web_d1(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
#variable_conflict use_variable
declare
  actor text:=auth.uid()::text;
  command_id uuid; cached jsonb; cached_action text; result jsonb;
  car_id uuid; claim_id uuid; member_name text; owner_uid text; user_uid text;
  stage text; note text; arrival_time timestamptz; due timestamptz; days int;
  current_stage text; expected_stage text; stage_rank int;
  stage_order text[]:=array['ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED','CLOSED'];
  car public.cl_web_cars%rowtype; claim public.cl_web_claims%rowtype;
begin
  if actor is null or actor='' or auth.role() is distinct from 'authenticated'
     or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception '请先登录'; end if;
  if not exists(select 1 from public.cl_beta_allowed where uid=actor) then raise exception '此账号尚未获得内测资格'; end if;
  if not exists(select 1 from public.cl_profiles where uid=actor) then raise exception '请先设置昵称'; end if;

  if p_action='progress.list' then
    car_id:=(p->>'carId')::uuid;
    select c.* into car from public.cl_web_cars c where c.id=car_id;
    if not found then raise exception '车次不存在'; end if;
    if car.owner_uid<>actor and not exists(
      select 1 from public.cl_web_claims x where x.car_id=car_id and x.user_uid=actor
    ) then raise exception '无权查看履约进度'; end if;
    select e.stage into current_stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    stage_rank:=coalesce(array_position(stage_order,current_stage),0);
    expected_stage:=case when stage_rank<array_length(stage_order,1) then stage_order[stage_rank+1] else null end;
    return jsonb_build_object(
      'car_id',car_id,
      'is_owner',car.owner_uid=actor,
      'current_stage',current_stage,
      'next_stage',expected_stage,
      'events',coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'stage',e.stage,'note',e.note,'created_at',e.created_at
      ) order by e.created_at asc,e.id asc) from public.cl_web_fulfillment_events e where e.car_id=car_id),'[]'::jsonb),
      'arrivals',coalesce((select jsonb_agg(jsonb_build_object(
        'id',a.id,'claim_id',a.claim_id,'user_uid',a.user_uid,'user_name',coalesce(pr.nickname,''),
        'set_no',cl.set_no,'member_name',a.member_name,'arrived_at',a.arrived_at,
        'storage_due_at',a.storage_due_at,'status',a.status
      ) order by a.arrived_at desc,a.id desc)
        from public.cl_web_arrivals a
        join public.cl_web_claims cl on cl.id=a.claim_id
        left join public.cl_profiles pr on pr.uid=a.user_uid
       where a.car_id=car_id and (car.owner_uid=actor or a.user_uid=actor)),'[]'::jsonb),
      'claims',coalesce((select jsonb_agg(jsonb_build_object(
        'claim_id',cl.id,'user_uid',cl.user_uid,'user_name',coalesce(pr.nickname,''),
        'set_no',cl.set_no,'member_ids',cl.member_ids
      ) order by cl.set_no,cl.created_at,cl.id)
        from public.cl_web_claims cl
        left join public.cl_profiles pr on pr.uid=cl.user_uid
       where cl.car_id=car_id and cl.status='ACTIVE' and (car.owner_uid=actor or cl.user_uid=actor)),'[]'::jsonb)
    );
  end if;

  if p_action not in ('progress.add','arrival.mark') then raise exception '此阶段未开放该操作'; end if;
  command_id:=(p->>'commandId')::uuid;
  if command_id is null then raise exception '缺少操作编号'; end if;
  perform pg_advisory_xact_lock(hashtextextended('cl-web-d1:'||actor||':'||command_id::text,0));
  select x.response,x.action into cached,cached_action from public.cl_web_d1_commands x
    where x.actor_uid=actor and x.command_id=command_id;
  if cached is not null then
    if cached_action<>p_action then raise exception 'COMMAND_REUSED'; end if;
    return cached;
  end if;

  car_id:=(p->>'carId')::uuid;
  select c.* into car from public.cl_web_cars c where c.id=car_id and c.owner_uid=actor for update;
  if not found then raise exception '仅车主可以修改履约信息'; end if;

  if p_action='progress.add' then
    stage:=p->>'stage'; note:=btrim(coalesce(p->>'note',''));
    if stage not in ('ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED','CLOSED')
       or char_length(note)>500 then raise exception '履约进度参数无效'; end if;
    select e.stage into current_stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    stage_rank:=coalesce(array_position(stage_order,current_stage),0);
    expected_stage:=case when stage_rank<array_length(stage_order,1) then stage_order[stage_rank+1] else null end;
    if expected_stage is null then raise exception '采购进度已完成'; end if;
    if stage<>expected_stage then raise exception '采购进度必须按顺序记录，下一节点为 %',expected_stage; end if;
    arrival_time:=coalesce((p->>'arrivedAt')::timestamptz,now());
    if arrival_time>now()+interval '1 minute' then raise exception '进度时间不能晚于当前时间'; end if;
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,stage,note,arrival_time) returning id,created_at into claim_id,arrival_time;
    if stage='ARRIVED' then
      days:=greatest(1,least(coalesce(car.storage_days,30),365));
      for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
        user_uid:=claim.user_uid;
        for member_name in select jsonb_array_elements_text(claim.member_ids) loop
          due:=arrival_time+days*interval '1 day';
          insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at)
            values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due)
            on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE';
        end loop;
      end loop;
      if car.storage_mode='latest' then
        update public.cl_web_arrivals a set storage_due_at=(select max(x.arrived_at) from public.cl_web_arrivals x where x.car_id=car_id)+days*interval '1 day'
         where a.car_id=car_id and a.status='IN_STORAGE';
      end if;
    end if;
    result:=jsonb_build_object('ok',true,'id',claim_id,'stage',stage,'created_at',arrival_time,'bulk_arrival',stage='ARRIVED');
  else
    claim_id:=(p->>'claimId')::uuid; member_name:=btrim(coalesce(p->>'memberName',''));
    if claim_id is null or member_name='' or char_length(member_name)>80 then raise exception '到货卡片参数无效'; end if;
    select e.stage into current_stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    if coalesce(array_position(stage_order,current_stage),0)<array_position(stage_order,'PARTIAL_ARRIVED') then raise exception '请先记录部分到货，再逐张登记'; end if;
    select cl.* into claim from public.cl_web_claims cl
      where cl.id=claim_id and cl.car_id=car_id and cl.status='ACTIVE' for update;
    if not found or not (claim.member_ids ? member_name) then raise exception '认领成员不存在'; end if;
    user_uid:=claim.user_uid;
    arrival_time:=coalesce((p->>'arrivedAt')::timestamptz,now());
    if arrival_time>now()+interval '1 minute' then raise exception '到货时间不能晚于当前时间'; end if;
    days:=greatest(1,least(coalesce(car.storage_days,30),365));
    due:=arrival_time+days*interval '1 day';
    insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at)
      values(car_id,claim_id,actor,user_uid,member_name,arrival_time,due)
      on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE';
    if car.storage_mode='latest' then
      update public.cl_web_arrivals a set storage_due_at=(select max(x.arrived_at) from public.cl_web_arrivals x where x.car_id=car_id)+days*interval '1 day'
       where a.car_id=car_id and a.status='IN_STORAGE';
    end if;
    select a.id,a.storage_due_at into claim_id,due from public.cl_web_arrivals a where a.claim_id=claim.id and a.member_name=member_name;
    result:=jsonb_build_object('ok',true,'id',claim_id,'claim_id',claim.id,'user_uid',user_uid,'member_name',member_name,'storage_due_at',due);
  end if;
  insert into public.cl_web_d1_commands(actor_uid,command_id,action,response) values(actor,command_id,p_action,result);
  return result;
end $$;
revoke all on function public.cl_web_d1(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_d1(text,jsonb) to authenticated;
commit;
