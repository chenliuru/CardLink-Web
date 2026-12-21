-- C2 maintenance: cancel all sets without deleting a car or its history.
begin;
alter table public.cl_web_cars drop constraint if exists cl_web_cars_set_count_check;
alter table public.cl_web_cars add constraint cl_web_cars_set_count_check check(set_count between 0 and 100);
do $migration$
declare f text:=pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure); old_fragment text; new_fragment text;
begin
 if position('reduce_all boolean;' in f)>0 then return; end if;
 old_fragment:=$old0$  if p_action='sets.reduce' then
    if car.owner_uid<>actor then raise exception 'FORBIDDEN'; end if;
    cmd_id:=(p->>'commandId')::uuid; if cmd_id is null then raise exception 'INVALID_REQUEST'; end if;
    select b.response into cached from public.cl_web_b2_commands b where b.command_id=cmd_id and b.actor_uid=actor;
    if cached is not null then return cached; end if;
    reason:=btrim(coalesce(p->>'reason',''));
    if reason='' then raise exception 'REDUCE_REASON_REQUIRED'; end if;
    if p ? 'setIds' then
      reduce_ids:=p->'setIds';
      if jsonb_typeof(reduce_ids) is distinct from 'array' or jsonb_array_length(reduce_ids)=0 then raise exception 'INVALID_REDUCE'; end if;
      reduce_count:=jsonb_array_length(reduce_ids);
      if reduce_count>=car.set_count then raise exception 'REDUCE_TOO_MANY'; end if;
    else
      reduce_target:=(p->>'targetCount')::int;
      if reduce_target is null or reduce_target<1 or reduce_target>=car.set_count then raise exception 'INVALID_TARGET_COUNT'; end if;
      reduce_count:=car.set_count-reduce_target;
      select coalesce(jsonb_agg(x.set_no order by x.priority,x.formed_at desc nulls last,x.set_no desc),'[]'::jsonb) into reduce_ids
      from (select s.set_no,case when s.state='open' then 0 else 1 end as priority,s.formed_at
            from public.cl_web_sets s where s.car_id=car.id and s.state in ('open','formed','locked')) x
      where true;
      if jsonb_array_length(reduce_ids)>reduce_count then
        reduce_ids:=(select jsonb_agg(value) from jsonb_array_elements(reduce_ids) with ordinality q(value,ord) where ord<=reduce_count);
      end if;
    end if;
    if jsonb_array_length(reduce_ids)<>reduce_count then raise exception 'REDUCE_NOT_ENOUGH_ACTIVE_SETS'; end if;
    for chosen_set in select (value)::int from jsonb_array_elements_text(reduce_ids) loop
      select state into chosen_state from public.cl_web_sets s0 where s0.car_id=car.id and s0.set_no=chosen_set for update;
      if chosen_state is null or chosen_state not in ('open','formed','locked') then raise exception 'INVALID_REDUCE_SET'; end if;
      insert into public.cl_web_claim_events(car_id,claim_id,event_type,actor_uid,payload)
        select car.id,cl.id,'SET_REDUCED',actor,jsonb_build_object('set_no',chosen_set,'reason',reason)
        from public.cl_web_claims cl where cl.car_id=car.id and cl.set_no=chosen_set and cl.status='ACTIVE';
      update public.cl_web_claims cl0 set status='CANCELLED',cancelled_at=now(),cancel_reason=reason
        where cl0.car_id=car.id and cl0.set_no=chosen_set and cl0.status='ACTIVE';
      update public.cl_web_sets s0 set state=case when chosen_state='open' then 'cancelled' else 'partial_cancelled' end where s0.car_id=car.id and s0.set_no=chosen_set;
    end loop;
    reduce_target:=car.set_count-reduce_count;
    update public.cl_web_cars set set_count=reduce_target,revision=revision+1 where id=car.id;
    group_result:=jsonb_build_object('ok',true,'revision',revision_now+1,'set_ids',reduce_ids,'target_count',reduce_target);
    insert into public.cl_web_b2_commands(command_id,actor_uid,action,response) values(cmd_id,actor,p_action,group_result);
    return group_result;
  end if;

