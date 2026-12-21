-- B1 additive migration: separate from the legacy car/claim tables.
begin;
create table if not exists public.cl_web_cars (
 id uuid primary key default gen_random_uuid(),
 invite uuid not null unique default gen_random_uuid(),
 owner_uid text not null references public.cl_profiles(uid),
 request_id uuid not null,
 title text not null, artist text not null, description text not null,
 set_count int not null check(set_count between 0 and 100),
 total_cents int not null check(total_cents between 1 and 10000000),
 members jsonb not null, price_mode text not null check(price_mode in ('rate','manual')),
 seat_rule text not null check(seat_rule in ('queue','squeeze')),
 return_rule text not null check(return_rule in ('no_return','before_formed')),
 cutoff timestamptz not null,
 storage_days int not null check(storage_days between 1 and 365),
 storage_mode text not null check(storage_mode in ('separate','latest')),
 created_at timestamptz not null default now(),
 unique(owner_uid,request_id)
);
create table if not exists public.cl_web_faces (
 id uuid primary key default gen_random_uuid(),
 car_id uuid not null unique references public.cl_web_cars(id),
 content text not null check(length(content)<=450000)
);
create table if not exists public.cl_web_car_access (
 car_id uuid not null references public.cl_web_cars(id),
 user_uid text not null references public.cl_profiles(uid),
 primary key(car_id,user_uid)
);
create table if not exists public.cl_web_sets (
 car_id uuid not null references public.cl_web_cars(id),
 set_no int not null,
 state text not null default 'open' check(state in ('open','formed','locked','cancelled')),
 primary key(car_id,set_no)
);
do $$ declare t text; begin
 foreach t in array array['cl_web_cars','cl_web_faces','cl_web_car_access','cl_web_sets'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on table public.%I from public, anon, authenticated',t);
 end loop;
end $$;
create or replace function public.cl_web_b1(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 actor text:=auth.uid()::text; g public.cl_web_cars%rowtype; gid uuid;
 n int; cnt int; total int; dur int; cutoff_at timestamptz;
 m jsonb; mm jsonb; prices jsonb; mode text;
 req uuid; face text; result jsonb; rsum bigint; sum_price bigint;
begin
 if actor is null or actor='' or auth.role() is distinct from 'authenticated' or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception '请先登录'; end if;
 if not exists(select 1 from public.cl_beta_allowed where uid=actor) then raise exception '此账号尚未获得内测资格'; end if;
 if not exists(select 1 from public.cl_profiles where uid=actor) then raise exception '请先设置昵称'; end if;
 if p_action='create' then
   req:=(p->>'request_id')::uuid;
   if req is null then raise exception '缺少发布编号'; end if;
   select * into g from public.cl_web_cars where owner_uid=actor and request_id=req;
   if found then return jsonb_build_object('id',g.id); end if;
   if coalesce(char_length(btrim(p->>'title')),0) not between 1 and 60 or coalesce(char_length(btrim(p->>'artist')),0) not between 1 and 60 or length(coalesce(p->>'description',''))>2000 then raise exception '请检查车次名称、团体与说明'; end if;
   cnt:=(p->>'set_count')::int; total:=(p->>'total_cents')::int; dur:=(p->>'storage_days')::int;
   cutoff_at:=(p->>'cutoff')::timestamptz; mode:=p->>'price_mode'; mm:=p->'members'; face:=p->>'face';
   if cnt is null or cnt not between 1 and 100 or total is null or total not between 1 and 10000000 or dur is null or dur not between 1 and 365 or cutoff_at is null or cutoff_at<=now() then raise exception '套数、套价、截车时间或囤货天数无效'; end if;
   if mode is null or mode not in ('rate','manual') or coalesce(p->>'seat_rule','') not in ('queue','squeeze') or coalesce(p->>'return_rule','') not in ('no_return','before_formed') or coalesce(p->>'storage_mode','') not in ('separate','latest') then raise exception '车规无效'; end if;
   if jsonb_typeof(mm) is distinct from 'array' then raise exception '成员列表无效'; end if;
   n:=jsonb_array_length(mm);
   if n not between 1 and 30 then raise exception '成员数须在1至30之间'; end if;
   for m in select value from jsonb_array_elements(mm) loop
     if coalesce(char_length(btrim(m->>'name')),0) not between 1 and 32 then raise exception '成员名称无效'; end if;
     if mode='rate' and (coalesce(m->>'rate_units','') !~ '^[0-9]{1,6}$' or (m->>'rate_units')::int>300000) then raise exception '倍率无效'; end if;
     if mode='manual' and (coalesce(m->>'price_cents','') !~ '^[0-9]{1,8}$' or (m->>'price_cents')::int>total) then raise exception '成员价格无效'; end if;
   end loop;
   if (select count(distinct lower(btrim(value->>'name'))) from jsonb_array_elements(mm))<>n then raise exception '成员名称不可重复'; end if;
   if mode='rate' then
     select sum((value->>'rate_units')::int) into rsum from jsonb_array_elements(mm);
     if rsum<>n*10000 then raise exception '倍率之和必须等于成员人数'; end if;
     with raw as (
       select ord,btrim(value->>'name') as name,(value->>'rate_units')::int as units, total::bigint*(value->>'rate_units')::int as numerator
       from jsonb_array_elements(mm) with ordinality as q(value,ord)
     ), base as (select *,numerator/rsum as cents,numerator%rsum as rem from raw),
     ranked as (select *,row_number() over(order by rem desc,ord) as rk,sum(cents) over() as base_sum from base)
     select jsonb_agg(jsonb_build_object('name',name,'rate_units',units,'price_cents',cents+case when rk<=total-base_sum then 1 else 0 end) order by ord) into prices from ranked;
   else
     select sum((value->>'price_cents')::int),jsonb_agg(jsonb_build_object('name',btrim(value->>'name'),'price_cents',(value->>'price_cents')::int) order by ord)
     into sum_price,prices from jsonb_array_elements(mm) with ordinality as q(value,ord);
     if sum_price<>total then raise exception '成员价格合计必须等于套价'; end if;
   end if;
   if face is not null and (length(face)>450000 or face !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$') then raise exception '卡面图片无效或过大'; end if;
   insert into public.cl_web_cars(owner_uid,request_id,title,artist,description,set_count,total_cents,members,price_mode,seat_rule,return_rule,cutoff,storage_days,storage_mode)
   values(actor,req,btrim(p->>'title'),btrim(p->>'artist'),coalesce(p->>'description',''),cnt,total,prices,mode,p->>'seat_rule',p->>'return_rule',cutoff_at,dur,p->>'storage_mode')
   on conflict(owner_uid,request_id) do nothing returning id into gid;
   if gid is null then select id into gid from public.cl_web_cars where owner_uid=actor and request_id=req; return jsonb_build_object('id',gid); end if;
   insert into public.cl_web_car_access values(gid,actor);
   insert into public.cl_web_sets(car_id,set_no) select gid,s from generate_series(1,cnt) s;
   if face is not null then insert into public.cl_web_faces(car_id,content) values(gid,face); end if;
   return jsonb_build_object('id',gid);
 elsif p_action='join' then
   select * into g from public.cl_web_cars where invite=(p->>'invite')::uuid;
   if not found then raise exception '邀请链接无效'; end if;
   insert into public.cl_web_car_access values(g.id,actor) on conflict do nothing;
   return jsonb_build_object('id',g.id);
 elsif p_action='list' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'artist',c.artist,'set_count',c.set_count,'total_cents',c.total_cents,'cutoff',c.cutoff,'is_owner',c.owner_uid=actor,'owner_name',pr.nickname) order by c.created_at desc)
     from public.cl_web_cars c join public.cl_profiles pr on pr.uid=c.owner_uid where c.owner_uid=actor or exists(select 1 from public.cl_web_car_access a where a.car_id=c.id and a.user_uid=actor)),'[]'::jsonb);
 elsif p_action='detail' then
   select * into g from public.cl_web_cars c where c.id=(p->>'id')::uuid and (c.owner_uid=actor or exists(select 1 from public.cl_web_car_access a where a.car_id=c.id and a.user_uid=actor));
   if not found then raise exception '无权查看此车次，请通过邀请链接进入'; end if;
   return (to_jsonb(g)-'owner_uid'-'request_id'-'invite')||jsonb_build_object(
     'invite',case when g.owner_uid=actor then g.invite else null end,
     'is_owner',g.owner_uid=actor,'owner_name',(select nickname from public.cl_profiles where uid=g.owner_uid),
     'face_id',(select id from public.cl_web_faces where car_id=g.id),
     'face',(select content from public.cl_web_faces where car_id=g.id),
     'sets',(select jsonb_agg(jsonb_build_object('no',set_no,'state',case when state='open' and g.cutoff<=now() then 'cancelled' else state end) order by set_no) from public.cl_web_sets where car_id=g.id)
   );
 end if;
 raise exception '此阶段未开放该操作';
end $$;
revoke all on function public.cl_web_b1(text,jsonb) from public,anon,authenticated;
grant execute on function public.cl_web_b1(text,jsonb) to authenticated;
commit;
