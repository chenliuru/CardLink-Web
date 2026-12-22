-- CardLink D2. Existing D1.4.2 + C2.4 installation. No historical data updates.
begin;
create table if not exists public.cl_web_d2_parcels (
 id uuid primary key default gen_random_uuid(),
 owner_uid text not null references public.cl_profiles(uid),
 user_uid text not null references public.cl_profiles(uid),
 state text not null check(state in ('QUOTE','OPEN','PACKED','SHIPPED','CANCELLED')),
 province text not null, tariff jsonb, recipient text not null, phone text not null, address text not null, memo text not null default '',
 postage int check(postage between 0 and 1000000), material int check(material between 0 and 1000000),
 bill_id uuid unique references public.cl_web_bills(id),
 carrier text, tracking text, cancel_reason text,
 revision int not null default 1, created_at timestamptz not null default now(), shipped_at timestamptz
);
create index if not exists cl_web_d2_member_idx on public.cl_web_d2_parcels(user_uid,created_at desc);
create index if not exists cl_web_d2_owner_idx on public.cl_web_d2_parcels(owner_uid,created_at desc);
-- A cancellation retains the snapshot and releases only its live reservation.
create table if not exists public.cl_web_d2_items (
 parcel_id uuid not null references public.cl_web_d2_parcels(id),
 arrival_id uuid not null, reserved_id uuid unique references public.cl_web_arrivals(id),
 car_id uuid not null, claim_id uuid not null, car_title text not null,
 set_no int not null, member_name text not null, arrived_at timestamptz not null,
 primary key(parcel_id,arrival_id), check(reserved_id is null or reserved_id=arrival_id)
);
create index if not exists cl_web_d2_claim_idx on public.cl_web_d2_items(claim_id) where reserved_id is not null;
create table if not exists public.cl_web_d2_commands (
 actor_uid text not null, command_id uuid not null, action text not null, parcel_id uuid not null,
 response jsonb not null, created_at timestamptz not null default now(), primary key(actor_uid,command_id)
);
do $privacy$ declare t text; begin
 foreach t in array array['cl_web_d2_parcels','cl_web_d2_items','cl_web_d2_commands'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
 end loop;
end $privacy$;

-- Never let an older procurement or car screen invalidate a live packing list.
create or replace function public.cl_web_d2_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $guard$
begin
 if tg_table_name='cl_web_claims' then
  if exists(select 1 from public.cl_web_d2_items i where i.claim_id=old.id and i.reserved_id is not null)
   then raise exception '认领含已申请发货或已发货的小卡。未寄出时请先取消发货单。'; end if;
  return new;
 end if;
 if exists(select 1 from public.cl_web_d2_items i where i.reserved_id=old.id)
   then raise exception '这批小卡已申请发货或已发货，不能撤回到货。未寄出时请先取消发货单。'; end if;
 return old;
end $guard$;
revoke all on function public.cl_web_d2_guard() from public,anon,authenticated;
drop trigger if exists cl_web_d2_protect_claim on public.cl_web_claims;
create trigger cl_web_d2_protect_claim before update of status,member_ids,user_uid,car_id,set_no on public.cl_web_claims
 for each row when (old.status is distinct from new.status or old.member_ids is distinct from new.member_ids
 or old.user_uid is distinct from new.user_uid or old.car_id is distinct from new.car_id or old.set_no is distinct from new.set_no)
 execute function public.cl_web_d2_guard();
drop trigger if exists cl_web_d2_protect_arrival on public.cl_web_arrivals;
create trigger cl_web_d2_protect_arrival before delete on public.cl_web_arrivals
 for each row execute function public.cl_web_d2_guard();

create or replace function public.cl_web_d2_stock(p_user text,p_owner text)
returns table(id uuid,owner_uid text,owner_name text,car_id uuid,car_title text,set_no int,
 member_name text,arrived_at timestamptz,storage_due_at timestamptz)
language sql stable set search_path=pg_catalog,public as $stock$
 select a.id,a.owner_uid,pr.nickname::text,c.id,c.title::text,cl.set_no::int,a.member_name,a.arrived_at,a.storage_due_at
 from public.cl_web_arrivals a join public.cl_web_cars c on c.id=a.car_id and c.owner_uid=a.owner_uid
 join public.cl_web_claims cl on cl.id=a.claim_id and cl.car_id=c.id and cl.user_uid=a.user_uid
 join public.cl_profiles pr on pr.uid=c.owner_uid
 where a.user_uid=p_user and (p_owner is null or a.owner_uid=p_owner)
 and cl.status='ACTIVE' and cl.member_ids ? a.member_name and a.status='IN_STORAGE'
 and not exists(select 1 from public.cl_web_d2_items i where i.reserved_id=a.id)
$stock$;
revoke all on function public.cl_web_d2_stock(text,text) from public,anon,authenticated;

create table if not exists public.cl_web_d2_rules (
 owner_uid text primary key references public.cl_profiles(uid),
 base_cents int not null check(base_cents between 0 and 1000000),
 remote_cents int not null check(remote_cents between 0 and 1000000),
 regions text[] not null,
 unit_cents int not null check(unit_cents between 0 and 1000000),
 per_card boolean not null,
 days int not null check(days between 1 and 90), revision int not null
);
alter table public.cl_web_d2_rules enable row level security;
revoke all on public.cl_web_d2_rules from public,anon,authenticated;
-- C2's generic proof rejection treats a bill without claim lines as cancelled.
-- Shipping charges cover a parcel and intentionally have no card-price lines.
create or replace function public.cl_web_d2_reject() returns trigger
language plpgsql set search_path=pg_catalog,public as $reject$
begin
 new.status:='REJECTED';
 return new;
end $reject$;
revoke all on function public.cl_web_d2_reject() from public,anon,authenticated;
drop trigger if exists cl_web_d2_shipping_reject on public.cl_web_bills;
create trigger cl_web_d2_shipping_reject before update of status on public.cl_web_bills for each row
 when (old.kind='SHIPPING' and old.status='PENDING_REVIEW' and new.status='CANCELLED' and new.active_cents>0)
 execute function public.cl_web_d2_reject();

create or replace function public.cl_web_d2(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $d2$
declare
 actor text:=auth.uid()::text; v_owner text; v_cmd uuid; v_id uuid; v_result jsonb; v_cached text;
 v_ids uuid[]; v_all uuid[]; v_confirm uuid[]; v_view text; v_n int; v_bill uuid; v_pay text;
 v_name text; v_phone text; v_addr text; v_memo text; v_reason text; v_carrier text; v_tracking text;
 v_ship int; v_pack int; v_total int; v_car uuid; v_notify text; v_target text;
 sh public.cl_web_d2_parcels%rowtype; r public.cl_web_d2_rules%rowtype;
 v_province text; remote_list text[];
 zones text[]:=array['北京','天津','河北','山西','内蒙古','辽宁','吉林','黑龙江','上海','江苏','浙江','安徽','福建','江西','山东','河南','湖北','湖南','广东','广西','海南','重庆','四川','贵州','云南','西藏','陕西','甘肃','青海','宁夏','新疆','香港','澳门','台湾','其他'];
begin
 if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception '请先登录'; end if;
 if not exists(select 1 from public.cl_beta_allowed a join public.cl_profiles pr on pr.uid=a.uid where a.uid=actor)
    then raise exception '请先开通内测并设置昵称'; end if;
 if p_action='rules.get' then
  select * into r from public.cl_web_d2_rules where owner_uid=actor;
  return jsonb_build_object('regions',zones,'rule',case when r.owner_uid is not null then to_jsonb(r) end);
 elsif p_action='rules.save' then
  if not exists(select 1 from public.cl_web_cars where owner_uid=actor) then raise exception '仅车主可设置邮费';end if;
  perform pg_advisory_xact_lock(hashtextextended('cl-d2-rules:'||actor,0));
  select * into r from public.cl_web_d2_rules where owner_uid=actor;
  if coalesce(r.revision,0) is distinct from (p->>'revision')::int then raise exception '计费规则已变化，请刷新';end if;
  remote_list:=array(select distinct v from jsonb_array_elements_text(p->'regions') t(v));
  if not remote_list <@ zones or jsonb_typeof(p->'per_card') is distinct from 'boolean'
     or jsonb_typeof(p->'regions') is distinct from 'array' then raise exception '请检查地区和包材规则';end if;
  insert into public.cl_web_d2_rules as d(owner_uid,base_cents,remote_cents,regions,unit_cents,per_card,days,revision)
   values(actor,(p->>'base_cents')::int,(p->>'remote_cents')::int,remote_list,(p->>'unit_cents')::int,(p->>'per_card')::boolean,(p->>'days')::int,1)
   on conflict(owner_uid) do update set base_cents=excluded.base_cents,remote_cents=excluded.remote_cents,regions=excluded.regions,
   unit_cents=excluded.unit_cents,per_card=excluded.per_card,days=excluded.days,revision=d.revision+1;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='stock.list' then
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.storage_due_at,x.car_id,x.set_no,x.member_name)
    from public.cl_web_d2_stock(actor,null) x),'[]'::jsonb);
 elsif p_action='parcel.list' then
  v_view:=p->>'view';
  if v_view is null or v_view not in ('member','owner') then raise exception '请选择发货角色'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',s.id,'created_at',s.created_at,'revision',s.revision,'owner_name',op.nickname,'user_name',up.nickname,
    'state',s.state,'bill_id',s.bill_id,'bill_status',b.status,'postage',s.postage,'material',s.material,
    'carrier',s.carrier,'tracking',s.tracking,'shipped_at',s.shipped_at,'cancel_reason',s.cancel_reason,
    'items',(select jsonb_agg(jsonb_build_object('id',i.arrival_id,'car_id',i.car_id,'car_title',i.car_title,
      'set_no',i.set_no,'member_name',i.member_name) order by i.car_title,i.car_id,i.set_no,i.member_name)
      from public.cl_web_d2_items i where i.parcel_id=s.id)
   ) order by (s.state in ('CANCELLED','SHIPPED')),s.created_at desc,s.id)
   from public.cl_web_d2_parcels s join public.cl_profiles op on op.uid=s.owner_uid
   join public.cl_profiles up on up.uid=s.user_uid left join public.cl_web_bills b on b.id=s.bill_id
   where case when v_view='owner' then s.owner_uid=actor else s.user_uid=actor end),'[]'::jsonb);
 elsif p_action='parcel.address' then
  select * into sh from public.cl_web_d2_parcels s where s.id=(p->>'id')::uuid
    and actor in (s.owner_uid,s.user_uid) and s.state<>'CANCELLED';
  if not found then raise exception '无权查看收件信息'; end if;
  return jsonb_build_object('province',sh.province,'recipient',sh.recipient,'phone',sh.phone,'address',sh.address,'memo',sh.memo,'revision',sh.revision);
 end if;
 if p_action is null or p_action not in ('parcel.preview','parcel.create','parcel.edit','parcel.cancel','parcel.fee','parcel.pack','parcel.ship','parcel.correct')
  then raise exception '不支持此操作'; end if;
 if p_action<>'parcel.preview' then
  v_cmd:=(p->>'commandId')::uuid;
  if v_cmd is null then raise exception '缺少操作编号'; end if;
  perform pg_advisory_xact_lock(hashtextextended('cl-d2:'||actor||':'||v_cmd::text,0));
  select d.action,d.response into v_cached,v_result from public.cl_web_d2_commands d where d.actor_uid=actor and d.command_id=v_cmd;
  if found then
   if v_cached<>p_action then raise exception '操作编号重复'; end if;
   return v_result;
  end if;
 end if;
 if p_action in ('parcel.create','parcel.edit') then
  v_province:=p->>'province';
  if v_province is null or not v_province=any(zones) then raise exception '请选择配送地区';end if;
  v_name:=btrim(coalesce(p->>'recipient','')); v_phone:=btrim(coalesce(p->>'phone',''));
  v_addr:=btrim(coalesce(p->>'address','')); v_memo:=btrim(coalesce(p->>'memo',''));
  if v_name<>'模拟收件人' or v_phone<>'00000000000' or v_addr not in ('模拟街道一号','模拟街道二号','模拟自提点')
     then raise exception '内测仅允许选择模拟收件信息'; end if;
  if length(v_memo)>200 then raise exception '备注请控制在 200 字内'; end if;
 end if;
 if p_action in ('parcel.preview','parcel.create') then
  if jsonb_typeof(p->'ids') is distinct from 'array' then raise exception '请选择需要发货的小卡';end if;
  v_ids:=array(select v::uuid from jsonb_array_elements_text(p->'ids') x(v) order by v::uuid);
  if cardinality(v_ids)=0 or cardinality(v_ids)<>(select count(distinct v) from unnest(v_ids) x(v)) then raise exception '请勿空选或重复选卡';end if;
  select a.owner_uid into v_owner from public.cl_web_arrivals a where a.id=v_ids[1] and a.user_uid=actor;
  if v_owner is null then raise exception '只能为自己的到货小卡申请发货';end if;
  if p_action='parcel.create' then
   perform pg_advisory_xact_lock(hashtextextended('cl-d2-stock:'||actor||':'||v_owner,0));
   perform 1 from public.cl_web_cars c where c.owner_uid=v_owner
     and exists(select 1 from public.cl_web_claims cl where cl.car_id=c.id and cl.user_uid=actor and cl.status='ACTIVE')
     order by c.id for update;
   perform 1 from public.cl_web_arrivals a where a.id=any(v_ids) and a.owner_uid=v_owner and a.user_uid=actor order by a.id for update;
  end if;
  v_all:=array(select x.id from public.cl_web_d2_stock(actor,v_owner) x order by x.id);
  if not v_ids<@v_all then raise exception '只能同车主合邮，或所选小卡已不在可发货清单中，请刷新';end if;
  select * into r from public.cl_web_d2_rules where owner_uid=v_owner for share;
  if p_action='parcel.preview' then
   return jsonb_build_object('stockIds',v_all,'regions',zones,'rule',case when r.owner_uid is not null then to_jsonb(r) end,'cards',(select jsonb_agg(to_jsonb(x) order by x.storage_due_at,x.car_id,x.set_no,x.member_name)
     from public.cl_web_d2_stock(actor,v_owner) x where x.id=any(v_all)));
  end if;
  v_confirm:=array(select v::uuid from jsonb_array_elements_text(p->'stockIds') t(v) order by v::uuid);
  if v_confirm is distinct from v_all then raise exception '可发货清单已变化，请重新核对漏选的小卡';end if;
  if (p->>'ruleRevision')::int is distinct from coalesce(r.revision,0) then raise exception '邮费规则已变化，请重新确认';end if;
  if r.owner_uid is not null and (p->>'expectedCents')::int is distinct from
   (case when v_province=any(r.regions) then r.remote_cents else r.base_cents end+r.unit_cents*case when r.per_card then cardinality(v_ids) else 1 end)
   then raise exception '补邮金额已变化，请重新核对'; end if;
  insert into public.cl_web_d2_parcels(owner_uid,user_uid,state,province,recipient,phone,address,memo)
    values(v_owner,actor,'QUOTE',v_province,v_name,v_phone,v_addr,v_memo) returning * into sh;
  v_id:=sh.id;
  insert into public.cl_web_d2_items(parcel_id,arrival_id,reserved_id,car_id,claim_id,car_title,set_no,member_name,arrived_at)
    select v_id,a.id,a.id,a.car_id,a.claim_id,c.title,cl.set_no,a.member_name,a.arrived_at
    from public.cl_web_arrivals a join public.cl_web_claims cl on cl.id=a.claim_id join public.cl_web_cars c on c.id=a.car_id
    where a.id=any(v_ids) and a.owner_uid=v_owner and a.user_uid=actor and cl.status='ACTIVE' and a.status='IN_STORAGE';
  get diagnostics v_n=row_count;
  if v_n<>cardinality(v_ids) then raise exception '库存变化，请刷新后重新选卡'; end if;
  v_notify:='SHIP_REQUEST';v_target:=v_owner;
 else
  v_id:=(p->>'id')::uuid;
  select * into sh from public.cl_web_d2_parcels s where s.id=v_id and actor in (s.owner_uid,s.user_uid) for update;
  if not found then raise exception '无权处理这份发货单';end if;
  if sh.revision is distinct from (p->>'revision')::int then raise exception '发货单已更新，请刷新后重试';end if;
  if p_action not in ('parcel.cancel','parcel.edit') and actor<>sh.owner_uid then raise exception '仅车主可执行此操作';end if;
  if sh.state='CANCELLED' or (sh.state='SHIPPED' and p_action<>'parcel.correct') then raise exception '发货单已结束';end if;
  if sh.bill_id is not null then
    perform 1 from public.cl_web_cars c where c.id in (select i.car_id from public.cl_web_d2_items i where i.parcel_id=v_id) order by c.id for update;
    select b.status into v_pay from public.cl_web_bills b where b.id=sh.bill_id for update;
  end if;
  v_target:=case when actor=sh.owner_uid then sh.user_uid else sh.owner_uid end;
  if p_action='parcel.edit' then
   if sh.state<>'QUOTE' and v_province<>sh.province then raise exception '补邮单已生成，更换省份请取消后重新申请';end if;
   update public.cl_web_d2_parcels set province=v_province,recipient=v_name,phone=v_phone,address=v_addr,memo=v_memo,
    state=case when state='PACKED' then 'OPEN' else state end where id=v_id;
   v_notify:='SHIP_EDIT';
  elsif p_action='parcel.cancel' then
   v_reason:=btrim(coalesce(p->>'reason',''));
   if length(v_reason) not between 1 and 200 then raise exception '请填写取消原因';end if;
   if actor<>sh.owner_uid and (sh.state='PACKED' or v_pay in ('PAID','PENDING_REVIEW')) then raise exception '已打包或已提交付款，请联系车主取消';end if;
   if v_pay='PENDING_REVIEW' then raise exception '请先核对补邮凭证，再取消发货单';end if;
   if sh.bill_id is not null then
    insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(sh.bill_id,actor,'POSTAGE_CANCELLED',jsonb_build_object('parcel_id',v_id));
   end if;
   if v_pay in ('UNPAID','REJECTED') then
    update public.cl_web_bills set status='CANCELLED',active_cents=0,updated_at=now() where id=sh.bill_id;
   elsif v_pay='PAID' then
    update public.cl_web_bills set private_resolution='PENDING',updated_at=now() where id=sh.bill_id;
   end if;
   update public.cl_web_d2_items set reserved_id=null where parcel_id=v_id;
   update public.cl_web_d2_parcels set state='CANCELLED',cancel_reason=v_reason where id=v_id;
   v_notify:='SHIP_CANCEL';
  elsif p_action='parcel.fee' then
   if sh.state<>'QUOTE' then raise exception '补邮单已生成';end if;
   select * into r from public.cl_web_d2_rules where owner_uid=actor for share;
   if not found then raise exception '请先设置合邮计费规则';end if;
   if (p->>'ruleRevision')::int is distinct from r.revision then raise exception '计费规则已变化，请刷新';end if;
   v_notify:='SHIP_FEE';
  elsif p_action='parcel.pack' then
   if sh.state<>'OPEN' or v_pay is null or v_pay not in ('PAID','NO_PAYMENT') then raise exception '请先完成补邮核款';end if;
   v_ids:=array(select v::uuid from jsonb_array_elements_text(p->'ids') x(v) order by v::uuid);
   if v_ids is distinct from array(select i.reserved_id from public.cl_web_d2_items i where i.parcel_id=v_id order by i.reserved_id)
     then raise exception '请逐张核对完整打包清单'; end if;
   update public.cl_web_d2_parcels set state='PACKED' where id=v_id;
   v_notify:='SHIP_PACKED';
  elsif p_action in ('parcel.ship','parcel.correct') then
   v_carrier:=btrim(coalesce(p->>'carrier',''));v_tracking:=btrim(coalesce(p->>'tracking',''));
   if length(v_carrier) not between 1 and 50 or length(v_tracking) not between 4 and 80 then raise exception '请填写快递公司和单号';end if;
   if p_action='parcel.ship' then
    if sh.state<>'PACKED' or v_pay is null or v_pay not in ('PAID','NO_PAYMENT') then raise exception '请先核款并完成打包';end if;
    update public.cl_web_arrivals a set status='SHIPPED' from public.cl_web_d2_items i
     where i.parcel_id=v_id and i.reserved_id=a.id and a.user_uid=sh.user_uid and a.owner_uid=actor and a.status='IN_STORAGE';
    get diagnostics v_n=row_count;
    if v_n=0 or v_n<>(select count(*) from public.cl_web_d2_items where parcel_id=v_id) then raise exception '库存变化，请核对包裹';end if;
    update public.cl_web_arrivals a set storage_due_at=z.due from (
     select c.id,max(x.arrived_at)+make_interval(days=>coalesce(c.storage_days,30)::int) as due from public.cl_web_cars c
       join public.cl_web_arrivals x on x.car_id=c.id and x.status='IN_STORAGE'
      where c.storage_mode='latest' and c.id in (select i.car_id from public.cl_web_d2_items i where i.parcel_id=v_id)
      group by c.id,c.storage_days
    ) z where a.car_id=z.id and a.status='IN_STORAGE' and a.storage_due_at is distinct from z.due;
    v_notify:='SHIP_SENT';
   else
    if sh.state<>'SHIPPED' then raise exception '尚未发货，不能更正物流';end if;
    v_notify:='SHIP_CORRECTED';
   end if;
   update public.cl_web_d2_parcels set state='SHIPPED',carrier=v_carrier,tracking=v_tracking,shipped_at=coalesce(shipped_at,now()) where id=v_id;
  end if;
  update public.cl_web_d2_parcels set revision=revision+1 where id=v_id;
 end if;
 if p_action in ('parcel.create','parcel.fee') and r.owner_uid is not null then
  select i.car_id into v_car from public.cl_web_d2_items i where i.parcel_id=v_id order by i.car_id limit 1;
  if p_action='parcel.fee' then
   select count(*) into v_n from public.cl_web_d2_items where parcel_id=v_id;
  end if;
  v_ship:=case when sh.province=any(r.regions) then r.remote_cents else r.base_cents end;
  v_pack:=r.unit_cents*case when r.per_card then v_n else 1 end;
  v_total:=v_ship+v_pack;
  insert into public.cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,instruction)
   values(v_car,sh.owner_uid,sh.user_uid,'SHIPPING','合邮补邮 · '||left(v_id::text,8),v_total,v_total,
      case when v_total=0 then 'NO_PAYMENT' else 'UNPAID' end,now()+make_interval(days=>r.days),
      '合邮 '||v_n||' 张，邮费 ¥'||(v_ship/100.0)::numeric(12,2)||'，包材 ¥'||(v_pack/100.0)::numeric(12,2)||'。内测请使用模拟凭证。') returning id into v_bill;
  insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data)
   values(v_bill,actor,'POSTAGE_ISSUED',jsonb_build_object('parcel_id',v_id,'count',v_n,'amount_cents',v_total));
  update public.cl_web_d2_parcels set postage=v_ship,material=v_pack,bill_id=v_bill,state='OPEN',tariff=to_jsonb(r) where id=v_id;
 end if;

 insert into public.cl_web_notifications(recipient_uid,kind,payload) values(v_target,v_notify,jsonb_build_object('parcel_id',v_id));
 v_result:=jsonb_build_object('id',v_id,'ok',true,'bill_id',v_bill,'total_cents',v_total);
 if p_action in ('parcel.ship','parcel.correct') then
   v_result:=v_result||jsonb_build_object('carrier',v_carrier,'tracking',v_tracking);
 end if;
 insert into public.cl_web_d2_commands(actor_uid,command_id,action,parcel_id,response) values(actor,v_cmd,p_action,v_id,v_result);
 return v_result;
end $d2$;
revoke all on function public.cl_web_d2(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_d2(text,jsonb) to authenticated;
commit;
