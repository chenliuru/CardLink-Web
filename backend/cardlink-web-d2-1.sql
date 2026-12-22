-- CardLink D2.1 on D2. No changes to prior bill amounts during installation.
begin;
alter table public.cl_web_d2_items add column if not exists added_at timestamptz;
create index if not exists cl_web_d21_packed_idx on public.cl_web_d2_commands(parcel_id) where action='parcel.pack';
create table if not exists public.cl_web_d21_extra (
 parcel_id uuid not null references public.cl_web_d2_parcels(id),
 bill_id uuid primary key references public.cl_web_bills(id)
);
create index if not exists cl_web_d21_parcel_idx on public.cl_web_d21_extra(parcel_id);
alter table public.cl_web_d21_extra enable row level security;
revoke all on public.cl_web_d21_extra from public,anon,authenticated;

-- One base bill and zero or more incremental charges. Each proof keeps its own bill.
create or replace function public.cl_web_d21_balance(p_parcel uuid,p_base uuid)
returns table(pay text,charges jsonb,total bigint)
language sql stable set search_path=pg_catalog,public as $balance$
 select case when bool_or(b.status='PENDING_REVIEW') then 'PENDING_REVIEW'
  when bool_or(b.status='REJECTED') then 'REJECTED'
  when bool_or(b.status='UNPAID') then 'UNPAID'
  when bool_or(b.status='CANCELLED') then 'CANCELLED'
  when bool_or(b.status='PAID') then 'PAID'
  when bool_and(b.status='NO_PAYMENT') then 'NO_PAYMENT' end,
  coalesce(jsonb_agg(jsonb_build_object('id',b.id,'status',b.status,'cents',b.active_cents)
    order by (b.id=p_base) desc,b.created_at,b.id),'[]'::jsonb),sum(b.active_cents)::bigint
 from public.cl_web_bills b where b.id=p_base or b.id in
 (select e.bill_id from public.cl_web_d21_extra e where e.parcel_id=p_parcel)
$balance$;
revoke all on function public.cl_web_d21_balance(uuid,uuid) from public,anon,authenticated;

create or replace function public.cl_web_d21_new(p_member text,p_owner text,p_since timestamptz)
returns table(id uuid,car_title text,set_no integer,member_name text,arrived_at timestamptz)
language sql stable set search_path=pg_catalog,public as $new$
 select x.id,x.car_title,x.set_no,x.member_name,x.arrived_at
 from public.cl_web_d2_stock(p_member,p_owner) x where x.arrived_at>p_since
$new$;
revoke all on function public.cl_web_d21_new(text,text,timestamptz) from public,anon,authenticated;

