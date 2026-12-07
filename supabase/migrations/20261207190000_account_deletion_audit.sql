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
  where (o.owner = p_user_id or o.owner_id = p_user_id::text)
    -- Evidence is retained for fraud, dispute, safety and legal review.
    and o.bucket_id not in ('dispute-evidence', 'reports');
$$;

revoke all on function public.account_deletion_storage_objects(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_storage_objects(uuid) to service_role;

-- Keep shared conversations available to remaining members without retaining
-- the deleted member's identity, last-message preview or creator attribution.
create or replace function public.account_deletion_redact_conversations(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
  set participant_ids = array_remove(participant_ids, p_user_id),
      admin_ids = array_remove(admin_ids, p_user_id::text),
      last_message_read_by = array_remove(last_message_read_by, p_user_id::text),
      deleted_by = array_remove(deleted_by, p_user_id::text),
      typing = '{}'::jsonb,
      last_message_text = case when last_message_sender_id = p_user_id then null else last_message_text end,
      last_message_sender_id = case when last_message_sender_id = p_user_id then null else last_message_sender_id end,
      last_message_id = case when last_message_sender_id = p_user_id then null else last_message_id end,
      last_message_timestamp = case when last_message_sender_id = p_user_id then null else last_message_timestamp end,
      created_by = case when created_by = p_user_id then null else created_by end,
      updated_at = now()
  where p_user_id = any(participant_ids)
     or created_by = p_user_id
     or p_user_id::text = any(coalesce(admin_ids, '{}'::text[]));

  update public.conversation_members
  set added_by = case when added_by = p_user_id then null else added_by end,
      removed_by = case when removed_by = p_user_id then null else removed_by end
  where added_by = p_user_id or removed_by = p_user_id;

  update public.group_chat_audit_log
  set actor_id = case when actor_id = p_user_id then null else actor_id end,
      target_user_id = case when target_user_id = p_user_id then null else target_user_id end,
      metadata = case when actor_id = p_user_id or target_user_id = p_user_id then '{}'::jsonb else metadata end
  where actor_id = p_user_id or target_user_id = p_user_id;

  update public.group_chat_invites
  set revoked_at = coalesce(revoked_at, now())
  where created_by = p_user_id;
end;
$$;

revoke all on function public.account_deletion_redact_conversations(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_redact_conversations(uuid) to service_role;

-- Remove the deleted account from denormalised social arrays and mentions.
create or replace function public.account_deletion_remove_social_references(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.posts
  set liked_by = array_remove(liked_by, p_user_id),
      attendees = array_remove(attendees, p_user_id::text)
  where p_user_id = any(coalesce(liked_by, '{}'::uuid[]))
     or p_user_id::text = any(coalesce(attendees, '{}'::text[]));

  update public.community_posts
  set mentioned_user_ids = array_remove(mentioned_user_ids, p_user_id)
  where p_user_id = any(mentioned_user_ids);

  update public.community_comments
  set mentioned_user_ids = array_remove(mentioned_user_ids, p_user_id)
  where p_user_id = any(mentioned_user_ids);

  update public.friend_requests
  set participant_ids = array_remove(participant_ids, p_user_id::text)
  where p_user_id::text = any(participant_ids);
end;
$$;

revoke all on function public.account_deletion_remove_social_references(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_remove_social_references(uuid) to service_role;
