-- D2.3.4. Register an idempotent, account-scoped action without changing any stored notification.
begin;
do $feed$
declare
 def text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 commands text:=$s$'batch.review','notifications.read') then$s$;
 extended text:=$s$'batch.review','notifications.read','notifications.readAll') then$s$;
 anchor text:=$s$elsif p_action='notifications.read' then$s$;
 bulk text:=$s$elsif p_action='notifications.readAll' then
    update public.cl_web_notifications n set read_at=statement_timestamp()
     where n.recipient_uid=actor and n.read_at is null;
    get diagnostics line_count=row_count;
    result:=jsonb_build_object('ok',true,'marked',line_count);
  $s$;
begin
 if position(extended in def)>0 and position(bulk in def)>0 then return;end if;
 if position('unreadOnly' in def)=0 or position('line_count int' in def)=0 or
    cardinality(string_to_array(def,commands))<>2 or cardinality(string_to_array(def,anchor))<>2
  then raise exception '消息接口版本不匹配，未执行升级';end if;
 execute replace(replace(def,commands,extended),anchor,bulk||anchor);
end $feed$;
commit;
