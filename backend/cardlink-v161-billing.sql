-- CardLink PRD V1.6 阶段 C 增量结构。
-- 本脚本只新增账单、凭证、文件和幂等记录，不删除旧 cl_bills / cl_receipts 数据。
begin;
create table if not exists public.cl_v16_bills (
  id uuid primary key default gen_random_uuid(),
  car_id uuid not null references public.cl_groups(id),
  set_id text,
  group_id text,
  owner_uid text not null references public.cl_profiles(uid),
  user_uid text not null references public.cl_profiles(uid),
  kind text not null check(kind in ('CARD','EXTRA')),
  title text not null default '',
  member_ids jsonb not null default '[]'::jsonb,
  amount_cents bigint not null check(amount_cents>0),
  status text not null default 'UNPAID' check(status in ('UNPAID','PENDING_REVIEW','PAID','REJECTED','CANCELLED')),
  due_at timestamptz,
  overdue boolean not null default false,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create table if not exists public.cl_v16_payment_receipts (
  id uuid primary key default gen_random_uuid(),
  command_id text not null unique,
  owner_uid text not null references public.cl_profiles(uid),
  user_uid text not null references public.cl_profiles(uid),
  kind text not null check(kind in ('CARD','EXTRA')),
  bill_ids uuid[] not null check(cardinality(bill_ids)>0),
  method text not null check(method in ('WECHAT','ALIPAY','OTHER')),
  expected_amount_cents bigint not null check(expected_amount_cents>0),
  actual_amount_cents bigint not null check(actual_amount_cents>0),
  proof_file_id text not null,
  status text not null default 'PENDING' check(status in ('PENDING','APPROVED','REJECTED')),
  reason text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create table if not exists public.cl_v16_file_objects (
  file_id text primary key,
  owner_uid text not null references public.cl_profiles(uid),
  purpose text not null check(purpose in ('PAYMENT_PROOF','PROCUREMENT_PROOF','SHIPMENT_PROOF')),
  mime_type text not null,
  size_bytes bigint not null check(size_bytes>0),
  storage_status text not null default 'PENDING' check(storage_status in ('PENDING','FINALIZED','REJECTED')),
  created_at timestamptz not null default now(),
  finalized_at timestamptz
);
create table if not exists public.cl_v16_commands (
  command_id text primary key,
  actor_uid text not null references public.cl_profiles(uid),
  action text not null,
  response jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists cl_v16_bills_user_idx on public.cl_v16_bills(user_uid,status,created_at);
create index if not exists cl_v16_bills_owner_idx on public.cl_v16_bills(owner_uid,status,created_at);
create index if not exists cl_v16_receipts_owner_idx on public.cl_v16_payment_receipts(owner_uid,status,created_at);
create index if not exists cl_v16_receipts_user_idx on public.cl_v16_payment_receipts(user_uid,status,created_at);
do $$ declare tab text; begin
 foreach tab in array array['cl_v16_bills','cl_v16_payment_receipts','cl_v16_file_objects','cl_v16_commands'] loop
   execute format('alter table public.%I enable row level security',tab);
   execute format('revoke all on table public.%I from public',tab);
 end loop;
end $$;
commit;
