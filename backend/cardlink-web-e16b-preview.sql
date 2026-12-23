-- Development-only rollback rehearsal; no persistent changes.
do $preview$
declare prior oid:=to_regprocedure('public.cl_web_e16b(text,jsonb)')::oid;
 old_access boolean:=has_function_privilege('authenticated','public.cl_web_e16a(text,jsonb)','execute');
 batch_fn text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 batch_marker text:=$old$submitted:=(p->>'submittedCents')::bigint; if submitted is null or submitted<=0 then submitted:=total;end if;$old$;
begin
 begin
 perform 'public.cl_web_e16a(text,jsonb)'::regprocedure;
 alter table public.cl_web_transfers add column if not exists card_quote jsonb;
 -- Older clients may keep a stale merged-payment preview. Keep the legacy
 -- behavior for unrelated bills, but for transfer-related bills require the
 -- displayed total to match current amounts after acquiring batch bill locks.
 if position('E16B_TRANSFER_TOTAL' in batch_fn)=0 then
  if cardinality(string_to_array(batch_fn,batch_marker))<>2 then raise exception '合并付款接口版本不匹配';end if;
  batch_fn:=replace(batch_fn,batch_marker,$new$-- E16B_TRANSFER_TOTAL
    if exists(select from public.cl_web_bill_events e where e.bill_id=any(bill_ids) and e.event_type in ('TRANSFER_OUT','TRANSFER_IN'))
     and (p->>'submittedCents')::bigint is distinct from total then raise exception '转位后账单金额已变化，请重新预览付款';end if;
    $new$||batch_marker);
  execute batch_fn;
 end if;
 -- Serialize supplemental invoice creation with transfer approval, including older C2.4.
 create or replace function public.cl_web_e16b_extra_insert_guard()
 returns trigger language plpgsql set search_path=pg_catalog,public as $guard$
 begin
  if new.kind='EXTRA' then perform from public.cl_web_cars where id=new.car_id for update;end if;
  return new;
 end $guard$;
 revoke all on function public.cl_web_e16b_extra_insert_guard() from public,anon,authenticated;
 drop trigger if exists cl_web_e16b_extra_insert on public.cl_web_bills;
 create trigger cl_web_e16b_extra_insert before insert on public.cl_web_bills
  for each row when (new.kind='EXTRA') execute function public.cl_web_e16b_extra_insert_guard();

 -- Car lock precedes bill locks; existing batch submission takes the same ordered bill locks.
 -- Returned quote contains no original bill ids, account ids, proof or private notes.
 create or replace function public.cl_web_e16b_quote(hid uuid,source_actor text,chosen jsonb)
 returns jsonb language plpgsql set search_path=pg_catalog,public as $quote$
 declare h public.cl_web_claims%rowtype; s public.cl_web_sets%rowtype; c public.cl_web_cars%rowtype;
 result jsonb; locked_bills uuid[];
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
  if exists(select from public.cl_web_arrivals a where a.claim_id=h.id)
   or exists(select from public.cl_web_d2_items i where i.claim_id=h.id)
   then raise exception '到货或发货联动开发中，暂不可转位';end if;
  -- Block unsettled supplemental bills; settled bills stay with the original payer.
  select array_agg(b.id order by b.id) into locked_bills from public.cl_web_bills b
   where (b.car_id=h.car_id and b.user_uid=h.user_uid and b.kind='EXTRA')
    or exists(select from public.cl_web_bill_lines l where l.bill_id=b.id and l.claim_id=h.id and chosen ? l.member_name);
  perform from public.cl_web_bills b where b.id=any(locked_bills) order by b.id for update;
  if exists(select from public.cl_web_bills b where b.car_id=h.car_id and b.user_uid=h.user_uid and b.kind='EXTRA'
   and (b.status in ('UNPAID','REJECTED','PENDING_REVIEW') or b.private_resolution='PENDING'))
   then raise exception '未付款补款联动开发中，暂不可转位';end if;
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
  return result;
 end $quote$;
 revoke all on function public.cl_web_e16b_quote(uuid,text,jsonb) from public,anon,authenticated;

 -- Quotes and bill locks have already been validated in the same transaction.
 -- Paid original lines remain booked to the original payer on the historical claim.
 -- New zero-cost lines prevent duplicate issuance and reveal no original proof.
 create or replace function public.cl_web_e16b_move_bills(tid uuid,hid uuid,history_id uuid,new_id uuid)
 returns void language plpgsql set search_path=pg_catalog,public as $move$
 declare t public.cl_web_transfers%rowtype; b public.cl_web_bills%rowtype; g record;
 new_bill uuid; amount bigint; remaining bigint; remaining_count bigint; next_state text;
 begin
  select * into strict t from public.cl_web_transfers where id=tid;
  for g in select distinct l.bill_id from public.cl_web_bill_lines l where l.claim_id=hid and t.members ? l.member_name order by l.bill_id loop
   select * into strict b from public.cl_web_bills where id=g.bill_id for update;
   select coalesce(sum(l.amount_cents),0) into amount from public.cl_web_bill_lines l where l.bill_id=b.id and l.claim_id=hid and t.members ? l.member_name;
   if b.status in ('PAID','NO_PAYMENT') then amount:=0;end if;
   insert into public.cl_web_bills(car_id,owner_uid,user_uid,kind,title,original_cents,active_cents,status,due_at,instruction)
    values(t.car_id,t.owner_uid,t.target_uid,'CARD',case when amount=0 then '转位卡款（无需付款）' else '转位卡款' end,
     amount,amount,case when amount=0 then 'NO_PAYMENT' else 'UNPAID' end,b.due_at,
     case when amount=0 then '转位承接，无需重复付款。原凭证保留在原付款人账单。' else '转位承接，沿用原付款截止时间。' end)
     returning id into new_bill;
   insert into public.cl_web_bill_lines(bill_id,claim_id,set_no,member_name,amount_cents)
    select new_bill,new_id,l.set_no,l.member_name,case when b.status in ('PAID','NO_PAYMENT') then 0 else l.amount_cents end
     from public.cl_web_bill_lines l where l.bill_id=b.id and l.claim_id=hid and t.members ? l.member_name;
   if b.status in ('UNPAID','REJECTED') then
    update public.cl_web_bill_lines l set claim_id=history_id,cancelled_at=clock_timestamp(),cancel_reason='TRANSFER'
     where l.bill_id=b.id and l.claim_id=hid and t.members ? l.member_name;
    select coalesce(sum(l.amount_cents),0),count(*) into remaining,remaining_count from public.cl_web_bill_lines l
     where l.bill_id=b.id and l.cancelled_at is null;
    next_state:=case when remaining_count=0 then 'CANCELLED' when remaining=0 then 'NO_PAYMENT' else b.status end;
    update public.cl_web_bills set active_cents=remaining,status=next_state,updated_at=clock_timestamp() where id=b.id;
    if b.active_cents<>remaining+amount then raise exception '转位金额核对失败';end if;
   else
    update public.cl_web_bill_lines l set claim_id=history_id
     where l.bill_id=b.id and l.claim_id=hid and t.members ? l.member_name;
    remaining:=b.active_cents;
   end if;
   insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data) values
    (b.id,t.owner_uid,'TRANSFER_OUT',jsonb_build_object('transfer_id',tid,'members',t.members,'moved_payable_cents',amount,'previous_active_cents',b.active_cents,'active_cents',remaining)),
    (new_bill,t.owner_uid,'TRANSFER_IN',jsonb_build_object('transfer_id',tid,'amount_cents',amount));
  end loop;
 end $move$;
 revoke all on function public.cl_web_e16b_move_bills(uuid,uuid,uuid,uuid) from public,anon,authenticated;
 create or replace function public.cl_web_e16b(p_action text,p jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $rpc$
 declare actor text:=auth.uid()::text; t public.cl_web_transfers%rowtype; c public.cl_web_cars%rowtype;
 h public.cl_web_claims%rowtype; peer public.cl_web_claims%rowtype;
 tid uuid; hid uuid; cid uuid; token uuid; cmd uuid; prior public.cl_web_transfer_commands%rowtype;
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
   return public.cl_web_e16b_quote(hid,actor,p->'members');
  end if;
  if p_action='invite.preview' then
   token:=(p->>'invite')::uuid;
   select * into t from public.cl_web_transfers where invite=token;
   if not found or t.state<>'INVITED' or t.expires_at<=clock_timestamp() or actor=t.source_uid then raise exception '邀请无效、已使用或已过期';end if;
   perform from public.cl_web_cars where id=t.car_id for update;
   select * into strict t from public.cl_web_transfers where invite=token for update;
   if t.state<>'INVITED' or t.expires_at<=clock_timestamp() or actor=t.source_uid then raise exception '邀请无效、已使用或已过期';end if;
   current_quote:=public.cl_web_e16b_quote(t.claim_id,t.source_uid,t.members);
   if t.card_quote is distinct from current_quote then raise exception '小卡或付款状态已变化，请重新发起';end if;
   return (select jsonb_build_object('car',a.title,'set_no',q.set_no,'members',t.members,'source',s.nickname,'expires_at',t.expires_at,'quote',t.card_quote)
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
   current_quote:=public.cl_web_e16b_quote(hid,actor,chosen);
   if p->'expectedQuote' is distinct from current_quote then raise exception '费用已变化，请重新预览';end if;
   if exists(select from public.cl_web_transfers x where x.claim_id=hid and (x.state='REVIEW' or (x.state='INVITED' and x.expires_at>clock_timestamp())) and exists(select from jsonb_array_elements_text(chosen) v where x.members ? v))
    then raise exception '所选小卡已有未完成转位';end if;
   insert into public.cl_web_transfers(car_id,claim_id,source_uid,owner_uid,members,card_quote) values(cid,hid,actor,c.owner_uid,chosen,current_quote) returning * into t;
   answer:=jsonb_build_object('id',t.id,'invite',t.invite,'state',t.state,'expires_at',t.expires_at);
  else
   select * into strict t from public.cl_web_transfers where id=tid for update;
   if t.state='INVITED' and t.expires_at<=clock_timestamp() then raise exception '转位已过期，请重新发起';end if;
   if p_action='accept' then
    if t.state<>'INVITED' or actor=t.source_uid then raise exception '邀请已使用或不能自己接位';end if;
    current_quote:=public.cl_web_e16b_quote(t.claim_id,t.source_uid,t.members);
    if t.card_quote is distinct from current_quote or p->'expectedQuote' is distinct from current_quote then raise exception '小卡或费用已变化，请重新发起并确认';end if;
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
    current_quote:=public.cl_web_e16b_quote(t.claim_id,t.source_uid,t.members);
    if t.card_quote is distinct from current_quote or p->'expectedQuote' is distinct from current_quote then raise exception '小卡或费用已变化，请重新发起并确认';end if;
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
 revoke all on function public.cl_web_e16b(text,jsonb) from public,anon;
 grant execute on function public.cl_web_e16b(text,jsonb) to authenticated;
 -- Disable the earlier internal interface once the new one is installed.
 revoke all on function public.cl_web_e16a(text,jsonb) from public,anon,authenticated;
 if has_function_privilege('anon','public.cl_web_e16b(text,jsonb)','execute')
  or not has_function_privilege('authenticated','public.cl_web_e16b(text,jsonb)','execute')
  or has_function_privilege('authenticated','public.cl_web_e16a(text,jsonb)','execute')
  or has_function_privilege('authenticated','public.cl_web_e16b_move_bills(uuid,uuid,uuid,uuid)','execute')
  then raise exception '转位权限异常';end if;
 raise exception using errcode='ZX016',message='E1.6b rollback rehearsal';
 exception when sqlstate 'ZX016' then null;
 end;
 if to_regprocedure('public.cl_web_e16b(text,jsonb)')::oid is distinct from prior
  or has_function_privilege('authenticated','public.cl_web_e16a(text,jsonb)','execute') is distinct from old_access
 then raise exception '转位预演回滚异常';end if;
end $preview$;
