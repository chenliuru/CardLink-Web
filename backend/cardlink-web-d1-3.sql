-- D1.3 optional partial-arrival selection and reversible partial arrivals.
-- Existing rows are retained. Newly generated arrivals record their source progress event.
begin;

-- Private proof attached to the owner's ORDERED procurement node.
create table if not exists public.cl_web_fulfillment_proofs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references public.cl_web_fulfillment_events(id) on delete cascade,
  car_id uuid not null references public.cl_web_cars(id),
  owner_uid text not null references public.cl_profiles(uid),
  image_bytes bytea not null check(octet_length(image_bytes) between 4 and 337500),
  created_at timestamptz not null default now()
);
create index if not exists cl_web_fulfillment_proofs_car_idx
  on public.cl_web_fulfillment_proofs(car_id,created_at desc);
alter table public.cl_web_fulfillment_proofs enable row level security;
revoke all on table public.cl_web_fulfillment_proofs from public,anon,authenticated;
alter table public.cl_web_arrivals
  add column if not exists source_event_id uuid references public.cl_web_fulfillment_events(id);
create index if not exists cl_web_arrivals_source_event_idx on public.cl_web_arrivals(source_event_id);
create or replace function public.cl_web_d1(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
#variable_conflict use_variable
declare
  actor text:=auth.uid()::text;
  command_id uuid; cached jsonb; cached_action text; result jsonb;
  car_id uuid; claim_id uuid; member_name text; owner_uid text; user_uid text;
  stage text; note text; arrival_time timestamptz; due timestamptz; days int;
  current_stage text; expected_stage text; stage_rank int;
  target_stage text; target_rank int; latest_event_id uuid; event_id uuid;
  next_stages text[]; selected jsonb; selected_item jsonb;
  proof_id uuid; encoded text; img bytea; proof public.cl_web_fulfillment_proofs%rowtype;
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
    if stage_rank=0 then next_stages:=array['ORDERED'];
    elsif current_stage='IN_TRANSIT' then next_stages:=array['PARTIAL_ARRIVED','ARRIVED'];
    elsif current_stage='PARTIAL_ARRIVED' then next_stages:=array['ARRIVED'];
    elsif current_stage='ARRIVED' then next_stages:=array['CLOSED'];
    else next_stages:=array[]::text[]; end if;
    expected_stage:=next_stages[1];
    return jsonb_build_object(
      'car_id',car_id,
      'is_owner',car.owner_uid=actor,
      'current_stage',current_stage,
      'next_stage',expected_stage,
      'next_stages',to_jsonb(next_stages),
      'events',coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'stage',e.stage,'note',e.note,'active',coalesce(e.active,true),'created_at',e.created_at,
        'order_proof',(select jsonb_build_object('id',fp.id,'created_at',fp.created_at) from public.cl_web_fulfillment_proofs fp where fp.event_id=e.id)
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

  if p_action='orderproof.get' then
    proof_id:=(p->>'proofId')::uuid;
    select fp.* into proof
      from public.cl_web_fulfillment_proofs fp
      join public.cl_web_cars c on c.id=fp.car_id
     where fp.id=proof_id and (c.owner_uid=actor or exists(
       select 1 from public.cl_web_claims cl where cl.car_id=fp.car_id and cl.user_uid=actor and cl.status='ACTIVE'
     ));
    if not found then raise exception '无权查看下单截图'; end if;
    return jsonb_build_object('id',proof.id,'created_at',proof.created_at,'image','data:image/jpeg;base64,'||replace(encode(proof.image_bytes,'base64'),chr(10),''));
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
    stage:=p->>'stage'; note:=btrim(coalesce(p->>'note','')); selected:=coalesce(p->'arrivals','[]'::jsonb);
    if stage not in ('ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED','CLOSED')
       or char_length(note)>500 then raise exception '履约进度参数无效'; end if;
    select e.stage into current_stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    stage_rank:=coalesce(array_position(stage_order,current_stage),0);
    if stage_rank=0 and stage<>'ORDERED' then raise exception '采购进度必须从已下单开始'; end if;
    if current_stage='CLOSED' then raise exception '采购进度已完成'; end if;
    if current_stage='ORDERED' and stage<>'IN_TRANSIT' then raise exception '下一节点为运输中'; end if;
    if current_stage='IN_TRANSIT' and stage not in ('PARTIAL_ARRIVED','ARRIVED') then raise exception '下一节点可选择部分到货或全部到货'; end if;
    if current_stage='PARTIAL_ARRIVED' and stage<>'ARRIVED' then raise exception '部分到货后下一节点为全部到货'; end if;
    if current_stage='ARRIVED' and stage<>'CLOSED' then raise exception '全部到货后下一节点为采购完成'; end if;
    if stage='ORDERED' then
      encoded:=p->>'orderProof';
      if encoded is null or encoded !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2} in select value from jsonb_array_elements(selected) loop
        if not exists(select 1 from public.cl_web_claims cl
          where cl.id=(selected_item->>'claimId')::uuid and cl.car_id=car_id and cl.status='ACTIVE'
            and cl.member_ids ? btrim(selected_item->>'memberName')) then
          raise exception '部分到货选择的套位不存在';
        end if;
      end loop;
    end if;
    arrival_time:=coalesce((p->>'arrivedAt')::timestamptz,now());
    if arrival_time>now()+interval '1 minute' then raise exception '进度时间不能晚于当前时间'; end if;
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,stage,note,arrival_time) returning id,created_at into event_id,arrival_time;
    if stage='ORDERED' then
      insert into public.cl_web_fulfillment_proofs(event_id,car_id,owner_uid,image_bytes)
        values(event_id,car_id,actor,img);
    end if;
    if stage in ('PARTIAL_ARRIVED','ARRIVED') then
      days:=greatest(1,least(coalesce(car.storage_days,30),365));
      for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
        user_uid:=claim.user_uid;
        for member_name in select jsonb_array_elements_text(claim.member_ids) loop
          if stage='ARRIVED' or exists(select 1 from jsonb_array_elements(selected) x
             where x->>'claimId'=claim.id::text and btrim(x->>'memberName')=member_name) then
            due:=arrival_time+days*interval '1 day';
            insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
              values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
              on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE',source_event_id=coalesce(public.cl_web_arrivals.source_event_id,excluded.source_event_id);
          end if;
        end loop;
      end loop;
      if car.storage_mode='latest' then
        update public.cl_web_arrivals a set storage_due_at=(select max(x.arrived_at) from public.cl_web_arrivals x where x.car_id=car_id)+days*interval '1 day'
         where a.car_id=car_id and a.status='IN_STORAGE';
      end if;
    end if;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',stage,'created_at',arrival_time,'selected_count',case when jsonb_typeof(selected)='array' then jsonb_array_length(selected) else 0 end,'bulk_arrival',stage in ('PARTIAL_ARRIVED','ARRIVED'));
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
    if current_stage<>'IN_TRANSIT' or target_stage<>'ARRIVED' or target_rank<>stage_rank+2 then raise exception '只能跳过运输中的部分到货节点'; end if;
    arrival_time:=now();
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,target_stage,'跳过“'||stage_order[stage_rank+1]||'”：'||note,arrival_time)
      returning id,created_at into event_id,arrival_time;
    days:=greatest(1,least(coalesce(car.storage_days,30),365));
    for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
      user_uid:=claim.user_uid;
      for member_name in select jsonb_array_elements_text(claim.member_ids) loop
        due:=arrival_time+days*interval '1 day';
        insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
          values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
          on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE',source_event_id=coalesce(public.cl_web_arrivals.source_event_id,excluded.source_event_id);
      end loop;
    end loop;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',target_stage,'skipped_stage',stage_order[stage_rank+1],'created_at',arrival_time,'bulk_arrival',true);
  elsif p_action='progress.undo' then
    select e.id,e.stage into latest_event_id,stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    if latest_event_id is null then raise exception '当前没有可撤回的采购节点'; end if;
    if stage in ('PARTIAL_ARRIVED','ARRIVED') then
      -- Only remove arrivals generated by the node being withdrawn. Earlier partial
      -- arrivals and legacy/manual records remain intact.
      delete from public.cl_web_arrivals where source_event_id=latest_event_id;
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
    if coalesce(array_position(stage_order,current_stage),0)<array_position(stage_order,'PARTIAL_ARRIVED') then raise exception '请先记录部分到货，再登记到货'; end if;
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
 or char_length(encoded)>450000 then raise exception '已下单必须上传 JPEG 下单截图'; end if;
      img:=decode(substring(encoded from 24),'base64');
      if octet_length(img) not between 4 and 337500 or substring(img from 1 for 3)<>decode('ffd8ff','hex') or substring(img from octet_length(img)-1 for 2)<>decode('ffd9','hex') then raise exception '下单截图无效或过大'; end if;
    end if;
    if stage='PARTIAL_ARRIVED' then
      if jsonb_typeof(selected)<>'array' or jsonb_array_length(selected)<1 then raise exception '部分到货至少选择一张已到货小卡'; end if;
      for selected_item in select value from jsonb_array_elements(selected) loop
        if not exists(select 1 from public.cl_web_claims cl
          where cl.id=(selected_item->>'claimId')::uuid and cl.car_id=car_id and cl.status='ACTIVE'
            and cl.member_ids ? btrim(selected_item->>'memberName')) then
          raise exception '部分到货选择的套位不存在';
        end if;
      end loop;
    end if;
    arrival_time:=coalesce((p->>'arrivedAt')::timestamptz,now());
    if arrival_time>now()+interval '1 minute' then raise exception '进度时间不能晚于当前时间'; end if;
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,stage,note,arrival_time) returning id,created_at into event_id,arrival_time;
    if stage in ('PARTIAL_ARRIVED','ARRIVED') then
      days:=greatest(1,least(coalesce(car.storage_days,30),365));
      for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
        user_uid:=claim.user_uid;
        for member_name in select jsonb_array_elements_text(claim.member_ids) loop
          if stage='ARRIVED' or exists(select 1 from jsonb_array_elements(selected) x
             where x->>'claimId'=claim.id::text and btrim(x->>'memberName')=member_name) then
            due:=arrival_time+days*interval '1 day';
            insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
              values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
              on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE',source_event_id=coalesce(public.cl_web_arrivals.source_event_id,excluded.source_event_id);
          end if;
        end loop;
      end loop;
      if car.storage_mode='latest' then
        update public.cl_web_arrivals a set storage_due_at=(select max(x.arrived_at) from public.cl_web_arrivals x where x.car_id=car_id)+days*interval '1 day'
         where a.car_id=car_id and a.status='IN_STORAGE';
      end if;
    end if;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',stage,'created_at',arrival_time,'selected_count',case when jsonb_typeof(selected)='array' then jsonb_array_length(selected) else 0 end,'bulk_arrival',stage in ('PARTIAL_ARRIVED','ARRIVED'));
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
    if current_stage<>'IN_TRANSIT' or target_stage<>'ARRIVED' or target_rank<>stage_rank+2 then raise exception '只能跳过运输中的部分到货节点'; end if;
    arrival_time:=now();
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,target_stage,'跳过“'||stage_order[stage_rank+1]||'”：'||note,arrival_time)
      returning id,created_at into event_id,arrival_time;
    days:=greatest(1,least(coalesce(car.storage_days,30),365));
    for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
      user_uid:=claim.user_uid;
      for member_name in select jsonb_array_elements_text(claim.member_ids) loop
        due:=arrival_time+days*interval '1 day';
        insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
          values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
          on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE',source_event_id=coalesce(public.cl_web_arrivals.source_event_id,excluded.source_event_id);
      end loop;
    end loop;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',target_stage,'skipped_stage',stage_order[stage_rank+1],'created_at',arrival_time,'bulk_arrival',true);
  elsif p_action='progress.undo' then
    select e.id,e.stage into latest_event_id,stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    if latest_event_id is null then raise exception '当前没有可撤回的采购节点'; end if;
    if stage in ('PARTIAL_ARRIVED','ARRIVED') then
      -- Only remove arrivals generated by the node being withdrawn. Earlier partial
      -- arrivals and legacy/manual records remain intact.
      delete from public.cl_web_arrivals where source_event_id=latest_event_id;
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
    if coalesce(array_position(stage_order,current_stage),0)<array_position(stage_order,'PARTIAL_ARRIVED') then raise exception '请先记录部分到货，再登记到货'; end if;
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
 or char_length(encoded)>450000 then raise exception '已下单必须上传 JPEG 下单截图'; end if;
      img:=decode(substring(encoded from 24),'base64');
      if octet_length(img) not between 4 and 337500 or substring(img from 1 for 3)<>decode('ffd8ff','hex') or substring(img from octet_length(img)-1 for 2)<>decode('ffd9','hex') then raise exception '下单截图无效或过大'; end if;
    end if;
    if stage='PARTIAL_ARRIVED' then
      if jsonb_typeof(selected)<>'array' or jsonb_array_length(selected)<1 then raise exception '部分到货至少选择一张已到货小卡'; end if;
      for selected_item in select value from jsonb_array_elements(selected) loop
        if not exists(select 1 from public.cl_web_claims cl
          where cl.id=(selected_item->>'claimId')::uuid and cl.car_id=car_id and cl.status='ACTIVE'
            and cl.member_ids ? btrim(selected_item->>'memberName')) then
          raise exception '部分到货选择的套位不存在';
        end if;
      end loop;
    end if;
    arrival_time:=coalesce((p->>'arrivedAt')::timestamptz,now());
    if arrival_time>now()+interval '1 minute' then raise exception '进度时间不能晚于当前时间'; end if;
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,stage,note,arrival_time) returning id,created_at into event_id,arrival_time;
    if stage='ORDERED' then
      insert into public.cl_web_fulfillment_proofs(event_id,car_id,owner_uid,image_bytes)
        values(event_id,car_id,actor,img);
    end if;
    if stage in ('PARTIAL_ARRIVED','ARRIVED') then
      days:=greatest(1,least(coalesce(car.storage_days,30),365));
      for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
        user_uid:=claim.user_uid;
        for member_name in select jsonb_array_elements_text(claim.member_ids) loop
          if stage='ARRIVED' or exists(select 1 from jsonb_array_elements(selected) x
             where x->>'claimId'=claim.id::text and btrim(x->>'memberName')=member_name) then
            due:=arrival_time+days*interval '1 day';
            insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
              values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
              on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE',source_event_id=coalesce(public.cl_web_arrivals.source_event_id,excluded.source_event_id);
          end if;
        end loop;
      end loop;
      if car.storage_mode='latest' then
        update public.cl_web_arrivals a set storage_due_at=(select max(x.arrived_at) from public.cl_web_arrivals x where x.car_id=car_id)+days*interval '1 day'
         where a.car_id=car_id and a.status='IN_STORAGE';
      end if;
    end if;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',stage,'created_at',arrival_time,'selected_count',case when jsonb_typeof(selected)='array' then jsonb_array_length(selected) else 0 end,'bulk_arrival',stage in ('PARTIAL_ARRIVED','ARRIVED'));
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
    if current_stage<>'IN_TRANSIT' or target_stage<>'ARRIVED' or target_rank<>stage_rank+2 then raise exception '只能跳过运输中的部分到货节点'; end if;
    arrival_time:=now();
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,target_stage,'跳过“'||stage_order[stage_rank+1]||'”：'||note,arrival_time)
      returning id,created_at into event_id,arrival_time;
    days:=greatest(1,least(coalesce(car.storage_days,30),365));
    for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
      user_uid:=claim.user_uid;
      for member_name in select jsonb_array_elements_text(claim.member_ids) loop
        due:=arrival_time+days*interval '1 day';
        insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
          values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
          on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE',source_event_id=coalesce(public.cl_web_arrivals.source_event_id,excluded.source_event_id);
      end loop;
    end loop;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',target_stage,'skipped_stage',stage_order[stage_rank+1],'created_at',arrival_time,'bulk_arrival',true);
  elsif p_action='progress.undo' then
    select e.id,e.stage into latest_event_id,stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    if latest_event_id is null then raise exception '当前没有可撤回的采购节点'; end if;
    if stage in ('PARTIAL_ARRIVED','ARRIVED') then
      -- Only remove arrivals generated by the node being withdrawn. Earlier partial
      -- arrivals and legacy/manual records remain intact.
      delete from public.cl_web_arrivals where source_event_id=latest_event_id;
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
    if coalesce(array_position(stage_order,current_stage),0)<array_position(stage_order,'PARTIAL_ARRIVED') then raise exception '请先记录部分到货，再登记到货'; end if;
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
 or char_length(encoded)>450000 then raise exception '已下单必须上传 JPEG 下单截图'; end if;
      img:=decode(substring(encoded from 24),'base64');
      if octet_length(img) not between 4 and 337500 or substring(img from 1 for 3)<>decode('ffd8ff','hex') or substring(img from octet_length(img)-1 for 2)<>decode('ffd9','hex') then raise exception '下单截图无效或过大'; end if;
    end if;
    if stage='PARTIAL_ARRIVED' then
      if jsonb_typeof(selected)<>'array' or jsonb_array_length(selected)<1 then raise exception '部分到货至少选择一张已到货小卡'; end if;
      for selected_item in select value from jsonb_array_elements(selected) loop
        if not exists(select 1 from public.cl_web_claims cl
          where cl.id=(selected_item->>'claimId')::uuid and cl.car_id=car_id and cl.status='ACTIVE'
            and cl.member_ids ? btrim(selected_item->>'memberName')) then
          raise exception '部分到货选择的套位不存在';
        end if;
      end loop;
    end if;
    arrival_time:=coalesce((p->>'arrivedAt')::timestamptz,now());
    if arrival_time>now()+interval '1 minute' then raise exception '进度时间不能晚于当前时间'; end if;
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,stage,note,arrival_time) returning id,created_at into event_id,arrival_time;
    if stage in ('PARTIAL_ARRIVED','ARRIVED') then
      days:=greatest(1,least(coalesce(car.storage_days,30),365));
      for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
        user_uid:=claim.user_uid;
        for member_name in select jsonb_array_elements_text(claim.member_ids) loop
          if stage='ARRIVED' or exists(select 1 from jsonb_array_elements(selected) x
             where x->>'claimId'=claim.id::text and btrim(x->>'memberName')=member_name) then
            due:=arrival_time+days*interval '1 day';
            insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
              values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
              on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE',source_event_id=coalesce(public.cl_web_arrivals.source_event_id,excluded.source_event_id);
          end if;
        end loop;
      end loop;
      if car.storage_mode='latest' then
        update public.cl_web_arrivals a set storage_due_at=(select max(x.arrived_at) from public.cl_web_arrivals x where x.car_id=car_id)+days*interval '1 day'
         where a.car_id=car_id and a.status='IN_STORAGE';
      end if;
    end if;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',stage,'created_at',arrival_time,'selected_count',case when jsonb_typeof(selected)='array' then jsonb_array_length(selected) else 0 end,'bulk_arrival',stage in ('PARTIAL_ARRIVED','ARRIVED'));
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
    if current_stage<>'IN_TRANSIT' or target_stage<>'ARRIVED' or target_rank<>stage_rank+2 then raise exception '只能跳过运输中的部分到货节点'; end if;
    arrival_time:=now();
    insert into public.cl_web_fulfillment_events(car_id,owner_uid,stage,note,created_at)
      values(car_id,actor,target_stage,'跳过“'||stage_order[stage_rank+1]||'”：'||note,arrival_time)
      returning id,created_at into event_id,arrival_time;
    days:=greatest(1,least(coalesce(car.storage_days,30),365));
    for claim in select cl.* from public.cl_web_claims cl where cl.car_id=car_id and cl.status='ACTIVE' loop
      user_uid:=claim.user_uid;
      for member_name in select jsonb_array_elements_text(claim.member_ids) loop
        due:=arrival_time+days*interval '1 day';
        insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
          values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
          on conflict on constraint cl_web_arrivals_claim_member_key do update set arrived_at=excluded.arrived_at,storage_due_at=excluded.storage_due_at,status='IN_STORAGE',source_event_id=coalesce(public.cl_web_arrivals.source_event_id,excluded.source_event_id);
      end loop;
    end loop;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',target_stage,'skipped_stage',stage_order[stage_rank+1],'created_at',arrival_time,'bulk_arrival',true);
  elsif p_action='progress.undo' then
    select e.id,e.stage into latest_event_id,stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    if latest_event_id is null then raise exception '当前没有可撤回的采购节点'; end if;
    if stage in ('PARTIAL_ARRIVED','ARRIVED') then
      -- Only remove arrivals generated by the node being withdrawn. Earlier partial
      -- arrivals and legacy/manual records remain intact.
      delete from public.cl_web_arrivals where source_event_id=latest_event_id;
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
    if coalesce(array_position(stage_order,current_stage),0)<array_position(stage_order,'PARTIAL_ARRIVED') then raise exception '请先记录部分到货，再登记到货'; end if;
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
