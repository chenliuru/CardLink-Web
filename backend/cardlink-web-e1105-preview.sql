-- E1.10.5: plan whole groups first, then fall back to complete vacant cross-set placement.
-- Install on E1.0+ with C2 early-lock. No persistent data or tables are changed.
begin;
set local lock_timeout='4s';

-- A private in-memory model of the active claim groups. Keep existing IDs when merging.
create or replace function public.cl_web_e1105_board_add(board jsonb, sn int, who text, nick text, cards jsonb, members jsonb)
returns jsonb language sql immutable set search_path=pg_catalog,public as $add$
 select case when exists(select from jsonb_array_elements(board) x where (x->>'set_no')::int=sn and x->>'uid'=who)
 then (select jsonb_agg(case when (x->>'set_no')::int=sn and x->>'uid'=who
  then x||jsonb_build_object('member_ids',public.cl_web_b2_union_members(members,x->'member_ids',cards)) else x end order by ord)
  from jsonb_array_elements(board) with ordinality e(x,ord))
 else board||jsonb_build_array(jsonb_build_object('set_no',sn,'uid',who,'name',nick,'member_ids',cards,'id',null)) end
$add$;
revoke all on function public.cl_web_e1105_board_add(jsonb,int,text,text,jsonb,jsonb) from public,anon,authenticated;

