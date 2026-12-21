-- B2 additive migration for real claiming, automatic placement, squeeze, formation and locking.
-- This migration keeps cl_web_b1 and all B1 data intact.
begin;

alter table public.cl_web_cars add column if not exists revision bigint not null default 0;
alter table public.cl_web_sets add column if not exists formed_at timestamptz;
alter table public.cl_web_sets add column if not exists locked_at timestamptz;
alter table public.cl_web_sets add column if not exists accept_vacancies boolean not null default false;
alter table public.cl_web_sets add column if not exists late_pay_seconds bigint;
alter table public.cl_web_sets add column if not exists late_pay_instruction text not null default '';
do $$ begin
  alter table public.cl_web_sets drop constraint if exists cl_web_sets_state_check;
  alter table public.cl_web_sets add constraint cl_web_sets_state_check check (state in ('open','formed','locked','cancelled','partial_cancelled'));
exception when duplicate_object then null; end $$;

create table if not exists public.cl_web_claims (
  id uuid primary key default gen_random_uuid(),
  car_id uuid not null references public.cl_web_cars(id),
  set_no int not null,
  user_uid text not null references public.cl_profiles(uid),
  member_ids jsonb not null check (jsonb_typeof(member_ids)='array' and jsonb_array_length(member_ids)>0),
  request_id uuid not null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','SQUEEZED','CANCELLED','MOVED')),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancel_reason text
);
create unique index if not exists cl_web_claim_active_user_set_idx
  on public.cl_web_claims(car_id,set_no,user_uid) where status='ACTIVE';
create index if not exists cl_web_claim_car_set_idx on public.cl_web_claims(car_id,set_no,status);
create index if not exists cl_web_claim_user_history_idx on public.cl_web_claims(user_uid,created_at,car_id);
create index if not exists cl_web_car_owner_created_idx on public.cl_web_cars(owner_uid,created_at);

