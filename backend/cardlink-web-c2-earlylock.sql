-- C2.3 early lock: optional vacant slots, no squeeze, automatic bills for late claims.
begin;
alter table public.cl_web_sets add column if not exists accept_vacancies boolean not null default false;
alter table public.cl_web_sets add column if not exists late_pay_seconds bigint;
alter table public.cl_web_sets add column if not exists late_pay_instruction text not null default '';
do $migration$
declare f text:=pg_get_functiondef('public.cl_web_b2(text,jsonb)'::regprocedure); old_fragment text; new_fragment text;
begin
 if position('late_billing jsonb:' in f)>0 then return;end if;
 old_fragment:=$old0$  expand_count int;$old0$;
 new_fragment:=$new0$  expand_count int;
  late_billing jsonb:='{"issued":0,"count":0}'::jsonb;$new0$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 0';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old1$'locked_at',s.locked_at)$old1$;
 new_fragment:=$new1$'locked_at',s.locked_at,'accept_vacancies',s.accept_vacancies and car.cutoff>now())$new1$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 1';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old2$s.state='open'
        and exists(select 1 from public.cl_web_claims own$old2$;
 new_fragment:=$new2$(s.state='open' or (s.state='locked' and s.accept_vacancies))
        and exists(select 1 from public.cl_web_claims own$new2$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 2';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old3$s.state='open' and public.cl_web_b2_group_fits(car.id,s.set_no,group_ids,null)$old3$;
 new_fragment:=$new3$(s.state='open' or (s.state='locked' and s.accept_vacancies)) and public.cl_web_b2_group_fits(car.id,s.set_no,group_ids,null)$new3$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 3';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old4$'set_no',target_set,'victim',case$old4$;
 new_fragment:=$new4$'set_no',target_set,'auto_locked',exists(select 1 from public.cl_web_sets s where s.car_id=car.id and s.set_no=target_set and s.state='locked' and s.accept_vacancies),'victim',case$new4$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 4';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old5$'set_no',target_set,'claim_id',own_id)$old5$;
 new_fragment:=$new5$'set_no',target_set,'claim_id',own_id,'auto_locked',exists(select 1 from public.cl_web_sets s where s.car_id=car.id and s.set_no=target_set and s.state='locked' and s.accept_vacancies))$new5$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 5';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old6$    update public.cl_web_cars set revision=revision+1 where id=car.id;
    group_result:=jsonb_build_object('revision',revision_now+1,'results',results,'events',events);$old6$;
 new_fragment:=$new6$    if exists(select 1 from jsonb_array_elements(results) r where r->>'auto_locked'='true') then
      late_billing:=public.cl_web_c2_bill_late(car.id,actor,results);
    end if;
    update public.cl_web_cars set revision=revision+1 where id=car.id;
    group_result:=jsonb_build_object('revision',revision_now+1,'results',results,'events',events,'billing',late_billing);$new6$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 6';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old7$case when s.state='open' then 0 else 1 end as priority$old7$;
 new_fragment:=$new7$case when s.formed_at is null then 0 else 1 end as priority$new7$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 7';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old8$set state='cancelled' where s0.car_id=car.id and s0.set_no=chosen_set;$old8$;
 new_fragment:=$new8$set state='cancelled',accept_vacancies=false where s0.car_id=car.id and s0.set_no=chosen_set;$new8$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 8';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old9$  if p_action in ('claims.confirm','sets.lock','sets.reduce','orders.cancel','sets.cutoff','sets.expand') then$old9$;
 new_fragment:=$new9$  if p_action='sets.lock' and to_regprocedure('public.cl_web_c2_bill_late(uuid,text,jsonb)') is not null then
    return public.cl_web_c2('sets.lock',p);
  end if;
  if p_action in ('claims.confirm','sets.lock','sets.reduce','orders.cancel','sets.cutoff','sets.expand') then$new9$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 9';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old10$set state='partial_cancelled' where s.car_id=car.id and s.set_no=cancel_set_no$old10$;
 new_fragment:=$new10$set state='partial_cancelled',accept_vacancies=false where s.car_id=car.id and s.set_no=cancel_set_no$new10$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 10';end if;
 f:=replace(f,old_fragment,new_fragment);
 old_fragment:=$old11$    for chosen_set in select s0.set_no from public.cl_web_sets s0 where s0.car_id=car.id and s0.state='open' and car.cutoff<=now()$old11$;
 new_fragment:=$new11$    update public.cl_web_sets s0 set accept_vacancies=false where s0.car_id=car.id and s0.accept_vacancies and car.cutoff<=now();
    for chosen_set in select s0.set_no from public.cl_web_sets s0 where s0.car_id=car.id and s0.state='open' and car.cutoff<=now()$new11$;
 if position(old_fragment in f)=0 then raise exception 'B2 early-lock migration mismatch fragment 11';end if;
 f:=replace(f,old_fragment,new_fragment);
 execute f;
end $migration$;
do $cutoff$
declare f text:=pg_get_functiondef('public.cl_web_b2_cutoff_job()'::regprocedure);
begin
 if position('closed_vacancies boolean;' in f)>0 then return;end if;
 if position($old$  affected_sets int:=0;
begin
  for c in select * from public.cl_web_cars where cutoff<=now() order by cutoff for update loop
    for chosen_set$old$ in f)=0 then raise exception 'Cutoff migration mismatch';end if;
 f:=replace(f,$old$  affected_sets int:=0;
begin
  for c in select * from public.cl_web_cars where cutoff<=now() order by cutoff for update loop
    for chosen_set$old$,$new$  affected_sets int:=0;
  closed_vacancies boolean;
begin
  for c in select * from public.cl_web_cars where cutoff<=now() order by cutoff for update loop
    update public.cl_web_sets s set accept_vacancies=false where s.car_id=c.id and s.accept_vacancies;
    closed_vacancies:=found;
    for chosen_set$new$);
 f:=replace(f,'    if found then','    if found or closed_vacancies then');
 execute f;
end $cutoff$;
-- Internal helper: runs inside B2 confirmation transaction; no client grants.
create or replace function public.cl_web_c2_bill_late(p_car uuid,p_user text,p_results jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.cl_web_cars%rowtype; g record; bid uuid; issued int:=0; line_count int:=0;
begin
 select x.* into c from public.cl_web_cars x where x.id=p_car for update;
 if not found or c.cutoff<=now() or c.set_count=0 then raise exception 'CAR_CLOSED';end if;
 for g in
  with picked as (
    select distinct (r->>'claim_id')::uuid claim_id,m.value member_name
    from jsonb_array_elements(p_results) r
    cross join lateral jsonb_array_elements_text(r->'member_ids') m(value)
    where r->>'auto_locked'='true'
  )
  select s.late_pay_seconds seconds,s.late_pay_instruction instruction,
    count(*) n,sum(e.amount_cents) amount,
    jsonb_agg(jsonb_build_object('claim_id',e.claim_id,'set_no',e.set_no,'member',e.member_name,'amount_cents',e.amount_cents)) lines
  from public.cl_web_c1_eligible(p_car,null) e join picked q on q.claim_id=e.claim_id and q.member_name=e.member_name
  join public.cl_web_sets s on s.car_id=p_car and s.set_no=e.set_no
  where e.user_uid=p_user and s.state='locked' and s.accept_vacancies
  group by s.late_pay_seconds,s.late_pay_instruction
 loop
  if g.seconds is null or g.seconds<1 then raise exception '锁车付款期限配置缺失';end if;
  insert into public.cl_web_bills(car_id,owner_uid,user_uid,title,original_cents,active_cents,status,due_at,instruction)
   values(p_car,c.owner_uid,p_user,'卡款',g.amount,g.amount,case when g.amount=0 then 'NO_PAYMENT' else 'UNPAID' end,
    now()+g.seconds*interval '1 second',g.instruction) returning id into bid;
  insert into public.cl_web_bill_lines(bill_id,claim_id,set_no,member_name,amount_cents)
   select bid,(v->>'claim_id')::uuid,(v->>'set_no')::int,v->>'member',(v->>'amount_cents')::bigint from jsonb_array_elements(g.lines) q(v);
  insert into public.cl_web_bill_events(bill_id,actor_uid,event_type,data)
   values(bid,p_user,'ISSUED',jsonb_build_object('amount_cents',g.amount,'automatic_late_claim',true));
  issued:=issued+1;line_count:=line_count+g.n;
 end loop;
 -- If any promised late card failed to get a ledger line, roll back the whole claim.
 if exists(
   select 1 from jsonb_array_elements(p_results) r cross join lateral jsonb_array_elements_text(r->'member_ids') m(value)
   where r->>'auto_locked'='true' and not exists(select 1 from public.cl_web_bill_lines l where l.claim_id=(r->>'claim_id')::uuid and l.member_name=m.value)
 ) then raise exception '锁车空位账单生成失败';end if;
 update public.cl_web_sets s set accept_vacancies=false,formed_at=coalesce(s.formed_at,now())
  where s.car_id=p_car and s.state='locked' and s.accept_vacancies
   and (select count(distinct m.value) from public.cl_web_claims cl cross join lateral jsonb_array_elements_text(cl.member_ids) m(value)
    where cl.car_id=p_car and cl.set_no=s.set_no and cl.status='ACTIVE')=jsonb_array_length(c.members);
 return jsonb_build_object('issued',issued,'count',line_count);
end $$;
revoke all on function public.cl_web_c2_bill_late(uuid,text,jsonb) from public,anon,authenticated;

create or replace function public.cl_web_c2(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 actor text:=auth.uid()::text; cmd uuid; cached jsonb; cached_action text; result jsonb;
 cid uuid; bid uuid; pid uuid; c public.cl_web_cars%rowtype; b public.cl_web_bills%rowtype;
 proof public.cl_web_payment_proofs%rowtype; due timestamptz; instructions text; note text; decision text;
 encoded text; img bytea; expected bigint; state_next text; locked_result jsonb; issued jsonb; active_count int;
 selected_sets int[]; chosen_set int; chosen public.cl_web_sets%rowtype; keep_open boolean; occupied int; pay_seconds bigint;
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
  if c.set_count=0 then raise exception '车次已取消';end if;
  if p ? 'revision' and (p->>'revision')::bigint is distinct from c.revision then raise exception '车次状态已变化，请刷新后重新确认';end if;
  keep_open:=coalesce((p->>'keepOpen')::boolean,false);
  if keep_open and c.cutoff<=now() then raise exception '车次已截车，不能开放空位';end if;
  if jsonb_typeof(p->'setIds') is distinct from 'array' then raise exception '请选择要锁车的套数';end if;
  select array_agg(distinct v::int order by v::int) into selected_sets from jsonb_array_elements_text(p->'setIds') q(v);
  if coalesce(cardinality(selected_sets),0) not between 1 and 100 or cardinality(selected_sets)<>jsonb_array_length(p->'setIds') then raise exception '锁车套数无效';end if;
  pay_seconds:=greatest(1,ceil(extract(epoch from due-now()))::bigint);
  foreach chosen_set in array selected_sets loop
   select x.* into chosen from public.cl_web_sets x where x.car_id=cid and x.set_no=chosen_set for update;
   if not found then raise exception '所选套位不存在';end if;
   if chosen.state='locked' and chosen.accept_vacancies and not keep_open then
    update public.cl_web_sets x set accept_vacancies=false where x.car_id=cid and x.set_no=chosen_set;
    continue;
   end if;
   if chosen.locked_at is not null or chosen.state not in ('open','formed','partial_cancelled') then raise exception '所选套位已锁车或已取消';end if;
   if chosen.state='open' and c.cutoff<=now() then raise exception '此未成车套已截车，不能锁车';end if;
   select count(distinct m.value) into occupied from public.cl_web_claims cl cross join lateral jsonb_array_elements_text(cl.member_ids) m(value)
    where cl.car_id=cid and cl.set_no=chosen_set and cl.status='ACTIVE';
   if chosen.state='partial_cancelled' and occupied=0 then raise exception '所选套位已取消';end if;
   -- A partially cancelled set remains sealed; only untouched empty slots may be opened.
   update public.cl_web_sets x set state=case when chosen.state='partial_cancelled' then 'partial_cancelled' else 'locked' end,
    locked_at=now(),accept_vacancies=keep_open and chosen.state='open' and occupied<jsonb_array_length(c.members),
    late_pay_seconds=pay_seconds,late_pay_instruction=instructions
    where x.car_id=cid and x.set_no=chosen_set;
  end loop;
  update public.cl_web_cars x set revision=x.revision+1 where x.id=cid returning x.* into c;
  locked_result:=jsonb_build_object('ok',true,'revision',c.revision,'set_ids',selected_sets);
  -- No charges for vacant positions, including an entirely empty locked set.
  if exists(select 1 from public.cl_web_c1_eligible(cid,selected_sets)) then
   issued:=public.cl_web_c1('bills.issue',jsonb_build_object('carId',cid,'setIds',p->'setIds',
    'dueAt',due,'instruction',instructions,'revision',c.revision,'commandId',gen_random_uuid()));
  else issued:=jsonb_build_object('issued',0,'count',0,'amount_cents',0);end if;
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
