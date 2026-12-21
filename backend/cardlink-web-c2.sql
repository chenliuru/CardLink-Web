-- C2.1: atomic lock + card billing, private single-bill payment evidence and review.
-- Additive; existing C1 pages and old records are preserved. New client uses cl_web_c2.
begin;
create table if not exists public.cl_web_payment_proofs (
 id uuid primary key default gen_random_uuid(),
 bill_id uuid not null references public.cl_web_bills(id),
 submitted_by text not null references public.cl_profiles(uid),
 submitted_cents bigint not null check(submitted_cents>0),
 image_bytes bytea not null check(octet_length(image_bytes) between 4 and 337500),
 status text not null check(status in ('PENDING','APPROVED','REJECTED')),
 created_at timestamptz not null default now(), reviewed_at timestamptz,
 reviewer_uid text references public.cl_profiles(uid), review_note text
);
create unique index if not exists cl_web_proofs_pending_bill_idx on public.cl_web_payment_proofs(bill_id) where status='PENDING';
create index if not exists cl_web_proofs_bill_idx on public.cl_web_payment_proofs(bill_id,created_at desc);
create table if not exists public.cl_web_c2_commands (
 actor_uid text not null references public.cl_profiles(uid), command_id uuid not null,
 action text not null,response jsonb not null,created_at timestamptz not null default now(),
 primary key(actor_uid,command_id)
);
alter table public.cl_web_payment_proofs enable row level security;
alter table public.cl_web_c2_commands enable row level security;
revoke all on table public.cl_web_payment_proofs, public.cl_web_c2_commands from public,anon,authenticated;

