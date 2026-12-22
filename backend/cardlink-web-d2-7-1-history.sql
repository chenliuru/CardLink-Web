-- One previously verified historic receipt only. Never reopen a read message.
do $history$
declare
 rec public.cl_web_d2_parcels%rowtype;
begin
 if position('SHIP_RECEIVED' in pg_get_functiondef('public.cl_web_d2(text,jsonb)'::regprocedure))=0
 or cardinality(string_to_array(pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure),'SHIP_RECEIVED'))<>3
 then raise exception '请先安装 D2.7.1';end if;
 set local lock_timeout='4s';
 perform pg_advisory_xact_lock(hashtextextended('cl-d271-receipt-backfill',0));
 select * into strict rec from public.cl_web_d2_parcels
 where received_at is not null and state='SHIPPED' order by received_at,id limit 1 for update;
 if exists(select 1 from public.cl_web_notifications n where n.kind='SHIP_RECEIVED'
  and n.recipient_uid=rec.owner_uid and n.payload->>'parcel_id'=rec.id::text) then return;end if;
 if exists(select 1 from public.cl_web_d2_parcels x where x.id<>rec.id and x.received_at=rec.received_at)
  then raise exception '历史单据时间不唯一';end if;
 insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at)
 values(rec.owner_uid,'SHIP_RECEIVED',jsonb_build_object('parcel_id',rec.id,'user_name',
  (select pr.nickname from public.cl_profiles pr where pr.uid=rec.user_uid)),rec.received_at);
end $history$;
