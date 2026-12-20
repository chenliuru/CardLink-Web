-- CardLink authentication guard. No browser role may call this RPC.
begin;
create table if not exists public.cl_auth_gate (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false
);
insert into public.cl_auth_gate(singleton) values(true) on conflict do nothing;
create table if not exists public.cl_auth_challenges (
  id uuid primary key,
  phone_hash text not null check(phone_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  ready boolean not null default false,
  attempts integer not null default 0 check(attempts between 0 and 5),
  consumed boolean not null default false
);
create index if not exists cl_auth_phone_time on public.cl_auth_challenges(phone_hash,created_at);
create index if not exists cl_auth_time on public.cl_auth_challenges(created_at);
alter table public.cl_auth_gate enable row level security;
alter table public.cl_auth_challenges enable row level security;
revoke all on public.cl_auth_gate,public.cl_auth_challenges from public,anon,authenticated;
create or replace function public.cl_auth_guard(p_action text,p_id uuid,p_hash text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare enabled_now boolean; ts timestamptz:=clock_timestamp(); ch public.cl_auth_challenges%rowtype;
begin
 if auth.role() is distinct from 'service_role' then return false; end if;
 if p_id is null or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return false; end if;
 -- One global lock serializes reservations across all cloud function instances.
 select enabled into enabled_now from public.cl_auth_gate where singleton for update;
 if enabled_now is distinct from true then return false; end if;
 if p_action='reserve' then
   -- Rolling windows; conservatively count *every* reservation, even failed vendor calls.
   if (select count(*) from public.cl_auth_challenges where created_at>ts-interval '24 hours')>=10
      or (select count(*) from public.cl_auth_challenges where created_at>ts-interval '30 days')>=50
      or (select count(*) from public.cl_auth_challenges where phone_hash=p_hash and created_at>ts-interval '24 hours')>=3
      or exists(select 1 from public.cl_auth_challenges where phone_hash=p_hash and created_at>ts-interval '60 seconds')
   then return false; end if;
   insert into public.cl_auth_challenges(id,phone_hash) values(p_id,p_hash);
   return true;
 end if;
 select * into ch from public.cl_auth_challenges where id=p_id and phone_hash=p_hash for update;
 if not found or ch.created_at<ts-interval '5 minutes' or ch.consumed then return false; end if;
 if p_action='ready' then
   if ch.ready then return false; end if;
   update public.cl_auth_challenges set ready=true where id=p_id;
 elsif p_action='attempt' then
   if not ch.ready or ch.attempts>=5 then return false; end if;
   update public.cl_auth_challenges set attempts=attempts+1 where id=p_id;
 elsif p_action='consume' then
   if not ch.ready or ch.attempts<1 then return false; end if;
   update public.cl_auth_challenges set consumed=true where id=p_id;
 else return false;
 end if;
 return true;
end $$;
revoke all on function public.cl_auth_guard(text,uuid,text) from public,anon,authenticated;
grant execute on function public.cl_auth_guard(text,uuid,text) to service_role;
commit;
notify pgrst,'reload schema';
