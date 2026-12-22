-- D1.4.2 incremental update for D1.4.1. No changes to live registrations on installation.
begin;
create table if not exists public.cl_web_arrival_undo_log (
  arrival_id uuid primary key,
  car_id uuid not null,
  actor_uid text not null,
  event_id uuid not null,
  command_id uuid not null,
  snapshot jsonb not null,
  undone_at timestamptz not null default now()
);
alter table public.cl_web_arrival_undo_log enable row level security;
revoke all on public.cl_web_arrival_undo_log from public,anon,authenticated;

-- A previous version overwrote arrived_at even on manual cards. Match the actual
-- creation timestamp or a later backfill and exclude any manual receipt.
create or replace function public.cl_web_d142_auto(p_car uuid,p_event uuid,p_stage text)
returns setof uuid language sql stable set search_path=pg_catalog,public as $auto$
  select a.id from public.cl_web_arrivals a
  where a.car_id=p_car and (
    a.source_event_id=p_event
    or (a.source_event_id is null and p_stage='ARRIVED'
      and a.created_at >= a.arrived_at
      and exists(select 1 from public.cl_web_fulfillment_events e
        where e.car_id=p_car and e.owner_uid=a.owner_uid and e.stage='ARRIVED'
          and e.created_at=a.arrived_at and (e.id=p_event or not e.active))
      and not exists(select 1 from public.cl_web_d1_commands d
        where d.actor_uid=a.owner_uid and d.action='arrival.mark' and d.response->>'id'=a.id::text)
    )
  )
$auto$;
revoke all on function public.cl_web_d142_auto(uuid,uuid,text) from public,anon,authenticated;

