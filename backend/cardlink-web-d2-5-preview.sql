-- D2.5. Extend the existing authenticated RPC atomically. No history is rewritten.
do $d25$
declare
 f text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 a text:=$a$elsif p_action='notifications.list' then$a$;
 b text:=$b$elsif p_action='notifications.readAll' then$b$;
 c text:=$c$elsif p_action='notifications.read' then$c$;
 roles text:=$roles$(case
  when n.kind in ('SHIP_REQUEST','SHIP_APPEND','SHIP_REMOVE','PROOF_WITHDRAWN','PROOF_REPLACED',
    'BATCH_PROOF_SUBMITTED','BATCH_PROOF_REPLACED','BATCH_PROOF_WITHDRAWN') then 'owner'
  when n.kind in ('SHIP_EDIT','SHIP_CANCEL') and exists(
    select 1 from public.cl_web_d2_parcels dz where dz.owner_uid=actor and
    dz.id=case when n.payload->>'parcel_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       then (n.payload->>'parcel_id')::uuid end) then 'owner'
  else 'member' end)$roles$;
 feed text:=$feed$elsif p_action='notifications.listRole' then
    if coalesce(p->>'view','') not in ('owner','member') then raise exception '请选择消息身份';end if;
    return (with messages as (
      select n.id,n.kind,n.payload,n.created_at,n.read_at,@role@ as audience
      from public.cl_web_notifications n where n.recipient_uid=actor and n.read_at is null
    ) select jsonb_build_object(
      'rows',coalesce((select jsonb_agg(to_jsonb(z) order by z.created_at desc,z.id desc)
        from (select t.id,t.kind,t.payload,t.created_at,t.read_at from messages t
         where t.audience=p->>'view' order by t.created_at desc,t.id desc limit 5) z),'[]'::jsonb),
      'other_unread',exists(select 1 from messages t where t.audience<>p->>'view')));
  $feed$;
 writes text:=$writes$elsif p_action='notifications.readAll' or p_action='notifications.read' then
    if coalesce(p->>'view','') not in ('owner','member') then raise exception '请刷新网页后按身份处理消息';end if;
    if p_action='notifications.read' then
      notification_id:=(p->>'notificationId')::uuid;
      if notification_id is null then raise exception '缺少消息编号';end if;
    end if;
    update public.cl_web_notifications n set read_at=case when p_action='notifications.read' then now() else statement_timestamp() end
     where n.recipient_uid=actor and n.read_at is null and @role@=p->>'view'
      and (p_action='notifications.readAll' or n.id=notification_id);
    get diagnostics line_count=row_count;
    result:=jsonb_build_object('ok',true,'marked',line_count,'view',p->>'view','notification_id',notification_id);
  $writes$;
 before_def text:=f;
begin
 begin
 if position('notifications.listRole' in f)>0 then
    if position(replace(writes,'@role@',roles) in f)>0 and position(replace(feed,'@role@',roles) in f)>0 then return;end if;
    raise exception '检测到其他消息接口版本';
 end if;
 if cardinality(string_to_array(f,a))<>2 or cardinality(string_to_array(f,b))<>2 or
    cardinality(string_to_array(f,c))<>2 or position(c in f)<=position(b in f) or
    position('notifications.readAll' in left(f,position(a in f)))=0 or
    position('D232_BATCH' in f)=0 or position('unreadOnly' in f)=0 or
    position('elsif p_action=' in substring(f from position(c in f)+length(c)))>0 or
    position('else raise exception' in substring(f from position(c in f)))=0
    then raise exception '消息接口版本不匹配，未更新';end if;
 f:=left(f,position(b in f)-1)||replace(writes,'@role@',roles)||
   substring(substring(f from position(c in f)) from position('else raise exception' in substring(f from position(c in f))));
 execute replace(f,a,replace(feed,'@role@',roles)||a);
 if position('notifications.listRole' in pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure))=0 then raise exception 'D25 preflight failed';end if;
 raise sqlstate 'P2501';
 exception when sqlstate 'P2501' then null;
 end;
 if before_def is distinct from pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure) then raise exception 'D25 rollback failed';end if;
end $d25$;
