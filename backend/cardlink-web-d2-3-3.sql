-- D2.3.3. Filter the home feed before applying the existing limit.
-- All other notification clients retain the original history query.
begin;
do $feed$
declare
 def text:=pg_get_functiondef('public.cl_web_c24(text,jsonb)'::regprocedure);
 old_query text:='where n.recipient_uid=actor order by n.created_at desc,n.id desc limit';
 new_query text:=$filter$where n.recipient_uid=actor and (n.read_at is null or not coalesce((p->>'unreadOnly')::boolean,false)) order by n.created_at desc,n.id desc limit$filter$;
begin
 if position(new_query in def)>0 then return;end if;
 if cardinality(string_to_array(def,old_query))<>2 or position('D232_BATCH' in def)=0 then
  raise exception '消息接口版本不匹配，未执行升级';
 end if;
 execute replace(def,old_query,new_query);
end $feed$;
commit;
