-- E1.6.3 installation rehearsal. Always roll back, including scheduled rows.
do $preview$
declare before_feed text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 before_acl aclitem[]:=(select proacl from pg_proc where oid='public.cl_web_c24(text,jsonb)'::regprocedure);
 before_trigger oid:=to_regprocedure('public.cl_web_e163_notice()');
begin
 begin

declare
 feed text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 roles text:=$r$when n.kind in ('SHIP_REQUEST','SHIP_APPEND','SHIP_REMOVE','SHIP_RECEIVED',$r$;
 owner_roles text:=roles||$r$'TRANSFER_REVIEW','TRANSFER_CANCELLED',$r$;
 marker text:=$x$'other_unread',exists(select 1 from messages$x$;
 counts text:=$x$'transfer_count',(select count(*) from public.cl_web_transfers tr where
        (p->>'view'='owner' and tr.owner_uid=actor and tr.state='REVIEW') or
        (p->>'view'='member' and ((tr.state='REVIEW' and actor in (tr.source_uid,tr.target_uid))
         or (tr.state='INVITED' and tr.source_uid=actor and tr.expires_at>now())))),
      $x$;
begin
 set local lock_timeout='4s';
 perform 'public.cl_web_e16b(text,jsonb)'::regprocedure;
 if position(counts||marker in feed)>0 and cardinality(string_to_array(feed,owner_roles))=3
   and exists(select from pg_trigger where tgrelid='public.cl_web_transfers'::regclass and tgname='cl_e163_notice' and tgenabled='O')
   then return;end if;
 if cardinality(string_to_array(feed,roles))<>3 or cardinality(string_to_array(feed,marker))<>2
   or position('transfer_count' in feed)>0 or position('TRANSFER_REVIEW' in feed)>0
   or position('notifications.listRole' in feed)=0 or position('notifications.readAll' in feed)=0
   or cardinality(string_to_array(feed,'and not n.suspended'))<>4
   or to_regprocedure('public.cl_web_e163_notice()') is not null
  then raise exception '转位或消息接口版本不匹配，未更新';end if;
 lock table public.cl_web_transfers in share row exclusive mode;
 execute replace(replace(feed,roles,owner_roles),marker,counts||marker);
 -- CloudBase may grant anon directly, beyond PUBLIC. Preserve all logged-in grants.
 revoke execute on function public.cl_web_c24(text,jsonb) from anon;
 create index cl_e163_subject on public.cl_web_notifications((payload->>'transfer_id'))
   where payload ? 'transfer_id' and not suspended;

 create function public.cl_web_e163_notice() returns trigger
 language plpgsql set search_path=pg_catalog,public as $notice$
 declare body jsonb; stamp timestamptz:=clock_timestamp();
 begin
  if tg_op='UPDATE' then
   if old.state=new.state then return new;end if;
   -- A completed step supersedes its earlier reminders, even if still unread.
   update public.cl_web_notifications set suspended=true where payload ? 'transfer_id'
    and payload->>'transfer_id'=new.id::text and not suspended
    and kind in ('TRANSFER_INVITED','TRANSFER_EXPIRED','TRANSFER_REVIEW','TRANSFER_ACCEPTED');
  end if;
  select jsonb_build_object('transfer_id',new.id,'label',c.title||' · 第'||h.set_no||'套')
   into strict body from public.cl_web_cars c join public.cl_web_claims h on h.car_id=c.id
   where c.id=new.car_id and h.id=new.claim_id;
  if new.state='INVITED' then
   insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at,deliver_at,expires_at) values
    (new.source_uid,'TRANSFER_INVITED',body,stamp,null,new.expires_at),
    (new.source_uid,'TRANSFER_EXPIRED',body,new.expires_at,new.expires_at,null);
  elsif new.state='REVIEW' then
   insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at) values
    (new.owner_uid,'TRANSFER_REVIEW',body,stamp),(new.source_uid,'TRANSFER_ACCEPTED',body,stamp);
  elsif new.state in ('APPROVED','REJECTED') then
   insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at) values
    (new.source_uid,'TRANSFER_'||new.state,body,stamp),(new.target_uid,'TRANSFER_'||new.state,body,stamp);
  elsif new.state='WITHDRAWN' and new.target_uid is not null then
   insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at) values
    (new.owner_uid,'TRANSFER_CANCELLED',body,stamp),(new.target_uid,'TRANSFER_WITHDRAWN',body,stamp);
  end if;
  return new;
 end $notice$;
 revoke all on function public.cl_web_e163_notice() from public,anon,authenticated;
 create trigger cl_e163_notice after insert or update of state on public.cl_web_transfers
  for each row execute function public.cl_web_e163_notice();

 -- Existing open tasks are counted. Only schedule future expirations, never replay past events.
 insert into public.cl_web_notifications(recipient_uid,kind,payload,created_at,deliver_at)
  select t.source_uid,'TRANSFER_EXPIRED',jsonb_build_object('transfer_id',t.id,
   'label',c.title||' · 第'||h.set_no||'套'),t.expires_at,t.expires_at
  from public.cl_web_transfers t join public.cl_web_cars c on c.id=t.car_id
  join public.cl_web_claims h on h.id=t.claim_id where t.state='INVITED' and t.expires_at>clock_timestamp();
 if has_function_privilege('anon','public.cl_web_c24(text,jsonb)','execute')
   or not has_function_privilege('authenticated','public.cl_web_c24(text,jsonb)','execute')
   or has_function_privilege('authenticated','public.cl_web_e163_notice()','execute')
   then raise exception '消息接口权限异常';end if;
end;
  raise exception using errcode='ZX163',message='rollback';
 exception when sqlstate 'ZX163' then null;
 end;
 if before_feed is distinct from pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure)
   or before_acl is distinct from (select proacl from pg_proc where oid='public.cl_web_c24(text,jsonb)'::regprocedure)
   or before_trigger is distinct from to_regprocedure('public.cl_web_e163_notice()')::oid
  then raise exception '预演回滚异常';end if;
end $preview$;