-- One deterministic planner for both preview and confirmation. All simulated claims,
-- including a displaced group's relocation, reserve their seats before the next layer.
create or replace function public.cl_web_e1105_plan(cid uuid, actor text, q jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,public as $plan$
declare
 c public.cl_web_cars%rowtype;
 board jsonb; group_ids jsonb; picks text[]; allocation jsonb; split_steps jsonb;
 steps jsonb:='[]'; results jsonb:='[]'; step jsonb; public_row jsonb; victim jsonb;
 target int; destination int; vacant_before int; max_qty int; layer int; member text; allocation_row record;
 price bigint:=0; accepted int:=0; actor_name text;
begin
 select * into strict c from public.cl_web_cars where id=cid;
 if jsonb_typeof(q) is distinct from 'object' then raise exception 'INVALID_QUANTITY';end if;
 if exists(select from jsonb_each_text(q) kv
   where kv.value is null or kv.value !~ '^(0|[1-9][0-9]{0,2})$'
    or not exists(select from jsonb_array_elements(c.members) m where m->>'name'=kv.key)) then
  raise exception 'INVALID_QUANTITY';
 end if;
 select coalesce(max(value::int),0) into max_qty from jsonb_each_text(q);
 if max_qty>100 or max_qty>c.set_count then raise exception 'INVALID_QUANTITY';end if;
 if max_qty<=0 then raise exception 'EMPTY_CLAIM';end if;
 select nickname into actor_name from public.cl_profiles where uid=actor;
 select coalesce(jsonb_agg(jsonb_build_object('set_no',h.set_no,'uid',h.user_uid,'name',p.nickname,'member_ids',h.member_ids,'id',h.id)
 order by h.set_no,h.id),'[]') into board
 from public.cl_web_claims h join public.cl_profiles p on p.uid=h.user_uid where h.car_id=cid and h.status='ACTIVE';
 for layer in 1..max_qty loop
  select coalesce(jsonb_agg(m->>'name' order by ord),'[]'),array_agg(m->>'name' order by ord) into group_ids,picks
   from jsonb_array_elements(c.members) with ordinality x(m,ord) where coalesce((q->>(m->>'name'))::int,0)>=layer;
  if jsonb_array_length(group_ids)=0 then continue;end if;
  target:=null; victim:=null; destination:=null; vacant_before:=null; split_steps:='[]';
  -- Own existing combination first, then earliest whole vacant set.
  select s.set_no into target from public.cl_web_sets s
   where s.car_id=cid and (s.state='open' or (s.state='locked' and s.accept_vacancies))
    and not exists(select from jsonb_array_elements(board) b where (b->>'set_no')::int=s.set_no and (b->'member_ids') ?| picks)
   order by exists(select from jsonb_array_elements(board) b where (b->>'set_no')::int=s.set_no and b->>'uid'=actor) desc,s.set_no limit 1;
  if target is null and c.seat_rule='squeeze' then
   -- Still exactly one other complete group, with at least one genuinely vacant extra card.
   -- Rank only legal candidates: most true vacant seats BEFORE moving the
   -- victim, then smallest set number. Use the simulated board after earlier layers.
   select s.set_no,b,capacity.free into target,victim,vacant_before from public.cl_web_sets s
    cross join lateral jsonb_array_elements(board) b
    cross join lateral (select jsonb_array_length(c.members)-count(distinct card.name)::int as free
      from jsonb_array_elements(board) occupied cross join lateral jsonb_array_elements_text(occupied->'member_ids') card(name)
      where (occupied->>'set_no')::int=s.set_no) capacity
    where s.car_id=cid and s.state='open' and (b->>'set_no')::int=s.set_no and b->>'uid'<>actor
     and group_ids @> (b->'member_ids') and jsonb_array_length(group_ids)>jsonb_array_length(b->'member_ids')
     and not exists(select from jsonb_array_elements(board) other where (other->>'set_no')::int=s.set_no
       and other->>'uid'<>b->>'uid' and (other->'member_ids') ?| picks)
    order by capacity.free desc,s.set_no asc limit 1;
   if target is not null then
    select coalesce(jsonb_agg(b order by ord),'[]') into board from jsonb_array_elements(board) with ordinality e(b,ord)
     where not ((b->>'set_no')::int=target and b->>'uid'=victim->>'uid');
    select s.set_no into destination from public.cl_web_sets s where s.car_id=cid and s.state='open' and s.set_no<>target
     and not exists(select from jsonb_array_elements(board) b where (b->>'set_no')::int=s.set_no
      and (b->'member_ids') ?| array(select jsonb_array_elements_text(victim->'member_ids')))
     order by s.set_no limit 1;
    if destination is not null then
     board:=public.cl_web_e1105_board_add(board,destination,victim->>'uid',victim->>'name',victim->'member_ids',c.members);
    end if;
   end if;
  end if;
  if target is not null then
   split_steps:=jsonb_build_array(jsonb_build_object('member_ids',group_ids,'set_no',target,
    'kind',case when victim is null then 'VACANT' else 'SQUEEZE' end,'victim',victim,'destination',destination));
  else
   -- No legal whole placement: plan only real vacancies. All-or-nothing for this layer.
   allocation:='{}';
   foreach member in array picks loop
    select s.set_no into target from public.cl_web_sets s
     where s.car_id=cid and (s.state='open' or (s.state='locked' and s.accept_vacancies))
      and not exists(select from jsonb_array_elements(board) b where (b->>'set_no')::int=s.set_no and (b->'member_ids') ? member)
     -- Prefer already used/own sets, then smallest set number. Never displace another claim.
     order by (allocation ? s.set_no::text or exists(select from jsonb_array_elements(board) b
      where (b->>'set_no')::int=s.set_no and b->>'uid'=actor)) desc,s.set_no limit 1;
    if target is null then allocation:=null;exit;end if;
    allocation:=jsonb_set(allocation,array[target::text],coalesce(allocation->target::text,'[]')||jsonb_build_array(member),true);
   end loop;
   if allocation is null then
    split_steps:=jsonb_build_array(jsonb_build_object('member_ids',group_ids,'kind','REJECTED'));
   else
    for allocation_row in select key,value from jsonb_each(allocation) order by key::int loop
     split_steps:=split_steps||jsonb_build_array(jsonb_build_object('member_ids',allocation_row.value,'set_no',allocation_row.key::int,'kind','VACANT','split',true));
    end loop;
   end if;
  end if;
  for step in select value from jsonb_array_elements(split_steps) loop
   public_row:=step-'victim'-'destination';
   if step->>'kind'='SQUEEZE' then public_row:=public_row||jsonb_build_object('vacant_before',vacant_before);end if;
   if step->>'kind'<>'REJECTED' then
    target:=(step->>'set_no')::int;
    board:=public.cl_web_e1105_board_add(board,target,actor,actor_name,step->'member_ids',c.members);
    price:=price+(select sum((m->>'price_cents')::bigint) from jsonb_array_elements(c.members) m where (step->'member_ids') ? (m->>'name'));
    accepted:=accepted+jsonb_array_length(step->'member_ids');
    public_row:=public_row||jsonb_build_object('auto_locked',exists(select from public.cl_web_sets s where s.car_id=cid and s.set_no=target and s.state='locked' and s.accept_vacancies),
     'victim',case when step->>'kind'='SQUEEZE' then jsonb_build_object('claim_id',step#>'{victim,id}','user_name',step#>'{victim,name}','member_ids',step#>'{victim,member_ids}','move_to_set',step->'destination') else null end);
   end if;
   steps:=steps||jsonb_build_array(step);
   results:=results||jsonb_build_array(public_row);
  end loop;
 end loop;
 return jsonb_build_object('steps',steps,'results',results,'accepted_count',accepted,'price_cents',price);
end $plan$;
revoke all on function public.cl_web_e1105_plan(uuid,text,jsonb) from public,anon,authenticated;

-- Replace only the claim branch of the currently installed B2 RPC; retain all
-- unrelated E1/C2 guards, access checks, cancellation, locking and billing code.
do $migration$
declare
 f text:=pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure);
 a text:=$anchor$  if p_action in ('claims.preview','claims.confirm') then$anchor$;
 z text:=$anchor$  if p_action='sets.expand' then$anchor$;
 n text:=$name$'user_name',pr.nickname,'member_ids',cl.member_ids$name$;
 cache_old text:=replace($cache$    select response into cached from public.cl_web_b2_commands where cl_web_b2_commands.command_id=request_id and cl_web_b2_commands.actor_uid=actor;
    if cached is not null then return cached; end if;$cache$, E'\r\n', E'\n');
 cache_new text:=replace($cache$    select jsonb_build_object('action',b.action,'response',b.response) into cached from public.cl_web_b2_commands b where b.command_id=request_id and b.actor_uid=actor;
    if cached is not null then
     if cached->>'action'<>'claims.confirm' then raise exception 'INVALID_REQUEST';end if;
     cached:=cached->'response';
     if cached ? '_claim_request' and cached->'_claim_request' is distinct from jsonb_build_object('car_id',car.id,'quantities',p->'quantities','revision',p->'revision','digest',p->'digest') then raise exception 'INVALID_REQUEST';end if;
     return cached-'_claim_request';
     end if;$cache$, E'\r\n', E'\n');
 start_at int; end_at int;
 replacement text:=$claim$
  if p_action in ('claims.preview','claims.confirm') then
   declare
    planned jsonb; step jsonb; row_result jsonb; preview_digest text; actual_victim public.cl_web_claims%rowtype; step_index int:=0;
   begin
    planned:=public.cl_web_e1105_plan(car.id,actor,p->'quantities');
    preview_digest:=md5(jsonb_build_object('version','E1.10.5','car_id',car.id,'actor',actor,'revision',revision_now,'plan',planned)::text);
    if p_action='claims.preview' then
     return (planned-'steps')||jsonb_build_object('revision',revision_now,'digest',preview_digest);
    end if;
    if (p->>'revision')::bigint is distinct from revision_now or p->>'digest' is distinct from preview_digest then raise exception 'STALE_PREVIEW';end if;
    if (planned->>'accepted_count')::int=0 then raise exception 'NO_VALID_GROUP';end if;
    -- The outer RPC already holds the car row lock and checked the command cache.
    -- Commit exactly the verified plan. Any inconsistency rolls back every step.
    results:='[]';events:='[]';
    for step in select value from jsonb_array_elements(planned->'steps') loop
     row_result:=planned->'results'->step_index;step_index:=step_index+1;
     if step->>'kind'='REJECTED' then results:=results||jsonb_build_array(row_result);continue;end if;
     if clock_timestamp()>=car.cutoff then raise exception 'CAR_CLOSED';end if;
     group_ids:=step->'member_ids';target_set:=(step->>'set_no')::int;
     if not exists(select from public.cl_web_sets s where s.car_id=car.id and s.set_no=target_set and (s.state='open' or (s.state='locked' and s.accept_vacancies))) then raise exception 'STALE_PREVIEW';end if;
     if step->>'kind'='SQUEEZE' then
      victim_user:=step#>>'{victim,uid}';victim_members:=step#>'{victim,member_ids}';
      destination_set:=(step->>'destination')::int;
      select cl.* into actual_victim from public.cl_web_claims cl
       where cl.car_id=car.id and cl.set_no=target_set and cl.user_uid=victim_user and cl.status='ACTIVE' for update;
      if not found or actual_victim.member_ids is distinct from victim_members or victim_user=actor
       or not exists(select from public.cl_web_sets s where s.car_id=car.id and s.set_no=target_set and s.state='open') then raise exception 'STALE_PREVIEW';end if;
      victim_id:=actual_victim.id;
      update public.cl_web_claims set status='SQUEEZED',cancelled_at=now() where id=victim_id;
      insert into public.cl_web_claim_events(car_id,claim_id,event_type,actor_uid,payload) values(car.id,victim_id,'SQUEEZED',actor,jsonb_build_object('set_no',target_set));
      if destination_set is not null then
       if not exists(select from public.cl_web_sets s where s.car_id=car.id and s.set_no=destination_set and s.state='open')
        or not public.cl_web_b2_group_fits(car.id,destination_set,victim_members,null) then raise exception 'STALE_PREVIEW';end if;
       update public.cl_web_claims d set member_ids=public.cl_web_b2_union_members(car.members,d.member_ids,victim_members)
        where d.car_id=car.id and d.set_no=destination_set and d.user_uid=victim_user and d.status='ACTIVE';
       if not found then insert into public.cl_web_claims(car_id,set_no,user_uid,member_ids,request_id) values(car.id,destination_set,victim_user,victim_members,request_id);end if;
       perform public.cl_web_b2_set_formed(car.id,destination_set,member_count);
       insert into public.cl_web_claim_events(car_id,event_type,actor_uid,payload) values(car.id,'SQUEEZED_MOVED',actor,jsonb_build_object('from_set',target_set,'to_set',destination_set,'user_uid',victim_user,'member_ids',victim_members));
      else
       insert into public.cl_web_claim_events(car_id,event_type,actor_uid,payload) values(car.id,'SQUEEZED_CANCELLED',actor,jsonb_build_object('set_no',target_set,'user_uid',victim_user,'member_ids',victim_members));
      end if;
     end if;
     if not public.cl_web_b2_group_fits(car.id,target_set,group_ids,null) then raise exception 'STALE_PREVIEW';end if;
     select cl.id,cl.member_ids into own_id,own_members from public.cl_web_claims cl
      where cl.car_id=car.id and cl.set_no=target_set and cl.user_uid=actor and cl.status='ACTIVE' for update;
     if own_id is null then
      insert into public.cl_web_claims(car_id,set_no,user_uid,member_ids,request_id) values(car.id,target_set,actor,group_ids,request_id) returning id into own_id;
     else
      update public.cl_web_claims set member_ids=public.cl_web_b2_union_members(car.members,own_members,group_ids) where id=own_id;
     end if;
     perform public.cl_web_b2_set_formed(car.id,target_set,member_count);
     results:=results||jsonb_build_array((row_result-'victim')||jsonb_build_object('claim_id',own_id));
    end loop;
    if exists(select from jsonb_array_elements(results) r where r->>'auto_locked'='true') then
     late_billing:=public.cl_web_c2_bill_late(car.id,actor,results);
    end if;
    update public.cl_web_cars set revision=revision+1 where id=car.id;
    group_result:=jsonb_build_object('revision',revision_now+1,'results',results,'events',events,'billing',late_billing);
    insert into public.cl_web_b2_commands(command_id,actor_uid,action,response) values(request_id,actor,p_action,group_result||jsonb_build_object('_claim_request',jsonb_build_object('car_id',car.id,'quantities',p->'quantities','revision',p->'revision','digest',p->'digest')));
    return group_result;
   end;
  end if;

$claim$;
begin
 if position('public.cl_web_e1105_plan(car.id,actor' in f)>0 then return;end if;
 start_at:=position(a in f);end_at:=position(z in f);
 if start_at=0 or end_at<=start_at or cardinality(string_to_array(f,a))<>2 or cardinality(string_to_array(f,z))<>2
  or cardinality(string_to_array(f,n))<>2 or position('cl_web_e1_close(actor,null)' in f)=0
  or position('cl_web_c2_bill_late' in f)=0 or position('request_id:=(p->>''commandId'')::uuid' in f)=0
 then raise exception 'E1.10.5 B2 baseline mismatch';end if;
 f:=substring(f for start_at-1)||replacement||substring(f from end_at);
 -- Scope new idempotency receipts to the original car, quantities and preview.
 -- Legacy claim receipts are still returned on retry; never repeat their write.
 -- The E1.10.3 command-retry guard is inside the claim branch that was
 -- replaced above. Only the outer legacy receipt lookup remains here.
 if cardinality(string_to_array(f,cache_old))<>2 then raise exception 'E1.10.5 cache baseline mismatch';end if;
 f:=replace(f,cache_old,cache_new);
 -- Alias numbers identify different accounts only; never expose internal UID or a claim ID as a nickname.
 f:=replace(f,n,n||$alias$,'board_name_no',case when cl.status='ACTIVE' then (
  select case when count(distinct h.user_uid)>1 then count(distinct h.user_uid) filter (where h.user_uid<=cl.user_uid) end
  from public.cl_web_claims h join public.cl_profiles hp on hp.uid=h.user_uid
  where h.car_id=cl.car_id and h.status='ACTIVE' and hp.nickname=pr.nickname
 ) end$alias$);
 execute f;
end $migration$;
rollback;
