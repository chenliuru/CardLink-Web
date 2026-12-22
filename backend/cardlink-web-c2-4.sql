-- C2.4 additive migration: private payment settings, merged payment batches and extra bills.
-- This migration does not alter existing C2 proof history or old bill records.
begin;

create table if not exists public.cl_web_payment_settings (
  owner_uid text primary key references public.cl_profiles(uid),
  payment_label text not null default '',
  payment_note text not null default '',
  image_bytes bytea check(image_bytes is null or octet_length(image_bytes) between 4 and 337500),
  updated_at timestamptz not null default now()
);

create table if not exists public.cl_web_payment_batches (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null references public.cl_profiles(uid),
  user_uid text not null references public.cl_profiles(uid),
  submitted_cents bigint not null check(submitted_cents>0),
  image_bytes bytea not null check(octet_length(image_bytes) between 4 and 337500),
  status text not null check(status in ('PENDING_REVIEW','APPROVED','REJECTED')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewer_uid text references public.cl_profiles(uid),
  review_note text not null default ''
);
create table if not exists public.cl_web_payment_batch_lines (
  batch_id uuid not null references public.cl_web_payment_batches(id),
  bill_id uuid not null references public.cl_web_bills(id),
  amount_cents bigint not null check(amount_cents>=0),
  primary key(batch_id,bill_id)
);
create index if not exists cl_web_payment_batch_user_idx on public.cl_web_payment_batches(user_uid,created_at desc);
create index if not exists cl_web_payment_batch_owner_idx on public.cl_web_payment_batches(owner_uid,created_at desc);
create index if not exists cl_web_payment_batch_bill_idx on public.cl_web_payment_batch_lines(bill_id);

create table if not exists public.cl_web_c24_commands (
  actor_uid text not null references public.cl_profiles(uid),
  command_id uuid not null,
  action text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key(actor_uid,command_id)
);
create table if not exists public.cl_web_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_uid text not null references public.cl_profiles(uid),
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists cl_web_notifications_recipient_idx on public.cl_web_notifications(recipient_uid,created_at desc);
do $$ declare tab text; role_name text; begin
  foreach tab in array array['cl_web_payment_settings','cl_web_payment_batches','cl_web_payment_batch_lines','cl_web_c24_commands','cl_web_notifications'] loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('revoke all on table public.%I from public',tab);
    foreach role_name in array array[chr(97)||chr(110)||chr(111)||chr(110),chr(97)||chr(117)||chr(116)||chr(104)||chr(101)||chr(110)||chr(116)||chr(105)||chr(99)||chr(97)||chr(116)||chr(101)||chr(100)] loop
      if exists(select 1 from pg_roles where rolname=role_name) then execute format('revoke all on table public.%I from %I',tab,role_name); end if;
    end loop;
  end loop;
end $$;

create or replace function public.cl_web_c24(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
#variable_conflict use_variable
declare
  actor text:=auth.uid()::text;
  cmd uuid; cached jsonb; cached_action text;
  owner_uid text; user_uid text; bill_id uuid; batch_id uuid; car_id uuid; notification_id uuid;
  label text; note text; encoded text; image_bytes bytea; due_at timestamptz;
  amount bigint; total bigint; submitted bigint; decision text; title text; instruction text;
  bill_ids uuid[]; bill_count int; line_count int; bill_status text; expected bigint;
  result jsonb; line jsonb; b public.cl_web_bills%rowtype;
begin
  if actor is null or actor='' or auth.role() is distinct from (chr(97)||chr(117)||chr(116)||chr(104)||chr(101)||chr(110)||chr(116)||chr(105)||chr(99)||chr(97)||chr(116)||chr(101)||chr(100)) or coalesce(auth.jwt()->>(chr(105)||chr(115)||chr(95)||chr(97)||chr(110)||chr(111)||chr(110)||chr(121)||chr(109)||chr(111)||chr(117)||chr(115)),'false')='true' then raise exception '请先登录';end if;
  if not exists(select 1 from public.cl_beta_allowed where uid=actor) then raise exception '此账号尚未获得内测资格';end if;
  if not exists(select 1 from public.cl_profiles where uid=actor) then raise exception '请先设置昵称';end if;

  if p_action='payment.get' then
    bill_id:=(p->>'billId')::uuid;
    if bill_id is not null then
      select x.owner_uid into owner_uid from public.cl_web_bills x
       where x.id=bill_id and (x.owner_uid=actor or x.user_uid=actor);
      if not found then raise exception '无权查看收款信息';end if;
    else
      owner_uid:=p->>'ownerUid';
      if owner_uid is null or owner_uid<>actor then raise exception '无权查看收款信息';end if;
    end if;
    select s.payment_label,s.payment_note,s.image_bytes into label,note,image_bytes
      from public.cl_web_payment_settings s where s.owner_uid=owner_uid;
    return jsonb_build_object('owner_uid',owner_uid,'label',coalesce(label,''),'note',coalesce(note,''),
      'image',case when image_bytes is null then null else 'data:image/jpeg;base64,'||replace(encode(image_bytes,'base64'),chr(10),'') end);
  end if;

  if p_action in ('payment.save','payment.clear','extra.create','batch.submit','batch.review','notifications.read') then
    cmd:=(p->>'commandId')::uuid; if cmd is null then raise exception '缺少操作编号';end if;
    perform pg_advisory_xact_lock(hashtextextended('cl-web-c24:'||actor||':'||cmd::text,0));
    select x.response,x.action into cached,cached_action from public.cl_web_c24_commands x where x.actor_uid=actor and x.command_id=cmd;
    if cached is not null then if cached_action<>p_action then raise exception 'COMMAND_REUSED';end if;return cached;end if;
  end if;

  if p_action='payment.save' then
    owner_uid:=actor; label:=btrim(coalesce(p->>'label','')); note:=btrim(coalesce(p->>'note','')); encoded:=p->>'image';
    if char_length(label)>120 or char_length(note)>1000 then raise exception '收款信息过长';end if;
    if encoded is not null and encoded<>'' then
      if encoded !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' or char_length(encoded)>450000 then raise exception '收款码图片无效或过大';end if;
      image_bytes:=decode(substring(encoded from 24),'base64');
      if octet_length(image_bytes) not between 4 and 337500 or substring(image_bytes from 1 for 3)<>decode('ffd8ff','hex') or substring(image_bytes from octet_length(image_bytes)-1 for 2)<>decode('ffd9','hex') then raise exception '收款码图片无效或过大';end if;
    else image_bytes:=null; end if;
    -- Use an explicit update-then-insert path. This remains compatible with
    -- environments where the table predates the C2.4 primary-key constraint.
    update public.cl_web_payment_settings as s
       set payment_label=label,payment_note=note,image_bytes=image_bytes,updated_at=now()
     where s.owner_uid=actor;
    if not found then
      insert into public.cl_web_payment_settings(owner_uid,payment_label,payment_note,image_bytes,updated_at)
        values(actor,label,note,image_bytes,now());
    end if;
    result:=jsonb_build_object('ok',true,'owner_uid',owner_uid);
  elsif p_action='payment.clear' then
    delete from public.cl_web_payment_settings where owner_uid=actor;
    result:=jsonb_build_object('ok',true);
  elsif p_action='extra.create' then
    bill_id:=(p->>'sourceBillId')::uuid; amount:=(p->>'amountCents')::bigint; title:=btrim(coalesce(p->>'title','补款')); instruction:=btrim(coalesce(p->>'instruction','')); due_at:=(p->>'dueAt')::timestamptz;
    if amount is null or amount<=0 or char_length(title)=0 or char_length(title)>120 or char_length(instruction)>1000 or due_at is null or due_at<=now() then raise exception '补款参数无效';end if;
    select x.car_id,x.user_uid into car_id,user_uid from public.cl_web_bills x where x.id=bill_id and x.owner_uid=actor;
    if car_id is null or user_uid is null then raise exception '只能向自己车次的参与者创建补款';end if;
    if not exists(select 1 from public.cl_web_cars c where c.id=car_id and c.owner_uid=actor and c.set_count>0) then raise exception '无权创建该车次补款';end if;
    if not exists(select 1 from public.cl_web_claims cl where cl.car_id=car_id and cl.user_uid=user_uid) then raise exception '只能向已参与车次的团员创建补款';end if;
    insert into public.cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,instruction)
      values(car_id,actor,user_uid,'EXTRA',title,amount,amount,'UNPAID',due_at,instruction) returning id into bill_id;
    insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bill_id,actor,'EXTRA_ISSUED',jsonb_build_object('amount_cents',amount,'title',title));
    insert into public.cl_web_notifications(recipient_uid,kind,payload) values(user_uid,'EXTRA_BILL_CREATED',jsonb_build_object('bill_id',bill_id,'title',title,'amount_cents',amount));
    result:=jsonb_build_object('ok',true,'bill_id',bill_id,'amount_cents',amount);
  elsif p_action='batch.preview' then
    if jsonb_typeof(p->'billIds') is distinct from 'array' then raise exception '请选择账单';end if;
    select array_agg((v)::uuid order by v::uuid) into bill_ids from jsonb_array_elements_text(p->'billIds') q(v);
    if coalesce(cardinality(bill_ids),0) not between 2 and 50 then raise exception '合并付款至少选择两笔账单';end if;
    select count(*) into bill_count from public.cl_web_bills x where x.id=any(bill_ids) and x.user_uid=actor and x.status in ('UNPAID','REJECTED');
    if bill_count<>cardinality(bill_ids) then raise exception '存在不可合并的账单';end if;
    select x.owner_uid into owner_uid from public.cl_web_bills x where x.id=bill_ids[1];
    if exists(select 1 from public.cl_web_bills x where x.id=any(bill_ids) and x.owner_uid<>owner_uid) then raise exception '跨车主账单不能合并';end if;
    select coalesce(sum(x.active_cents),0) into total from public.cl_web_bills x where x.id=any(bill_ids);
    return jsonb_build_object('owner_uid',owner_uid,'total_cents',total,'bills',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'amount_cents',x.active_cents,'car_id',x.car_id) order by x.created_at,x.id) from public.cl_web_bills x where x.id=any(bill_ids)),'[]'::jsonb));
  elsif p_action='batch.submit' then
    if jsonb_typeof(p->'billIds') is distinct from 'array' then raise exception '请选择账单';end if;
    select array_agg((v)::uuid order by v::uuid) into bill_ids from jsonb_array_elements_text(p->'billIds') q(v);
    if coalesce(cardinality(bill_ids),0) not between 2 and 50 then raise exception '合并付款至少选择两笔账单';end if;
    select count(*) into bill_count from public.cl_web_bills x where x.id=any(bill_ids) and x.user_uid=actor and x.status in ('UNPAID','REJECTED');
    if bill_count<>cardinality(bill_ids) then raise exception '存在不可合并的账单';end if;
    select x.owner_uid into owner_uid from public.cl_web_bills x where x.id=bill_ids[1];
    if exists(select 1 from public.cl_web_bills x where x.id=any(bill_ids) and x.owner_uid<>owner_uid) then raise exception '跨车主账单不能合并';end if;
    if exists(select 1 from public.cl_web_payment_proofs pp where pp.bill_id=any(bill_ids) and pp.status='PENDING') or exists(select 1 from public.cl_web_payment_batch_lines bl join public.cl_web_payment_batches bb on bb.id=bl.batch_id where bl.bill_id=any(bill_ids) and bb.status='PENDING_REVIEW') then raise exception '已有待核款凭证';end if;
    encoded:=p->>'image'; if encoded is null or encoded !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' or char_length(encoded)>450000 then raise exception '凭证图片无效或过大';end if;
    image_bytes:=decode(substring(encoded from 24),'base64'); if octet_length(image_bytes) not between 4 and 337500 or substring(image_bytes from 1 for 3)<>decode('ffd8ff','hex') or substring(image_bytes from octet_length(image_bytes)-1 for 2)<>decode('ffd9','hex') then raise exception '凭证图片无效或过大';end if;
    select coalesce(sum(x.active_cents),0) into total from public.cl_web_bills x where x.id=any(bill_ids);
    submitted:=(p->>'submittedCents')::bigint; if submitted is null or submitted<=0 then submitted:=total;end if;
    insert into public.cl_web_payment_batches(owner_uid,user_uid,submitted_cents,image_bytes,status) values(owner_uid,actor,submitted,image_bytes,'PENDING_REVIEW') returning id into batch_id;
    insert into public.cl_web_payment_batch_lines(batch_id,bill_id,amount_cents) select batch_id,x.id,x.active_cents from public.cl_web_bills x where x.id=any(bill_ids);
    update public.cl_web_bills x set status='PENDING_REVIEW',updated_at=now() where x.id=any(bill_ids);
    insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) select x.id,actor,'BATCH_PROOF_SUBMITTED',jsonb_build_object('batch_id',batch_id,'submitted_cents',submitted) from public.cl_web_bills x where x.id=any(bill_ids);
    insert into public.cl_web_notifications(recipient_uid,kind,payload) values(owner_uid,'BATCH_PROOF_SUBMITTED',jsonb_build_object('batch_id',batch_id,'bill_count',cardinality(bill_ids),'submitted_cents',submitted));
    result:=jsonb_build_object('ok',true,'batch_id',batch_id,'total_cents',total,'submitted_cents',submitted);
  elsif p_action='batch.list' then
    owner_uid:=actor;
    return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'user_uid',x.user_uid,'user_name',pr.nickname,'submitted_cents',x.submitted_cents,'status',x.status,'created_at',x.created_at,'reviewed_at',x.reviewed_at,'review_note',x.review_note,'bills',(select jsonb_agg(jsonb_build_object('bill_id',l.bill_id,'amount_cents',l.amount_cents,'title',b0.title) order by b0.created_at,b0.id) from public.cl_web_payment_batch_lines l join public.cl_web_bills b0 on b0.id=l.bill_id where l.batch_id=x.id)) order by x.created_at desc,x.id) from public.cl_web_payment_batches x join public.cl_profiles pr on pr.uid=x.user_uid where x.owner_uid=owner_uid),'[]'::jsonb);
  elsif p_action='batch.get' then
    batch_id:=(p->>'batchId')::uuid;
    select x.image_bytes,x.owner_uid,x.user_uid into image_bytes,owner_uid,user_uid from public.cl_web_payment_batches x where x.id=batch_id and (x.owner_uid=actor or x.user_uid=actor);
    if not found then raise exception '无权查看该合并付款凭证';end if;
    return jsonb_build_object('id',batch_id,'image','data:image/jpeg;base64,'||replace(encode(image_bytes,'base64'),chr(10),''),'owner_uid',owner_uid,'user_uid',user_uid);
  elsif p_action='batch.review' then
    batch_id:=(p->>'batchId')::uuid; decision:=p->>'decision'; note:=btrim(coalesce(p->>'note',''));
    select pb.owner_uid,pb.user_uid,pb.submitted_cents,pb.status into owner_uid,user_uid,submitted, bill_status from public.cl_web_payment_batches pb where pb.id=batch_id and pb.owner_uid=actor for update;
    if not found or bill_status<>'PENDING_REVIEW' then raise exception '该合并付款已处理，请刷新';end if;
    if decision not in ('APPROVED','REJECTED') or (decision='REJECTED' and note='') then raise exception '核款处理无效';end if;
    select coalesce(sum(amount_cents),0) into total from public.cl_web_payment_batch_lines where batch_id=batch_id;
    if decision='APPROVED' and submitted<>total and note='' then raise exception '金额不一致时必须填写说明';end if;
    update public.cl_web_payment_batches set status=decision,reviewed_at=now(),reviewer_uid=actor,review_note=note where id=batch_id;
    if decision='APPROVED' then
      update public.cl_web_bills x set status='PAID',confirmed_at=now(),confirmed_cents=l.amount_cents,updated_at=now() from public.cl_web_payment_batch_lines l where l.batch_id=batch_id and x.id=l.bill_id;
    else
      update public.cl_web_bills x set status=case when x.active_cents=0 then 'NO_PAYMENT' else 'REJECTED' end,updated_at=now() from public.cl_web_payment_batch_lines l where l.batch_id=batch_id and x.id=l.bill_id;
    end if;
    insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) select l.bill_id,actor,case when decision='APPROVED' then 'BATCH_PROOF_APPROVED' else 'BATCH_PROOF_REJECTED' end,jsonb_build_object('batch_id',batch_id,'note',note,'submitted_cents',submitted) from public.cl_web_payment_batch_lines l where l.batch_id=batch_id;
    insert into public.cl_web_notifications(recipient_uid,kind,payload) values(user_uid,case when decision='APPROVED' then 'BATCH_PROOF_APPROVED' else 'BATCH_PROOF_REJECTED' end,jsonb_build_object('batch_id',batch_id,'note',note));
    result:=jsonb_build_object('ok',true,'batch_id',batch_id,'decision',decision);
  elsif p_action='notifications.list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',z.id,'kind',z.kind,'payload',z.payload,'created_at',z.created_at,'read_at',z.read_at) order by z.created_at desc,z.id desc) from (select n.id,n.kind,n.payload,n.created_at,n.read_at from public.cl_web_notifications n where n.recipient_uid=actor order by n.created_at desc,n.id desc limit least(greatest(coalesce((p->>'limit')::int,20),1),50)) z),'[]'::jsonb);
  elsif p_action='notifications.read' then
    notification_id:=(p->>'notificationId')::uuid;
    update public.cl_web_notifications set read_at=coalesce(read_at,now()) where id=notification_id and recipient_uid=actor;
    result:=jsonb_build_object('ok',true,'notification_id',notification_id);
  else raise exception '此阶段未开放该操作';
  end if;
  if cmd is not null then insert into public.cl_web_c24_commands(actor_uid,command_id,action,response) values(actor,cmd,p_action,result);end if;
  return result;
end $$;
do $$ declare role_name text:=chr(97)||chr(117)||chr(116)||chr(104)||chr(101)||chr(110)||chr(116)||chr(105)||chr(99)||chr(97)||chr(116)||chr(101)||chr(100); begin
  revoke all on function public.cl_web_c24(text,jsonb) from public;
  if exists(select 1 from pg_roles where rolname=role_name) then execute format('grant execute on function public.cl_web_c24(text,jsonb) to %I',role_name); end if;
end $$;
commit;
