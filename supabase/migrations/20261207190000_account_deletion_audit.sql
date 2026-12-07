-- Minimal, access-controlled audit trail for account erasure.
-- Deliberately has no FK to users/auth.users so the record survives account deletion.
create table if not exists public.account_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  requested_at timestamptz not null default now(),
  status text not null default 'pending'
    check (status in ('pending', 'blocked', 'processing', 'completed', 'failed')),
  processed_at timestamptz,
  processed_by uuid,
  retention_reason text,
  result jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create unique index if not exists account_deletion_audit_one_open_case
  on public.account_deletion_audit(user_id)
  where status in ('pending', 'blocked', 'processing');

create index if not exists account_deletion_audit_status_requested_idx
  on public.account_deletion_audit(status, requested_at desc);

alter table public.account_deletion_audit enable row level security;
revoke all on public.account_deletion_audit from public, anon, authenticated;
grant all on public.account_deletion_audit to service_role;

-- Return only object paths owned by the requested account. The Edge Function
-- removes these through the Storage API (never by deleting storage.objects rows).
create or replace function public.account_deletion_storage_objects(p_user_id uuid)
returns table(bucket_id text, name text)
language sql
security definer
set search_path = ''
as $$
  select o.bucket_id, o.name
  from storage.objects o
  where o.owner = p_user_id
     or o.owner_id = p_user_id::text;
$$;

revoke all on function public.account_deletion_storage_objects(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_storage_objects(uuid) to service_role;
