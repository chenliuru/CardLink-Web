-- D2.7. Rehearse inside a subtransaction. Check the function and schema after rollback.
do $preview$
declare before_def text:=pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure);
begin
 begin
 declare
 f text:=pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure);
 list_key text:=$k$'shipped_at',s.shipped_at,$k$;
 gate text:=$k$if p_action='stock.list' then$k$;
 edit_key text:=$k$if sh.state='CANCELLED' or (sh.state='SHIPPED' and p_action<>'parcel.correct') then$k$;
 receipt text:=$op$if p_action='parcel.pendingReceipt' then
  return jsonb_build_object('count',(select count(*) from public.cl_web_d2_parcels s
   where s.user_uid=actor and s.state='SHIPPED' and s.received_at is null));
 elsif p_action='parcel.receive' then
  v_id:=(p->>'id')::uuid;
  v_cmd:=(p->>'commandId')::uuid;
  if v_id is null or v_cmd is null then raise exception '缺少发货单或操作编号';end if;
  perform pg_advisory_xact_lock(hashtextextended('cl-d2:'||actor||':'||v_cmd::text,0));
  select d.action,d.response into v_cached,v_result from public.cl_web_d2_commands d
    where d.actor_uid=actor and d.command_id=v_cmd;
  if found then
   if v_cached<>p_action or v_result->>'id' is distinct from v_id::text then raise exception '操作编号重复';end if;
   return v_result;
  end if;
  select * into sh from public.cl_web_d2_parcels s where s.id=v_id and s.user_uid=actor for update;
  if not found then raise exception '仅申请发货的车员可以确认收货';end if;
  if sh.state<>'SHIPPED' then raise exception '仅已发货的包裹可以确认收货';end if;
  if sh.received_at is null then
   if sh.revision is distinct from (p->>'revision')::int then
    raise exception '物流信息已更新，请刷新并核对后再确认收货';end if;
   update public.cl_web_d2_parcels set received_at=clock_timestamp(),revision=revision+1
    where id=v_id returning * into sh;
  end if;
  v_result:=jsonb_build_object('id',v_id,'ok',true,'received_at',sh.received_at,'revision',sh.revision);
  insert into public.cl_web_d2_commands(actor_uid,command_id,action,parcel_id,response)
   values(actor,v_cmd,p_action,v_id,v_result);
  return v_result;
 end if;
 $op$;
 guard text:=$g$if sh.received_at is not null then raise exception '车员已确认收货，发货单已完成';end if;
  $g$;
begin
 if position(receipt in f)>0 and position(guard in f)>0 and position('''received_at'',s.received_at' in f)>0
  and exists(select 1 from pg_attribute where attrelid='public.cl_web_d2_parcels'::regclass and attname='received_at'
    and atttypid='timestamptz'::regtype and not attisdropped) then return;end if;
 if position('parcel.receive' in f)>0 or cardinality(string_to_array(f,list_key))<>2
  or cardinality(string_to_array(f,gate))<>2 or cardinality(string_to_array(f,edit_key))<>2
  or position('cl_beta_allowed' in left(f,position(gate in f)))=0 or position('cl_web_d23_cost' in f)=0
  then raise exception '发货接口版本不匹配，未更新';end if;
 set local lock_timeout='4s';
 alter table public.cl_web_d2_parcels add column received_at timestamptz
  check(received_at is null or state='SHIPPED');
 f:=replace(f,list_key,list_key||'''received_at'',s.received_at,');
 f:=replace(f,gate,receipt||gate);
 execute replace(f,edit_key,guard||edit_key);
 end;
 if position('parcel.receive' in pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure))=0
    or not exists(select 1 from pg_attribute where attrelid='public.cl_web_d2_parcels'::regclass and attname='received_at' and not attisdropped)
  then raise exception 'D27 preflight failed';end if;
 raise sqlstate 'P2701';
 exception when sqlstate 'P2701' then null;
 end;
 if before_def is distinct from pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure)
    or exists(select 1 from pg_attribute where attrelid='public.cl_web_d2_parcels'::regclass and attname='received_at' and not attisdropped)
  then raise exception 'D27 rollback failed';end if;
end $preview$;
