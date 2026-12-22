-- D2.3 on D2.2. Null catalog preserves legacy flat/per-card tariffs.
begin;
alter table public.cl_web_d2_rules add column if not exists catalog jsonb;
alter table public.cl_web_d2_parcels add column if not exists quantities jsonb;

-- Entries are keyed by position in the immutable parcel tariff. Only quantities come from members.
create or replace function public.cl_web_d23_cost(catalog jsonb,qty jsonb) returns int
language plpgsql immutable set search_path=pg_catalog,public as $cost$
declare i int; total bigint:=0;
begin
 if jsonb_typeof(qty) is distinct from 'array' or jsonb_typeof(catalog) is distinct from 'array' then
  raise exception '请核对包材清单';end if;
 if jsonb_array_length(qty)<>jsonb_array_length(catalog) then raise exception '包材数量与清单不一致';end if;
 for i in 0..jsonb_array_length(qty)-1 loop
  if jsonb_typeof(qty->i)<>'number' or (qty->>i)!~'^[0-9]{1,3}$' then raise exception '包材数量应为 0 至 999 的整数';end if;
  total:=total+(qty->>i)::bigint*(catalog->i->>'unit_cents')::int;
 end loop;
 if total>1000000 then raise exception '包材费超过单包上限，请分开发货';end if;
 return total::int;
end $cost$;
revoke all on function public.cl_web_d23_cost(jsonb,jsonb) from public,anon,authenticated;

