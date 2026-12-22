-- D2.3.2 on D2.3.1. Keep original evidence private and immutable once retired.
begin;
alter table public.cl_web_payment_proofs
 drop constraint if exists cl_web_payment_proofs_status_check,
 add constraint cl_web_payment_proofs_status_check check(status in ('PENDING','APPROVED','REJECTED','WITHDRAWN'));
alter table public.cl_web_payment_batches
 drop constraint if exists cl_web_payment_batches_status_check,
 add constraint cl_web_payment_batches_status_check check(status in ('PENDING_REVIEW','APPROVED','REJECTED','WITHDRAWN'));

-- Only the submitter can see the cross-bill summary. Never expose image bytes in lists.
create or replace function public.cl_web_d232_batch(bid uuid) returns jsonb
language sql stable set search_path=pg_catalog,public as $batch$
 select jsonb_build_object('id',pb.id,'submitted_cents',pb.submitted_cents,'bills',
  (select jsonb_agg(jsonb_build_object('bill_id',l.bill_id,'title',b.title,'active_cents',b.active_cents)
          order by l.bill_id)
   from public.cl_web_payment_batch_lines l join public.cl_web_bills b on b.id=l.bill_id where l.batch_id=pb.id))
 from public.cl_web_payment_batches pb join public.cl_web_payment_batch_lines r on r.batch_id=pb.id
 where pb.status='PENDING_REVIEW' and pb.user_uid=auth.uid()::text and r.bill_id=bid
$batch$;
revoke all on function public.cl_web_d232_batch(uuid) from public,anon,authenticated;

-- Called only from the authenticated C2 handler, under its replay lock.
create or replace function public.cl_web_d232_change(a text,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,public as $change$
declare
 actor text:=auth.uid()::text; bid uuid:=(p->>'billId')::uuid; pid uuid:=(p->>'proofId')::uuid;
 group_id uuid:=(p->'batch'->>'id')::uuid; ids uuid[]; next_id uuid; dest text;
 batch public.cl_web_payment_batches%rowtype; proof public.cl_web_payment_proofs%rowtype;
 old_id uuid; submitted bigint; img bytea; encoded text; ev text;
 swapping boolean:=a='proof.replace';
begin
 if a not in ('proof.replace','proof.withdraw') or (pid is null)=(group_id is null) or bid is null then
  raise exception '请选择要操作的付款凭证';end if;
 if swapping then
  encoded:=p->>'image';
  if encoded is null or char_length(encoded)>450000 or encoded !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then raise exception '新凭证图片无效或过大';end if;
  img:=decode(substring(encoded from 24),'base64');
  if octet_length(img) not between 4 and 337500 or substring(img from 1 for 3)<>decode('ffd8ff','hex')
    or substring(img from octet_length(img)-1 for 2)<>decode('ffd9','hex') then raise exception '新凭证图片无效或过大';end if;
 end if;
 if group_id is not null then
  -- Batch review takes this lock before it updates any member bill.
  select x.* into batch from public.cl_web_payment_batches x
   where x.id=group_id and x.user_uid=actor and x.status='PENDING_REVIEW' for update;
  if not found then raise exception '合并凭证已处理或无权操作，请刷新';end if;
  ids:=array(select l.bill_id from public.cl_web_payment_batch_lines l where l.batch_id=group_id order by l.bill_id);
  if cardinality(ids)<2 or not bid=any(ids) then raise exception '合并账单不匹配';end if;
  dest:=batch.owner_uid;submitted:=batch.submitted_cents;
 else
  ids:=array[bid];
  select b.owner_uid into dest from public.cl_web_bills b where b.id=bid and b.user_uid=actor;
  if not found then raise exception '仅提交凭证的车员可操作';end if;
 end if;
 perform 1 from public.cl_web_cars c where c.id in
  (select b.car_id from public.cl_web_bills b where b.id=any(ids)) order by c.id for update;
 perform 1 from public.cl_web_bills b where b.id=any(ids) order by b.id for update;
 if (select count(*) from public.cl_web_bills b where b.id=any(ids) and b.user_uid=actor and b.owner_uid=dest
     and b.status='PENDING_REVIEW' and b.confirmed_at is null)<>cardinality(ids)
   then raise exception '账单已处理或无权操作，请刷新';end if;
 if group_id is not null then
  if public.cl_web_d232_batch(bid) is distinct from p->'batch' or
    exists(select 1 from public.cl_web_payment_proofs x where x.bill_id=any(ids) and x.status='PENDING')
    then raise exception '合并账单有变化，请刷新';end if;
  old_id:=group_id;
  update public.cl_web_payment_batches set status='WITHDRAWN' where id=group_id;
  if swapping then
   insert into public.cl_web_payment_batches(owner_uid,user_uid,submitted_cents,image_bytes,status)
    values(dest,actor,submitted,img,'PENDING_REVIEW') returning id into next_id;
   insert into public.cl_web_payment_batch_lines(batch_id,bill_id,amount_cents)
    select next_id,l.bill_id,l.amount_cents from public.cl_web_payment_batch_lines l where l.batch_id=group_id;
  end if;
 else
  if (select b.active_cents from public.cl_web_bills b where b.id=bid) is distinct from (p->>'expectedCents')::bigint
   then raise exception '账单金额已变化，请刷新';end if;
  select x.* into proof from public.cl_web_payment_proofs x
   where x.id=pid and x.bill_id=bid and x.submitted_by=actor and x.status='PENDING' for update;
  if not found or public.cl_web_d232_batch(bid) is not null then raise exception '凭证已变更或已处理，请刷新';end if;
  old_id:=pid;submitted:=proof.submitted_cents;
  update public.cl_web_payment_proofs set status='WITHDRAWN' where id=pid;
  if swapping then
   insert into public.cl_web_payment_proofs(bill_id,submitted_by,submitted_cents,image_bytes,status)
    values(bid,actor,submitted,img,'PENDING') returning id into next_id;
  end if;
 end if;
 -- Image swaps retain the original submitted amount and any adjustment under review.
 if not swapping then
  update public.cl_web_bills b set
   status=case when b.active_cents>0 then 'UNPAID'
    when b.kind='CARD' and exists(select 1 from public.cl_web_bill_lines l where l.bill_id=b.id)
      and not exists(select 1 from public.cl_web_bill_lines l where l.bill_id=b.id and l.cancelled_at is null)
     then 'CANCELLED' else 'NO_PAYMENT' end,
   shipping_credit_cents=0,private_resolution='NONE',updated_at=now() where b.id=any(ids);
 else
  update public.cl_web_bills b set updated_at=now() where b.id=any(ids);
 end if;
 ev:=case when group_id is null then '' else 'BATCH_' end||case when swapping then 'PROOF_REPLACED' else 'PROOF_WITHDRAWN' end;
 insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data)
  select i,actor,ev,jsonb_build_object('previous_id',old_id,'replacement_id',next_id,'submitted_cents',submitted)
   from unnest(ids) i;
 insert into public.cl_web_notifications(recipient_uid,kind,payload)
  values(dest,ev,jsonb_build_object('bill_id',bid,'bill_count',cardinality(ids),'replacement_id',next_id));
 return jsonb_build_object('ok',true,'replacement_id',next_id,'count',cardinality(ids));