$old0$;
 new_fragment:=$new0$  if p_action='sets.reduce' then
    if car.owner_uid<>actor then raise exception 'FORBIDDEN'; end if;
    cmd_id:=(p->>'commandId')::uuid; if cmd_id is null then raise exception 'INVALID_REQUEST'; end if;
    select b.response into cached from public.cl_web_b2_commands b where b.command_id=cmd_id and b.actor_uid=actor;
    if cached is not null then return cached; end if;
    reason:=btrim(coalesce(p->>'reason',''));
    if reason='' then raise exception 'REDUCE_REASON_REQUIRED'; end if;
    if car.set_count=0 then raise exception 'CAR_CLOSED'; end if;
    if p ? 'revision' and (p->>'revision')::bigint is distinct from car.revision then raise exception '车次状态已变化，请刷新后重新确认'; end if;
    select count(*) into reducible_count from public.cl_web_sets s
      where s.car_id=car.id and (s.state in ('open','formed','locked') or
        (s.state='partial_cancelled' and exists(select 1 from public.cl_web_claims cl where cl.car_id=car.id and cl.set_no=s.set_no and cl.status='ACTIVE')));
    reduce_all:=false;
    if p ? 'setIds' then
      reduce_ids:=p->'setIds';
      if jsonb_typeof(reduce_ids) is distinct from 'array' or jsonb_array_length(reduce_ids)=0 then raise exception 'INVALID_REDUCE'; end if;
      reduce_count:=jsonb_array_length(reduce_ids);
      if (select count(distinct value) from jsonb_array_elements_text(reduce_ids))<>reduce_count then raise exception 'INVALID_REDUCE_SET'; end if;
      if reduce_count>reducible_count or reduce_count>car.set_count then raise exception 'REDUCE_TOO_MANY'; end if;
      -- Explicit selection of every remaining active set also closes the car.
      reduce_all:=reduce_count=reducible_count;
      if reduce_all and exists(select 1 from jsonb_array_elements_text(reduce_ids) q(v)
        where not exists(select 1 from public.cl_web_sets s where s.car_id=car.id and s.set_no=q.v::int and
          (s.state in ('open','formed','locked') or (s.state='partial_cancelled' and exists(select 1 from public.cl_web_claims cl where cl.car_id=car.id and cl.set_no=s.set_no and cl.status='ACTIVE'))))) then
        raise exception 'INVALID_REDUCE_SET';
      end if;
      if not reduce_all and reduce_count>=car.set_count then raise exception 'REDUCE_TOO_MANY'; end if;
    else
      reduce_target:=(p->>'targetCount')::int;
      if reduce_target is null or reduce_target<0 or reduce_target>=car.set_count then raise exception 'INVALID_TARGET_COUNT'; end if;
      reduce_all:=reduce_target=0;
      reduce_count:=car.set_count-reduce_target;
      if not reduce_all then
        select coalesce(jsonb_agg(x.set_no order by x.priority,x.formed_at desc nulls last,x.set_no desc),'[]'::jsonb) into reduce_ids
        from (select s.set_no,case when s.state='open' then 0 else 1 end as priority,s.formed_at
          from public.cl_web_sets s where s.car_id=car.id and (s.state in ('open','formed','locked') or
            (s.state='partial_cancelled' and exists(select 1 from public.cl_web_claims cl where cl.car_id=car.id and cl.set_no=s.set_no and cl.status='ACTIVE')))) x;
        if jsonb_array_length(reduce_ids)>reduce_count then
          reduce_ids:=(select jsonb_agg(value) from jsonb_array_elements(reduce_ids) with ordinality q(value,ord) where ord<=reduce_count);
        end if;
      end if;
    end if;
    if reduce_all then
      if (p->>'revision')::bigint is distinct from car.revision then raise exception '车次状态已变化，请刷新后重新确认'; end if;
      -- Include historical partial-cancel sets (even after cutoff); never delete rows.
      select coalesce(jsonb_agg(s.set_no order by s.set_no),'[]'::jsonb) into reduce_ids
      from public.cl_web_sets s where s.car_id=car.id and s.state<>'cancelled';
      reduce_count:=car.set_count;
    elsif jsonb_array_length(reduce_ids)<>reduce_count then raise exception 'REDUCE_NOT_ENOUGH_ACTIVE_SETS'; end if;
    for chosen_set in select (value)::int from jsonb_array_elements_text(reduce_ids) loop
      select state into chosen_state from public.cl_web_sets s0 where s0.car_id=car.id and s0.set_no=chosen_set for update;
      if chosen_state is null or chosen_state not in ('open','formed','locked','partial_cancelled') then raise exception 'INVALID_REDUCE_SET'; end if;
      if not reduce_all and chosen_state='partial_cancelled' and not exists(select 1 from public.cl_web_claims cl where cl.car_id=car.id and cl.set_no=chosen_set and cl.status='ACTIVE') then raise exception 'INVALID_REDUCE_SET'; end if;
      insert into public.cl_web_claim_events(car_id,claim_id,event_type,actor_uid,payload)
        select car.id,cl.id,'SET_REDUCED',actor,jsonb_build_object('set_no',chosen_set,'reason',reason)
        from public.cl_web_claims cl where cl.car_id=car.id and cl.set_no=chosen_set and cl.status='ACTIVE';
      update public.cl_web_claims cl0 set status='CANCELLED',cancelled_at=now(),cancel_reason=reason
        where cl0.car_id=car.id and cl0.set_no=chosen_set and cl0.status='ACTIVE';
      update public.cl_web_sets s0 set state='cancelled' where s0.car_id=car.id and s0.set_no=chosen_set;
    end loop;
    reduce_target:=car.set_count-reduce_count;
    if reduce_all then
      insert into public.cl_web_claim_events(car_id,event_type,actor_uid,payload)
        values(car.id,'CAR_CANCELLED',actor,jsonb_build_object('reason',reason,'previous_set_count',car.set_count));
    end if;
    update public.cl_web_cars set set_count=reduce_target,revision=revision+1 where id=car.id;
    group_result:=jsonb_build_object('ok',true,'revision',revision_now+1,'set_ids',reduce_ids,'target_count',reduce_target);
    insert into public.cl_web_b2_commands(command_id,actor_uid,action,response) values(cmd_id,actor,p_action,group_result);
    return group_result;
  end if;

