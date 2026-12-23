-- E1.1. Rehearse in a subtransaction, including permissions, then undo all DDL.
do $preview$
declare before_fn oid:=to_regprocedure('public.cl_web_e11(text,jsonb)');
begin
 begin
begin
 set local lock_timeout='4s';
 perform 'public.cl_web_e1(text,jsonb)'::regprocedure;
 -- C2 rejects a proof for a bill with no card lines as CANCELLED. An EXTRA
 -- is an independent charge, just like SHIPPING. Never rewrite past decisions.
 drop trigger if exists cl_web_e11_extra_reject on public.cl_web_bills;
 create trigger cl_web_e11_extra_reject before update of status on public.cl_web_bills for each row
  when (old.kind='EXTRA' and old.status='PENDING_REVIEW' and new.status='CANCELLED' and new.active_cents>0)
  execute function public.cl_web_d2_reject();

 create or replace function public.cl_web_e11(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $rpc$
 declare
  actor text:=auth.uid()::text; cid uuid; cmd uuid; cached jsonb; op text;
  selected uuid[]; scope_rows jsonb; plan jsonb; entry jsonb; amounts jsonb;
  fee text:=btrim(p->>'title'); note text:=btrim(coalesce(p->>'instruction',''));
  method text:=p->>'method'; basis text:=p->>'basis'; deadline timestamptz;
  price bigint; total bigint:=0; cents bigint; issued int:=0; bid uuid; recipient text;
  result jsonb; request_data jsonb;
 begin
  if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
   or coalesce(auth.jwt()->>'is_anonymous','false')='true'
   or not exists(select from public.cl_beta_allowed a join public.cl_profiles u on u.uid=a.uid where a.uid=actor)
   then raise exception '请使用已开通的内测账号登录';end if;
  if coalesce(p_action,'') not in ('extra.scope','extra.preview','extra.issue') then raise exception '未知补款操作';end if;
  cid:=(p->>'carId')::uuid;
  if p_action='extra.issue' then
   cmd:=(p->>'commandId')::uuid;
   if cmd is null then raise exception '缺少操作编号';end if;
   perform pg_advisory_xact_lock(hashtextextended('cl-web-c24:'||actor||':'||cmd::text,0));
   select x.response,x.action into cached,op from public.cl_web_c24_commands x where x.actor_uid=actor and x.command_id=cmd;
   request_data:=p-'expected';
   if found then
    if op<>'extra.issue' or cached->'request' is distinct from request_data then raise exception '请重新预览补款';end if;
    return cached->'result';
   end if;
   perform from public.cl_web_cars c where c.id=cid and c.owner_uid=actor for update;
  else
   perform from public.cl_web_cars c where c.id=cid and c.owner_uid=actor;
  end if;
  if not found then raise exception '仅车主可为本车次发起补款';end if;
  if p_action<>'extra.scope' then
   if jsonb_typeof(p->'claimIds') is distinct from 'array' then raise exception '请选择补款订单';end if;
   select array_agg(v::uuid) into selected from jsonb_array_elements_text(p->'claimIds') t(v);
   if coalesce(cardinality(selected),0)=0 then raise exception '请选择补款订单';end if;
   if coalesce(length(fee),0) not between 1 and 120 or length(note)>1000 then raise exception '请检查补款名称和说明';end if;
   deadline:=(p->>'dueAt')::timestamptz;
   if deadline is null or not isfinite(deadline) or deadline<=clock_timestamp() then raise exception '请选择将来的截止时间';end if;
   if coalesce(method,'') not in ('person','card','value','parcel','manual')
    or coalesce(basis,'') not in ('unit','total','manual')
    or (method='manual')<>(basis='manual') or (method='value' and basis<>'total')
    then raise exception '分摊方式无效';end if;
   if basis<>'manual' then
    if coalesce(p->>'price','') !~ '^[1-9][0-9]{0,9}$' then raise exception '补款金额无效';end if;
    price:=(p->>'price')::bigint;
   end if;
  end if;
  -- Reference accounts by their first eligible claim. Never group by nickname.
  with orders as (
   select h.id,h.user_uid,h.created_at,h.set_no,pr.nickname,
    jsonb_agg(l.member_name order by l.member_name) as cards,sum(l.amount_cents)::bigint as cost,
    coalesce(jsonb_agg(distinct sh.id order by sh.id) filter(where sh.id is not null),'[]') as parcels
   from public.cl_web_claims h join public.cl_profiles pr on pr.uid=h.user_uid
   join public.cl_web_bill_lines l on l.claim_id=h.id and l.cancelled_at is null
   join public.cl_web_bills b on b.id=l.bill_id and b.kind='CARD' and b.car_id=cid
    and b.owner_uid=actor and b.user_uid=h.user_uid and b.status<>'CANCELLED'
   left join public.cl_web_d2_items i on i.claim_id=h.id and i.reserved_id is not null and i.member_name=l.member_name
   left join public.cl_web_d2_parcels sh on sh.id=i.parcel_id and sh.user_uid=h.user_uid and sh.owner_uid=actor and sh.state<>'CANCELLED'
   where h.car_id=cid and h.status='ACTIVE'
   group by h.id,pr.nickname
  ), refs as (
   select o.*,first_value(id) over(partition by user_uid order by created_at,id) as ref from orders o
  ), names as (
   select r.*,dense_rank() over(partition by nickname order by ref) as num,
    min(ref::text) over(partition by nickname)<>max(ref::text) over(partition by nickname) as same from refs r
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'ref',ref,'name',nickname||case when same then '（'||num||'）' else '' end,
   'set',set_no,'cards',cards,'cost',cost,'parcels',parcels) order by set_no,created_at,id),'[]')
   into scope_rows from names where selected is null or id=any(selected);
  if p_action='extra.scope' then return scope_rows;end if;
  if jsonb_array_length(scope_rows)<>cardinality(selected) then raise exception '订单重复、已失效或不属于本车次，请刷新';end if;

  -- Integer largest-remainder apportionment with a stable tie break.
  with persons as (
   select v->>'ref' as ref,v->>'name' as nickname,jsonb_agg(v order by ord) as orders,
    sum(jsonb_array_length(v->'cards')) as cards,sum((v->>'cost')::numeric) as cost,min(ord) as seq
   from jsonb_array_elements(scope_rows) with ordinality t(v,ord) group by 1,2
  ), weighted as (
   select a.*,case method when 'card' then cards when 'value' then cost when 'parcel' then
    (select count(distinct parcel) from jsonb_array_elements(orders) x(o)
     cross join lateral jsonb_array_elements_text(o->'parcels') z(parcel)) else 1 end as weight,
    (select count(*) from public.cl_web_bills b join public.cl_web_claims h on h.id=a.ref::uuid and h.user_uid=b.user_uid
     where b.car_id=cid and b.kind='EXTRA' and b.status<>'CANCELLED' and lower(btrim(b.title))=lower(fee)) as prior
   from persons a
  ), parts as (
   select w.*,sum(weight) over() as units from weighted w
  ), shares as (
   select t.*,div(price*weight,nullif(units,0)) as whole,mod(price*weight,nullif(units,0)) as fraction from parts t
  )
  select jsonb_agg(jsonb_build_object('ref',ref,'name',nickname,'orders',orders,'cards',cards,'cost',cost,
   'weight',weight,'prior',prior,'suggested',suggested) order by seq) into plan from (
    select s.*,case basis when 'manual' then 0 when 'unit' then price*weight else
     whole+case when row_number() over(order by fraction desc,seq)<=price-sum(whole) over() then 1 else 0 end end as suggested
    from shares s
   ) q;
  if method='parcel' and exists(select from jsonb_array_elements(plan) t(v) where v->>'weight'='0')
   then raise exception '部分车员没有关联包裹，请调整选择';end if;
  if exists(select from jsonb_array_elements(plan) t(v) where v->>'suggested' is null)
   then raise exception '卡款合计为零，请更换分摊方式';end if;
  if p_action='extra.preview' then return plan;end if;
  if p->'expected' is distinct from plan then raise exception '订单、包裹或已有补款发生变化，请重新预览';end if;
  amounts:=p->'amounts';
  if jsonb_typeof(amounts) is distinct from 'object' or
    (select count(*) from jsonb_object_keys(amounts))<>jsonb_array_length(plan) then raise exception '请核对每人的补款金额';end if;
  for entry in select value from jsonb_array_elements(plan) loop
   if coalesce(amounts->>(entry->>'ref'),'') !~ '^(0|[1-9][0-9]{0,9})$' then raise exception '补款金额无效';end if;
   cents:=(amounts->>(entry->>'ref'))::bigint;
   if cents=0 then continue;end if;
   if (entry->>'prior')::int>0 and p->'allowRepeat' is distinct from 'true'::jsonb
    then raise exception '已存在同名补款，请核对后确认';end if;
   total:=total+cents;
   select h.user_uid into strict recipient from public.cl_web_claims h where h.id=(entry->>'ref')::uuid and h.car_id=cid;
   insert into public.cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,instruction)
    values(cid,actor,recipient,'EXTRA',fee,cents,cents,'UNPAID',deadline,note) returning id into bid;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data)
    values(bid,actor,'EXTRA_ISSUED',jsonb_build_object('title',fee,'amount_cents',cents,'method',method,'basis',basis,
     'price',price,'weight',entry->'weight','suggested',entry->'suggested','orders',entry->'orders'));
   insert into public.cl_web_notifications(recipient_uid,kind,payload)
    values(recipient,'EXTRA_BILL_CREATED',jsonb_build_object('bill_id',bid,'title',fee,'amount_cents',cents,'label',fee));
   issued:=issued+1;
  end loop;
  if total=0 or (basis='total' and total<>price) then raise exception '分摊合计必须等于补款总额且大于零';end if;
  result:=jsonb_build_object('count',issued,'total',total);
  insert into public.cl_web_c24_commands(actor_uid,command_id,action,response)
   values(actor,cmd,p_action,jsonb_build_object('request',request_data,'result',result));
  return result;
 end $rpc$;
 revoke all on function public.cl_web_e11(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e11(text,jsonb) to authenticated;
 if has_function_privilege('anon','public.cl_web_e11(text,jsonb)','execute')
  or not has_function_privilege('authenticated','public.cl_web_e11(text,jsonb)','execute')
  then raise exception '补款接口权限异常';end if;
 end;
 if not exists(select from pg_trigger where tgrelid='public.cl_web_bills'::regclass and tgname='cl_web_e11_extra_reject')
  then raise exception '补款触发器未安装';end if;
 raise sqlstate 'P1101';
 exception when sqlstate 'P1101' then null;
 end;
 if to_regprocedure('public.cl_web_e11(text,jsonb)')::oid is distinct from before_fn
  then raise exception '补款预演未回滚';end if;
end $preview$;