create or replace function public.cl_web_d2(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $d2$
declare
 actor text:=auth.uid()::text; v_owner text; v_cmd uuid; v_id uuid; v_result jsonb; v_cached text;
 v_ids uuid[]; v_all uuid[]; v_confirm uuid[]; v_view text; v_n int; v_bill uuid; v_pay text;
 v_name text; v_phone text; v_addr text; v_memo text; v_reason text; v_carrier text; v_tracking text;
 v_ship int; v_pack int; v_total int; v_car uuid; v_notify text; v_target text;
 sh public.cl_web_d2_parcels%rowtype; r public.cl_web_d2_rules%rowtype;
 v_charges jsonb; v_amount bigint; v_delta int; v_count int; v_adjust uuid; v_paid boolean;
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
    'state',s.state,'bill_id',s.bill_id,'bill_status',bal.pay,'charges',bal.charges,
    'add_unit',case when (s.tariff->>'per_card')::boolean then (s.tariff->>'unit_cents')::int else 0 end,
    'addable',case when v_view='member' and s.state in ('QUOTE','OPEN') and not exists(
        select 1 from public.cl_web_d2_commands cmd where cmd.parcel_id=s.id and cmd.action='parcel.pack')
       then coalesce((select jsonb_agg(to_jsonb(x) order by x.arrived_at desc,x.id)
        from public.cl_web_d21_new(actor,s.owner_uid,s.created_at) x),'[]'::jsonb) else '[]'::jsonb end,'postage',s.postage,'material',s.material,
    'carrier',s.carrier,'tracking',s.tracking,'shipped_at',s.shipped_at,'cancel_reason',s.cancel_reason,
    'items',(select jsonb_agg(jsonb_build_object('id',i.arrival_id,'car_id',i.car_id,'car_title',i.car_title,
      'set_no',i.set_no,'member_name',i.member_name,'added_at',i.added_at) order by i.car_title,i.car_id,i.set_no,i.member_name)
      from public.cl_web_d2_items i where i.parcel_id=s.id)
   ) order by (s.state in ('CANCELLED','SHIPPED')),s.created_at desc,s.id)
   from public.cl_web_d2_parcels s join public.cl_profiles op on op.uid=s.owner_uid
   join public.cl_profiles up on up.uid=s.user_uid cross join lateral public.cl_web_d21_balance(s.id,s.bill_id) bal
   where case when v_view='owner' then s.owner_uid=actor else s.user_uid=actor end),'[]'::jsonb);
 elsif p_action='parcel.address' then
  select * into sh from public.cl_web_d2_parcels s where s.id=(p->>'id')::uuid
    and actor in (s.owner_uid,s.user_uid) and s.state<>'CANCELLED';
  if not found then raise exception '无权查看收件信息'; end if;
  return jsonb_build_object('province',sh.province,'recipient',sh.recipient,'phone',sh.phone,'address',sh.address,'memo',sh.memo,'revision',sh.revision);
 end if;
 if p_action is null or p_action not in ('parcel.preview','parcel.create','parcel.edit','parcel.cancel','parcel.fee','parcel.append','parcel.pack','parcel.ship','parcel.correct')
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
  if p_action not in ('parcel.cancel','parcel.edit','parcel.append') and actor<>sh.owner_uid then raise exception '仅车主可执行此操作';end if;
  if sh.state='CANCELLED' or (sh.state='SHIPPED' and p_action<>'parcel.correct') then raise exception '发货单已结束';end if;
  if p_action='parcel.append' then
   if actor<>sh.user_uid then raise exception '仅申请车员可追加小卡';end if;
   if sh.state not in ('QUOTE','OPEN') or exists(select 1 from public.cl_web_d2_commands cmd where cmd.parcel_id=v_id and cmd.action='parcel.pack')
     then raise exception '车主已打包，不能追加小卡';end if;
   if jsonb_typeof(p->'ids') is distinct from 'array' then raise exception '请选择追加的小卡';end if;
   v_ids:=array(select v::uuid from jsonb_array_elements_text(p->'ids') x(v) order by v::uuid);
   if cardinality(v_ids)=0 or cardinality(v_ids)<>(select count(distinct v) from unnest(v_ids) x(v))
    then raise exception '请勿空选或重复选卡';end if;
   perform pg_advisory_xact_lock(hashtextextended('cl-d2-stock:'||actor||':'||sh.owner_uid,0));
  end if;
  if sh.bill_id is not null or p_action='parcel.append' then
   perform 1 from public.cl_web_cars c where c.id in (select i.car_id from public.cl_web_d2_items i where i.parcel_id=v_id)
    or (p_action='parcel.append' and c.owner_uid=sh.owner_uid and c.id in
       (select a.car_id from public.cl_web_arrivals a where a.id=any(v_ids) and a.user_uid=actor)) order by c.id for update;
  end if;
  if sh.bill_id is not null then
   perform 1 from public.cl_web_bills b where b.id=sh.bill_id or b.id in
    (select e.bill_id from public.cl_web_d21_extra e where e.parcel_id=v_id) order by b.id for update;
   select pay,charges,total into v_pay,v_charges,v_amount from public.cl_web_d21_balance(v_id,sh.bill_id);
   if v_amount is distinct from sh.postage+sh.material or v_pay='CANCELLED' then raise exception '补邮金额异常，请核对账单';end if;
  else v_charges:='[]'::jsonb;end if;
  v_target:=case when actor=sh.owner_uid then sh.user_uid else sh.owner_uid end;
  if p_action='parcel.append' then
   perform 1 from public.cl_web_arrivals a where a.id=any(v_ids) and a.owner_uid=sh.owner_uid and a.user_uid=actor order by a.id for update;
   v_all:=array(select x.id from public.cl_web_d21_new(actor,sh.owner_uid,sh.created_at) x order by x.id);
   if not v_ids<@v_all then raise exception '仅可追加同一车主处本人申请后新到货且未占用的小卡，请刷新';end if;
   if p->'charges' is distinct from v_charges then raise exception '补邮状态已变化，请刷新后重新确认';end if;
   select count(*)+cardinality(v_ids) into v_count from public.cl_web_d2_items where parcel_id=v_id;
   if sh.bill_id is not null then
    select * into r from jsonb_populate_record(null::public.cl_web_d2_rules,sh.tariff);
    v_ship:=case when sh.province=any(r.regions) then r.remote_cents else r.base_cents end;
    v_pack:=r.unit_cents*case when r.per_card then v_count else 1 end;
    if v_pack>1000000 then raise exception '包材费超过单包上限，请分开发货';end if;
    v_total:=v_ship+v_pack; v_delta:=v_total-v_amount;
    if v_delta<0 or v_ship is distinct from sh.postage or v_total is null then raise exception '原计费规则异常，请核对';end if;
   end if;
   if (p->>'expectedCents')::int is distinct from v_total then raise exception '补邮金额已变化，请重新确认';end if;
   insert into public.cl_web_d2_items(parcel_id,arrival_id,reserved_id,car_id,claim_id,car_title,set_no,member_name,arrived_at,added_at)
    select v_id,a.id,a.id,a.car_id,a.claim_id,c.title,cl.set_no,a.member_name,a.arrived_at,now()
    from public.cl_web_arrivals a join public.cl_web_claims cl on cl.id=a.claim_id join public.cl_web_cars c on c.id=a.car_id
    where a.id=any(v_ids) and a.owner_uid=sh.owner_uid and a.user_uid=actor and cl.status='ACTIVE' and a.status='IN_STORAGE';
   get diagnostics v_n=row_count;
   if v_n<>cardinality(v_ids) then raise exception '库存变化，请重新选卡';end if;
   if sh.bill_id is not null then
    if v_delta>0 then
     select b.id into v_adjust from public.cl_web_bills b where (b.id=sh.bill_id or b.id in
      (select e.bill_id from public.cl_web_d21_extra e where e.parcel_id=v_id)) and b.status in ('UNPAID','REJECTED')
      order by b.created_at desc,b.id limit 1;
     if v_adjust is not null then
      update public.cl_web_bills set original_cents=original_cents+v_delta,active_cents=active_cents+v_delta,
       instruction=case when id=sh.bill_id then '合邮补邮' else '追加包材差额' end||' · 本单应付 ¥'||((active_cents+v_delta)/100.0)::numeric(12,2)||'。内测仅模拟付款。',updated_at=now()
       where id=v_adjust;
     else
      insert into public.cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,instruction)
       select b.car_id,sh.owner_uid,actor,'SHIPPING','追加包材差额 · '||left(v_id::text,8),v_delta,v_delta,'UNPAID',
        now()+make_interval(days=>r.days),'仅补新增包材费，不重复收取邮费。内测仅模拟付款。' from public.cl_web_bills b where b.id=sh.bill_id
       returning id into v_adjust;
      insert into public.cl_web_d21_extra values(v_id,v_adjust);
     end if;
    end if;
    if v_delta=0 and jsonb_array_length(v_charges)=1 then
     update public.cl_web_bills set instruction='合邮 '||v_count||' 张，邮费 ¥'||(v_ship/100.0)::numeric(12,2)||'，包材 ¥'||(v_pack/100.0)::numeric(12,2)||'。内测仅模拟付款。',updated_at=now() where id=sh.bill_id;
    end if;
    insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data)
     values(coalesce(v_adjust,sh.bill_id),actor,'POSTAGE_APPENDED',jsonb_build_object('parcel_id',v_id,'ids',v_ids,'before',v_amount,'after',v_total,
       'note','追加 '||v_n||' 张，共 '||v_count||' 张，增加 ¥'||(v_delta/100.0)::numeric(12,2)));
    update public.cl_web_d2_parcels set material=v_pack where id=v_id;
    v_bill:=coalesce(v_adjust,sh.bill_id);
   end if;
   v_notify:='SHIP_APPEND';v_target:=sh.owner_uid;
  elsif p_action='parcel.edit' then
   if sh.state<>'QUOTE' and v_province<>sh.province then raise exception '补邮单已生成，更换省份请取消后重新申请';end if;
   update public.cl_web_d2_parcels set province=v_province,recipient=v_name,phone=v_phone,address=v_addr,memo=v_memo,
    state=case when state='PACKED' then 'OPEN' else state end where id=v_id;
   v_notify:='SHIP_EDIT';
  elsif p_action='parcel.cancel' then
   v_reason:=btrim(coalesce(p->>'reason',''));
   if length(v_reason) not between 1 and 200 then raise exception '请填写取消原因';end if;
   v_paid:=exists(select 1 from jsonb_array_elements(v_charges) x where x->>'status'='PAID');
   if actor<>sh.owner_uid and (sh.state='PACKED' or v_paid or v_pay='PENDING_REVIEW') then raise exception '已打包或已提交付款，请联系车主取消';end if;
   if v_pay='PENDING_REVIEW' then raise exception '请先核对补邮凭证，再取消发货单';end if;
   for v_adjust in select (x->>'id')::uuid from jsonb_array_elements(v_charges) x loop
    insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(v_adjust,actor,'POSTAGE_CANCELLED',jsonb_build_object('parcel_id',v_id));
    update public.cl_web_bills set status='CANCELLED',active_cents=0,updated_at=now() where id=v_adjust and status in ('UNPAID','REJECTED','NO_PAYMENT');
    update public.cl_web_bills set private_resolution='PENDING',updated_at=now() where id=v_adjust and status='PAID';
   end loop;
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
 v_result:=jsonb_build_object('id',v_id,'ok',true,'bill_id',v_bill,'total_cents',v_total,'delta_cents',v_delta);
 if p_action in ('parcel.ship','parcel.correct') then
   v_result:=v_result||jsonb_build_object('carrier',v_carrier,'tracking',v_tracking);
 end if;
 insert into public.cl_web_d2_commands(actor_uid,command_id,action,parcel_id,response) values(actor,v_cmd,p_action,v_id,v_result);
 return v_result;
end $d2$;
revoke all on function public.cl_web_d2(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_d2(text,jsonb) to authenticated;
commit;
