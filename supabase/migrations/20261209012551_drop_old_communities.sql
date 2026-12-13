-- Groups replaced communities (see 20261208211600_groups.sql). This drops the old
-- community tables, functions and background job, applied to production on 9 Dec 2026.
-- A copy of the old rows was kept in private.community_backup_20261209.

create table if not exists private.community_backup_20261209 as
select 'communities' as source, to_jsonb(t) as row from public.communities t
union all select 'community_posts', to_jsonb(t) from public.community_posts t
union all select 'community_comments', to_jsonb(t) from public.community_comments t
union all select 'community_memberships', to_jsonb(t) from public.community_memberships t
union all select 'community_join_requests', to_jsonb(t) from public.community_join_requests t;
revoke all on private.community_backup_20261209 from public, anon, authenticated;

-- Account deletion no longer touches community tables.
create or replace function public.account_deletion_remove_social_references(p_user_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
begin
  update public.posts
  set liked_by = array_remove(liked_by, p_user_id),
      attendees = array_remove(attendees, p_user_id::text)
  where p_user_id = any(coalesce(liked_by, '{}'::uuid[]))
     or p_user_id::text = any(coalesce(attendees, '{}'::text[]));

  update public.friend_requests
  set participant_ids = array_remove(participant_ids, p_user_id::text)
  where p_user_id::text = any(participant_ids);
end;
$$;

-- Background job.
do $$ begin
  perform cron.unschedule('process-community-jobs');
exception when others then null; end $$;

-- Storage policies that depended on community tables and functions.
drop policy if exists community_media_read on storage.objects;
drop policy if exists community_media_upload on storage.objects;

-- Tables (triggers, policies and realtime publication entries go with them).
drop table if exists public.community_comment_likes, public.community_post_likes,
  public.community_content_reviews, public.community_reports, public.community_invites,
  public.community_ownership_transfers, public.community_submission_dismissals,
  public.community_jobs, public.community_join_requests, public.community_comments,
  public.community_posts, public.community_memberships, public.communities cascade;

-- Functions.
do $$ declare r record; begin
  for r in
    select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) args
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.prokind='f'
      and (p.proname like '%communit%'
           or p.proname in ('guard_approved_community_write','fn_check_community_post_rate_limit'))
  loop
    execute format('drop function if exists %I.%I(%s) cascade', r.nspname, r.proname, r.args);
  end loop;
end $$;
