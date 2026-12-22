-- D2.7.1 rehearsal. Verify both functions and roll back all changes.
do $preview$
declare
 first_def text:=pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure);
 second_def text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
begin
 begin
 declare
 shipping text:=pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure);
 inbox text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 anchor text:=$key$update public.cl_web_d2_parcels set received_at=clock_timestamp(),revision=revision+1
    where id=v_id returning * into sh;$key$;
 emit text:=$ins$
   insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at)
    values(sh.owner_uid,'SHIP_RECEIVED',jsonb_build_object('parcel_id',sh.id,
      'user_name',(select pr.nickname from public.cl_profiles pr where pr.uid=sh.user_uid)),sh.received_at);$ins$;
 old_roles text:=$old$when n.kind in ('SHIP_REQUEST','SHIP_APPEND','SHIP_REMOVE',$old$;
 new_roles text:=$new$when n.kind in ('SHIP_REQUEST','SHIP_APPEND','SHIP_REMOVE','SHIP_RECEIVED',$new$;
begin
 if position(anchor||emit in shipping)>0 and cardinality(string_to_array(inbox,new_roles))=3 then return;end if;
 if position('SHIP_RECEIVED' in shipping)>0 or position('SHIP_RECEIVED' in inbox)>0
   or cardinality(string_to_array(shipping,anchor))<>2
   or position('if sh.received_at is null then' in left(shipping,position(anchor in shipping)))=0
   or position('parcel.receive' in shipping)=0 or position('notifications.listRole' in inbox)=0
   or position('notifications.readAll' in inbox)=0 or cardinality(string_to_array(inbox,old_roles))<>3
  then raise exception '发货或消息接口版本不匹配，未更新';end if;
 set local lock_timeout='4s';
 execute replace(inbox,old_roles,new_roles);
 execute replace(shipping,anchor,anchor||emit);
 end;
 if cardinality(string_to_array(pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure),'SHIP_RECEIVED'))<>2
 or cardinality(string_to_array(pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure),'SHIP_RECEIVED'))<>3
 then raise exception 'D271 preflight failed';end if;
 raise sqlstate 'P2711';
 exception when sqlstate 'P2711' then null;
 end;
 if first_def is distinct from pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure)
 or second_def is distinct from pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure)
 then raise exception 'D271 rollback failed';end if;
end $preview$;
