create table if not exists public.account_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'blocked', 'failed', 'completed')),
  requested_at timestamptz not null default now(),
  processed_at timestamptz,
  processed_by uuid,
  retention_reason text,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists account_deletion_audit_one_open_case_per_user
  on public.account_deletion_audit (user_id)
  where status in ('pending', 'blocked', 'processing');

create index if not exists account_deletion_audit_user_requested_idx
  on public.account_deletion_audit (user_id, requested_at desc);

alter table public.account_deletion_audit enable row level security;
revoke all on public.account_deletion_audit from public, anon, authenticated;
grant all on public.account_deletion_audit to service_role;