create table if not exists public.cl_web_claim_events (
  id uuid primary key default gen_random_uuid(),
  car_id uuid not null references public.cl_web_cars(id),
  claim_id uuid,
  event_type text not null,
  actor_uid text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists cl_web_claim_event_car_idx on public.cl_web_claim_events(car_id,created_at);

create table if not exists public.cl_web_b2_commands (
  command_id uuid not null,
  actor_uid text not null,
  action text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key(command_id,actor_uid)
);

do $$ declare t text; begin
  foreach t in array array['cl_web_claims','cl_web_claim_events','cl_web_b2_commands'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public, anon, authenticated',t);
  end loop;
end $$;

create or replace function public.cl_web_b2_union_members(car_members jsonb,left_ids jsonb,right_ids jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(to_jsonb(x.value->>'name') order by x.ord),'[]'::jsonb)
  from jsonb_array_elements(car_members) with ordinality as x(value,ord)
  where (left_ids || right_ids) ? (x.value->>'name');
$$;

create or replace function public.cl_web_b2_group_fits(p_car uuid,p_set int,p_group jsonb,p_exclude_user text default null)
returns boolean language sql stable as $$
  select not exists (
    select 1
    from public.cl_web_claims c
    cross join lateral jsonb_array_elements_text(c.member_ids) as m(name)
    where c.car_id=p_car and c.set_no=p_set and c.status='ACTIVE'
      and (p_exclude_user is null or c.user_uid<>p_exclude_user)
      and p_group ? m.name
  );
$$;

create or replace function public.cl_web_b2_set_formed(p_car uuid,p_set int,p_member_count int)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare used int;
begin
  select count(distinct m.name) into used
  from public.cl_web_claims c
  cross join lateral jsonb_array_elements_text(c.member_ids) as m(name)
  where c.car_id=p_car and c.set_no=p_set and c.status='ACTIVE';
  if used=p_member_count then
    update public.cl_web_sets set state='formed',formed_at=coalesce(formed_at,now())
    where car_id=p_car and set_no=p_set and state='open';
  end if;
end $$;

create or replace function public.cl_web_b2(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  actor text:=auth.uid()::text;
  car public.cl_web_cars%rowtype;
  car_id uuid;
  set_no int;
  cancel_set_no int;
  member_count int;
  revision_now bigint;
  q jsonb;
  group_ids jsonb;
  groups jsonb:='[]'::jsonb;
  results jsonb:='[]'::jsonb;
  events jsonb:='[]'::jsonb;
  group_result jsonb;
  cmd_id uuid;
  layer int;
  max_qty int:=0;
  qty int;
  m jsonb;
  member_name text;
  target_set int;
  victim_id uuid;
  victim_user text;
  victim_members jsonb;
  destination_set int;
  own_id uuid;
  own_members jsonb;
  merged_members jsonb;
  request_id uuid;
  command_id uuid;
  cached jsonb;
  price_cents bigint:=0;
  accepted_count int:=0;
  set_ids jsonb;
  chosen_set int;
  chosen_state text;
  reason text;
  reduce_target int;
  reduce_count int;
  reduce_ids jsonb;
  reduce_all boolean;
  reducible_count int;
  expand_count int;
  late_billing jsonb:='{"issued":0,"count":0}'::jsonb;
  max_set_no int;
begin
  if actor is null or actor='' or auth.role() is distinct from 'authenticated' or coalesce(auth.jwt()->>'is_anonymous','false')='true' then
    raise exception '请先登录';
  end if;
  if not exists(select 1 from public.cl_beta_allowed where uid=actor) then raise exception '此账号尚未获得内测资格'; end if;
  if not exists(select 1 from public.cl_profiles where uid=actor) then raise exception '请先设置昵称'; end if;

  if p_action='list' then
    -- A persisted successful claim establishes the relationship, even if later cancelled or squeezed.
    return coalesce((with followed as (
      select distinct on (hc.owner_uid) hc.owner_uid,h.created_at as first_claim_at,hc.id as owner_ref
      from public.cl_web_claims h join public.cl_web_cars hc on hc.id=h.car_id
      where h.user_uid=actor and hc.owner_uid<>actor
      order by hc.owner_uid,h.created_at,h.id
    )
    select jsonb_agg(jsonb_build_object(
      'id',c.id,'title',c.title,'artist',c.artist,'set_count',c.set_count,'total_cents',c.total_cents,
      'cutoff',c.cutoff,'is_owner',c.owner_uid=actor,'owner_name',pr.nickname,
      'revision',c.revision,
      'is_participant',exists(select 1 from public.cl_web_claims h where h.car_id=c.id and h.user_uid=actor),
      'is_invited',exists(select 1 from public.cl_web_car_access a where a.car_id=c.id and a.user_uid=actor),
      'followed_owner_ref',f.owner_ref,
      'is_followed_new',coalesce(c.created_at>=f.first_claim_at,false),
      'formed_count',(select count(*) from public.cl_web_sets s where s.car_id=c.id and s.state='formed'),
      'locked_count',(select count(*) from public.cl_web_sets s where s.car_id=c.id and s.state='locked')
    ) order by c.created_at desc,c.id)
    from public.cl_web_cars c join public.cl_profiles pr on pr.uid=c.owner_uid
    left join followed f on f.owner_uid=c.owner_uid
    where c.owner_uid=actor or f.owner_ref is not null
      or exists(select 1 from public.cl_web_car_access a where a.car_id=c.id and a.user_uid=actor)
      or exists(select 1 from public.cl_web_claims h where h.car_id=c.id and h.user_uid=actor)),'[]'::jsonb);
  end if;

  if p_action='join' then
    -- A car ID alone is not an invitation.
    select c.id into car_id from public.cl_web_cars c where c.invite=(p->>'invite')::uuid;
    if car_id is null then raise exception '邀请链接无效'; end if;
    insert into public.cl_web_car_access(car_id,user_uid) values(car_id,actor) on conflict do nothing;
    return jsonb_build_object('id',car_id);
  end if;

  if p_action='detail' then
    car_id:=(p->>'id')::uuid;
    select c.* into car from public.cl_web_cars c where c.id=car_id and
      (c.owner_uid=actor or exists(select 1 from public.cl_web_car_access a where a.car_id=c.id and a.user_uid=actor)
      or exists(select 1 from public.cl_web_claims h join public.cl_web_cars hc on hc.id=h.car_id
        where h.user_uid=actor and (h.car_id=c.id or hc.owner_uid=c.owner_uid)));
    if not found then raise exception '无权查看此车次，请通过邀请链接进入'; end if;
    return (to_jsonb(car)-'owner_uid'-'request_id'-'invite')||jsonb_build_object(
      'invite',car.invite, -- All authorized viewers may share this invitation.
      'is_owner',car.owner_uid=actor,
      'owner_name',(select nickname from public.cl_profiles where uid=car.owner_uid),
      'face_id',(select f.id from public.cl_web_faces f where f.car_id=car.id),
      'face',(select f.content from public.cl_web_faces f where f.car_id=car.id),
      'sets',coalesce((select jsonb_agg(jsonb_build_object('no',s.set_no,'state',s.state,'formed_at',s.formed_at,'locked_at',s.locked_at,'accept_vacancies',s.accept_vacancies and car.cutoff>now()) order by s.set_no) from public.cl_web_sets s where s.car_id=car.id),'[]'::jsonb),
      'claims',coalesce((select jsonb_agg(jsonb_build_object('id',cl.id,'set_no',cl.set_no,'user_name',pr.nickname,'member_ids',cl.member_ids,'status',cl.status,'created_at',cl.created_at) order by cl.set_no,cl.created_at)
        from public.cl_web_claims cl join public.cl_profiles pr on pr.uid=cl.user_uid where cl.car_id=car.id),'[]'::jsonb)
    );
  end if;

  car_id:=(p->>'carId')::uuid;
  select c.* into car from public.cl_web_cars c where c.id=car_id and
    (c.owner_uid=actor or exists(select 1 from public.cl_web_car_access a where a.car_id=c.id and a.user_uid=actor)
      or exists(select 1 from public.cl_web_claims h join public.cl_web_cars hc on hc.id=h.car_id
        where h.user_uid=actor and (h.car_id=c.id or hc.owner_uid=c.owner_uid)));
  if not found then raise exception '无权查看此车次，请通过邀请链接进入'; end if;
  if p_action='sets.lock' and to_regprocedure('public.cl_web_c2_bill_late(uuid,text,jsonb)') is not null then
    return public.cl_web_c2('sets.lock',p);
  end if;
  if p_action in ('claims.confirm','sets.lock','sets.reduce','orders.cancel','sets.cutoff','sets.expand') then
    select c.* into car from public.cl_web_cars c where c.id=car_id for update;
  end if;
  if p_action='claims.confirm' then
    request_id:=(p->>'commandId')::uuid;
    if request_id is null then raise exception 'INVALID_REQUEST'; end if;
    select response into cached from public.cl_web_b2_commands where cl_web_b2_commands.command_id=request_id and cl_web_b2_commands.actor_uid=actor;
    if cached is not null then return cached; end if;
  end if;
  member_count:=jsonb_array_length(car.members);
  revision_now:=car.revision;
  if (car.set_count=0 or now()>=car.cutoff) and p_action in ('claims.preview','claims.confirm') then raise exception 'CAR_CLOSED'; end if;

  if p_action in ('claims.preview','claims.confirm') then
    q:=p->'quantities';
    if jsonb_typeof(q) is distinct from 'object' then raise exception 'INVALID_QUANTITY'; end if;
    select coalesce(max((value)::int),0) into max_qty from jsonb_each_text(q);
    if max_qty<=0 then raise exception 'EMPTY_CLAIM'; end if;
    for layer in 1..max_qty loop
      group_ids:='[]'::jsonb;
      for m in select value from jsonb_array_elements(car.members) loop
        member_name:=m->>'name'; qty:=coalesce((q->>member_name)::int,0);
        if qty<0 or qty>100 then raise exception 'INVALID_QUANTITY'; end if;
        if qty>=layer then group_ids:=group_ids||jsonb_build_array(member_name); end if;
      end loop;
      if jsonb_array_length(group_ids)=0 then continue; end if;
      target_set:=null; victim_id:=null; victim_user:=null; victim_members:=null;
      -- Append to the earliest existing incomplete set of this member.
      select s.set_no into target_set from public.cl_web_sets s
      where s.car_id=car.id and (s.state='open' or (s.state='locked' and s.accept_vacancies))
        and exists(select 1 from public.cl_web_claims own where own.car_id=car.id and own.set_no=s.set_no and own.user_uid=actor and own.status='ACTIVE')
        and public.cl_web_b2_group_fits(car.id,s.set_no,group_ids,null)
        and not exists(select 1 from jsonb_array_elements(results) vr
                       where (vr->>'set_no')::int=s.set_no
                         and exists(select 1 from jsonb_array_elements_text(vr->'member_ids') vm(name)
                                    where group_ids ? vm.name))
      order by s.set_no limit 1;
      if target_set is null then
        select s.set_no into target_set from public.cl_web_sets s
        where s.car_id=car.id and (s.state='open' or (s.state='locked' and s.accept_vacancies)) and public.cl_web_b2_group_fits(car.id,s.set_no,group_ids,null)
          and not exists(select 1 from jsonb_array_elements(results) vr
                         where (vr->>'set_no')::int=s.set_no
                           and exists(select 1 from jsonb_array_elements_text(vr->'member_ids') vm(name)
                                      where group_ids ? vm.name))
        order by s.set_no limit 1;
      end if;
      if target_set is null and car.seat_rule='squeeze' then
        select s.set_no,cl.id,cl.user_uid,cl.member_ids into target_set,victim_id,victim_user,victim_members
        from public.cl_web_sets s join public.cl_web_claims cl on cl.car_id=s.car_id and cl.set_no=s.set_no and cl.status='ACTIVE'
        where s.car_id=car.id and s.state='open'
          and (select count(distinct x.id) from public.cl_web_claims x cross join lateral jsonb_array_elements_text(x.member_ids) z(name)
               where x.car_id=car.id and x.set_no=s.set_no and x.status='ACTIVE' and group_ids ? z.name)=1
          and cl.user_uid<>actor and not exists(select 1 from jsonb_array_elements_text(cl.member_ids) z(name) where not group_ids ? z.name)
          and not exists(select 1 from jsonb_array_elements(results) vr
                         where (vr->>'set_no')::int=s.set_no
                           and exists(select 1 from jsonb_array_elements_text(vr->'member_ids') vm(name)
                                      where group_ids ? vm.name))
          and exists(select 1 from jsonb_array_elements_text(group_ids) z(name)
                     where not exists(select 1 from public.cl_web_claims x where x.car_id=car.id and x.set_no=s.set_no and x.status='ACTIVE' and x.member_ids ? z.name))
        order by s.set_no limit 1;
      end if;
      if target_set is null then
        results:=results||jsonb_build_array(jsonb_build_object('member_ids',group_ids,'kind','REJECTED'));
      else
        price_cents:=price_cents+(select coalesce(sum((value->>'price_cents')::int),0) from jsonb_array_elements(car.members) where group_ids ? (value->>'name'));
        accepted_count:=accepted_count+jsonb_array_length(group_ids);
        results:=results||jsonb_build_array(jsonb_build_object('member_ids',group_ids,'kind',case when victim_id is null then 'VACANT' else 'SQUEEZE' end,'set_no',target_set,'auto_locked',exists(select 1 from public.cl_web_sets s where s.car_id=car.id and s.set_no=target_set and s.state='locked' and s.accept_vacancies),'victim',case when victim_id is null then null else jsonb_build_object('claim_id',victim_id,'user_name',(select nickname from public.cl_profiles where uid=victim_user),'member_ids',victim_members) end));
      end if;
    end loop;
    if p_action='claims.preview' then
      return jsonb_build_object('revision',revision_now,'results',results,'price_cents',price_cents,'accepted_count',accepted_count,'digest',md5(jsonb_build_object('car_id',car.id,'actor',actor,'revision',revision_now,'results',results)::text));
    end if;
    -- A preview is a user-confirmed placement, not merely a display hint.
    if (p->>'revision')::bigint is distinct from revision_now then raise exception 'STALE_PREVIEW'; end if;
    if p->>'digest' is distinct from md5(jsonb_build_object('car_id',car.id,'actor',actor,'revision',revision_now,'results',results)::text) then raise exception 'STALE_PREVIEW'; end if;
    request_id:=(p->>'commandId')::uuid;
    if request_id is null then raise exception 'INVALID_REQUEST'; end if;
    select response into cached from public.cl_web_b2_commands where cl_web_b2_commands.command_id=request_id and cl_web_b2_commands.actor_uid=actor;
    if cached is not null then return cached; end if;
    if accepted_count=0 then raise exception 'NO_VALID_GROUP'; end if;

    -- Recompute and commit each layer against the latest locked rows.
    results:='[]'::jsonb; events:='[]'::jsonb; q:=p->'quantities'; max_qty:=0;
    select coalesce(max((value)::int),0) into max_qty from jsonb_each_text(q);
    for layer in 1..max_qty loop
      group_ids:='[]'::jsonb;
      for m in select value from jsonb_array_elements(car.members) loop
        member_name:=m->>'name'; qty:=coalesce((q->>member_name)::int,0); if qty>=layer then group_ids:=group_ids||jsonb_build_array(member_name); end if;
      end loop;
      if jsonb_array_length(group_ids)=0 then continue; end if;
      target_set:=null; victim_id:=null; victim_user:=null; victim_members:=null;
      select s.set_no into target_set from public.cl_web_sets s where s.car_id=car.id and (s.state='open' or (s.state='locked' and s.accept_vacancies))
        and exists(select 1 from public.cl_web_claims own where own.car_id=car.id and own.set_no=s.set_no and own.user_uid=actor and own.status='ACTIVE')
        and public.cl_web_b2_group_fits(car.id,s.set_no,group_ids,null)
        and not exists(select 1 from jsonb_array_elements(results) vr where (vr->>'set_no')::int=s.set_no and exists(select 1 from jsonb_array_elements_text(vr->'member_ids') vm(name) where group_ids ? vm.name)) order by s.set_no limit 1;
      if target_set is null then select s.set_no into target_set from public.cl_web_sets s where s.car_id=car.id and (s.state='open' or (s.state='locked' and s.accept_vacancies)) and public.cl_web_b2_group_fits(car.id,s.set_no,group_ids,null)
        and not exists(select 1 from jsonb_array_elements(results) vr where (vr->>'set_no')::int=s.set_no and exists(select 1 from jsonb_array_elements_text(vr->'member_ids') vm(name) where group_ids ? vm.name)) order by s.set_no limit 1; end if;
      if target_set is null and car.seat_rule='squeeze' then
        select s.set_no,cl.id,cl.user_uid,cl.member_ids into target_set,victim_id,victim_user,victim_members from public.cl_web_sets s join public.cl_web_claims cl on cl.car_id=s.car_id and cl.set_no=s.set_no and cl.status='ACTIVE'
        where s.car_id=car.id and s.state='open'
          and (select count(distinct x.id) from public.cl_web_claims x cross join lateral jsonb_array_elements_text(x.member_ids) z(name) where x.car_id=car.id and x.set_no=s.set_no and x.status='ACTIVE' and group_ids ? z.name)=1
          and cl.user_uid<>actor and not exists(select 1 from jsonb_array_elements_text(cl.member_ids) z(name) where not group_ids ? z.name)
          and not exists(select 1 from jsonb_array_elements(results) vr where (vr->>'set_no')::int=s.set_no and exists(select 1 from jsonb_array_elements_text(vr->'member_ids') vm(name) where group_ids ? vm.name))
          and exists(select 1 from jsonb_array_elements_text(group_ids) z(name) where not exists(select 1 from public.cl_web_claims x where x.car_id=car.id and x.set_no=s.set_no and x.status='ACTIVE' and x.member_ids ? z.name)) order by s.set_no limit 1;
      end if;
      if target_set is null then results:=results||jsonb_build_array(jsonb_build_object('member_ids',group_ids,'kind','REJECTED')); continue; end if;
      if victim_id is not null then
        update public.cl_web_claims set status='SQUEEZED',cancelled_at=now() where id=victim_id;
        insert into public.cl_web_claim_events(car_id,claim_id,event_type,actor_uid,payload) values(car.id,victim_id,'SQUEEZED',actor,jsonb_build_object('set_no',target_set));
        destination_set:=null;
        select s.set_no into destination_set from public.cl_web_sets s where s.car_id=car.id and s.state='open' and s.set_no<>target_set and public.cl_web_b2_group_fits(car.id,s.set_no,victim_members,null) order by s.set_no limit 1;
        if destination_set is not null then
          update public.cl_web_claims d set member_ids=public.cl_web_b2_union_members(car.members,d.member_ids,victim_members)
          where d.car_id=car.id and d.set_no=destination_set and d.user_uid=victim_user and d.status='ACTIVE';
          if not found then insert into public.cl_web_claims(car_id,set_no,user_uid,member_ids,request_id) values(car.id,destination_set,victim_user,victim_members,request_id); end if;
          perform public.cl_web_b2_set_formed(car.id,destination_set,member_count);
          insert into public.cl_web_claim_events(car_id,event_type,actor_uid,payload) values(car.id,'SQUEEZED_MOVED',actor,jsonb_build_object('from_set',target_set,'to_set',destination_set,'user_uid',victim_user,'member_ids',victim_members));
        else
          insert into public.cl_web_claim_events(car_id,event_type,actor_uid,payload) values(car.id,'SQUEEZED_CANCELLED',actor,jsonb_build_object('set_no',target_set,'user_uid',victim_user,'member_ids',victim_members));
        end if;
      end if;
      own_id:=null; own_members:=null;
      select cl0.id,cl0.member_ids into own_id,own_members from public.cl_web_claims cl0 where cl0.car_id=car.id and cl0.set_no=target_set and cl0.user_uid=actor and cl0.status='ACTIVE' for update;
      merged_members:=case when own_id is null then group_ids else public.cl_web_b2_union_members(car.members,own_members,group_ids) end;
      if own_id is null then insert into public.cl_web_claims(car_id,set_no,user_uid,member_ids,request_id) values(car.id,target_set,actor,merged_members,request_id) returning id into own_id;
      else update public.cl_web_claims set member_ids=merged_members where id=own_id; end if;
      perform public.cl_web_b2_set_formed(car.id,target_set,member_count);
      results:=results||jsonb_build_array(jsonb_build_object('member_ids',group_ids,'kind',case when victim_id is null then 'VACANT' else 'SQUEEZE' end,'set_no',target_set,'claim_id',own_id,'auto_locked',exists(select 1 from public.cl_web_sets s where s.car_id=car.id and s.set_no=target_set and s.state='locked' and s.accept_vacancies)));
    end loop;
    if exists(select 1 from jsonb_array_elements(results) r where r->>'auto_locked'='true') then
      late_billing:=public.cl_web_c2_bill_late(car.id,actor,results);
    end if;
    update public.cl_web_cars set revision=revision+1 where id=car.id;
    group_result:=jsonb_build_object('revision',revision_now+1,'results',results,'events',events,'billing',late_billing);
    insert into public.cl_web_b2_commands(command_id,actor_uid,action,response) values(request_id,actor,p_action,group_result);
    return group_result;
  end if;

  if p_action='sets.expand' then
    if car.owner_uid<>actor then raise exception 'FORBIDDEN'; end if;
    cmd_id:=(p->>'commandId')::uuid;
    if cmd_id is null then raise exception 'INVALID_REQUEST'; end if;
    select b.response into cached from public.cl_web_b2_commands b where b.command_id=cmd_id and b.actor_uid=actor and b.action='sets.expand';
    if cached is not null then
      if cached->>'car_id' is distinct from car.id::text or cached->>'added_count' is distinct from p->>'addCount' then raise exception 'INVALID_REQUEST'; end if;
      return cached;
    end if;
    if car.set_count=0 or clock_timestamp()>=car.cutoff then raise exception 'CAR_CLOSED'; end if;
    if coalesce(p->>'addCount','') !~ '^[1-9][0-9]{0,2}$' then raise exception 'INVALID_EXPAND'; end if;
    expand_count:=(p->>'addCount')::int;
    if car.set_count+expand_count>100 then raise exception 'INVALID_EXPAND'; end if;
    select coalesce(max(s.set_no),0) into max_set_no from public.cl_web_sets s where s.car_id=car.id;
    insert into public.cl_web_sets(car_id,set_no,state) select car.id,g.n,'open' from generate_series(max_set_no+1,max_set_no+expand_count) as g(n);
    update public.cl_web_cars c set set_count=c.set_count+expand_count,revision=c.revision+1 where c.id=car.id;
    group_result:=jsonb_build_object('ok',true,'car_id',car.id,'added_count',expand_count,'new_count',car.set_count+expand_count,'from_set',max_set_no+1,'to_set',max_set_no+expand_count,'revision',revision_now+1);
    insert into public.cl_web_b2_commands(command_id,actor_uid,action,response) values(cmd_id,actor,p_action,group_result);
    return group_result;
  end if;

  if p_action='sets.reduce' then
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
        from (select s.set_no,case when s.formed_at is null then 0 else 1 end as priority,s.formed_at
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
      update public.cl_web_sets s0 set state='cancelled',accept_vacancies=false where s0.car_id=car.id and s0.set_no=chosen_set;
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

  if p_action='sets.lock' then
    if car.owner_uid<>actor then raise exception 'FORBIDDEN'; end if;
    set_ids:=p->'setIds'; if jsonb_typeof(set_ids) is distinct from 'array' or jsonb_array_length(set_ids)=0 then raise exception 'INVALID_LOCK'; end if;
    cmd_id:=(p->>'commandId')::uuid; if cmd_id is null then raise exception 'INVALID_REQUEST'; end if;
    select b.response into cached from public.cl_web_b2_commands b where b.command_id=cmd_id and b.actor_uid=actor; if cached is not null then return cached; end if;
    for chosen_set in select (value)::int from jsonb_array_elements_text(set_ids) loop
      select state into chosen_state from public.cl_web_sets s0 where s0.car_id=car.id and s0.set_no=chosen_set for update;
      if chosen_state is distinct from 'formed' then raise exception 'NOT_FORMED'; end if;
      update public.cl_web_sets s0 set state='locked',locked_at=now() where s0.car_id=car.id and s0.set_no=chosen_set;
    end loop;
    update public.cl_web_cars set revision=revision+1 where id=car.id;
    group_result:=jsonb_build_object('ok',true,'revision',revision_now+1,'set_ids',set_ids);
    insert into public.cl_web_b2_commands(command_id,actor_uid,action,response) values(cmd_id,actor,p_action,group_result);
    return group_result;
  end if;

  if p_action='orders.cancel' then
    request_id:=(p->>'commandId')::uuid; reason:=btrim(coalesce(p->>'reason',''));
    if reason='' then raise exception 'CANCEL_REASON_REQUIRED'; end if;
    select cl.set_no,cl.user_uid,s.state into cancel_set_no,victim_user,chosen_state from public.cl_web_claims cl join public.cl_web_sets s on s.car_id=cl.car_id and s.set_no=cl.set_no where cl.id=(p->>'claimId')::uuid and cl.car_id=car.id and cl.status='ACTIVE' for update;
    if cancel_set_no is null then raise exception 'ORDER_NOT_FOUND'; end if;
    if actor<>car.owner_uid and not (actor=victim_user and car.return_rule='before_formed' and chosen_state='open') then raise exception 'FORBIDDEN'; end if;
    update public.cl_web_claims set status='CANCELLED',cancelled_at=now(),cancel_reason=reason where id=(p->>'claimId')::uuid;
    if chosen_state in ('formed','locked') then update public.cl_web_sets s set state='partial_cancelled',accept_vacancies=false where s.car_id=car.id and s.set_no=cancel_set_no; end if;
    insert into public.cl_web_claim_events(car_id,claim_id,event_type,actor_uid,payload) values(car.id,(p->>'claimId')::uuid,'CANCELLED',actor,jsonb_build_object('reason',reason));
    update public.cl_web_cars set revision=revision+1 where id=car.id;
    return jsonb_build_object('ok',true,'revision',revision_now+1);
  end if;

  if p_action='sets.cutoff' then
    if car.owner_uid<>actor then raise exception 'FORBIDDEN'; end if;
    update public.cl_web_sets s0 set accept_vacancies=false where s0.car_id=car.id and s0.accept_vacancies and car.cutoff<=now();
    for chosen_set in select s0.set_no from public.cl_web_sets s0 where s0.car_id=car.id and s0.state='open' and car.cutoff<=now() for update loop
      update public.cl_web_claims cl0 set status='CANCELLED',cancelled_at=now(),cancel_reason='CUTOFF' where cl0.car_id=car.id and cl0.set_no=chosen_set and cl0.status='ACTIVE';
      update public.cl_web_sets s0 set state='cancelled',accept_vacancies=false where s0.car_id=car.id and s0.set_no=chosen_set;
      insert into public.cl_web_claim_events(car_id,event_type,actor_uid,payload) values(car.id,'CUTOFF_CANCELLED',actor,jsonb_build_object('set_no',chosen_set));
    end loop;
    update public.cl_web_cars set revision=revision+1 where id=car.id;
    return jsonb_build_object('ok',true,'revision',revision_now+1);
  end if;
  raise exception '此阶段未开放该操作';
end $$;

create or replace function public.cl_web_b2_cutoff_job()
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  c public.cl_web_cars%rowtype;
  chosen_set int;
  affected_cars int:=0;
  affected_sets int:=0;
  closed_vacancies boolean;
begin
  for c in select * from public.cl_web_cars where cutoff<=now() order by cutoff for update loop
    update public.cl_web_sets s set accept_vacancies=false where s.car_id=c.id and s.accept_vacancies;
    closed_vacancies:=found;
    for chosen_set in select set_no from public.cl_web_sets where car_id=c.id and state='open' for update loop
      insert into public.cl_web_claim_events(car_id,claim_id,event_type,actor_uid,payload)
        select c.id,cl.id,'CUTOFF_CANCELLED',c.owner_uid,jsonb_build_object('set_no',chosen_set)
        from public.cl_web_claims cl where cl.car_id=c.id and cl.set_no=chosen_set and cl.status='ACTIVE';
      update public.cl_web_claims set status='CANCELLED',cancelled_at=now(),cancel_reason='CUTOFF'
        where car_id=c.id and set_no=chosen_set and status='ACTIVE';
      update public.cl_web_sets set state='cancelled' where car_id=c.id and set_no=chosen_set;
      affected_sets:=affected_sets+1;
    end loop;
    if found or closed_vacancies then
      update public.cl_web_cars set revision=revision+1 where id=c.id;
      affected_cars:=affected_cars+1;
    end if;
  end loop;
  return jsonb_build_object('ok',true,'cars',affected_cars,'sets',affected_sets);
end $$;

revoke all on function public.cl_web_b2(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_b2(text,jsonb) to authenticated;
revoke all on function public.cl_web_b2_cutoff_job() from public,anon,authenticated;
grant execute on function public.cl_web_b2_cutoff_job() to authenticated;
commit;