create or replace function public.cl_web_d2(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $d2$
declare
 actor text:=auth.uid()::text; v_owner text; v_cmd uuid; v_id uuid; v_result jsonb; v_cached text;
 v_ids uuid[]; v_all uuid[]; v_confirm uuid[]; v_view text; v_n int; v_bill uuid; v_pay text;
 v_name text; v_phone text; v_addr text; v_memo text; v_reason text; v_carrier text; v_tracking text;
 v_ship int; v_pack int; v_total int; v_car uuid; v_notify text; v_target text;
 sh public.cl_web_d2_parcels%rowtype; r public.cl_web_d2_rules%rowtype;
 v_charges jsonb; v_amount bigint; v_delta int; v_count int; v_adjust uuid; v_paid boolean;
 v_remove boolean:=p_action='parcel.remove'; v_left int; v_part int; v_row record; v_offset int:=0;
 v_catalog jsonb; v_qty jsonb; v_entry jsonb; v_due int:=0;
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
  if p?'catalog' and p->'catalog'<>'null'::jsonb then
   if jsonb_typeof(p->'catalog')<>'array' then raise exception '请检查包材清单';end if;
   if jsonb_array_length(p->'catalog')>30 then raise exception '最多设置 30 种包材';end if;
   v_catalog:='[]'::jsonb;
   for v_entry in select value from jsonb_array_elements(p->'catalog') loop
    v_name:=regexp_replace(v_entry->>'name','^[[:space:]]+|[[:space:]]+$','','g');
    if jsonb_typeof(v_entry->'name') is distinct from 'string' or length(v_name) not between 1 and 40 or v_name~'[[:cntrl:]]'
     then raise exception '请填写 1 至 40 字的包材名称';end if;
    if exists(select 1 from jsonb_array_elements(v_catalog) x where x->>'name'=v_name)
     then raise exception '包材名称不能重复';end if;
    if jsonb_typeof(v_entry->'unit_cents') is distinct from 'number' or (v_entry->>'unit_cents')!~'^[0-9]{1,7}$'
     then raise exception '包材单价无效';end if;
    if (v_entry->>'unit_cents')::int>1000000 then raise exception '包材单价超出范围';end if;
    v_catalog:=v_catalog||jsonb_build_array(jsonb_build_object('name',v_name,'unit_cents',(v_entry->>'unit_cents')::int));
   end loop;
  end if;
  insert into public.cl_web_d2_rules as d(owner_uid,base_cents,remote_cents,regions,unit_cents,per_card,days,revision,catalog)
   values(actor,(p->>'base_cents')::int,(p->>'remote_cents')::int,remote_list,
    case when v_catalog is null then (p->>'unit_cents')::int else 0 end,
    v_catalog is null and (p->>'per_card')::boolean,(p->>'days')::int,1,v_catalog)
   on conflict(owner_uid) do update set base_cents=excluded.base_cents,remote_cents=excluded.remote_cents,regions=excluded.regions,
   unit_cents=excluded.unit_cents,per_card=excluded.per_card,days=excluded.days,catalog=excluded.catalog,revision=d.revision+1;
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
    'catalog',s.tariff->'catalog','quantities',s.quantities,'can_edit_cards',editable.ok,
    'addable',case when editable.ok
       then coalesce((select jsonb_agg(jsonb_build_object(
          'id',x.id,'car_title',x.car_title,'set_no',x.set_no,'member_name',x.member_name,'arrived_at',x.arrived_at)
          order by x.arrived_at desc,x.id)
        from public.cl_web_d2_stock(actor,s.owner_uid) x),'[]'::jsonb) else '[]'::jsonb end,'postage',s.postage,'material',s.material,
    'carrier',s.carrier,'tracking',s.tracking,'shipped_at',s.shipped_at,'cancel_reason',s.cancel_reason,
    'items',(select jsonb_agg(jsonb_build_object('id',i.arrival_id,'car_id',i.car_id,'car_title',i.car_title,
      'set_no',i.set_no,'member_name',i.member_name,'added_at',i.added_at) order by i.car_title,i.car_id,i.set_no,i.member_name)
      from public.cl_web_d2_items i where i.parcel_id=s.id and i.removed_at is null)
   ) order by (s.state in ('CANCELLED','SHIPPED')),s.created_at desc,s.id)
   from public.cl_web_d2_parcels s join public.cl_profiles op on op.uid=s.owner_uid
   join public.cl_profiles up on up.uid=s.user_uid cross join lateral public.cl_web_d21_balance(s.id,s.bill_id) bal
   cross join lateral (select v_view='member' and s.state in ('QUOTE','OPEN') and not exists(
     select 1 from public.cl_web_d2_commands cmd where cmd.parcel_id=s.id and cmd.action='parcel.pack') as ok) editable
   where case when v_view='owner' then s.owner_uid=actor else s.user_uid=actor end),'[]'::jsonb);
 elsif p_action='parcel.address' then
  select * into sh from public.cl_web_d2_parcels s where s.id=(p->>'id')::uuid
    and actor in (s.owner_uid,s.user_uid) and s.state<>'CANCELLED';
  if not found then raise exception '无权查看收件信息'; end if;
  return jsonb_build_object('province',sh.province,'recipient',sh.recipient,'phone',sh.phone,'address',sh.address,'memo',sh.memo,'revision',sh.revision);
 end if;
 if p_action in ('adjustment.get','adjustment.resolve') then
  -- A receipt can change after the owner opens it. Lock in C1's car/bill order and
  -- compare the exact adjustment the owner saw before recording a settlement.
  v_bill:=(p->>'billId')::uuid;
  select b.car_id into v_car from public.cl_web_bills b
    where b.id=v_bill and b.kind='SHIPPING' and b.owner_uid=actor;
  if not found then raise exception '无权处理补邮差额';end if;
  if p_action='adjustment.resolve' then
   perform 1 from public.cl_web_cars c where c.id=v_car for update;
   perform 1 from public.cl_web_bills b where b.id=v_bill for update;
  end if;
  select jsonb_build_object('active',b.active_cents,'credit',b.shipping_credit_cents,'updated',b.updated_at,
    'cancelled',exists(select 1 from public.cl_web_d2_parcels s where s.state='CANCELLED' and
     (s.bill_id=b.id or exists(select 1 from public.cl_web_d21_extra e where e.parcel_id=s.id and e.bill_id=b.id))))
    into v_result from public.cl_web_bills b where b.id=v_bill and b.car_id=v_car
    and b.status='PAID' and b.private_resolution='PENDING' and b.active_cents=(p->>'expectedCents')::bigint;
  if not found then raise exception '补邮状态已变化，请刷新后核对';end if;
  if p_action='adjustment.get' then return v_result;end if;
  if p->'snapshot' is distinct from v_result then raise exception '补邮差额已变化，请刷新后核对';end if;
  return public.cl_web_c1('bills.resolveCancellation',p);
 end if;
 if p_action is null or p_action not in ('parcel.preview','parcel.create','parcel.edit','parcel.cancel','parcel.fee','parcel.append','parcel.remove','parcel.pack','parcel.ship','parcel.correct')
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
  if r.owner_uid is null then raise exception '请先联系车主设置邮费，再提交发货申请';end if;
  if r.catalog is not null then
   v_qty:=p->'quantities';
   v_pack:=public.cl_web_d23_cost(r.catalog,v_qty);
  else v_pack:=r.unit_cents*case when r.per_card then cardinality(v_ids) else 1 end;end if;
  if v_pack>1000000 then raise exception '包材费超过单包上限，请分开发货';end if;
  if (p->>'expectedCents')::int is distinct from
   (case when v_province=any(r.regions) then r.remote_cents else r.base_cents end+v_pack)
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
  if p_action not in ('parcel.cancel','parcel.edit','parcel.append','parcel.remove') and actor<>sh.owner_uid then raise exception '仅车主可执行此操作';end if;
  if sh.state='CANCELLED' or (sh.state='SHIPPED' and p_action<>'parcel.correct') then raise exception '发货单已结束';end if;
  if p_action in ('parcel.append','parcel.remove') then
   if actor<>sh.user_uid then raise exception '仅申请车员可调整小卡';end if;
   if sh.state not in ('QUOTE','OPEN') or exists(select 1 from public.cl_web_d2_commands cmd where cmd.parcel_id=v_id and cmd.action='parcel.pack')
     then raise exception '车主已打包，不能调整小卡';end if;
   if jsonb_typeof(p->'ids') is distinct from 'array' then raise exception '请选择需要调整的小卡';end if;
   v_ids:=array(select v::uuid from jsonb_array_elements_text(p->'ids') x(v) order by v::uuid);
   if cardinality(v_ids)=0 or cardinality(v_ids)<>(select count(distinct v) from unnest(v_ids) x(v))
    then raise exception '请勿空选或重复选卡';end if;
   perform pg_advisory_xact_lock(hashtextextended('cl-d2-stock:'||actor||':'||sh.owner_uid,0));
  end if;
  if sh.bill_id is not null or p_action in ('parcel.append','parcel.remove') then
   perform 1 from public.cl_web_cars c where c.id in (select i.car_id from public.cl_web_d2_items i where i.parcel_id=v_id and i.removed_at is null)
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
  if p_action in ('parcel.append','parcel.remove') then
   perform 1 from public.cl_web_arrivals a where a.id=any(v_ids) and a.owner_uid=sh.owner_uid and a.user_uid=actor order by a.id for update;
   if p->'charges' is distinct from v_charges then raise exception '补邮状态已变化，请刷新后重新确认';end if;
   select count(*) into v_count from public.cl_web_d2_items where parcel_id=v_id and removed_at is null;
   if v_remove then
    v_all:=array(select i.reserved_id from public.cl_web_d2_items i where i.parcel_id=v_id and i.reserved_id is not null);
    if not v_ids<@v_all then raise exception '只能移除本单中的小卡，请刷新后重选';end if;
    v_count:=v_count-cardinality(v_ids);
    if v_count<1 then raise exception '发货单至少保留一张小卡，全部移除请取消发货单';end if;
   else
    v_all:=array(select x.id from public.cl_web_d2_stock(actor,sh.owner_uid) x order by x.id);
    if not v_ids<@v_all then raise exception '仅可追加本人在同一车主处已到货且未被占用的小卡，请刷新后重选';end if;
    v_count:=v_count+cardinality(v_ids);
   end if;
   if sh.bill_id is not null then
    select * into r from jsonb_populate_record(null::public.cl_web_d2_rules,sh.tariff);
    v_ship:=case when sh.province=any(r.regions) then r.remote_cents else r.base_cents end;
    if r.catalog is not null then
     v_qty:=p->'quantities';
     v_pack:=public.cl_web_d23_cost(r.catalog,v_qty);
     if exists(select 1 from generate_series(0,jsonb_array_length(v_qty)-1) g(i)
       where case when v_remove then (v_qty->>i)::int>(sh.quantities->>i)::int
         else (v_qty->>i)::int<(sh.quantities->>i)::int end) then raise exception '请核对包材增减方向';end if;
    else v_pack:=r.unit_cents*case when r.per_card then v_count else 1 end;end if;
    if v_pack>1000000 then raise exception '包材费超过单包上限，请分开发货';end if;
    v_total:=v_ship+v_pack; v_delta:=v_total-v_amount;
    if (v_remove and v_delta>0) or (not v_remove and v_delta<0) or v_ship is distinct from sh.postage or v_total is null then raise exception '原计费规则异常，请核对';end if;
   end if;
   if (p->>'expectedCents')::int is distinct from v_total then raise exception '补邮金额已变化，请重新确认';end if;
   if v_remove then
    update public.cl_web_d2_items set removed_at=now(),reserved_id=null
     where parcel_id=v_id and reserved_id=any(v_ids) and removed_at is null;
   else
    insert into public.cl_web_d2_items as dest(parcel_id,arrival_id,reserved_id,car_id,claim_id,car_title,set_no,member_name,arrived_at,added_at)
    select v_id,a.id,a.id,a.car_id,a.claim_id,c.title,cl.set_no,a.member_name,a.arrived_at,now()
    from public.cl_web_arrivals a join public.cl_web_claims cl on cl.id=a.claim_id join public.cl_web_cars c on c.id=a.car_id
    where a.id=any(v_ids) and a.owner_uid=sh.owner_uid and a.user_uid=actor and cl.status='ACTIVE' and a.status='IN_STORAGE'
    on conflict(parcel_id,arrival_id) do update set reserved_id=excluded.reserved_id,removed_at=null,added_at=now(),
      car_id=excluded.car_id,claim_id=excluded.claim_id,car_title=excluded.car_title,set_no=excluded.set_no,
      member_name=excluded.member_name,arrived_at=excluded.arrived_at where dest.removed_at is not null;
   end if;
   get diagnostics v_n=row_count;
   if v_n<>cardinality(v_ids) then raise exception '库存变化，请重新选卡';end if;
   if sh.bill_id is not null then
    v_left:=abs(v_delta);
    if v_remove then
     -- Reduce open balances first, then proofs under review and finally confirmed payments.
     -- Within each group reduce supplements before the base charge.
     for v_row in select b.* from public.cl_web_bills b
       where b.id in (select (j->>'id')::uuid from jsonb_array_elements(v_charges) j) and b.active_cents>0
       order by case b.status when 'UNPAID' then 0 when 'REJECTED' then 0 when 'PENDING_REVIEW' then 1 else 2 end,
        (b.id=sh.bill_id),b.created_at desc,b.id loop
      exit when v_left=0;
      v_part:=least(v_left,v_row.active_cents);
      v_paid:=v_row.status in ('PAID','PENDING_REVIEW');
      update public.cl_web_bills set active_cents=active_cents-v_part,
       status=case when not v_paid and active_cents=v_part then 'NO_PAYMENT' else status end,
       shipping_credit_cents=shipping_credit_cents+case when v_paid then v_part else 0 end,
       private_resolution=case when v_paid then 'PENDING' else private_resolution end,updated_at=now()
       where id=v_row.id;
      v_left:=v_left-v_part;
      if v_paid then v_offset:=v_offset+v_part;end if;
      if v_row.id<>sh.bill_id then
       insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values(v_row.id,actor,'POSTAGE_REMOVED',
        jsonb_build_object('parcel_id',v_id,'before',v_row.active_cents,'after',v_row.active_cents-v_part,'note','移除小卡，本笔减少 ¥'||(v_part/100.0)::numeric(12,2)));
      end if;
     end loop;
     if v_left<>0 then raise exception '账单余额不一致，请刷新后重试';end if;
     -- If a car no longer participates, keep the bill associated with a remaining car.
     select i.car_id into v_car from public.cl_web_d2_items i where i.parcel_id=v_id and i.removed_at is null order by i.car_id limit 1;
     update public.cl_web_bills b set car_id=v_car where b.id in (select (j->>'id')::uuid from jsonb_array_elements(v_charges) j)
      and not exists(select 1 from public.cl_web_d2_items i where i.parcel_id=v_id and i.car_id=b.car_id and i.removed_at is null);
    elsif v_delta>0 then
     -- Re-adding before settlement uses any still outstanding overage on this parcel only.
     for v_row in select b.* from public.cl_web_bills b
       where b.id in (select (j->>'id')::uuid from jsonb_array_elements(v_charges) j)
       and b.shipping_credit_cents>0 and b.private_resolution='PENDING' and b.status in ('PAID','PENDING_REVIEW')
       order by (b.status='PAID') desc,b.created_at,b.id loop
      exit when v_left=0;
      v_part:=least(v_left,v_row.shipping_credit_cents);
      update public.cl_web_bills set active_cents=active_cents+v_part,shipping_credit_cents=shipping_credit_cents-v_part,
       private_resolution=case when shipping_credit_cents=v_part then 'NONE' else 'PENDING' end,updated_at=now() where id=v_row.id;
      v_offset:=v_offset+v_part;v_left:=v_left-v_part;
     end loop;
     if v_left>0 then
      -- Keep earlier proofs and unpaid bills separate from this payment.
      v_due:=v_left;
       insert into public.cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,instruction)
        select b.car_id,sh.owner_uid,actor,'SHIPPING','追加包材差额 · '||left(v_id::text,8),v_left,v_left,'UNPAID',
         now()+make_interval(days=>r.days),'仅补新增包材费，不重复收取邮费。内测仅模拟付款。' from public.cl_web_bills b where b.id=sh.bill_id
        returning id into v_adjust;
       insert into public.cl_web_d21_extra values(v_id,v_adjust);
     end if;
    end if;
    if (select total from public.cl_web_d21_balance(v_id,sh.bill_id)) is distinct from v_total then
     raise exception '调整后补邮金额不一致，请刷新后重试';end if;
    update public.cl_web_bills b set instruction='合邮 '||v_count||' 张，包裹合计 ¥'||(v_total/100.0)::numeric(12,2)||
      '，本笔金额 ¥'||(b.active_cents/100.0)::numeric(12,2)||'。内测仅模拟付款。'
     where b.id=sh.bill_id or b.id in (select e.bill_id from public.cl_web_d21_extra e where e.parcel_id=v_id);
    insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data)
     values(coalesce(v_adjust,sh.bill_id),actor,case when v_remove then 'POSTAGE_REMOVED' else 'POSTAGE_APPENDED' end,
      jsonb_build_object('parcel_id',v_id,'ids',v_ids,'before',v_amount,'after',v_total,'offset',v_offset,'quantities',v_qty,
       'note',case when v_remove then '移除 ' else '追加 ' end||v_n||' 张，共 '||v_count||' 张，包裹合计 ¥'||(v_total/100.0)::numeric(12,2)));
    update public.cl_web_d2_parcels set material=v_pack,quantities=v_qty where id=v_id;
    v_bill:=coalesce(v_adjust,sh.bill_id);
   end if;
   v_notify:=case when v_remove then 'SHIP_REMOVE' else 'SHIP_APPEND' end;v_target:=sh.owner_uid;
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
   if v_ids is distinct from array(select i.reserved_id from public.cl_web_d2_items i where i.parcel_id=v_id and i.removed_at is null order by i.reserved_id)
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
    if v_n=0 or v_n<>(select count(*) from public.cl_web_d2_items where parcel_id=v_id and removed_at is null) then raise exception '库存变化，请核对包裹';end if;
    update public.cl_web_arrivals a set storage_due_at=z.due from (
     select c.id,max(x.arrived_at)+make_interval(days=>coalesce(c.storage_days,30)::int) as due from public.cl_web_cars c
       join public.cl_web_arrivals x on x.car_id=c.id and x.status='IN_STORAGE'
      where c.storage_mode='latest' and c.id in (select i.car_id from public.cl_web_d2_items i where i.parcel_id=v_id and i.removed_at is null)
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
  select i.car_id into v_car from public.cl_web_d2_items i where i.parcel_id=v_id and i.removed_at is null order by i.car_id limit 1;
  if p_action='parcel.fee' then
   select count(*) into v_n from public.cl_web_d2_items where parcel_id=v_id and removed_at is null;
  end if;
  v_ship:=case when sh.province=any(r.regions) then r.remote_cents else r.base_cents end;
  if p_action='parcel.fee' then
   -- Legacy quotes had no member-selected materials.
   if r.catalog is not null then
    select coalesce(jsonb_agg(0),'[]'::jsonb) into v_qty from jsonb_array_elements(r.catalog);
    v_pack:=0;
   else v_pack:=r.unit_cents*case when r.per_card then v_n else 1 end;end if;
  else v_due:=v_ship+v_pack;end if;
  v_total:=v_ship+v_pack;
  insert into public.cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,instruction)
   values(v_car,sh.owner_uid,sh.user_uid,'SHIPPING','合邮补邮 · '||left(v_id::text,8),v_total,v_total,
      case when v_total=0 then 'NO_PAYMENT' else 'UNPAID' end,now()+make_interval(days=>r.days),
      '合邮 '||v_n||' 张，邮费 ¥'||(v_ship/100.0)::numeric(12,2)||'，包材 ¥'||(v_pack/100.0)::numeric(12,2)||'。内测请使用模拟凭证。') returning id into v_bill;
  insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data)
   values(v_bill,actor,'POSTAGE_ISSUED',jsonb_build_object('parcel_id',v_id,'count',v_n,'amount_cents',v_total,'quantities',v_qty));
  update public.cl_web_d2_parcels set postage=v_ship,material=v_pack,bill_id=v_bill,state='OPEN',tariff=to_jsonb(r),quantities=v_qty where id=v_id;
 end if;

 -- A failed proof must roll back stock reservations, bill changes and credits too.
 if p_action in ('parcel.create','parcel.append') then
  if (p->>'payCents')::int is distinct from v_due then raise exception '本次模拟支付金额有变化，请刷新后核对';end if;
  if v_due>0 then
   perform public.cl_web_c2('proof.submit',jsonb_build_object('billId',v_bill,'expectedCents',v_due,
    'image',p->>'image','commandId',gen_random_uuid()));
  end if;
 end if;
 insert into public.cl_web_notifications(recipient_uid,kind,payload) values(v_target,v_notify,jsonb_build_object('parcel_id',v_id));
 v_result:=jsonb_build_object('id',v_id,'ok',true,'bill_id',v_bill,'total_cents',v_total,'delta_cents',v_delta,'offset_cents',v_offset,'pay_cents',v_due);
 if v_remove then v_result:=v_result||jsonb_build_object('removed',v_ids);end if;
 if p_action in ('parcel.ship','parcel.correct') then
   v_result:=v_result||jsonb_build_object('carrier',v_carrier,'tracking',v_tracking);
 end if;
 insert into public.cl_web_d2_commands(actor_uid,command_id,action,parcel_id,response) values(actor,v_cmd,p_action,v_id,v_result);
 return v_result;
end $d2$;
revoke all on function public.cl_web_d2(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_d2(text,jsonb) to authenticated;
commit;
