-- Development-only rollback rehearsal, no persistent changes.
do $preview$
declare prior oid:=to_regclass('public.cl_web_transfers')::oid;
begin
begin
 perform 'public.cl_web_e15(text,jsonb)'::regprocedure;
 create table if not exists public.cl_web_transfers (
  id uuid primary key default gen_random_uuid(),
  invite uuid not null unique default gen_random_uuid(),
  car_id uuid not null references public.cl_web_cars(id),
  claim_id uuid not null references public.cl_web_claims(id),
  source_uid text not null references public.cl_profiles(uid),
  target_uid text references public.cl_profiles(uid),
  owner_uid text not null references public.cl_profiles(uid),
  members jsonb not null check(jsonb_typeof(members)='array' and jsonb_array_length(members)>0),
  state text not null default 'INVITED' check(state in ('INVITED','REVIEW','APPROVED','REJECTED','WITHDRAWN')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp()+interval '48 hours',
  accepted_at timestamptz, decided_at timestamptz,
  decision_note text not null default '',
  target_claim uuid references public.cl_web_claims(id),
  history_claim uuid references public.cl_web_claims(id)
 );
 create index if not exists cl_transfer_claim_idx on public.cl_web_transfers(claim_id);
 create index if not exists cl_transfer_source_idx on public.cl_web_transfers(source_uid,created_at);
 create index if not exists cl_transfer_target_idx on public.cl_web_transfers(target_uid,created_at);
 create index if not exists cl_transfer_owner_idx on public.cl_web_transfers(owner_uid,created_at);
 create table if not exists public.cl_web_transfer_commands (
  actor_uid text not null references public.cl_profiles(uid),
  command_id uuid not null, action text not null, request jsonb not null, response jsonb not null,
  primary key(actor_uid,command_id)
 );
 alter table public.cl_web_transfers enable row level security;
 alter table public.cl_web_transfer_commands enable row level security;
 revoke all on public.cl_web_transfers,public.cl_web_transfer_commands from public,anon,authenticated;

 -- Called with the car row already locked. Fail closed for interactions not yet implemented.
 create or replace function public.cl_web_e16a_check(hid uuid,actor text,chosen jsonb)
 returns void language plpgsql set search_path=pg_catalog,public as $check$
 declare h public.cl_web_claims%rowtype; s public.cl_web_sets%rowtype; c public.cl_web_cars%rowtype;
 begin
  select * into h from public.cl_web_claims where id=hid;
  if not found or h.status<>'ACTIVE' or h.user_uid<>actor then raise exception '认领已失效或不属于发起人';end if;
  select * into c from public.cl_web_cars where id=h.car_id;
  select * into s from public.cl_web_sets where car_id=h.car_id and set_no=h.set_no;
  if not found or not (s.state='formed' or (s.locked_at is not null and s.state in ('locked','partial_cancelled')) or (s.state='partial_cancelled' and s.formed_at is not null))
    then raise exception '仅已成车或已提前锁车的小卡可转位';end if;
  if jsonb_typeof(chosen) is distinct from 'array' or jsonb_array_length(chosen)=0 or jsonb_array_length(chosen)>jsonb_array_length(h.member_ids)
   then raise exception '请选择有效小卡';end if;
  if exists(select from jsonb_array_elements(chosen) v where jsonb_typeof(v)<>'string')
    or (select count(distinct v) from jsonb_array_elements_text(chosen) v)<>jsonb_array_length(chosen)
    or not h.member_ids @> chosen then raise exception '小卡重复或不属于认领';end if;
  if exists(select from public.cl_web_bill_lines l where l.claim_id=h.id)
   or exists(select from public.cl_web_bills b where b.car_id=h.car_id and b.user_uid=h.user_uid and b.kind='EXTRA' and b.status<>'CANCELLED')
   or exists(select from public.cl_web_arrivals a where a.claim_id=h.id)
   or exists(select from public.cl_web_d2_items i where i.claim_id=h.id)
   or s.locked_at is not null
   then raise exception '账单、提前锁车或到货联动开发中，暂不可转位';end if;
 end $check$;
 revoke all on function public.cl_web_e16a_check(uuid,text,jsonb) from public,anon,authenticated;

 create or replace function public.cl_web_e16a(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $rpc$
 declare actor text:=auth.uid()::text; t public.cl_web_transfers%rowtype; c public.cl_web_cars%rowtype;
 h public.cl_web_claims%rowtype; peer public.cl_web_claims%rowtype;
 tid uuid; hid uuid; cid uuid; token uuid; cmd uuid; prior public.cl_web_transfer_commands%rowtype;
 chosen jsonb; remainder jsonb; moved_id uuid; new_id uuid; answer jsonb; note text;
 begin
  if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
   or coalesce(auth.jwt()->>'is_anonymous','false')='true'
   or not exists(select from public.cl_beta_allowed a join public.cl_profiles u on u.uid=a.uid where a.uid=actor)
   then raise exception '请使用已开通的内测账号登录';end if;
  if p_action='list' then
   if coalesce(p->>'view','') not in ('owner','member') then raise exception '请选择身份';end if;
   return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'car',a.title,'set_no',q.set_no,'members',x.members,
    'source',s.nickname,'target',z.nickname,
    'state',case when x.state='INVITED' and x.expires_at<=clock_timestamp() then 'EXPIRED' else x.state end,
    'expires_at',x.expires_at,'created_at',x.created_at,'decision_note',x.decision_note,
    'invite',case when x.source_uid=actor and x.state='INVITED' and x.expires_at>clock_timestamp() then x.invite else null end,
    'is_source',x.source_uid=actor,'is_target',x.target_uid=actor)
    order by x.created_at desc,x.id) from public.cl_web_transfers x join public.cl_web_cars a on a.id=x.car_id
    join public.cl_web_claims q on q.id=x.claim_id
    join public.cl_profiles s on s.uid=x.source_uid left join public.cl_profiles z on z.uid=x.target_uid
    where (p->>'view'='owner' and x.owner_uid=actor) or (p->>'view'='member' and actor in (x.source_uid,x.target_uid))),'[]'::jsonb);
  end if;
  if p_action='invite.preview' then
   token:=(p->>'invite')::uuid;
   select * into t from public.cl_web_transfers where invite=token;
   if not found or t.state<>'INVITED' or t.expires_at<=clock_timestamp() or actor=t.source_uid then raise exception '邀请无效、已使用或已过期';end if;
   return (select jsonb_build_object('car',a.title,'set_no',q.set_no,'members',t.members,'source',s.nickname,'expires_at',t.expires_at)
    from public.cl_web_cars a join public.cl_web_claims q on q.car_id=a.id join public.cl_profiles s on s.uid=t.source_uid
    where a.id=t.car_id and q.id=t.claim_id);
  end if;
  if coalesce(p_action,'') not in ('create','accept','approve','reject','withdraw') then raise exception '未知转位操作';end if;
  cmd:=(p->>'commandId')::uuid;
  if cmd is null then raise exception '缺少请求编号';end if;
  -- Serializes duplicate command before looking at mutable business state.
  perform pg_advisory_xact_lock(hashtextextended(actor||'/'||cmd::text,0));
  select * into prior from public.cl_web_transfer_commands where actor_uid=actor and command_id=cmd;
  if found then
   if prior.action<>p_action or prior.request is distinct from p then raise exception '请求编号已使用';end if;
   return prior.response;
  end if;
  if p_action='create' then
   hid:=(p->>'claimId')::uuid;
   select car_id into cid from public.cl_web_claims where id=hid and user_uid=actor;
   if not found then raise exception '无权发起转位';end if;
  elsif p_action='accept' then
   token:=(p->>'invite')::uuid;
   select id,car_id into tid,cid from public.cl_web_transfers where invite=token;
   if not found then raise exception '邀请无效';end if;
  else
   tid:=(p->>'id')::uuid;
   select car_id into cid from public.cl_web_transfers where id=tid and
    (case when p_action='withdraw' then source_uid=actor else owner_uid=actor end);
   if not found then raise exception '无权处理转位';end if;
  end if;
  select * into strict c from public.cl_web_cars where id=cid for update;
  if p_action='create' then
   chosen:=p->'members';
   perform public.cl_web_e16a_check(hid,actor,chosen);
   if exists(select from public.cl_web_transfers x where x.claim_id=hid and (x.state='REVIEW' or (x.state='INVITED' and x.expires_at>clock_timestamp())) and exists(select from jsonb_array_elements_text(chosen) v where x.members ? v))
    then raise exception '所选小卡已有未完成转位';end if;
   insert into public.cl_web_transfers(car_id,claim_id,source_uid,owner_uid,members) values(cid,hid,actor,c.owner_uid,chosen) returning * into t;
   answer:=jsonb_build_object('id',t.id,'invite',t.invite,'state',t.state,'expires_at',t.expires_at);
  else
   select * into strict t from public.cl_web_transfers where id=tid for update;
   if t.state='INVITED' and t.expires_at<=clock_timestamp() then raise exception '转位已过期，请重新发起';end if;
   if p_action='accept' then
    if t.state<>'INVITED' or actor=t.source_uid then raise exception '邀请已使用或不能自己接位';end if;
    perform public.cl_web_e16a_check(t.claim_id,t.source_uid,t.members);
    update public.cl_web_transfers set target_uid=actor,state='REVIEW',accepted_at=clock_timestamp() where id=t.id;
    answer:=jsonb_build_object('id',t.id,'state','REVIEW');
   elsif p_action='withdraw' then
    if t.source_uid<>actor or t.state not in ('INVITED','REVIEW') then raise exception '不能撤回';end if;
    update public.cl_web_transfers set state='WITHDRAWN',decided_at=clock_timestamp() where id=t.id;
    answer:=jsonb_build_object('id',t.id,'state','WITHDRAWN');
   elsif p_action='reject' then
    if t.owner_uid<>actor or t.state<>'REVIEW' then raise exception '不能驳回';end if;
    note:=btrim(coalesce(p->>'note',''));
    if length(note)>500 then raise exception '说明过长';end if;
    update public.cl_web_transfers set state='REJECTED',decision_note=note,decided_at=clock_timestamp() where id=t.id;
    answer:=jsonb_build_object('id',t.id,'state','REJECTED');
   else
    if t.owner_uid<>actor or t.state<>'REVIEW' or t.target_uid is null then raise exception '只有车主可审核已接位申请';end if;
    if not exists(select from public.cl_beta_allowed where uid=t.target_uid) then raise exception '接位账号已失去内测资格';end if;
    perform public.cl_web_e16a_check(t.claim_id,t.source_uid,t.members);
    select * into strict h from public.cl_web_claims where id=t.claim_id for update;
    select * into peer from public.cl_web_claims where car_id=cid and set_no=h.set_no and user_uid=t.target_uid and status='ACTIVE' for update;
    if found and exists(select from jsonb_array_elements_text(t.members) v where peer.member_ids ? v) then raise exception '接位人已有重复小卡';end if;
    if exists(select from public.cl_web_claims x cross join lateral jsonb_array_elements_text(t.members) v
      where x.car_id=cid and x.set_no=h.set_no and x.status='ACTIVE' and x.id<>h.id and x.member_ids ? v)
     then raise exception '排表归属已变化';end if;
    select coalesce(jsonb_agg(to_jsonb(v.name) order by v.ord),'[]'::jsonb) into remainder
     from jsonb_array_elements_text(h.member_ids) with ordinality v(name,ord) where not t.members ? v.name;
    if jsonb_array_length(remainder)=0 then
     update public.cl_web_claims set status='MOVED',cancelled_at=clock_timestamp(),cancel_reason='TRANSFER' where id=h.id;
     moved_id:=h.id;
    else
     update public.cl_web_claims set member_ids=remainder where id=h.id;
     insert into public.cl_web_claims(car_id,set_no,user_uid,member_ids,request_id,status,created_at,cancelled_at,cancel_reason)
      values(cid,h.set_no,h.user_uid,t.members,t.id,'MOVED',h.created_at,clock_timestamp(),'TRANSFER') returning id into moved_id;
    end if;
    if peer.id is null then
     insert into public.cl_web_claims(car_id,set_no,user_uid,member_ids,request_id)
      values(cid,h.set_no,t.target_uid,t.members,t.id) returning id into new_id;
    else
     update public.cl_web_claims set member_ids=public.cl_web_b2_union_members(c.members,peer.member_ids,t.members) where id=peer.id;
     new_id:=peer.id;
    end if;
    insert into public.cl_web_claim_events(car_id,claim_id,event_type,actor_uid,payload)
     values(cid,h.id,'TRANSFER_APPROVED',actor,jsonb_build_object('transfer_id',t.id,'history_claim',moved_id,'target_claim',new_id,'members',t.members));
    update public.cl_web_cars set revision=revision+1 where id=cid;
    update public.cl_web_transfers set state='APPROVED',target_claim=new_id,history_claim=moved_id,decided_at=clock_timestamp() where id=t.id;
    answer:=jsonb_build_object('id',t.id,'state','APPROVED');
   end if;
  end if;
  insert into public.cl_web_transfer_commands values(actor,cmd,p_action,p,answer);
  return answer;
 end $rpc$;
 revoke all on function public.cl_web_e16a(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e16a(text,jsonb) to authenticated;
 if has_function_privilege('anon','public.cl_web_e16a(text,jsonb)','execute') or not has_function_privilege('authenticated','public.cl_web_e16a(text,jsonb)','execute')
   or has_table_privilege('authenticated','public.cl_web_transfers','select') then raise exception '转位权限异常';end if;
 raise exception using errcode='ZX016',message='E1.6a rollback rehearsal';
 exception when sqlstate 'ZX016' then null;
 end;
 if to_regclass('public.cl_web_transfers')::oid is distinct from prior then raise exception '转位预演回滚异常';end if;
end $preview$;
