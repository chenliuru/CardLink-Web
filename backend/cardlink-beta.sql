-- CardLink closed-beta schema. Run as the existing environment database administrator.
-- Data is never directly accessible to browser users: a single authenticated RPC
-- enforces identity, owner partition, invitation scope, and row-locked transitions.
begin;
create table if not exists public.cl_beta_allowed (uid text primary key, admitted_at timestamptz not null default now());
create table if not exists public.cl_profiles (
 uid text primary key, nickname text not null check (char_length(nickname) between 1 and 32),
 created_at timestamptz not null default now()
);
create table if not exists public.cl_groups (
 id uuid primary key default gen_random_uuid(), invitation uuid unique not null default gen_random_uuid(),
 owner_uid text not null references public.cl_profiles(uid),
 title text not null check(char_length(title) between 1 and 60),
 artist text not null default '',
 sets int not null check(sets between 1 and 30),
 members jsonb not null,
 squeeze boolean not null default true,
 min_cold int not null default 0,
 storage_days int not null default 30 check(storage_days between 1 and 180),
 stage text not null default 'open' check(stage in ('open','locked','purchased','cancelled')),
 created_at timestamptz not null default now(), locked_at timestamptz, purchased_at timestamptz
);
create table if not exists public.cl_access (
 group_id uuid not null references public.cl_groups(id), user_uid text not null references public.cl_profiles(uid), joined_at timestamptz not null default now(), primary key(group_id,user_uid)
);
create table if not exists public.cl_claims (
 id uuid primary key default gen_random_uuid(), group_id uuid not null references public.cl_groups(id),
 user_uid text not null references public.cl_profiles(uid),
 set_no int not null, main_index int not null, bring int[] not null default '{}',
 allow_squeeze boolean not null default false, amount numeric(10,2) not null check(amount>=0),
 state text not null default 'active' check(state in ('active','released','squeezed','transferred')),
 paid boolean not null default false, created_at timestamptz not null default now(), released_at timestamptz,
 extension_days int not null default 0,
 extension_status text not null default 'none' check(extension_status in ('none','pending','approved','rejected')),
 extension_requested_days int,
 extension_reason text,
 extension_requested_at timestamptz,
 extension_reviewed_at timestamptz
);
create table if not exists public.cl_slots (
 group_id uuid not null references public.cl_groups(id), set_no int not null, member_index int not null,
 claim_id uuid not null references public.cl_claims(id), primary key(group_id,set_no,member_index)
);
create table if not exists public.cl_arrivals (
 group_id uuid not null references public.cl_groups(id), set_no int not null, arrived_at date not null, storage_until date not null, primary key(group_id,set_no)
);
create table if not exists public.cl_procurement (
 id uuid primary key default gen_random_uuid(), group_id uuid not null references public.cl_groups(id),
 set_nos int[] not null, channel text not null, ordered_at date not null, reference text not null default '',
 image text not null check(length(image)<=550000), created_at timestamptz not null default now()
);
create table if not exists public.cl_codes (
 owner_uid text not null references public.cl_profiles(uid), method text not null check(method in ('wechat','alipay')), image text not null check(length(image)<=550000), primary key(owner_uid,method)
);
create table if not exists public.cl_bills (
 id uuid primary key default gen_random_uuid(), owner_uid text not null references public.cl_profiles(uid),
 user_uid text not null references public.cl_profiles(uid), qty int not null check(qty>0),
 fee numeric(10,2) not null check(fee>=0), recipient jsonb not null,
 status text not null default 'unpaid' check(status in ('unpaid','paid','sent','received')),
 carrier text, tracking text, shipped_at date, created_at timestamptz not null default now()
);
create table if not exists public.cl_bill_items (
 claim_id uuid primary key references public.cl_claims(id), bill_id uuid not null references public.cl_bills(id)
);
create table if not exists public.cl_receipts (
 id uuid primary key default gen_random_uuid(), owner_uid text not null references public.cl_profiles(uid), user_uid text not null references public.cl_profiles(uid),
 kind text not null check(kind in ('card','post')), item_ids uuid[] not null, method text not null check(method in ('wechat','alipay')),
 expected numeric(10,2) not null check(expected>=0), actual numeric(10,2) not null check(actual>=0),
 proof text check(length(proof)<=550000), sample boolean not null default false,
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 reason text, created_at timestamptz not null default now(), reviewed_at timestamptz
);
create table if not exists public.cl_events (
 id bigint generated always as identity primary key, user_uid text not null references public.cl_profiles(uid), title text not null, message text not null, created_at timestamptz not null default now()
);
create index if not exists cl_claim_user_idx on public.cl_claims(user_uid,group_id);
create index if not exists cl_claim_group_idx on public.cl_claims(group_id,set_no);
create index if not exists cl_bills_user_idx on public.cl_bills(user_uid,owner_uid);
create unique index if not exists cl_bills_tracking_unique on public.cl_bills(owner_uid,carrier,tracking) where tracking is not null;
create index if not exists cl_receipts_user_idx on public.cl_receipts(user_uid,owner_uid);
-- Additive migration for databases created before V0.6.2. Existing claims keep
-- their current state and receive a zero-day, non-pending extension state.
alter table public.cl_claims add column if not exists extension_days int not null default 0;
alter table public.cl_claims add column if not exists extension_status text not null default 'none';
alter table public.cl_claims add column if not exists extension_requested_days int;
alter table public.cl_claims add column if not exists extension_reason text;
alter table public.cl_claims add column if not exists extension_requested_at timestamptz;
alter table public.cl_claims add column if not exists extension_reviewed_at timestamptz;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.cl_claims'::regclass and conname='cl_claims_extension_status_check') then
   alter table public.cl_claims add constraint cl_claims_extension_status_check check(extension_status in ('none','pending','approved','rejected'));
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.cl_claims'::regclass and conname='cl_claims_extension_days_check') then
   alter table public.cl_claims add constraint cl_claims_extension_days_check check(extension_days>=0);
 end if;
