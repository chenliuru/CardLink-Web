-- D1.2 purchase progress flexibility migration.
-- Keeps ordered progression, while allowing a controlled one-node skip and undo of the latest node.
begin;

alter table public.cl_web_fulfillment_events
  add column if not exists active boolean not null default true;

create or replace function public.cl_web_d1(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
#variable_conflict use_variable
declare
  actor text:=auth.uid()::text;
  command_id uuid; cached jsonb; cached_action text; result jsonb;
  car_id uuid; claim_id uuid; member_name text; owner_uid text; user_uid text;
  stage text; note text; arrival_time timestamptz; due timestamptz; days int;
  current_stage text; expected_stage text; stage_rank int;
  target_stage text; target_rank int; latest_event_id uuid;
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
     where e.car_id=car_id and coalesce(e.active,true)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    stage_rank:=coalesce(array_position(stage_order,current_stage),0);
    expected_stage:=case when stage_rank<array_length(stage_order,1) then stage_order[stage_rank+1] else null end;
    return jsonb_build_object(
      'car_id',car_id,
      'is_owner',car.owner_uid=actor,
      'current_stage',current_stage,
      'next_stage',expected_stage,
      'events',coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'stage',e.stage,'note',e.note,'active',coalesce(e.active,true),'created_at',e.created_at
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

  if p_action not in ('progress.add','progress.skip','progress.undo','arrival.mark') then raise exception '此阶段未开放该操作'; end if;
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
     where e.car_id=car_id and coalesce(e.active,true)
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
  elsif p_action='progress.skip' then
    target_stage:=p->>'stage'; note:=btrim(coalesce(p->>'note',''));
    if target_stage not in ('ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED','CLOSED')
       or note='' or char_length(note)>500 then raise exception '跳过节点参数无效'; end if;
    select e.stage into current_stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    stage_rank:=coalesce(array_position(stage_order,current_stage),0);
    target_rank:=array_position(stage_order,target_stage);
    if target_rank<>stage_rank+2 then raise exception '只能跳过当前的下一个节点'; end if;
    arrival_time:=now();
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,target_stage,'跳过“'||stage_order[stage_rank+1]||'”：'||note,arrival_time)
      returning id,created_at into claim_id,arrival_time;
    result:=jsonb_build_object('ok',true,'id',claim_id,'stage',target_stage,'skipped_stage',stage_order[stage_rank+1],'created_at',arrival_time);
  elsif p_action='progress.undo' then
    select e.id,e.stage into latest_event_id,stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    if latest_event_id is null then raise exception '当前没有可撤回的采购节点'; end if;
    if stage='ARRIVED' and exists(select 1 from public.cl_web_arrivals a where a.car_id=car_id) then
      raise exception '全部到货后已有到货记录，不能直接撤回';
    end if;
    update public.cl_web_fulfillment_events
       set active=false,note=case when coalesce(note,'')='' then '已撤回' else note||'（已撤回）' end
     where id=latest_event_id;
    result:=jsonb_build_object('ok',true,'id',latest_event_id,'stage',stage,'undone',true);
  elsif p_action='arrival.mark' then
    claim_id:=(p->>'claimId')::uuid; member_name:=btrim(coalesce(p->>'memberName',''));
    if claim_id is null or member_name='' or char_length(member_name)>80 then raise exception '到货卡片参数无效'; end if;
    select e.stage into current_stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true)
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
  else
    raise exception '此阶段未开放该操作';
  end if;
  insert into public.cl_web_d1_commands(actor_uid,command_id,action,response) values(actor,command_id,p_action,result);
  return result;
end $$;

revoke all on function public.cl_web_d1(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_d1(text,jsonb) to authenticated;
commit;