create or replace function public.cl_web_c2(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 actor text:=auth.uid()::text; cmd uuid; cached jsonb; cached_action text; result jsonb;
 cid uuid; bid uuid; pid uuid; c public.cl_web_cars%rowtype; b public.cl_web_bills%rowtype;
 proof public.cl_web_payment_proofs%rowtype; due timestamptz; instructions text; note text; decision text;
 encoded text; img bytea; expected bigint; state_next text; locked_result jsonb; issued jsonb; active_count int;
begin
 if actor is null or actor='' or auth.role() is distinct from 'authenticated' or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception '请先登录';end if;
 if not exists(select 1 from public.cl_beta_allowed a where a.uid=actor) then raise exception '此账号尚未获得内测资格';end if;
 if not exists(select 1 from public.cl_profiles pr where pr.uid=actor) then raise exception '请先设置昵称';end if;

 if p_action='bills.list' then
  result:=public.cl_web_c1('bills.list',p);
  return coalesce((select jsonb_agg(v||jsonb_build_object('proofs',coalesce((select jsonb_agg(jsonb_build_object(
    'id',e.id,'status',e.status,'submitted_cents',e.submitted_cents,'created_at',e.created_at,'reviewed_at',e.reviewed_at,'review_note',e.review_note
   ) order by e.created_at desc,e.id) from public.cl_web_payment_proofs e where e.bill_id=(v->>'id')::uuid),'[]'::jsonb)) order by ord)
   from jsonb_array_elements(result) with ordinality q(v,ord)),'[]'::jsonb);
 elsif p_action='proof.get' then
  pid:=(p->>'proofId')::uuid;
  select e.* into proof from public.cl_web_payment_proofs e join public.cl_web_bills x on x.id=e.bill_id
   where e.id=pid and (x.user_uid=actor or x.owner_uid=actor);
  if not found then raise exception '无权查看该付款凭证';end if;
  return jsonb_build_object('id',proof.id,'image','data:image/jpeg;base64,'||replace(encode(proof.image_bytes,'base64'),chr(10),''));
 elsif p_action in ('bills.manualPaid','bills.extend','bills.resolveCancellation') then
  return public.cl_web_c1(p_action,p);
 end if;
 if p_action not in ('sets.lock','proof.submit','proof.review') then raise exception '此阶段未开放该操作';end if;

 cmd:=(p->>'commandId')::uuid;
 if cmd is null then raise exception '缺少操作编号';end if;
 perform pg_advisory_xact_lock(hashtextextended('cl-web-c2:'||actor||':'||cmd::text,0));
 select x.response,x.action into cached,cached_action from public.cl_web_c2_commands x where x.actor_uid=actor and x.command_id=cmd;
 if cached is not null then if cached_action<>p_action then raise exception 'COMMAND_REUSED';end if;return cached;end if;

 if p_action='sets.lock' then
  cid:=(p->>'carId')::uuid;
  select x.* into c from public.cl_web_cars x where x.id=cid and x.owner_uid=actor for update;
  if not found then raise exception '无权锁定此车次';end if;
  due:=coalesce((p->>'dueAt')::timestamptz,now()+interval '7 days');
  instructions:=coalesce(btrim(p->>'instruction'),'');
  if due<=now() or char_length(instructions)>1000 then raise exception '付款截止时间或说明无效';end if;
  -- Distinct underlying command ID generated inside the same transaction. C2 command receipt returns the original result on retry.
  locked_result:=public.cl_web_b2('sets.lock',p||jsonb_build_object('commandId',gen_random_uuid()));
  select x.* into c from public.cl_web_cars x where x.id=cid;
  issued:=public.cl_web_c1('bills.issue',jsonb_build_object('carId',cid,'setIds',p->'setIds',
   'dueAt',due,'instruction',instructions,'revision',c.revision,'commandId',gen_random_uuid()));
  select x.* into c from public.cl_web_cars x where x.id=cid;
  result:=locked_result||jsonb_build_object('revision',c.revision,'billing',issued);
 else
  bid:=(p->>'billId')::uuid;
  -- Lock parent first to serialize with cancellation and all C1 bill state changes.
  select x.car_id into cid from public.cl_web_bills x where x.id=bid
   and (case when p_action='proof.submit' then x.user_uid=actor else x.owner_uid=actor end);
  if not found then raise exception '无权操作此账单';end if;
  perform 1 from public.cl_web_cars x where x.id=cid for update;
  select x.* into b from public.cl_web_bills x where x.id=bid for update;
  expected:=(p->>'expectedCents')::bigint;
  if expected is distinct from b.active_cents then raise exception '账单金额已变化，请刷新后重新确认';end if;
  if p_action='proof.submit' then
   if b.status not in ('UNPAID','REJECTED') or b.active_cents<=0 then raise exception '当前账单不可提交凭证';end if;
   encoded:=p->>'image';
   if encoded is null or char_length(encoded)>450000 or encoded !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then raise exception '凭证图片无效或过大';end if;
   img:=decode(substring(encoded from 24),'base64');
   if octet_length(img) not between 4 and 337500 or substring(img from 1 for 3)<>decode('ffd8ff','hex') or substring(img from octet_length(img)-1 for 2)<>decode('ffd9','hex') then raise exception '凭证图片无效或过大';end if;
   insert into public.cl_web_payment_proofs(bill_id,submitted_by,submitted_cents,image_bytes,status)
    values(bid,actor,b.active_cents,img,'PENDING') returning id into pid;
   update public.cl_web_bills x set status='PENDING_REVIEW',updated_at=now() where x.id=bid;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bid,actor,'PROOF_SUBMITTED',jsonb_build_object('proof_id',pid,'submitted_cents',b.active_cents));
  else
   pid:=(p->>'proofId')::uuid; decision:=p->>'decision';note:=coalesce(btrim(p->>'note'),'');
   if decision is null or decision not in ('APPROVED','REJECTED') or char_length(note)>300 then raise exception '核款处理无效';end if;
   if b.status<>'PENDING_REVIEW' then raise exception '该账单已处理，请刷新';end if;
   select x.* into proof from public.cl_web_payment_proofs x where x.id=pid and x.bill_id=bid and x.status='PENDING' for update;
   if not found then raise exception '该凭证已处理，请刷新';end if;
   if (decision='REJECTED' or b.private_resolution='PENDING' or b.active_cents<>proof.submitted_cents) and char_length(note)=0 then raise exception '请填写核款或私下处理说明';end if;
   update public.cl_web_payment_proofs x set status=decision,reviewed_at=now(),reviewer_uid=actor,review_note=note where x.id=pid;
   if decision='APPROVED' then
    -- Record the submitted historical amount, not a computed refund/adjusted payment.
    update public.cl_web_bills x set status='PAID',confirmed_at=now(),confirmed_cents=proof.submitted_cents,
     updated_at=now() where x.id=bid;
   else
    select count(*) into active_count from public.cl_web_bill_lines l where l.bill_id=bid and l.cancelled_at is null;
    state_next:=case when active_count=0 then 'CANCELLED' when b.active_cents=0 then 'NO_PAYMENT' else 'REJECTED' end;
    update public.cl_web_bills x set status=state_next,updated_at=now() where x.id=bid;
   end if;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bid,actor,
    case when decision='APPROVED' then 'PROOF_APPROVED' else 'PROOF_REJECTED' end,
    jsonb_build_object('proof_id',pid,'submitted_cents',proof.submitted_cents,'note',note));
  end if;
  result:=jsonb_build_object('ok',true,'bill_id',bid,'proof_id',pid);
 end if;
 insert into public.cl_web_c2_commands(actor_uid,command_id,action,response) values(actor,cmd,p_action,result);
 return result;
end $$;
revoke all on function public.cl_web_c2(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_c2(text,jsonb) to authenticated;
commit;