end $$;
create index if not exists cl_claim_extension_idx on public.cl_claims(extension_status,group_id);
do $$ declare tab text; begin
 foreach tab in array array['cl_beta_allowed','cl_profiles','cl_groups','cl_access','cl_claims','cl_slots','cl_arrivals','cl_procurement','cl_codes','cl_bills','cl_bill_items','cl_receipts','cl_events'] loop
 execute format('alter table public.%I enable row level security',tab);
 execute format('revoke all on table public.%I from public, anon, authenticated',tab);
 end loop;
end $$;
-- No blanket table grants. Anonymous and authenticated roles may only call
-- explicitly permitted RPCs; all queries inside the RPC are actor-scoped.
create or replace function public.cl_beta(p_action text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public
as $$
declare
 actor text:=auth.uid()::text; g public.cl_groups%rowtype; c public.cl_claims%rowtype;
 b public.cl_bills%rowtype; r public.cl_receipts%rowtype;
 owner_id text; gid uuid; cid uuid; bid uuid; rid uuid; ids uuid[]; idxs int[]; bring_ids int[]; covered int[];
 sn int; main_i int; i int; m jsonb; members jsonb; nick text; stage_role text; total numeric; actual_amount numeric;
 qty int; method text; image text; result jsonb; row_qty int; title text; ship_date date; n int;
 extension_days int; extension_reason text;
begin
 if actor is null or actor='' or auth.role() is distinct from 'authenticated' or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception '请先登录'; end if;
 if not exists(select 1 from public.cl_beta_allowed a where a.uid=actor) then raise exception '此账号尚未获得内测资格'; end if;
 if p_action='profile' then
   nick:=trim(coalesce(p->>'nickname',''));
   if length(nick) not between 1 and 32 then raise exception '昵称需为1至32字'; end if;
   insert into public.cl_profiles(uid,nickname) values(actor,nick) on conflict(uid) do update set nickname=excluded.nickname;
   return jsonb_build_object('uid',actor,'nickname',nick);
 end if;
 select nickname into nick from public.cl_profiles where uid=actor;
 if p_action='me' then return jsonb_build_object('uid',actor,'nickname',nick); end if;
 if nick is null then raise exception '请先设置昵称'; end if;
 if p_action='create' then
   title:=trim(coalesce(p->>'title',''));members:=p->'members';n:=coalesce((p->>'sets')::int,1);
   perform 1 from public.cl_profiles where uid=actor for update;
   if (select count(*) from public.cl_groups where owner_uid=actor)>=30 then raise exception '内测每个车主最多创建30个车次'; end if;
   if length(title) not between 1 and 60 or n not between 1 and 30 or jsonb_typeof(members) is distinct from 'array' or jsonb_array_length(members) not between 2 and 15 then raise exception '车次或成员设置不正确'; end if;
   if jsonb_array_length(members) <> (select count(distinct value->>'name') from jsonb_array_elements(members)) then raise exception '成员名称不可重复'; end if;
   for m in select value from jsonb_array_elements(members) loop
     if length(trim(coalesce(m->>'name',''))) not between 1 and 24 or coalesce(m->>'type','') not in ('热位','温位','冷位') or (m->>'price') is null or (m->>'price')::numeric not between 0 and 99999 or round((m->>'price')::numeric,2)<>(m->>'price')::numeric then raise exception '成员名称、热度或价格无效'; end if;
   end loop;
   if coalesce((p->>'min_cold')::int,0) not between 0 and (select count(*) from jsonb_array_elements(members) where value->>'type'='冷位' and not coalesce((value->>'protect')::boolean,false)) then raise exception '必带冷位数无效'; end if;
   insert into public.cl_groups(owner_uid,title,artist,sets,members,squeeze,min_cold,storage_days)
   values(actor,title,left(coalesce(p->>'artist',''),80),n,members,coalesce((p->>'squeeze')::boolean,true),coalesce((p->>'min_cold')::int,0),coalesce((p->>'storage_days')::int,30))
   returning id into gid;
   insert into public.cl_access(group_id,user_uid) values(gid,actor);
   return jsonb_build_object('id',gid);
 elsif p_action='join' then
   select * into g from public.cl_groups where invitation=(p->>'invitation')::uuid and stage<>'cancelled';
   if not found then raise exception '邀请链接无效或车次已取消'; end if;
   insert into public.cl_access(group_id,user_uid) values(g.id,actor) on conflict do nothing;
   return jsonb_build_object('id',g.id);
 elsif p_action='list' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'artist',x.artist,'sets',x.sets,'members',jsonb_array_length(x.members),'stage',x.stage,'owner_uid',x.owner_uid,'owner_name',pr.nickname,'is_owner',x.owner_uid=actor,'claimed',(select count(*) from public.cl_slots where group_id=x.id),'my_claims',(select count(*) from public.cl_claims where group_id=x.id and user_uid=actor and state='active')) order by x.created_at desc)
   from public.cl_groups x join public.cl_profiles pr on pr.uid=x.owner_uid where x.owner_uid=actor or exists(select 1 from public.cl_access a where a.group_id=x.id and a.user_uid=actor)),'[]'::jsonb);
 elsif p_action='orders' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'group_id',x.group_id,'owner_uid',gg.owner_uid,'owner_name',pr.nickname,'title',gg.title,'set_no',x.set_no,'main_index',x.main_index,'bring',x.bring,'members',gg.members,'amount',x.amount,'paid',x.paid,'stage',gg.stage,'due',case when ar.storage_until is null then null else (ar.storage_until+(coalesce(x.extension_days,0)*interval '1 day'))::date end,'base_due',ar.storage_until,'extension_days',x.extension_days,'extension_status',x.extension_status,'extension_requested_days',x.extension_requested_days,'extension_reason',x.extension_reason,'bill_id',bi.bill_id,'created_at',x.created_at,'payment_state',coalesce((select rr.status from public.cl_receipts rr where rr.kind='card' and x.id=any(rr.item_ids) order by rr.created_at desc limit 1),'unpaid')) order by x.created_at desc)
   from public.cl_claims x join public.cl_groups gg on gg.id=x.group_id join public.cl_profiles pr on pr.uid=gg.owner_uid left join public.cl_arrivals ar on ar.group_id=x.group_id and ar.set_no=x.set_no left join public.cl_bill_items bi on bi.claim_id=x.id where x.user_uid=actor and x.state='active' and x.user_uid<>gg.owner_uid),'[]'::jsonb);
 elsif p_action='bills' then
   return coalesce((select jsonb_agg(to_jsonb(bb)||jsonb_build_object('owner_name',op.nickname,'member_name',mp.nickname,'is_owner',bb.owner_uid=actor,'payment_state',coalesce((select rr.status from public.cl_receipts rr where rr.kind='post' and bb.id=any(rr.item_ids) order by rr.created_at desc limit 1),'unpaid')) order by bb.created_at desc) from public.cl_bills bb join public.cl_profiles op on op.uid=bb.owner_uid join public.cl_profiles mp on mp.uid=bb.user_uid where bb.user_uid=actor or bb.owner_uid=actor),'[]'::jsonb);
 elsif p_action='receipts' then
   return coalesce((select jsonb_agg((to_jsonb(rr)-'proof')||jsonb_build_object('owner_name',op.nickname,'member_name',mp.nickname,'is_owner',rr.owner_uid=actor) order by rr.created_at desc) from public.cl_receipts rr join public.cl_profiles op on op.uid=rr.owner_uid join public.cl_profiles mp on mp.uid=rr.user_uid where rr.user_uid=actor or rr.owner_uid=actor),'[]'::jsonb);
 elsif p_action='receipt' then
   select * into r from public.cl_receipts where id=(p->>'id')::uuid and (user_uid=actor or owner_uid=actor);
   if not found then raise exception '无权查看凭证'; end if;return to_jsonb(r)||jsonb_build_object('is_owner',r.owner_uid=actor);
 elsif p_action='codes' then
   owner_id:=p->>'owner_uid';
   if owner_id<>actor and not exists(select 1 from public.cl_access a join public.cl_groups gg on gg.id=a.group_id where a.user_uid=actor and gg.owner_uid=owner_id) then raise exception '无权读取收款码'; end if;
   return coalesce((select jsonb_object_agg(cc.method,cc.image) from public.cl_codes cc where cc.owner_uid=owner_id),'{}'::jsonb);
 elsif p_action='set_code' then
   method:=p->>'method';image:=p->>'image';
   if method is null or method not in ('wechat','alipay') or image is null or image !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' or length(image)>550000 then raise exception '测试图片无效'; end if;
   insert into public.cl_codes(owner_uid,method,image) values(actor,method,image) on conflict on constraint cl_codes_pkey do update set image=excluded.image;
   return jsonb_build_object('ok',true);
 elsif p_action='events' then
   return coalesce((select jsonb_agg(to_jsonb(ee) order by ee.created_at desc) from (select title,message,created_at from public.cl_events where user_uid=actor order by created_at desc limit 100) ee),'[]'::jsonb);
 elsif p_action='create_bill' then
   select array_agg(value::uuid) into ids from jsonb_array_elements_text(p->'ids');
   if coalesce(cardinality(ids),0)=0 or cardinality(ids)>100 or cardinality(ids)<>(select count(distinct u.item) from unnest(ids) as u(item)) then raise exception '请选择有效的订单'; end if;
   -- Lock claim rows in deterministic order and recalculate all facts server-side.
   perform 1 from public.cl_claims x where x.id=any(ids) order by x.id for update;
   select min(gg.owner_uid),count(*),sum(1+cardinality(x.bring)) into owner_id,row_qty,qty
       from public.cl_claims x join public.cl_groups gg on gg.id=x.group_id join public.cl_arrivals ar on ar.group_id=x.group_id and ar.set_no=x.set_no
       where x.id=any(ids) and x.user_uid=actor and x.user_uid<>gg.owner_uid and x.state='active' and x.paid and not exists(select 1 from public.cl_bill_items bi where bi.claim_id=x.id);
   if row_qty<>cardinality(ids) or (select count(distinct gg.owner_uid) from public.cl_claims x join public.cl_groups gg on gg.id=x.group_id where x.id=any(ids))<>1 then raise exception '只能合并同一车主、本人已付款且已到货的订单'; end if;
   if coalesce(length(trim(p->'recipient'->>'name')),0) not between 1 and 40 or coalesce(length(trim(p->'recipient'->>'phone')),0) not between 1 and 32 or coalesce(length(trim(p->'recipient'->>'address')),0) not between 1 and 200 then raise exception '请填写完整收货信息（内测请使用模拟信息）'; end if;
   insert into public.cl_bills(owner_uid,user_uid,qty,fee,recipient) values(owner_id,actor,qty,12+greatest(0,qty-3)*2,jsonb_build_object('name',p->'recipient'->>'name','phone',p->'recipient'->>'phone','address',p->'recipient'->>'address')) returning id into bid;
   insert into public.cl_bill_items(claim_id,bill_id) select unnest(ids),bid;
   return jsonb_build_object('id',bid);
 elsif p_action='submit_payment' then
   select array_agg(value::uuid) into ids from jsonb_array_elements_text(p->'ids');
   if coalesce(cardinality(ids),0)=0 or cardinality(ids)>100 or cardinality(ids)<>(select count(distinct u.item) from unnest(ids) as u(item)) then raise exception '选择有效款项'; end if;
   method:=p->>'method';actual_amount:=(p->>'actual')::numeric;image:=p->>'proof';
   if method is null or method not in ('wechat','alipay') or actual_amount is null or actual_amount not between 0 and 9999999 or round(actual_amount,2)<>actual_amount then raise exception '付款金额或方式错误'; end if;
   if not coalesce((p->>'sample')::boolean,false) and (image is null or image !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' or length(image)>550000) then raise exception '请提供脱敏测试付款截图'; end if;
   if image is not null and (image !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' or length(image)>550000) then raise exception '图片格式或大小错误'; end if;
   if p->>'kind'='card' then
     perform 1 from public.cl_claims x where x.id=any(ids) order by x.id for update;
     select min(gg.owner_uid),count(*),sum(x.amount) into owner_id,row_qty,total from public.cl_claims x join public.cl_groups gg on gg.id=x.group_id where x.id=any(ids) and x.user_uid=actor and x.user_uid<>gg.owner_uid and x.state='active' and not x.paid;
     if row_qty<>cardinality(ids) or (select count(distinct gg.owner_uid) from public.cl_claims x join public.cl_groups gg on gg.id=x.group_id where x.id=any(ids))<>1 then raise exception '只能支付同一车主的本人未支付认领'; end if;
   elsif p->>'kind'='post' then
     perform 1 from public.cl_bills bb where bb.id=any(ids) order by bb.id for update;
     select min(bb.owner_uid),count(*),sum(bb.fee) into owner_id,row_qty,total from public.cl_bills bb where bb.id=any(ids) and bb.user_uid=actor and bb.status='unpaid';
     if row_qty<>cardinality(ids) or (select count(distinct bb.owner_uid) from public.cl_bills bb where bb.id=any(ids))<>1 then raise exception '只能支付同一车主的本人未支付包裹'; end if;
   else raise exception '未知款项'; end if;
   if exists(select 1 from public.cl_receipts rr where rr.kind=p->>'kind' and rr.status='pending' and rr.item_ids&&ids) then raise exception '含待审核款项，请勿重复提交'; end if;
   insert into public.cl_receipts(owner_uid,user_uid,kind,item_ids,method,expected,actual,proof,sample) values(owner_id,actor,p->>'kind',ids,method,total,actual_amount,image,true) returning id into rid;
   insert into public.cl_events(user_uid,title,message) values(owner_id,'待审核付款凭证',nick||' 提交了测试付款凭证，请核对');
   return jsonb_build_object('id',rid);
 elsif p_action='review' then
   select * into r from public.cl_receipts where id=(p->>'id')::uuid and owner_uid=actor for update;
   if not found or r.status<>'pending' then raise exception '仅对应车主可审核待处理凭证'; end if;
   if (p->>'approve')::boolean then
     if r.expected<>r.actual then raise exception '金额不匹配，需驳回'; end if;
     if r.kind='card' then update public.cl_claims set paid=true where id=any(r.item_ids) and state='active' and not paid; else update public.cl_bills set status='paid' where id=any(r.item_ids) and status='unpaid' and owner_uid=actor; end if;
     get diagnostics row_qty=row_count;
     if row_qty<>cardinality(r.item_ids) then raise exception '订单状态已变化，请刷新'; end if;
     update public.cl_receipts set status='approved',reviewed_at=now() where id=r.id;
   else
     if length(trim(coalesce(p->>'reason',''))) not between 1 and 200 then raise exception '请填写驳回原因'; end if;
     update public.cl_receipts set status='rejected',reason=p->>'reason',reviewed_at=now() where id=r.id;
   end if;
   insert into public.cl_events(user_uid,title,message) values(r.user_uid,'付款审核结果',case when (p->>'approve')::boolean then '模拟审核通过' else '凭证被驳回：'||(p->>'reason') end);
   return jsonb_build_object('ok',true);
 elsif p_action='dispatch' then
   select * into b from public.cl_bills where id=(p->>'id')::uuid and owner_uid=actor for update;
   if not found or b.status<>'paid' then raise exception '仅对应车主可登记已补邮包裹'; end if;
   title:=trim(coalesce(p->>'carrier',''));nick:=upper(regexp_replace(trim(coalesce(p->>'tracking','')),'\s','','g'));
   ship_date:=(p->>'shipped_at')::date;
   if length(title) not between 1 and 40 or length(nick) not between 4 and 80 or ship_date is null or ship_date>current_date or ship_date<b.created_at::date then raise exception '快递信息或发货日期无效'; end if;
   if exists(select 1 from public.cl_bills bb where bb.owner_uid=actor and bb.id<>b.id and bb.carrier=title and bb.tracking=nick) then raise exception '该运单已登记'; end if;
   update public.cl_bills set carrier=title,tracking=nick,shipped_at=ship_date,status='sent' where id=b.id;
   insert into public.cl_events(user_uid,title,message) values(b.user_uid,'包裹已发货',title||' · '||nick);
   return jsonb_build_object('ok',true);
 elsif p_action='receive' then
   update public.cl_bills set status='received' where id=(p->>'id')::uuid and user_uid=actor and status='sent';
   if not found then raise exception '仅本人可确认待签收包裹'; end if;
   return jsonb_build_object('ok',true);
 end if;
 -- All group actions below use membership and, for writes, a group-level row lock.
 gid:=(p->>'id')::uuid;
 select * into g from public.cl_groups where id=gid for update;
 if not found or (g.owner_uid<>actor and not exists(select 1 from public.cl_access a where a.group_id=gid and a.user_uid=actor)) then raise exception '无权访问该车次'; end if;
 if p_action='detail' then
   result:=to_jsonb(g)-'invitation';
   if g.owner_uid=actor then result:=result||jsonb_build_object('invitation',g.invitation); end if;
   return result||jsonb_build_object('owner_name',(select pr.nickname from public.cl_profiles pr where pr.uid=g.owner_uid),'is_owner',g.owner_uid=actor,
   'claims',coalesce((select jsonb_agg(jsonb_build_object('id',xx.id,'set_no',xx.set_no,'main_index',xx.main_index,'bring',xx.bring,'nickname',case when xx.user_uid=g.owner_uid then '车主自留/扫尾' else pr.nickname end,'is_mine',xx.user_uid=actor,'is_owner',xx.user_uid=g.owner_uid,'allow_squeeze',xx.allow_squeeze,'amount',xx.amount,'paid',case when actor in (xx.user_uid,g.owner_uid) then xx.paid else null end,'has_bill',exists(select 1 from public.cl_bill_items bb where bb.claim_id=xx.id),'extension_days',xx.extension_days,'extension_status',xx.extension_status,'extension_requested_days',xx.extension_requested_days,'extension_reason',xx.extension_reason) order by xx.set_no,xx.main_index) from public.cl_claims xx join public.cl_profiles pr on pr.uid=xx.user_uid where xx.group_id=g.id and xx.state='active'),'[]'::jsonb),
   'arrivals',coalesce((select jsonb_agg(to_jsonb(ar)) from public.cl_arrivals ar where ar.group_id=g.id),'[]'::jsonb),
   'procurement',coalesce((select jsonb_agg(to_jsonb(pp)-'image') from public.cl_procurement pp where pp.group_id=g.id and (g.owner_uid=actor or exists(select 1 from public.cl_claims xx where xx.group_id=g.id and xx.user_uid=actor and xx.state='active' and xx.set_no=any(pp.set_nos)))),'[]'::jsonb));
 elsif p_action='claim' then
   if g.stage<>'open' then raise exception '已锁车，不能认领'; end if;
   sn:=(p->>'set_no')::int;main_i:=(p->>'main_index')::int;
   select coalesce(array_agg(value::int),'{}'::int[]) into bring_ids from jsonb_array_elements_text(coalesce(p->'bring','[]'::jsonb));
   if sn is null or sn not between 1 and g.sets or main_i is null or main_i not between 0 and jsonb_array_length(g.members)-1 or main_i=any(bring_ids) or cardinality(bring_ids)<>(select count(distinct u.idx) from unnest(bring_ids) as u(idx)) then raise exception '认领位置无效'; end if;
   m:=g.members->main_i;
   if g.owner_uid<>actor and coalesce((m->>'protect')::boolean,false) then raise exception '车主自留位'; end if;
   if g.owner_uid<>actor and m->>'type'='热位' and cardinality(bring_ids)<g.min_cold then raise exception '未满足最低冷位数'; end if;
   foreach i in array bring_ids loop
     if i<0 or i>=jsonb_array_length(g.members) or g.members->i->>'type'<>'冷位' or coalesce((g.members->i->>'protect')::boolean,false) then raise exception '带位仅限可认领冷位'; end if;
   end loop;
   select xx.* into c from public.cl_slots ss join public.cl_claims xx on xx.id=ss.claim_id where ss.group_id=g.id and ss.set_no=sn and ss.member_index=main_i for update of xx;
   if found then
     if c.main_index<>main_i or c.user_uid=actor or not g.squeeze or m->>'type'<>'热位' or coalesce((m->>'protect')::boolean,false) or (c.user_uid=g.owner_uid and not c.allow_squeeze) or c.paid or exists(select 1 from public.cl_receipts rr where rr.kind='card' and rr.status='pending' and c.id=any(rr.item_ids)) or cardinality(bring_ids)<=cardinality(c.bring) then raise exception '此位不可挤，或带位数未严格超过原认领'; end if;
   end if;
   if exists(select 1 from public.cl_slots ss where ss.group_id=g.id and ss.set_no=sn and ss.member_index=any(bring_ids) and (c.id is null or ss.claim_id<>c.id)) then raise exception '冷位已被其他车员认领，请刷新'; end if;
   if c.id is not null then
     delete from public.cl_slots where claim_id=c.id;
     update public.cl_claims set state='squeezed',released_at=now() where id=c.id;
     insert into public.cl_events(user_uid,title,message) values(c.user_uid,'车位被挤',g.title||' · 第'||sn||'套');
   end if;
   idxs:=array[main_i]||bring_ids;
   select sum((g.members->u.idx->>'price')::numeric) into total from unnest(idxs) u(idx);
   insert into public.cl_claims(group_id,user_uid,set_no,main_index,bring,amount,allow_squeeze) values(g.id,actor,sn,main_i,bring_ids,total,g.owner_uid=actor and g.squeeze and m->>'type'='热位' and not coalesce((m->>'protect')::boolean,false) and coalesce((p->>'allow_squeeze')::boolean,false)) returning id into cid;
   insert into public.cl_slots(group_id,set_no,member_index,claim_id) select g.id,sn,unnest(idxs),cid;
   return jsonb_build_object('id',cid);
 elsif p_action='release' then
   select * into c from public.cl_claims where id=(p->>'claim_id')::uuid and group_id=g.id for update;
   if not found or (actor not in(c.user_uid,g.owner_uid)) or c.state<>'active' or g.stage<>'open' or c.paid or exists(select 1 from public.cl_receipts rr where rr.kind='card' and rr.status='pending' and c.id=any(rr.item_ids)) then raise exception '仅未锁车、未付款、未提交审核的认领可退位'; end if;
   delete from public.cl_slots where claim_id=c.id;
   update public.cl_claims set state='released',released_at=now() where id=c.id;
   insert into public.cl_events(user_uid,title,message) values(c.user_uid,'认领已退位',g.title||' · 第'||c.set_no||'套');
   return jsonb_build_object('ok',true);
 elsif p_action='source' then
   select to_jsonb(pp) into result from public.cl_procurement pp where pp.id=(p->>'proof_id')::uuid and pp.group_id=g.id and (g.owner_uid=actor or exists(select 1 from public.cl_claims xx where xx.group_id=g.id and xx.user_uid=actor and xx.state='active' and xx.set_no=any(pp.set_nos)));
   if result is null then raise exception '无对应来源记录'; end if;return result;
 elsif p_action='request_extension' then
   if actor=g.owner_uid then raise exception '车主无需申请延期'; end if;
   select * into c from public.cl_claims where id=(p->>'claim_id')::uuid and group_id=g.id and user_uid=actor and state='active' for update;
   if not found then raise exception '只能为自己的有效认领申请延期'; end if;
   if c.paid=false and exists(select 1 from public.cl_receipts rr where rr.kind='card' and rr.status='pending' and c.id=any(rr.item_ids)) then raise exception '卡款凭证审核中，请稍后再申请'; end if;
   if exists(select 1 from public.cl_bill_items bb where bb.claim_id=c.id) then raise exception '订单已进入包裹，不能申请延期'; end if;
   if not exists(select 1 from public.cl_arrivals ar where ar.group_id=g.id and ar.set_no=c.set_no) then raise exception '本套尚未到货，不能申请延期'; end if;
   extension_days:=(p->>'days')::int; extension_reason:=trim(coalesce(p->>'reason',''));
   if extension_days is null or extension_days not between 1 and 30 or length(extension_reason) not between 1 and 200 then raise exception '延期天数需为1至30天，并填写原因'; end if;
   if c.extension_status='pending' then raise exception '已有延期申请正在审核'; end if;
   update public.cl_claims set extension_status='pending',extension_requested_days=extension_days,extension_reason=extension_reason,extension_requested_at=now(),extension_reviewed_at=null where id=c.id;
   insert into public.cl_events(user_uid,title,message) values(g.owner_uid,'收到延期申请',nick||' 申请将'||g.title||'第'||c.set_no||'套囤货期延长'||extension_days||'天：'||extension_reason);
   return jsonb_build_object('ok',true,'status','pending');
 end if;
 if g.owner_uid<>actor then raise exception '仅车主可操作'; end if;
 if p_action='review_extension' then
   select * into c from public.cl_claims where id=(p->>'claim_id')::uuid and group_id=g.id for update;
   if not found or c.extension_status<>'pending' then raise exception '没有待处理的延期申请'; end if;
   if exists(select 1 from public.cl_bill_items bb where bb.claim_id=c.id) then raise exception '订单已进入包裹，不能处理延期'; end if;
   if coalesce((p->>'approve')::boolean,false) then
     update public.cl_claims set extension_days=extension_days+coalesce(extension_requested_days,0),extension_status='approved',extension_reviewed_at=now() where id=c.id;
     insert into public.cl_events(user_uid,title,message) values(c.user_uid,'延期申请已批准',g.title||'第'||c.set_no||'套新的囤货截止日已顺延'||coalesce(c.extension_requested_days,0)||'天');
   else
     extension_reason:=trim(coalesce(p->>'reason',''));
     if length(extension_reason) not between 1 and 200 then raise exception '请填写驳回原因'; end if;
     update public.cl_claims set extension_status='rejected',extension_reason=extension_reason,extension_reviewed_at=now() where id=c.id;
     insert into public.cl_events(user_uid,title,message) values(c.user_uid,'延期申请未批准',g.title||'第'||c.set_no||'套：'||extension_reason);
   end if;
   return jsonb_build_object('ok',true);
 end if;
 if p_action='squeeze_policy' then
   if g.stage<>'open' then raise exception '已锁车'; end if;
   update public.cl_claims x set allow_squeeze=coalesce((p->>'allow_squeeze')::boolean,false)
    where x.id=(p->>'claim_id')::uuid and x.group_id=g.id and x.user_uid=actor and x.state='active' and g.squeeze and g.members->x.main_index->>'type'='热位' and not coalesce((g.members->x.main_index->>'protect')::boolean,false);
   if not found then raise exception '仅可修改可挤热位的车主认领'; end if;
 elsif p_action='fill' then
   if g.stage<>'open' then raise exception '已锁车'; end if;
   for sn in 1..g.sets loop
     for i in 0..jsonb_array_length(g.members)-1 loop
       if not exists(select 1 from public.cl_slots ss where ss.group_id=g.id and ss.set_no=sn and ss.member_index=i) then
         insert into public.cl_claims(group_id,user_uid,set_no,main_index,amount,allow_squeeze) values(g.id,actor,sn,i,(g.members->i->>'price')::numeric,g.squeeze and g.members->i->>'type'='热位' and not coalesce((g.members->i->>'protect')::boolean,false) and coalesce((p->>'allow_squeeze')::boolean,false)) returning id into cid;
         insert into public.cl_slots(group_id,set_no,member_index,claim_id) values(g.id,sn,i,cid);
       end if;
     end loop;
   end loop;
 elsif p_action='lock' then
   if g.stage<>'open' or (select count(*) from public.cl_slots where group_id=g.id)<>g.sets*jsonb_array_length(g.members) then raise exception '需要全部占满后才能锁车'; end if;
   update public.cl_groups set stage='locked',locked_at=now() where id=g.id;
 elsif p_action='purchase' then
   if g.stage not in ('locked','purchased') then raise exception '请先锁车'; end if;
   select array_agg(value::int) into covered from jsonb_array_elements_text(p->'sets');
   image:=p->>'image';title:=trim(coalesce(p->>'channel',''));ship_date:=(p->>'ordered_at')::date;
   if coalesce(cardinality(covered),0)=0 or exists(select 1 from unnest(covered) x where x<1 or x>g.sets) or length(title) not between 1 and 80 or ship_date is null or ship_date>current_date or image is null or image !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' or length(image)>550000 then raise exception '采购凭证、套次或日期无效'; end if;
   insert into public.cl_procurement(group_id,set_nos,channel,ordered_at,reference,image) values(g.id,covered,title,ship_date,left(coalesce(p->>'reference',''),80),image);
   update public.cl_groups set stage='purchased',purchased_at=coalesce(purchased_at,now()) where id=g.id;
   insert into public.cl_events(user_uid,title,message) select distinct xx.user_uid,'采购凭证已登记',g.title from public.cl_claims xx where xx.group_id=g.id and xx.set_no=any(covered) and xx.state='active' and xx.user_uid<>actor;
 elsif p_action='arrive' then
   sn:=(p->>'set_no')::int;ship_date:=(p->>'date')::date;
   if g.stage<>'purchased' or sn is null or sn not between 1 and g.sets or ship_date is null or ship_date>current_date then raise exception '请先登记采购及有效到货日期'; end if;
   if not exists(select 1 from public.cl_procurement pp where pp.group_id=g.id and sn=any(pp.set_nos)) then raise exception '本套尚无采购记录'; end if;
   insert into public.cl_arrivals(group_id,set_no,arrived_at,storage_until) values(g.id,sn,ship_date,ship_date+g.storage_days);
   insert into public.cl_events(user_uid,title,message) select distinct xx.user_uid,'小卡已到货',g.title||' · 囤货截止 '||(ship_date+g.storage_days)::text from public.cl_claims xx where xx.group_id=g.id and xx.set_no=sn and xx.state='active' and xx.user_uid<>actor;
 else raise exception '未知操作'; end if;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.cl_beta(text,jsonb) from public, anon, authenticated;
grant execute on function public.cl_beta(text,jsonb) to authenticated;
commit;
notify pgrst,'reload schema';
