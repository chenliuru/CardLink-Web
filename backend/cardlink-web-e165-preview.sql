-- E1.6.4 + E1.6.5 rollback-only rehearsal
do $preview$
declare old_feed text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 old_guard text:=pg_get_functiondef('public.cl_web_d2_guard()'::regprocedure);
 old_rpc oid:=to_regprocedure('public.cl_web_e165(text,jsonb)');
 old_access boolean:=has_function_privilege('authenticated','public.cl_web_e16b(text,jsonb)','execute');
begin
 begin

declare
 feed text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 gate text:=$gate$tr.owner_uid=actor and tr.state='REVIEW'$gate$;
begin
 set local lock_timeout='4s';
 perform 'public.cl_web_e163_notice()'::regprocedure;
 perform 'public.cl_web_e16b_move_bills(uuid,uuid,uuid,uuid)'::regprocedure;
 if to_regprocedure('public.cl_web_e165(text,jsonb)') is not null then
  if has_function_privilege('authenticated','public.cl_web_e16b(text,jsonb)','execute')
    or not has_function_privilege('authenticated','public.cl_web_e165(text,jsonb)','execute')
    or position('tr.fee_offer' in feed)=0 then raise exception '请核对转位版本';end if;
  return;
 end if;
 if cardinality(string_to_array(feed,gate))<>2 or not has_function_privilege('authenticated','public.cl_web_e16b(text,jsonb)','execute')
  then raise exception '请先核对 E1.6.3 消息和转位接口';end if;
 alter table public.cl_web_transfers
  add column fee_plan jsonb not null default '[]', add column fee_offer jsonb,
  add column fee_version int not null default 0, add column source_ok boolean not null default false,
  add column target_ok boolean not null default false;
 -- Keep private bill keys and per-card attribution off the public quote and out of other users' ledgers.
 create table public.cl_web_extra_parts(
   bill_id uuid primary key references public.cl_web_bills(id),
   parts jsonb not null check(jsonb_typeof(parts)='array')
 );
 alter table public.cl_web_extra_parts enable row level security;
 revoke all on public.cl_web_extra_parts from public,anon,authenticated;

 -- New total-based charges freeze the remainder in issue order, then member order.
 -- Legacy non-divisible totals and adjusted amounts have no unique mapping.
 create function public.cl_web_e165_parts(info jsonb,amount bigint,fresh boolean) returns jsonb
 language plpgsql immutable set search_path=pg_catalog,public as $parts$
 declare n bigint; result jsonb;
 begin
  if info is null or info->>'method' is distinct from 'card' or coalesce(info->>'basis','') not in ('unit','total')
    or (info->>'suggested')::bigint is distinct from amount or (info->>'amount_cents')::bigint is distinct from amount
    or jsonb_typeof(info->'orders') is distinct from 'array' then return null;end if;
  n:=(info->>'weight')::bigint;
  if n is null or n<=0 or (info->>'basis'='unit' and (info->>'price')::numeric*n is distinct from amount::numeric)
   or (not fresh and amount%n<>0) then return null;end if;
  with cards as (
   select o->>'id' as hid,v.name,row_number() over(order by seq,v.ord) as pos
    from jsonb_array_elements(info->'orders') with ordinality as x(o,seq)
    cross join lateral jsonb_array_elements_text(o->'cards') with ordinality as v(name,ord)
  ) select jsonb_agg(jsonb_build_object('claim',hid,'name',name,'cents',amount/n+case when pos<=amount%n then 1 else 0 end)
     order by pos) into result from cards
    having count(*)=n and count(distinct (hid,name))=n and bool_and(hid is not null and name is not null);
  return result;
 end $parts$;
 revoke all on function public.cl_web_e165_parts(jsonb,bigint,boolean) from public,anon,authenticated;

 create function public.cl_web_e165_issue() returns trigger language plpgsql set search_path=pg_catalog,public as $issue$
 declare parts jsonb;
 begin
  parts:=public.cl_web_e165_parts(new.data,(new.data->>'amount_cents')::bigint,true);
  if parts is not null then insert into public.cl_web_extra_parts values(new.bill_id,parts);end if;
  return new;
 end $issue$;
 revoke all on function public.cl_web_e165_issue() from public,anon,authenticated;
 create trigger cl_e165_issue after insert on public.cl_web_bill_events
  for each row when (new.event_type='EXTRA_ISSUED') execute function public.cl_web_e165_issue();

 create function public.cl_web_e165_plan(hid uuid,chosen jsonb) returns jsonb
 language plpgsql set search_path=pg_catalog,public as $plan$
 declare h public.cl_web_claims%rowtype; b public.cl_web_bills%rowtype; info jsonb; parts jsonb;
 picked jsonb; amount bigint; result jsonb:='[]'; outstanding bigint;
 begin
  select * into strict h from public.cl_web_claims where id=hid;
  for b in select * from public.cl_web_bills where car_id=h.car_id and user_uid=h.user_uid and kind='EXTRA'
    and (status in ('UNPAID','REJECTED','PENDING_REVIEW') or private_resolution='PENDING') order by id for update loop
   if b.private_resolution='PENDING' or coalesce(b.confirmed_cents,0)>0 or b.active_cents<=0
    or b.owner_uid is distinct from (select owner_uid from public.cl_web_cars where id=h.car_id)
    then raise exception '补款异常，请先核对账单';end if;
   if b.status='PENDING_REVIEW' or exists(select from public.cl_web_payment_proofs where bill_id=b.id and status='PENDING')
    or exists(select from public.cl_web_payment_batch_lines l join public.cl_web_payment_batches g on g.id=l.batch_id
     where l.bill_id=b.id and g.status='PENDING_REVIEW') then raise exception '补款待核款，请先完成核款';end if;
   select e.data into info from public.cl_web_bill_events e where e.bill_id=b.id and e.event_type='EXTRA_ISSUED' limit 1;
   select a.parts into parts from public.cl_web_extra_parts a where a.bill_id=b.id;
   if parts is null and b.active_cents=b.original_cents then
    parts:=public.cl_web_e165_parts(info,b.active_cents,false);
   end if;
   amount:=null;picked:=null;
   if parts is not null then
    select sum((v->>'cents')::bigint),sum((v->>'cents')::bigint) filter(where v->>'claim'=hid::text and chosen ? (v->>'name')),
     jsonb_agg(v order by ord) filter(where v->>'claim'=hid::text and chosen ? (v->>'name'))
     into outstanding,amount,picked from jsonb_array_elements(parts) with ordinality a(v,ord);
    if outstanding is distinct from b.active_cents then raise exception '逐卡补款明细与账单不符';end if;
    if picked is null then continue;end if;
   elsif jsonb_typeof(info->'orders')='array' and jsonb_array_length(info->'orders')>0 and not exists(
    select from jsonb_array_elements(info->'orders') o where o->>'id'=hid::text and
     exists(select from jsonb_array_elements_text(chosen) v where (o->'cards') ? v))
    then continue;
   end if;
   result:=result||jsonb_build_array(jsonb_build_object('bill',b.id,'parts',parts,'picked',picked,
    'original',b.original_cents,'active',b.active_cents,'method',info->>'method','status',b.status,
    'fee',jsonb_build_object('title',b.title,'due',b.due_at,'version',b.updated_at,'move',amount,
     'lines',(select jsonb_agg(v-'claim' order by ord) from jsonb_array_elements(picked) with ordinality a(v,ord)))));
  end loop;
  return result;
 end $plan$;
 revoke all on function public.cl_web_e165_plan(uuid,jsonb) from public,anon,authenticated;

 -- A reserved sibling must retain its seat, but should not freeze unrelated positions.
 create or replace function public.cl_web_d2_guard() returns trigger
 language plpgsql security definer set search_path=pg_catalog,public as $guard$
 begin
  if tg_table_name='cl_web_claims' then
   if exists(select from public.cl_web_d2_items i where i.claim_id=old.id and i.reserved_id is not null
     and (new.status is distinct from old.status or new.user_uid is distinct from old.user_uid
       or new.car_id is distinct from old.car_id or new.set_no is distinct from old.set_no
       or (new.member_ids ? i.member_name) is not true))
    then raise exception '认领含已申请发货或已发货的小卡。未寄出时请先取消发货单。';end if;
   return new;
  end if;
  if exists(select from public.cl_web_d2_items i where i.reserved_id=old.id)
   then raise exception '这批小卡已申请发货或已发货，不能撤回到货。未寄出时请先取消发货单。';end if;
  return old;
 end $guard$;
 revoke all on function public.cl_web_d2_guard() from public,anon,authenticated;
 create or replace function public.cl_web_e165_quote(hid uuid,source_actor text,chosen jsonb)
 returns jsonb language plpgsql set search_path=pg_catalog,public as $quote$
 declare h public.cl_web_claims%rowtype; s public.cl_web_sets%rowtype; c public.cl_web_cars%rowtype;
 extras jsonb; result jsonb; locked_bills uuid[];
 begin
  select * into h from public.cl_web_claims where id=hid;
  if not found or h.status<>'ACTIVE' or h.user_uid<>source_actor then raise exception '认领已失效或不属于发起人';end if;
  select * into c from public.cl_web_cars where id=h.car_id for update;
  select * into s from public.cl_web_sets where car_id=h.car_id and set_no=h.set_no;
  if not found or not (s.state='formed' or (s.locked_at is not null and s.state in ('locked','partial_cancelled')) or (s.state='partial_cancelled' and s.formed_at is not null))
   then raise exception '仅已成车或已提前锁车的小卡可转位';end if;
  if jsonb_typeof(chosen) is distinct from 'array' or jsonb_array_length(chosen)=0 or jsonb_array_length(chosen)>jsonb_array_length(h.member_ids) then raise exception '请选择有效小卡';end if;
  if exists(select from jsonb_array_elements(chosen) v where jsonb_typeof(v)<>'string')
    or (select count(distinct v) from jsonb_array_elements_text(chosen) v)<>jsonb_array_length(chosen)
    or not h.member_ids @> chosen then raise exception '小卡重复或不属于认领';end if;
  perform from public.cl_web_arrivals a where a.claim_id=h.id and chosen ? a.member_name order by a.id for update;
  if exists(select from public.cl_web_arrivals a where a.claim_id=h.id and chosen ? a.member_name and
     (a.status<>'IN_STORAGE' or a.user_uid<>source_actor or a.car_id<>h.car_id or a.owner_uid<>c.owner_uid))
   then raise exception '小卡已发货或到货归属异常，不能转位';end if;
  if exists(select from public.cl_web_d2_items i where i.claim_id=h.id and chosen ? i.member_name and i.reserved_id is not null)
   then raise exception '小卡已申请发货，请先从发货单移除';end if;
  select array_agg(b.id order by b.id) into locked_bills from public.cl_web_bills b
   where (b.car_id=h.car_id and b.user_uid=h.user_uid and b.kind='EXTRA')
    or exists(select from public.cl_web_bill_lines l where l.bill_id=b.id and l.claim_id=h.id and chosen ? l.member_name);
  perform from public.cl_web_bills b where b.id=any(locked_bills) order by b.id for update;
  select array_agg(distinct l.bill_id order by l.bill_id) into locked_bills
   from public.cl_web_bill_lines l where l.claim_id=h.id and chosen ? l.member_name;
  if exists(select from public.cl_web_bill_lines l join public.cl_web_bills b on b.id=l.bill_id
    where l.claim_id=h.id and chosen ? l.member_name and
    (l.cancelled_at is not null or b.car_id<>h.car_id or b.owner_uid<>c.owner_uid or b.user_uid<>h.user_uid or b.kind<>'CARD'
     or b.status not in ('UNPAID','REJECTED','PAID','NO_PAYMENT') or b.private_resolution='PENDING'
     or (b.status='NO_PAYMENT' and l.amount_cents<>0)
     or (b.status='PAID' and coalesce(b.confirmed_cents,0)<b.active_cents)))
   then raise exception '卡款待核款或存在异常，请车主先处理账单';end if;
  if exists(select from public.cl_web_payment_proofs pp where pp.bill_id=any(locked_bills) and pp.status='PENDING')
   or exists(select from public.cl_web_payment_batch_lines l join public.cl_web_payment_batches b on b.id=l.batch_id
     where l.bill_id=any(locked_bills) and b.status='PENDING_REVIEW')
   then raise exception '卡款待核款，请先完成核款';end if;
  if exists(select from public.cl_web_bills b where b.id=any(locked_bills)
    and b.active_cents<>(select coalesce(sum(l.amount_cents),0) from public.cl_web_bill_lines l where l.bill_id=b.id and l.cancelled_at is null))
   then raise exception '原账单金额与明细不一致，请车主先处理';end if;
  if s.locked_at is not null and exists(select from jsonb_array_elements_text(chosen) v
    where not exists(select from public.cl_web_bill_lines l where l.claim_id=h.id and l.member_name=v))
   then raise exception '已锁车小卡缺少账单，请车主先处理';end if;
  select coalesce(jsonb_agg(jsonb_build_object('member',v.name,
    'card_cents',(price.item->>'price_cents')::bigint,
    'payable_cents',case when b.status in ('UNPAID','REJECTED') then l.amount_cents else 0 end,
    'payment',case when b.status in ('UNPAID','REJECTED') then 'DUE' when b.status='PAID' then 'SETTLED' when b.status='NO_PAYMENT' then 'FREE' else 'UNBILLED' end,
    'due_at',b.due_at) order by v.name),'[]') into result
   from jsonb_array_elements_text(chosen) v(name)
   left join jsonb_array_elements(c.members) price(item) on price.item->>'name'=v.name
   left join public.cl_web_bill_lines l on l.claim_id=h.id and l.member_name=v.name
   left join public.cl_web_bills b on b.id=l.bill_id;
  if exists(select from jsonb_array_elements(result) v where v->'card_cents'='null'::jsonb) then raise exception '小卡价格缺失';end if;
  select jsonb_agg(v||case when a.id is null then '{}'::jsonb else jsonb_build_object('arrival',
    jsonb_build_object('at',a.arrived_at,'due',a.storage_due_at,'registered',a.created_at)) end order by ord)
    into result from jsonb_array_elements(result) with ordinality z(v,ord)
    left join public.cl_web_arrivals a on a.claim_id=h.id and a.member_name=v->>'member';
  select jsonb_agg(v->'fee' order by ord) into extras
   from jsonb_array_elements(public.cl_web_e165_plan(hid,chosen)) with ordinality z(v,ord);
  if extras is not null then result:=jsonb_set(result,'{0,extras}',extras);end if;
  return result;
 end $quote$;
 revoke all on function public.cl_web_e165_quote(uuid,text,jsonb) from public,anon,authenticated;

 -- Execute only after fresh quote, private plan, locks and approvals have been checked.
 create function public.cl_web_e165_move(t public.cl_web_transfers,dest uuid) returns void
 language plpgsql set search_path=pg_catalog,public as $move$
 declare r jsonb; b public.cl_web_bills%rowtype; amount bigint; idx int:=-1; bid uuid; keep jsonb; pass jsonb;
 days int; mode text; latest timestamptz; moved int; logdata jsonb;
 begin
  for r in select value from jsonb_array_elements(t.fee_plan) loop
   idx:=idx+1;
   select * into strict b from public.cl_web_bills where id=(r->>'bill')::uuid and kind='EXTRA'
    and user_uid=t.source_uid and owner_uid=t.owner_uid and car_id=t.car_id and status in ('UNPAID','REJECTED') for update;
   amount:=coalesce((r#>>'{fee,move}')::bigint,(t.fee_offer->>idx)::bigint);
   if amount is null or amount<0 or amount>b.active_cents or b.active_cents<>(r->>'active')::bigint
    then raise exception '补款金额有变，请重新核对';end if;
   if r->>'parts' is not null then
    select coalesce(jsonb_agg(v order by ord),'[]') into keep from jsonb_array_elements(r->'parts') with ordinality a(v,ord)
     where not (v->>'claim'=t.claim_id::text and t.members ? (v->>'name'));
    select jsonb_agg(v||jsonb_build_object('claim',dest) order by ord) into pass
     from jsonb_array_elements(r->'picked') with ordinality a(v,ord);
    if coalesce((select sum((v->>'cents')::bigint) from jsonb_array_elements(keep) v),0)+amount<>b.active_cents or
       (select sum((v->>'cents')::bigint) from jsonb_array_elements(pass) v) is distinct from amount::numeric
      then raise exception '逐卡补款金额核对失败';end if;
    insert into public.cl_web_extra_parts values(b.id,keep) on conflict(bill_id) do update set parts=excluded.parts;
   end if;
   logdata:=jsonb_build_object('transfer_id',t.id,'moved_payable_cents',amount,'members',t.members,'lines',r#>'{fee,lines}');
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data)
    values(b.id,t.owner_uid,'TRANSFER_OUT',logdata||jsonb_build_object('remaining_cents',b.active_cents-amount));
   if amount=0 then continue;end if;
   update public.cl_web_bills set active_cents=b.active_cents-amount,
     status=case when b.active_cents=amount then 'CANCELLED' else b.status end,updated_at=clock_timestamp() where id=b.id;
   insert into public.cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,instruction)
    values(t.car_id,t.owner_uid,t.target_uid,'EXTRA',b.title,amount,amount,'UNPAID',b.due_at,
     '转位补款，沿用原付款截止时间。内测仅使用模拟付款。') returning id into bid;
   if r->>'parts' is not null then insert into public.cl_web_extra_parts values(bid,pass);end if;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(bid,t.owner_uid,'TRANSFER_IN',logdata);
   update public.cl_web_notifications set suspended=true where kind='EXTRA_BILL_CREATED'
    and payload->>'bill_id'=b.id::text and recipient_uid=t.source_uid and b.active_cents=amount and not suspended;
   insert into public.cl_web_notifications(recipient_uid,kind,payload)
    values(t.target_uid,'EXTRA_BILL_CREATED',jsonb_build_object('bill_id',bid,'label',b.title,'amount_cents',amount));
  end loop;
  select greatest(1,least(coalesce(storage_days,30),365)),storage_mode into days,mode
   from public.cl_web_cars where id=t.car_id;
  if mode='latest' then
   select max(arrived_at)+days*interval '1 day' into latest from public.cl_web_arrivals
    where car_id=t.car_id and status='IN_STORAGE';
  end if;
  -- Keep physical arrival, original source event, and any approved deadline floor.
  -- Updating storage_due_at also reschedules notifications, even if the date is unchanged.
  update public.cl_web_arrivals a set claim_id=dest,user_uid=t.target_uid,
    storage_due_at=coalesce(latest,a.arrived_at+days*interval '1 day')
   where a.claim_id=t.claim_id and a.car_id=t.car_id and a.user_uid=t.source_uid and a.owner_uid=t.owner_uid
    and a.status='IN_STORAGE' and t.members ? a.member_name
    and not exists(select from public.cl_web_d2_items i where i.reserved_id=a.id);
  get diagnostics moved=row_count;
  if moved<>(select count(*) from jsonb_array_elements(t.card_quote) v where v ? 'arrival')
   then raise exception '到货或发货状态有变，请重新核对';end if;
 end $move$;
 revoke all on function public.cl_web_e165_move(public.cl_web_transfers,uuid) from public,anon,authenticated;

 -- Only actionable applications count as an owner's to-do.
 execute replace(feed,gate,gate||' and (tr.fee_offer is null or (tr.source_ok and tr.target_ok))');
 create function public.cl_web_e165_notify() returns trigger language plpgsql set search_path=pg_catalog,public as $notify$
 declare body jsonb; stamp timestamptz:=clock_timestamp();
 begin
  if new.fee_version=0 then return new;end if;
  update public.cl_web_notifications set suspended=true where payload ? 'transfer_id'
   and payload->>'transfer_id'=new.id::text and not suspended
   and (kind in ('TRANSFER_REVIEW','TRANSFER_ACCEPTED') or (kind='TRANSFER_CONFIRM'
    and (new.state<>'REVIEW' or new.fee_version<>old.fee_version or
     (new.source_ok and recipient_uid=new.source_uid) or (new.target_ok and recipient_uid=new.target_uid))));
  if new.state<>'REVIEW' then return new;end if;
  select jsonb_build_object('transfer_id',new.id,'label',c.title||' · 第'||h.set_no||'套')
   into strict body from public.cl_web_cars c join public.cl_web_claims h on h.car_id=c.id
   where c.id=new.car_id and h.id=new.claim_id;
  if new.fee_version<>old.fee_version then
   insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at) values
    (new.source_uid,'TRANSFER_CONFIRM',body,stamp),(new.target_uid,'TRANSFER_CONFIRM',body,stamp);
  elsif new.source_ok and new.target_ok and not(old.source_ok and old.target_ok) then
   insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at)
    values(new.owner_uid,'TRANSFER_REVIEW',body,stamp);
  end if;
  return new;
 end $notify$;
 revoke all on function public.cl_web_e165_notify() from public,anon,authenticated;
 create trigger cl_e165_notify after update of state,fee_version,source_ok,target_ok on public.cl_web_transfers
  for each row execute function public.cl_web_e165_notify();
 create or replace function public.cl_web_e165(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $rpc$
 declare actor text:=auth.uid()::text; t public.cl_web_transfers%rowtype; c public.cl_web_cars%rowtype;
 h public.cl_web_claims%rowtype; peer public.cl_web_claims%rowtype;
 tid uuid; hid uuid; cid uuid; token uuid; cmd uuid; prior public.cl_web_transfer_commands%rowtype;
 per_fee jsonb; proposed jsonb; i int; cents bigint; manual boolean;
 chosen jsonb; current_quote jsonb; remainder jsonb; moved_id uuid; new_id uuid; answer jsonb; note text;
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
    'expires_at',x.expires_at,'created_at',x.created_at,'decision_note',x.decision_note,'quote',x.card_quote,
    'invite',case when x.source_uid=actor and x.state='INVITED' and x.expires_at>clock_timestamp() then x.invite else null end,
    'version',x.fee_version,'offer',x.fee_offer,'source_ok',x.source_ok,'target_ok',x.target_ok,
    'costs',case when p->>'view'='owner' or x.source_uid=actor then
      (select jsonb_agg(jsonb_build_object('original',u->'original','active',u->'active','method',u->'method') order by idx)
       from jsonb_array_elements(x.fee_plan) with ordinality a1(u,idx)) end,
    'is_source',x.source_uid=actor,'is_target',x.target_uid=actor)
    order by x.created_at desc,x.id) from public.cl_web_transfers x join public.cl_web_cars a on a.id=x.car_id
    join public.cl_web_claims q on q.id=x.claim_id
    join public.cl_profiles s on s.uid=x.source_uid left join public.cl_profiles z on z.uid=x.target_uid
    where (p->>'view'='owner' and x.owner_uid=actor) or (p->>'view'='member' and actor in (x.source_uid,x.target_uid))),'[]'::jsonb);
  end if;
  if p_action='quote' then
   hid:=(p->>'claimId')::uuid;
   select car_id into cid from public.cl_web_claims where id=hid and user_uid=actor;
   if not found then raise exception '无权发起转位';end if;
   perform from public.cl_web_cars where id=cid for update;
   return public.cl_web_e165_quote(hid,actor,p->'members');
  end if;
  if p_action='invite.preview' then
   token:=(p->>'invite')::uuid;
   select * into t from public.cl_web_transfers where invite=token;
   if not found or t.state<>'INVITED' or t.expires_at<=clock_timestamp() or actor=t.source_uid then raise exception '邀请无效、已使用或已过期';end if;
   perform from public.cl_web_cars where id=t.car_id for update;
   select * into strict t from public.cl_web_transfers where invite=token for update;
   if t.state<>'INVITED' or t.expires_at<=clock_timestamp() or actor=t.source_uid then raise exception '邀请无效、已使用或已过期';end if;
   current_quote:=public.cl_web_e165_quote(t.claim_id,t.source_uid,t.members);
   if t.card_quote is distinct from current_quote then raise exception '小卡或付款状态已变化，请重新发起';end if;
   return (select jsonb_build_object('car',a.title,'set_no',q.set_no,'members',t.members,'source',s.nickname,'expires_at',t.expires_at,'quote',t.card_quote)
    from public.cl_web_cars a join public.cl_web_claims q on q.car_id=a.id join public.cl_profiles s on s.uid=t.source_uid
    where a.id=t.car_id and q.id=t.claim_id);
  end if;
  if coalesce(p_action,'') not in ('create','accept','approve','reject','withdraw','allocate','confirm') then raise exception '未知转位操作';end if;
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
    (case when p_action='withdraw' then source_uid=actor when p_action='confirm' then actor in (source_uid,target_uid) else owner_uid=actor end);
   if not found then raise exception '无权处理转位';end if;
  end if;
  select * into strict c from public.cl_web_cars where id=cid for update;
  if p_action='create' then
   chosen:=p->'members';
   current_quote:=public.cl_web_e165_quote(hid,actor,chosen);
   if p->'expectedQuote' is distinct from current_quote then raise exception '费用已变化，请重新预览';end if;
   if exists(select from public.cl_web_transfers x where x.claim_id=hid and (x.state='REVIEW' or (x.state='INVITED' and x.expires_at>clock_timestamp())) and exists(select from jsonb_array_elements_text(chosen) v where x.members ? v))
    then raise exception '所选小卡已有未完成转位';end if;
   insert into public.cl_web_transfers(car_id,claim_id,source_uid,owner_uid,members,card_quote,fee_plan) values(cid,hid,actor,c.owner_uid,chosen,current_quote,public.cl_web_e165_plan(hid,chosen)) returning * into t;
   answer:=jsonb_build_object('id',t.id,'invite',t.invite,'state',t.state,'expires_at',t.expires_at);
  else
   select * into strict t from public.cl_web_transfers where id=tid for update;
   if t.state='INVITED' and t.expires_at<=clock_timestamp() then raise exception '转位已过期，请重新发起';end if;
   if p_action='accept' then
    if t.state<>'INVITED' or actor=t.source_uid then raise exception '邀请已使用或不能自己接位';end if;
    current_quote:=public.cl_web_e165_quote(t.claim_id,t.source_uid,t.members);
    if t.card_quote is distinct from current_quote or p->'expectedQuote' is distinct from current_quote then raise exception '小卡或费用已变化，请重新发起并确认';end if;
    update public.cl_web_transfers set target_uid=actor,state='REVIEW',accepted_at=clock_timestamp() where id=t.id;
    answer:=jsonb_build_object('id',t.id,'state','REVIEW');
   elsif p_action in ('allocate','confirm') then
    if t.state<>'REVIEW' or t.target_uid is null or (p->>'version')::int is distinct from t.fee_version
     then raise exception '申请或分配版本已变化，请刷新';end if;
    current_quote:=public.cl_web_e165_quote(t.claim_id,t.source_uid,t.members);
    if t.card_quote is distinct from current_quote or p->'expectedQuote' is distinct from current_quote
      or t.fee_plan is distinct from public.cl_web_e165_plan(t.claim_id,t.members)
     then raise exception '费用或到货已变化，请撤回后重新发起';end if;
    proposed:=p->'offer';
    if p_action='allocate' then
     if actor<>t.owner_uid or jsonb_typeof(proposed) is distinct from 'array'
       or jsonb_array_length(proposed)<>jsonb_array_length(t.fee_plan)
      then raise exception '请逐笔分配补款';end if;
     i:=-1;manual:=false;
     for per_fee in select value from jsonb_array_elements(t.fee_plan) loop
      i:=i+1;
      if jsonb_typeof(proposed->i) is distinct from 'number' or (proposed->>i) !~ '^(0|[1-9][0-9]{0,12})$'
       then raise exception '请填写有效补款金额';end if;
      cents:=(proposed->>i)::bigint;
      if cents>(per_fee->>'active')::bigint then raise exception '不得超过当前有效金额';end if;
      if per_fee#>>'{fee,move}' is null then manual:=true;
      elsif cents<>(per_fee#>>'{fee,move}')::bigint then raise exception '逐卡补款不可修改';end if;
     end loop;
     if not manual or t.fee_offer=proposed then raise exception '分配无变化';end if;
     update public.cl_web_transfers set fee_version=fee_version+1,fee_offer=proposed,source_ok=false,target_ok=false where id=t.id;
    else
     if actor not in (t.source_uid,t.target_uid) or t.fee_offer is null or proposed is distinct from t.fee_offer
      then raise exception '补款分配有变，请重新确认';end if;
     if (actor=t.source_uid and t.source_ok) or (actor=t.target_uid and t.target_ok)
      then raise exception '已经确认过本次分配';end if;
     update public.cl_web_transfers set source_ok=source_ok or actor=t.source_uid,
      target_ok=target_ok or actor=t.target_uid where id=t.id;
    end if;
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
    current_quote:=public.cl_web_e165_quote(t.claim_id,t.source_uid,t.members);
    if t.card_quote is distinct from current_quote or p->'expectedQuote' is distinct from current_quote then raise exception '小卡或费用已变化，请重新发起并确认';end if;
    if t.fee_plan is distinct from public.cl_web_e165_plan(t.claim_id,t.members) then raise exception '补款已变化，请重新发起';end if;
    if exists(select from jsonb_array_elements(t.fee_plan) r where r#>>'{fee,move}' is null)
     and (t.fee_offer is null or not t.source_ok or not t.target_ok or (p->>'version')::int is distinct from t.fee_version
       or p->'offer' is distinct from t.fee_offer)
     then raise exception '请等待双方确认最新补款分配';end if;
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
    perform public.cl_web_e165_move(t,new_id);
    perform public.cl_web_e16b_move_bills(t.id,h.id,moved_id,new_id);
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
 revoke all on function public.cl_web_e165(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e165(text,jsonb) to authenticated;
 revoke all on function public.cl_web_e16b(text,jsonb) from public,anon,authenticated;
 if has_function_privilege('anon','public.cl_web_e165(text,jsonb)','execute')
  or not has_function_privilege('authenticated','public.cl_web_e165(text,jsonb)','execute')
  or has_function_privilege('authenticated','public.cl_web_e16b(text,jsonb)','execute')
  or has_table_privilege('authenticated','public.cl_web_extra_parts','select')
  or has_function_privilege('authenticated','public.cl_web_e165_plan(uuid,jsonb)','execute')
  then raise exception '转位权限异常';end if;
end;
  raise exception using errcode='ZX165',message='rollback';
 exception when sqlstate 'ZX165' then null;
 end;
 if old_feed is distinct from pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure)
   or old_guard is distinct from pg_get_functiondef('public.cl_web_d2_guard()'::regprocedure)
   or old_rpc is distinct from to_regprocedure('public.cl_web_e165(text,jsonb)')::oid
   or old_access is distinct from has_function_privilege('authenticated','public.cl_web_e16b(text,jsonb)','execute')
  then raise exception '预演回滚异常';end if;
end $preview$;