$new0$;
 if position(old_fragment in f)=0 then raise exception 'B2 deployed function differs; inspect before migration (fragment 0)'; end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old1$  reduce_ids jsonb;$old1$;
 new_fragment:=$new1$  reduce_ids jsonb;
  reduce_all boolean;
  reducible_count int;$new1$;
 if position(old_fragment in f)=0 then raise exception 'B2 deployed function differs; inspect before migration (fragment 1)'; end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old2$if now()>=car.cutoff and p_action in ('claims.preview','claims.confirm')$old2$;
 new_fragment:=$new2$if (car.set_count=0 or now()>=car.cutoff) and p_action in ('claims.preview','claims.confirm')$new2$;
 if position(old_fragment in f)=0 then raise exception 'B2 deployed function differs; inspect before migration (fragment 2)'; end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old3$if clock_timestamp()>=car.cutoff then raise exception 'CAR_CLOSED'; end if;$old3$;
 new_fragment:=$new3$if car.set_count=0 or clock_timestamp()>=car.cutoff then raise exception 'CAR_CLOSED'; end if;$new3$;
 if position(old_fragment in f)=0 then raise exception 'B2 deployed function differs; inspect before migration (fragment 3)'; end if;
 f:=replace(f,old_fragment,new_fragment);
 execute f;
end $migration$;
commit;