create or replace function public.cl_web_d1(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
#variable_conflict use_variable
declare
  actor text:=auth.uid()::text;
  command_id uuid; cached jsonb; cached_action text; result jsonb;
  car_id uuid; claim_id uuid; member_name text; owner_uid text; user_uid text;
  stage text; note text; arrival_time timestamptz; due timestamptz; days int;
  current_stage text; expected_stage text; stage_rank int;
  latest_event_id uuid; event_id uuid;
  automatic_ids uuid[]:=array[]::uuid[]; extra_ids uuid[]:=array[]::uuid[];
  restored int:=0; has_partial boolean;
  next_stages text[]; selected jsonb; selected_item jsonb;
  proof_id uuid; encoded text; img bytea; proof public.cl_web_fulfillment_proofs%rowtype;
  stage_order text[]:=array['ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED'];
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
      select 1 from public.cl_web_claims x where x.car_id=car_id and x.user_uid=actor and x.status='ACTIVE'
    ) then raise exception '无权查看履约进度'; end if;
    select e.stage,e.id into current_stage,latest_event_id
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true) and e.stage=any(stage_order)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    stage_rank:=coalesce(array_position(stage_order,current_stage),0);
    if stage_rank=0 then next_stages:=array['ORDERED'];
    elsif current_stage='IN_TRANSIT' then next_stages:=array['PARTIAL_ARRIVED','ARRIVED'];
    elsif current_stage='PARTIAL_ARRIVED' then next_stages:=array['ARRIVED'];
    elsif current_stage='ORDERED' then next_stages:=array['IN_TRANSIT'];
    else next_stages:=array[]::text[]; end if;
    expected_stage:=next_stages[1];
    if car.owner_uid=actor and current_stage in ('ARRIVED','PARTIAL_ARRIVED') then
      automatic_ids:=array(select public.cl_web_d142_auto(car_id,latest_event_id,current_stage));
    end if;
    return jsonb_build_object(
      'car_id',car_id,
      'is_owner',car.owner_uid=actor,
      'current_stage',current_stage,'current_event_id',latest_event_id,
      'next_stage',expected_stage,
      'next_stages',to_jsonb(next_stages),
      'events',coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'stage',e.stage,'note',e.note,'active',coalesce(e.active,true),'created_at',e.created_at,
        'order_proof',(select jsonb_build_object('id',fp.id,'created_at',fp.created_at) from public.cl_web_fulfillment_proofs fp where fp.event_id=e.id and (car.owner_uid=actor or e.active))
      ) order by e.created_at asc,e.id asc) from public.cl_web_fulfillment_events e where e.car_id=car_id and e.stage=any(stage_order)),'[]'::jsonb),
      'arrivals',coalesce((select jsonb_agg(jsonb_build_object(
        'id',a.id,'claim_id',a.claim_id,'user_uid',a.user_uid,'user_name',coalesce(pr.nickname,''),
        'set_no',cl.set_no,'member_name',a.member_name,'arrived_at',a.arrived_at,
        'storage_due_at',a.storage_due_at,'status',a.status,'undo_with_stage',a.id=any(automatic_ids)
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
     join public.cl_web_fulfillment_events ev on ev.id=fp.event_id and ev.car_id=fp.car_id
     where fp.id=proof_id and (c.owner_uid=actor or (ev.active and exists(
       select 1 from public.cl_web_claims cl where cl.car_id=fp.car_id and cl.user_uid=actor and cl.status='ACTIVE'
     )));
    if not found then raise exception '无权查看下单截图'; end if;
    return jsonb_build_object('id',proof.id,'created_at',proof.created_at,'image','data:image/jpeg;base64,'||replace(encode(proof.image_bytes,'base64'),chr(10),''));
  end if;

  if p_action not in ('progress.add','progress.skip','progress.undo','arrival.mark','arrival.reopen') then raise exception '此阶段未开放该操作'; end if;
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

  if p_action in ('progress.add','progress.skip') then
    stage:=p->>'stage'; note:=btrim(coalesce(p->>'note','')); selected:=coalesce(p->'arrivals','[]'::jsonb);
    if stage is null or stage not in ('ORDERED','IN_TRANSIT','PARTIAL_ARRIVED','ARRIVED')
       or char_length(note)>500 then raise exception '履约进度参数无效'; end if;
    select e.stage into current_stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true) and e.stage=any(stage_order)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    stage_rank:=coalesce(array_position(stage_order,current_stage),0);
    if p_action='progress.skip' then
      if current_stage is distinct from 'IN_TRANSIT' or stage<>'ARRIVED' or note='' then
        raise exception '只能跳过运输中的部分到货节点，且必须填写原因';
      end if;
      note:='跳过“部分到货”：'||note;
    end if;
    if stage_rank=0 and stage<>'ORDERED' then raise exception '采购进度必须从已下单开始'; end if;
    if current_stage='ARRIVED' then raise exception '采购进度已完成，下一阶段为发货进度'; end if;
    if current_stage='ORDERED' and stage<>'IN_TRANSIT' then raise exception '下一节点为运输中'; end if;
    if current_stage='IN_TRANSIT' and stage not in ('PARTIAL_ARRIVED','ARRIVED') then raise exception '下一节点可选择部分到货或全部到货'; end if;
    if current_stage='PARTIAL_ARRIVED' and stage<>'ARRIVED' then raise exception '部分到货后下一节点为全部到货'; end if;
    if stage='ORDERED' then
      encoded:=p->>'orderProof';
      if encoded is null or encoded !~ ('^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}'||chr(36)) or char_length(encoded)>450000 then raise exception '已下单必须上传 JPEG 下单截图'; end if;
      img:=decode(substring(encoded from 24),'base64');
      if octet_length(img) not between 4 and 337500 or substring(img from 1 for 3)<>decode('ffd8ff','hex') or substring(img from octet_length(img)-1 for 2)<>decode('ffd9','hex') then raise exception '下单截图无效或过大'; end if;
    end if;
    if stage='PARTIAL_ARRIVED' then
      if jsonb_typeof(selected)<>'array' or jsonb_array_length(selected)<1 then raise exception '部分到货至少选择一张已到货小卡'; end if;
      for selected_item in select value from jsonb_array_elements(selected) loop
        if not exists(select 1 from public.cl_web_claims cl
          where cl.id=(selected_item->>'claimId')::uuid and cl.car_id=car_id and cl.status='ACTIVE'
            and cl.member_ids ? btrim(selected_item->>'memberName')
            and not exists (select 1 from public.cl_web_arrivals a where a.claim_id=cl.id
              and a.member_name=btrim(selected_item->>'memberName'))) then
          raise exception '所选套位已到货或不存在，请刷新后重试';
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
             where (x->>'claimId')::uuid=claim.id and btrim(x->>'memberName')=member_name) then
            due:=arrival_time+days*interval '1 day';
            insert into public.cl_web_arrivals(car_id,claim_id,owner_uid,user_uid,member_name,arrived_at,storage_due_at,source_event_id)
              values(car_id,claim.id,actor,user_uid,member_name,arrival_time,due,event_id)
              on conflict on constraint cl_web_arrivals_claim_member_key do nothing;
          end if;
        end loop;
      end loop;

    end if;
    result:=jsonb_build_object('ok',true,'id',event_id,'stage',stage,'created_at',arrival_time,'selected_count',case when jsonb_typeof(selected)='array' then jsonb_array_length(selected) else 0 end,'bulk_arrival',stage in ('PARTIAL_ARRIVED','ARRIVED'));
    if p_action='progress.skip' then
      result:=result||jsonb_build_object('skipped_stage','PARTIAL_ARRIVED');
    end if;
  elsif p_action in ('progress.undo','arrival.reopen') then
    select e.id,e.stage into latest_event_id,stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true) and e.stage=any(stage_order)
     order by array_position(stage_order,e.stage) desc,e.created_at desc,e.id desc limit 1;
    if latest_event_id is null then raise exception '当前没有可撤回的采购节点'; end if;
    if p ? 'expectedEventId' and (p->>'expectedEventId')::uuid is distinct from latest_event_id then
      raise exception '进度已变化，请刷新后再撤回';
    end if;
    if p_action='arrival.reopen' and stage<>'IN_TRANSIT' then
      raise exception '只有运输中可以重新选择历史到货';
    end if;
    if p_action='progress.undo' and stage in ('PARTIAL_ARRIVED','ARRIVED') then
      automatic_ids:=array(select public.cl_web_d142_auto(car_id,latest_event_id,stage));
    end if;
    if p ? 'reopenIds' or p_action='arrival.reopen' then
      if jsonb_typeof(p->'reopenIds') is distinct from 'array' or not (p ? 'expectedEventId')
        or stage not in ('IN_TRANSIT','ARRIVED','PARTIAL_ARRIVED') then
        raise exception '请刷新后重新选择到货记录';
      end if;
      extra_ids:=array(select distinct v::uuid from jsonb_array_elements_text(p->'reopenIds') t(v));
      select exists(select 1 from public.cl_web_fulfillment_events e
        where e.car_id=car_id and e.stage='PARTIAL_ARRIVED' and e.active and e.id<>latest_event_id) into has_partial;
      if cardinality(extra_ids)=0 or has_partial or (stage='IN_TRANSIT' and p_action<>'arrival.reopen')
        or (select count(*) from public.cl_web_arrivals a
          join public.cl_web_claims cl on cl.id=a.claim_id and cl.car_id=a.car_id and cl.status='ACTIVE'
          where a.id=any(extra_ids) and a.car_id=car_id and a.owner_uid=actor
            and a.status='IN_STORAGE' and not (a.id=any(automatic_ids))
            and not exists(select 1 from public.cl_web_fulfillment_events e where e.id=a.source_event_id and e.active)
        )<>cardinality(extra_ids) then raise exception '到货记录已变化或不允许撤回，请刷新后重试'; end if;
    end if;
    if cardinality(automatic_ids)+cardinality(extra_ids)>0 then
      -- Archive and remove in the same transaction, including optional manual corrections.
      with taken as (
        delete from public.cl_web_arrivals a where a.car_id=car_id and a.owner_uid=actor
          and (a.id=any(automatic_ids) or a.id=any(extra_ids)) and a.status='IN_STORAGE'
        returning a.*
      )
      insert into public.cl_web_arrival_undo_log(arrival_id,car_id,actor_uid,event_id,command_id,snapshot)
        select t.id,t.car_id,actor,latest_event_id,command_id,to_jsonb(t) from taken t;
      get diagnostics restored=row_count;
      if restored<>cardinality(automatic_ids)+cardinality(extra_ids) then
        raise exception '该批次已有小卡进入发货流程或状态变化，无法撤回';
      end if;
    end if;
    if p_action='progress.undo' then
      update public.cl_web_fulfillment_events e
         set active=false,note=case when coalesce(e.note,'')='' then '已撤回' else e.note||'（已撤回）' end
       where id=latest_event_id;
    end if;
    result:=jsonb_build_object('ok',true,'id',latest_event_id,'stage',stage,'undone',p_action='progress.undo','reopened_count',restored);
  elsif p_action='arrival.mark' then
    claim_id:=(p->>'claimId')::uuid; member_name:=btrim(coalesce(p->>'memberName',''));
    if claim_id is null or member_name='' or char_length(member_name)>80 then raise exception '到货卡片参数无效'; end if;
    select e.stage into current_stage
      from public.cl_web_fulfillment_events e
     where e.car_id=car_id and coalesce(e.active,true) and e.stage=any(stage_order)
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
      on conflict on constraint cl_web_arrivals_claim_member_key do nothing;

  else
    raise exception '此阶段未开放该操作';
  end if;

  -- Recalculate from cards that remain in storage, including after an undo.
  if car.storage_mode='latest' and (p_action in ('arrival.mark','arrival.reopen') or stage in ('PARTIAL_ARRIVED','ARRIVED')) then
    days:=greatest(1,least(coalesce(car.storage_days,30),365));
    select max(x.arrived_at)+days*interval '1 day' into due
      from public.cl_web_arrivals x where x.car_id=car_id and x.status='IN_STORAGE';
    update public.cl_web_arrivals a set storage_due_at=due
      where a.car_id=car_id and a.status='IN_STORAGE' and a.storage_due_at is distinct from due;
  end if;
  if p_action='arrival.mark' then
    select a.id,a.storage_due_at into claim_id,due from public.cl_web_arrivals a where a.claim_id=claim.id and a.member_name=member_name;
    result:=jsonb_build_object('ok',true,'id',claim_id,'claim_id',claim.id,'user_uid',user_uid,'member_name',member_name,'storage_due_at',due);
  end if;
  insert into public.cl_web_d1_commands(actor_uid,command_id,action,response) values(actor,command_id,p_action,result);
  return result;
end $$;

revoke all on function public.cl_web_d1(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_d1(text,jsonb) to authenticated;
commit;
