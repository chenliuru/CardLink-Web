-- E1.5 rollback-only installation rehearsal; no production records.
do $preview$
declare before_fn oid:=to_regprocedure('public.cl_web_e15(text,jsonb)');
begin
 begin
 perform 'public.cl_web_e13(text,jsonb)'::regprocedure;
 create or replace function public.cl_web_e15(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $rpc$
 declare actor text:=auth.uid()::text; mode text:=p->>'view'; cid uuid:=(p->>'carId')::uuid;
 begin
  if nullif(actor,'') is null or auth.role() is distinct from 'authenticated'
   or coalesce(auth.jwt()->>'is_anonymous','false')='true'
   or not exists(select 1 from public.cl_beta_allowed a join public.cl_profiles u on u.uid=a.uid where a.uid=actor)
   then raise exception '请使用已开通的内测账号登录'; end if;
  if coalesce(mode,'') not in ('owner','member') or coalesce(p_action,'') not in ('cars','snapshot')
   then raise exception '请选择导出身份'; end if;
  if cid is not null and not exists(select 1 from public.cl_web_cars c where c.id=cid and
   ((mode='owner' and c.owner_uid=actor) or (mode='member' and exists(select 1 from public.cl_web_claims h where h.car_id=c.id and h.user_uid=actor))))
   then raise exception '无权导出此车次';end if;
  if p_action='cars' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title) order by c.created_at desc,c.id)
    from public.cl_web_cars c where (mode='owner' and c.owner_uid=actor) or
    (mode='member' and exists(select 1 from public.cl_web_claims h where h.car_id=c.id and h.user_uid=actor))),'[]'::jsonb);
  end if;
  return (with cars as (
   select c.id,c.title,c.created_at,c.members,c.cutoff,c.storage_days,c.owner_uid
   from public.cl_web_cars c where (cid is null or c.id=cid) and
    ((mode='owner' and c.owner_uid=actor) or (mode='member' and exists(select 1 from public.cl_web_claims h where h.car_id=c.id and h.user_uid=actor)))
  ), claims as (
   select h.*,c.title,c.owner_uid,c.storage_days,c.members,c.cutoff,s.state,s.locked_at,
    case when mode='owner' then h.user_uid else c.owner_uid end peer,
    case when h.status='ACTIVE' and s.state='open' and s.locked_at is null and c.cutoff<=now() then 'CANCELLED' else h.status end effective_status
   from public.cl_web_claims h join cars c on c.id=h.car_id
   join public.cl_web_sets s on s.car_id=h.car_id and s.set_no=h.set_no
   where mode='owner' or h.user_uid=actor
  ), parcels as (
   select s.*,case when mode='owner' then s.user_uid else s.owner_uid end peer
   from public.cl_web_d2_parcels s where (case when mode='owner' then s.owner_uid=actor else s.user_uid=actor end)
   and (cid is null or exists(select 1 from public.cl_web_d2_items i where i.parcel_id=s.id and i.car_id=cid and i.removed_at is null))
  ), bills as (
   select b.*,c.title car_title,case when mode='owner' then b.user_uid else b.owner_uid end peer
   from public.cl_web_bills b join public.cl_web_cars c on c.id=b.car_id
   where (case when mode='owner' then b.owner_uid=actor else b.user_uid=actor end)
    and (cid is null or (b.kind<>'SHIPPING' and b.car_id=cid) or (b.kind='SHIPPING' and
     exists(select 1 from parcels s where s.bill_id=b.id or exists(select 1 from public.cl_web_d21_extra e where e.parcel_id=s.id and e.bill_id=b.id))))
  ), peers as (
   select u.uid,coalesce(u.nickname,'未命名') nickname, row_number() over(order by u.uid) ref,
    count(*) over(partition by u.nickname) same_name
   from public.cl_profiles u join (select peer from claims union select peer from bills union select peer from parcels) p on p.peer=u.uid
  ), orders as (
   select h.id,h.car_id,h.title,h.set_no,h.effective_status status,h.created_at,
    case when h.effective_status<>h.status then h.cutoff else h.cancelled_at end cancelled_at,
    case when h.effective_status<>h.status then 'CUTOFF' else h.cancel_reason end cancel_reason,
    p.ref person_ref, p.nickname||case when p.same_name>1 then '（账号'||p.ref||'）' else '' end person,
    (select coalesce(jsonb_agg(jsonb_build_object('name',v.name,'cents',coalesce(l.amount_cents,(price.item->>'price_cents')::bigint),
     'bill_id',b.id,'arrival_id',a.id,'arrived_at',a.arrived_at,'original_due_at',a.arrived_at+make_interval(days=>h.storage_days),
     'due_at',a.storage_due_at,'parcel_id',s.id,
     'stage',case when h.effective_status<>'ACTIVE' then 'HISTORY' when s.received_at is not null then 'DONE'
      when a.status='SHIPPED' then 'SENT' when s.state='PACKED' then 'PACKED' when s.id is not null then 'REQUESTED'
      when a.id is not null then 'STOCK' when h.locked_at is not null then 'WAITING' when h.state='open' then 'OPEN' else 'FORMED' end)
     order by v.ord),'[]'::jsonb)
     from jsonb_array_elements_text(h.member_ids) with ordinality v(name,ord)
     left join jsonb_array_elements(h.members) price(item) on price.item->>'name'=v.name
     left join public.cl_web_bill_lines l on l.claim_id=h.id and l.member_name=v.name
     left join public.cl_web_bills b on b.id=l.bill_id and b.user_uid=h.user_uid and b.owner_uid=h.owner_uid
     left join public.cl_web_arrivals a on a.claim_id=h.id and a.member_name=v.name and a.user_uid=h.user_uid and a.owner_uid=h.owner_uid
     left join public.cl_web_d2_items i on i.reserved_id=a.id
     left join public.cl_web_d2_parcels s on s.id=i.parcel_id and s.user_uid=h.user_uid and s.owner_uid=h.owner_uid) cards
   from claims h join peers p on p.uid=h.peer
  )
  select jsonb_build_object('at',now(),
   'cars',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'members',case when mode='owner' then c.members else '[]'::jsonb end,
    'sets',case when mode='owner' then (select coalesce(jsonb_agg(jsonb_build_object('no',s.set_no,'state',case when s.state='open' and s.locked_at is null and c.cutoff<=now() then 'cancelled' else s.state end,
    'accept_vacancies',s.accept_vacancies and c.cutoff>now()) order by s.set_no),'[]'::jsonb) from public.cl_web_sets s where s.car_id=c.id) else '[]'::jsonb end)
    order by c.created_at desc,c.id) from cars c),'[]'::jsonb),
   'orders',coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at,o.id) from orders o),'[]'::jsonb),
   'bills',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'car_id',b.car_id,'car_title',b.car_title,'person_ref',p.ref,
    'person',p.nickname||case when p.same_name>1 then '（账号'||p.ref||'）' else '' end,
    'kind',b.kind,'title',b.title,'original_cents',b.original_cents,'active_cents',b.active_cents,'confirmed_cents',b.confirmed_cents,
    'shipping_credit_cents',b.shipping_credit_cents,'status',b.status,'due_at',b.due_at,'confirmed_at',b.confirmed_at,'created_at',b.created_at,'instruction',b.instruction,
    'batch_ids',(select coalesce(jsonb_agg(l.batch_id order by l.batch_id),'[]'::jsonb) from public.cl_web_payment_batch_lines l where l.bill_id=b.id),
    'parcel_id',(select s.id from parcels s where s.bill_id=b.id or exists(select 1 from public.cl_web_d21_extra e where e.parcel_id=s.id and e.bill_id=b.id) limit 1),
    'review_note',(select e.data->>'note' from public.cl_web_bill_events e where e.bill_id=b.id and e.event_type in ('PROOF_REJECTED','BATCH_PROOF_REJECTED') order by e.created_at desc limit 1))
    order by b.created_at,b.id) from bills b join peers p on p.uid=b.peer),'[]'::jsonb),
   'parcels',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'person_ref',p.ref,'person',p.nickname||case when p.same_name>1 then '（账号'||p.ref||'）' else '' end,
    'state',s.state,'created_at',s.created_at,'shipped_at',s.shipped_at,'received_at',s.received_at,'carrier',s.carrier,'tracking',s.tracking,
    'recipient',s.recipient,'phone',s.phone,'province',s.province,'address',s.address,'memo',s.memo,'cancel_reason',s.cancel_reason,
    'postage',s.postage,'material',s.material,'catalog',s.tariff->'catalog','quantities',s.quantities,'pay',bal.pay,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('id',i.arrival_id,'car_id',i.car_id,'car_title',i.car_title,'set_no',i.set_no,'member_name',i.member_name)
       order by i.car_title,i.set_no,i.member_name),'[]'::jsonb) from public.cl_web_d2_items i where i.parcel_id=s.id and i.removed_at is null))
     order by s.created_at,s.id) from parcels s join peers p on p.uid=s.peer
     cross join lateral public.cl_web_d21_balance(s.id,s.bill_id) bal),'[]'::jsonb)));
 end $rpc$;
 revoke all on function public.cl_web_e15(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e15(text,jsonb) to authenticated;
 if has_function_privilege('anon','public.cl_web_e15(text,jsonb)','execute') or not has_function_privilege('authenticated','public.cl_web_e15(text,jsonb)','execute')
 then raise exception '导出权限异常'; end if;
  raise exception using errcode='ZX015',message='E1.5 rehearsal rollback';
 exception when sqlstate 'ZX015' then null;
 end;
 if to_regprocedure('public.cl_web_e15(text,jsonb)')::oid is distinct from before_fn then raise exception '预演回滚异常';end if;
end $preview$;