end $change$;
revoke all on function public.cl_web_d232_change(text,jsonb) from public,anon,authenticated;

-- Preserve site-specific car locking and payment settings. Verify every edit before compiling.
do $patch$
declare c2 text:=pg_get_functiondef('public.cl_web_c2(text,jsonb)'::regprocedure);
 c24 text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 needle text; section text; tail text;
begin
 if position('cl_web_d232_change(' in c2)=0 then
  c2:=replace(c2,$q$'proofs',coalesce($q$,$q$'pending_batch',case when v->>'status'='PENDING_REVIEW' then public.cl_web_d232_batch((v->>'id')::uuid) end,'proofs',coalesce($q$);
  c2:=replace(c2,$q$where e.bill_id=(v->>'id')::uuid$q$,$q$where e.status<>'WITHDRAWN' and e.bill_id=(v->>'id')::uuid$q$);
  c2:=replace(c2,'where e.id=pid and (',$q$where e.id=pid and e.status<>'WITHDRAWN' and ($q$);
  c2:=replace(c2,$q$'sets.lock','proof.submit','proof.review'$q$,$q$'sets.lock','proof.submit','proof.review','proof.withdraw','proof.replace'$q$);
  c2:=replace(c2,$q$if p_action='sets.lock' then$q$,$q$if p_action in ('proof.withdraw','proof.replace') then
  result:=public.cl_web_d232_change(p_action,p);
 elsif p_action='sets.lock' then$q$);
  if position('cl_web_d232_change(' in c2)=0 or position('cl_web_d232_batch(' in c2)=0
   or position($q$'proof.review','proof.withdraw'$q$ in c2)=0 or cardinality(string_to_array(c2,$q$e.status<>'WITHDRAWN'$q$))<>3
   then raise exception 'C2 版本不同，未执行升级';end if;
  execute c2;
 end if;
 if position('D232_BATCH' in c24)=0 then
  c24:=replace(c24,'where x.id=batch_id and (',$q$where x.id=batch_id and x.status<>'WITHDRAWN' and ($q$);
  c24:=replace(c24,'where x.owner_uid=owner_uid),',$q$where x.owner_uid=owner_uid and x.status<>'WITHDRAWN'),$q$);
  c24:=replace(c24,'from public.cl_web_payment_batch_lines where batch_id=batch_id;',
   'from public.cl_web_payment_batch_lines target where target.batch_id=batch_id;');
  needle:=$q$elsif p_action='batch.submit' then$q$;
  if position(needle in c24)=0 then raise exception '找不到合并付款入口';end if;
  section:=split_part(c24,needle,1);tail:=split_part(c24,needle,2);
  tail:=replace(tail,'select count(*) into bill_count from public.cl_web_bills x where x.id=any(bill_ids)',
   $q$-- D232_BATCH: serialize with single-proof submissions before checking eligibility.
    perform 1 from public.cl_web_bills x where x.id=any(bill_ids) and x.user_uid=actor order by x.id for update;
    select count(*) into bill_count from public.cl_web_bills x where x.id=any(bill_ids)$q$);
  c24:=section||needle||tail;
  if cardinality(string_to_array(c24,$q$x.status<>'WITHDRAWN'$q$))<>3 or position('D232_BATCH' in c24)=0
   or position('where batch_id=batch_id' in c24)>0 then raise exception 'C2.4 版本不同，未执行升级';end if;
  execute c24;
 end if;
end $patch$;
commit;
