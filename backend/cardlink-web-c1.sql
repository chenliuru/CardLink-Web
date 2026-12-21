-- C1: real card-charge ledger, additive to B1/B2. No payment provider, no public/private image endpoint.
begin;
create table if not exists public.cl_web_bills (
 id uuid primary key default gen_random_uuid(),
 car_id uuid not null references public.cl_web_cars(id),
 owner_uid text not null references public.cl_profiles(uid),
 user_uid text not null references public.cl_profiles(uid),
 kind text not null default 'CARD' check(kind in ('CARD','EXTRA','SHIPPING')),
 title text not null,
 original_cents bigint not null check(original_cents>=0),
 active_cents bigint not null check(active_cents>=0 and active_cents<=original_cents),
 status text not null check(status in ('UNPAID','PENDING_REVIEW','PAID','REJECTED','CANCELLED','NO_PAYMENT')),
 due_at timestamptz not null, instruction text not null default '',
 confirmed_cents bigint check(confirmed_cents>=0),
 confirmed_at timestamptz,
 private_resolution text not null default 'NONE' check(private_resolution in ('NONE','PENDING','RESOLVED')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.cl_web_bill_lines (
 id uuid primary key default gen_random_uuid(),
 bill_id uuid not null references public.cl_web_bills(id),
 claim_id uuid not null references public.cl_web_claims(id),
 set_no int not null, member_name text not null,
 amount_cents bigint not null check(amount_cents>=0),
 cancelled_at timestamptz, cancel_reason text,
 unique(claim_id,member_name)
);
create table if not exists public.cl_web_bill_events (
 id uuid primary key default gen_random_uuid(),
 bill_id uuid not null references public.cl_web_bills(id),
 actor_uid text not null references public.cl_profiles(uid),
 event_type text not null, data jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create table if not exists public.cl_web_c1_commands (
 actor_uid text not null references public.cl_profiles(uid),
 command_id uuid not null, action text not null, response jsonb not null,
 created_at timestamptz not null default now(), primary key(actor_uid,command_id)
);
create index if not exists cl_web_bills_owner_idx on public.cl_web_bills(owner_uid,created_at desc);
create index if not exists cl_web_bills_user_idx on public.cl_web_bills(user_uid,created_at desc);
create index if not exists cl_web_bill_lines_bill_idx on public.cl_web_bill_lines(bill_id);
create index if not exists cl_web_bill_events_bill_idx on public.cl_web_bill_events(bill_id,created_at);
do $$ declare tab text; begin
 foreach tab in array array['cl_web_bills','cl_web_bill_lines','cl_web_bill_events','cl_web_c1_commands'] loop
  execute format('alter table public.%I enable row level security',tab);
  execute format('revoke all on table public.%I from public, anon, authenticated',tab);
 end loop;
end $$;

-- The server derives all line amounts from frozen member prices and active claims.
create or replace function public.cl_web_c1_eligible(p_car uuid,p_sets int[] default null)
returns table(claim_id uuid,set_no int,user_uid text,member_name text,amount_cents bigint)
language sql stable set search_path=pg_catalog,public as $$
 select cl.id,cl.set_no,cl.user_uid,m.value->>'name',(m.value->>'price_cents')::bigint
 from public.cl_web_claims cl
 join public.cl_web_sets s on s.car_id=cl.car_id and s.set_no=cl.set_no
 join public.cl_web_cars c on c.id=cl.car_id
 cross join lateral jsonb_array_elements(c.members) m(value)
 where cl.car_id=p_car and cl.status='ACTIVE' and s.locked_at is not null
 and s.state in ('locked','partial_cancelled')
 and (p_sets is null or cl.set_no=any(p_sets))
 and cl.member_ids ? (m.value->>'name')
 and not exists (select 1 from public.cl_web_bill_lines l where l.claim_id=cl.id and l.member_name=m.value->>'name');
$$;
revoke all on function public.cl_web_c1_eligible(uuid,int[]) from public,anon,authenticated;

-- B2 already serializes claim cancellation/issuance by locking the car row.
-- Keep the original bill and all lines, never compute a refund or silently resolve a paid bill.
create or replace function public.cl_web_c1_on_claim_cancel()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare bid uuid; b public.cl_web_bills%rowtype; remaining bigint; remaining_count int; next_state text;
begin
 if old.status='ACTIVE' and new.status='CANCELLED' then
  for bid in select distinct l.bill_id from public.cl_web_bill_lines l where l.claim_id=new.id and l.cancelled_at is null order by l.bill_id loop
   select x.* into b from public.cl_web_bills x where x.id=bid for update;
   update public.cl_web_bill_lines l set cancelled_at=coalesce(new.cancelled_at,now()),cancel_reason=new.cancel_reason where l.bill_id=bid and l.claim_id=new.id and l.cancelled_at is null;
   select coalesce(sum(l.amount_cents),0),count(*) into remaining,remaining_count from public.cl_web_bill_lines l where l.bill_id=bid and l.cancelled_at is null;
   next_state:=case when b.status in ('PAID','PENDING_REVIEW') then b.status when remaining_count=0 then 'CANCELLED' when remaining=0 then 'NO_PAYMENT' else b.status end;
   update public.cl_web_bills x set active_cents=remaining,status=next_state,updated_at=now(),
    private_resolution=case when b.status in ('PAID','PENDING_REVIEW') then 'PENDING' else x.private_resolution end where x.id=bid;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bid,coalesce(nullif(auth.uid()::text,''),b.owner_uid),'CLAIM_CANCELLED',jsonb_build_object('claim_id',new.id,'reason',new.cancel_reason,'previous_active_cents',b.active_cents,'active_cents',remaining,'previous_status',b.status,'status',next_state));
  end loop;
 end if;
 return new;
end $$;
revoke all on function public.cl_web_c1_on_claim_cancel() from public,anon,authenticated;
drop trigger if exists cl_web_c1_claim_cancel on public.cl_web_claims;
create trigger cl_web_c1_claim_cancel after update of status on public.cl_web_claims for each row
 when (old.status is distinct from new.status) execute function public.cl_web_c1_on_claim_cancel();

create or replace function public.cl_web_c1(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 actor text:=auth.uid()::text; c public.cl_web_cars%rowtype; b public.cl_web_bills%rowtype;
 cid uuid; bid uuid; selected_sets int[]; chosen_count int; due timestamptz; instructions text;
 cmd uuid; cached jsonb; cached_action text; result jsonb; groups jsonb; g record; issued int:=0; line_count int:=0;
 note text; view_mode text; expected bigint;
begin
 if actor is null or actor='' or auth.role() is distinct from 'authenticated' or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception '请先登录';end if;
 if not exists(select 1 from public.cl_beta_allowed a where a.uid=actor) then raise exception '此账号尚未获得内测资格';end if;
 if not exists(select 1 from public.cl_profiles pr where pr.uid=actor) then raise exception '请先设置昵称';end if;

 if p_action='bills.list' then
  view_mode:=p->>'view'; if view_mode not in ('owner','member') or view_mode is null then raise exception 'INVALID_VIEW'; end if;
  cid:=(p->>'carId')::uuid;
  return coalesce((select jsonb_agg(jsonb_build_object(
   'id',x.id,'car_id',x.car_id,'car_title',c0.title,'kind',x.kind,'title',x.title,
   'owner_uid',x.owner_uid,'owner_name',own.nickname,'member_name',usr.nickname,'original_cents',x.original_cents,'active_cents',x.active_cents,
   'status',x.status,'due_at',x.due_at,'overdue',x.status in ('UNPAID','REJECTED') and x.due_at<now(),
   'instruction',x.instruction,'created_at',x.created_at,'confirmed_cents',x.confirmed_cents,'confirmed_at',x.confirmed_at,
   'private_resolution',x.private_resolution,'is_owner',x.owner_uid=actor,
   'lines',coalesce((select jsonb_agg(jsonb_build_object('set_no',l.set_no,'member',l.member_name,'amount_cents',l.amount_cents,'cancelled_at',l.cancelled_at,'cancel_reason',l.cancel_reason) order by l.set_no,l.member_name) from public.cl_web_bill_lines l where l.bill_id=x.id),'[]'::jsonb),
   'events',coalesce((select jsonb_agg(jsonb_build_object('type',e.event_type,'data',e.data,'at',e.created_at) order by e.created_at,e.id) from public.cl_web_bill_events e where e.bill_id=x.id),'[]'::jsonb)
   ) order by x.created_at desc,x.id)
   from public.cl_web_bills x join public.cl_web_cars c0 on c0.id=x.car_id
   join public.cl_profiles own on own.uid=x.owner_uid join public.cl_profiles usr on usr.uid=x.user_uid
   where (case when view_mode='owner' then x.owner_uid=actor else x.user_uid=actor end) and (cid is null or x.car_id=cid)),'[]'::jsonb);
 end if;

 -- Commands are per actor and action. Car lock is taken before bill lock, matching B2's cancellation trigger.
 if p_action in ('bills.issue','bills.manualPaid','bills.extend','bills.resolveCancellation') then
  cmd:=(p->>'commandId')::uuid; if cmd is null then raise exception '缺少操作编号';end if;
  perform pg_advisory_xact_lock(hashtextextended(actor||':'||cmd::text,0));
  select x.response,x.action into cached,cached_action from public.cl_web_c1_commands x where x.actor_uid=actor and x.command_id=cmd;
  if cached is not null then if cached_action<>p_action then raise exception 'COMMAND_REUSED';end if;return cached;end if;
 end if;

 if p_action in ('bills.issueOptions','bills.preview','bills.issue') then
  cid:=(p->>'carId')::uuid;
  select x.* into c from public.cl_web_cars x where x.id=cid and x.owner_uid=actor for update;
  if not found then raise exception '无权管理此车次账单';end if;
  if p_action='bills.issueOptions' then
   return jsonb_build_object('revision',c.revision,'sets',coalesce((select jsonb_agg(jsonb_build_object('no',q.set_no,'count',q.n,'amount_cents',q.amount) order by q.set_no)
    from (select e.set_no,count(*) n,sum(e.amount_cents) amount from public.cl_web_c1_eligible(cid,null) e group by e.set_no) q),'[]'::jsonb));
  end if;
  if jsonb_typeof(p->'setIds') is distinct from 'array' then raise exception '请选择待收款套数';end if;
  select array_agg(distinct v::int order by v::int) into selected_sets from jsonb_array_elements_text(p->'setIds') q(v);
  if coalesce(cardinality(selected_sets),0) not between 1 and 100 then raise exception '请选择待收款套数';end if;
  select count(*) into chosen_count from public.cl_web_sets s where s.car_id=cid and s.set_no=any(selected_sets) and s.locked_at is not null and s.state in ('locked','partial_cancelled');
  if chosen_count<>cardinality(selected_sets) then raise exception '仅允许已锁车套数发起卡款';end if;
  due:=(p->>'dueAt')::timestamptz; instructions:=coalesce(btrim(p->>'instruction'),'');
  if due is null or due<=now() or char_length(instructions)>1000 then raise exception '付款截止时间或说明无效';end if;
  select coalesce(jsonb_agg(jsonb_build_object('member_name',q.nickname,'count',q.n,'amount_cents',q.amount,'lines',q.lines) order by q.nickname,q.user_uid),'[]'::jsonb)
  into groups from (
   select e.user_uid,pr.nickname,count(*) n,sum(e.amount_cents) amount,
   jsonb_agg(jsonb_build_object('set_no',e.set_no,'member',e.member_name,'amount_cents',e.amount_cents) order by e.set_no,e.member_name) lines
   from public.cl_web_c1_eligible(cid,selected_sets) e join public.cl_profiles pr on pr.uid=e.user_uid group by e.user_uid,pr.nickname
  ) q;
  if jsonb_array_length(groups)=0 then raise exception '所选套数没有未开账单的有效小卡';end if;
  result:=jsonb_build_object('revision',c.revision,'groups',groups,'amount_cents',(select sum((v->>'amount_cents')::bigint) from jsonb_array_elements(groups) q(v)),'count',(select sum((v->>'count')::int) from jsonb_array_elements(groups) q(v)));
  if p_action='bills.preview' then return result;end if;
  if (p->>'revision')::bigint is distinct from c.revision then raise exception '账单范围已变化，请重新预览';end if;
  for g in select e.user_uid,count(*) n,sum(e.amount_cents) amount from public.cl_web_c1_eligible(cid,selected_sets) e group by e.user_uid order by e.user_uid loop
   insert into public.cl_web_bills(car_id,owner_uid,user_uid,title,original_cents,active_cents,status,due_at,instruction)
   values(cid,actor,g.user_uid,'卡款',g.amount,g.amount,case when g.amount=0 then 'NO_PAYMENT' else 'UNPAID' end,due,instructions) returning id into bid;
   insert into public.cl_web_bill_lines(bill_id,claim_id,set_no,member_name,amount_cents)
    select bid,e.claim_id,e.set_no,e.member_name,e.amount_cents from public.cl_web_c1_eligible(cid,selected_sets) e where e.user_uid=g.user_uid;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bid,actor,'ISSUED',jsonb_build_object('amount_cents',g.amount,'set_ids',selected_sets));
   issued:=issued+1;line_count:=line_count+g.n;
  end loop;
  update public.cl_web_cars x set revision=x.revision+1 where x.id=cid;
  result:=jsonb_build_object('issued',issued,'count',line_count,'amount_cents',result->'amount_cents');
 elsif p_action in ('bills.manualPaid','bills.extend','bills.resolveCancellation') then
  bid:=(p->>'billId')::uuid;
  select x.car_id into cid from public.cl_web_bills x where x.id=bid and x.owner_uid=actor;
  if not found then raise exception '无权管理此账单';end if;
  perform 1 from public.cl_web_cars x where x.id=cid for update;
  select x.* into b from public.cl_web_bills x where x.id=bid and x.owner_uid=actor for update;
  note:=coalesce(btrim(p->>'note'),'');
  if char_length(note) not between 1 and 300 then raise exception '请填写处理说明';end if;
  if p_action='bills.manualPaid' then
   expected:=(p->>'expectedCents')::bigint;
   if b.status not in ('UNPAID','REJECTED') or b.active_cents<=0 then raise exception '当前账单不可标记付款';end if;
   if expected is distinct from b.active_cents then raise exception '账单金额已变化，请刷新后重新确认';end if;
   update public.cl_web_bills x set status='PAID',confirmed_at=now(),confirmed_cents=b.active_cents,updated_at=now() where x.id=bid;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bid,actor,'MANUAL_PAID',jsonb_build_object('note',note,'confirmed_cents',b.active_cents));
  elsif p_action='bills.extend' then
   due:=(p->>'dueAt')::timestamptz;
   if b.status not in ('UNPAID','REJECTED','PENDING_REVIEW') or due is null or due<=greatest(b.due_at,now()) then raise exception '新截止时间必须晚于原截止及当前时间';end if;
   update public.cl_web_bills x set due_at=due,updated_at=now() where x.id=bid;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bid,actor,'EXTENDED',jsonb_build_object('note',note,'previous_due',b.due_at,'due_at',due));
  else
   if b.private_resolution<>'PENDING' or b.status='PENDING_REVIEW' then raise exception '当前账单不可标记处理完成';end if;
   update public.cl_web_bills x set private_resolution='RESOLVED',updated_at=now() where x.id=bid;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bid,actor,'PRIVATE_RESOLVED',jsonb_build_object('note',note));
  end if;
  result:=jsonb_build_object('ok',true,'bill_id',bid);
 else raise exception '此阶段未开放该操作';
 end if;
 insert into public.cl_web_c1_commands(actor_uid,command_id,action,response) values(actor,cmd,p_action,result);
 return result;
end $$;
revoke all on function public.cl_web_c1(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_c1(text,jsonb) to authenticated;
commit;
