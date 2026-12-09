-- Groups replace communities.
--
-- A group is a small circle of neighbours: an estate, a hobby, a church or a club.
-- It is public (tap to join) or private (ask to join, the owner approves).
-- There are two roles, owner and member. Group posts are ordinary posts with
-- group_id set, so they share the feed, comments, likes, moderation and reports.
--
-- The old community tables stay for now, read only by the current mobile release.
-- They are dropped once the new mobile app has shipped.

-- ── Tables ──────────────────────────────────────────────────────────────────
create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 3 and 60),
  description text not null default '' check (char_length(description) <= 500),
  avatar_url text,
  privacy text not null default 'public' check (privacy in ('public', 'private')),
  owner_id uuid references public.users(id) on delete set null,
  state text,
  lga text,
  member_count integer not null default 0,
  last_post_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index groups_area_idx on public.groups (state, lga);
create index groups_owner_idx on public.groups (owner_id);

create table public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'pending')),
  created_at timestamptz not null default now(),
  joined_at timestamptz,
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members (user_id, status);
create index group_members_group_status_idx on public.group_members (group_id, status, joined_at);

alter table public.posts add column group_id uuid references public.groups(id) on delete cascade;
create index posts_group_idx on public.posts (group_id, created_at desc) where group_id is not null;

-- ── Access helpers ──────────────────────────────────────────────────────────
create function private.is_group_member(p_group uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.group_members m
    where m.group_id = p_group and m.user_id = (select auth.uid()) and m.status = 'active'
  );
$$;

create function private.is_group_owner(p_group uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.groups g where g.id = p_group and g.owner_id = (select auth.uid())
  );
$$;

-- Public groups are open to everyone; private groups only to their members.
create function private.can_view_group_content(p_group uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_group is null
    or exists (select 1 from public.groups g where g.id = p_group and g.privacy = 'public')
    or private.is_group_member(p_group)
    or coalesce(public.audit_is_admin(), false);
$$;

create function private.can_view_post(p_post uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select private.can_view_group_content(p.group_id)
    from public.posts p where p.id = p_post and p.group_id is not null
  ), true);
$$;

revoke all on function private.is_group_member(uuid), private.is_group_owner(uuid),
  private.can_view_group_content(uuid), private.can_view_post(uuid) from public;
grant execute on function private.is_group_member(uuid), private.is_group_owner(uuid),
  private.can_view_group_content(uuid), private.can_view_post(uuid) to anon, authenticated;

-- The server (service role) and migrations may write past the member rules.
-- session_user, not current_user: inside a security definer trigger current_user
-- is always the function owner.
create function private.is_trusted_writer() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(auth.role(), '') = 'service_role'
      or (session_user in ('postgres', 'supabase_admin') and auth.uid() is null);
$$;
grant execute on function private.is_trusted_writer() to anon, authenticated;

-- ── Row level security ──────────────────────────────────────────────────────
alter table public.groups enable row level security;
alter table public.group_members enable row level security;

-- Every group can be found; a private group shows its name, not its posts.
create policy groups_read on public.groups for select to anon, authenticated using (true);
-- Groups are created, edited and deleted through the server, which checks content.

create policy group_members_read on public.group_members for select to authenticated using (
  user_id = (select auth.uid())
  or (status = 'active' and private.can_view_group_content(group_id))
  or private.is_group_owner(group_id)
);
create policy group_members_join on public.group_members for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy group_members_approve on public.group_members for update to authenticated
  using (private.is_group_owner(group_id)) with check (private.is_group_owner(group_id));
create policy group_members_leave on public.group_members for delete to authenticated
  using (user_id = (select auth.uid()) or private.is_group_owner(group_id));

create policy yrdly_global_app_access_gate on public.groups as restrictive for all to anon, authenticated
  using ((select private.app_access_is_enabled())) with check ((select private.app_access_is_enabled()));
create policy yrdly_global_app_access_gate on public.group_members as restrictive for all to anon, authenticated
  using ((select private.app_access_is_enabled())) with check ((select private.app_access_is_enabled()));
create policy active_account_session on public.group_members as restrictive for all to authenticated
  using ((select public.is_current_session_active())) with check ((select public.is_current_session_active()));

revoke all on public.groups, public.group_members from anon, authenticated;
grant select on public.groups to anon, authenticated;
grant select, insert, delete on public.group_members to authenticated;
grant update (status) on public.group_members to authenticated;

-- Private group posts and their comments are for members only.
create policy posts_group_visibility on public.posts as restrictive for select to anon, authenticated using (
  group_id is null or user_id = (select auth.uid()) or private.can_view_group_content(group_id)
);
-- The owner keeps their group tidy.
create policy posts_group_owner_delete on public.posts for delete to authenticated
  using (group_id is not null and private.is_group_owner(group_id));
create policy comments_group_visibility on public.comments as restrictive for select to anon, authenticated
  using (private.can_view_post(post_id));

-- ── Triggers ────────────────────────────────────────────────────────────────
create function private.group_add_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_id is not null then
    insert into public.group_members (group_id, user_id, status, joined_at)
    values (new.id, new.owner_id, 'active', new.created_at)
    on conflict (group_id, user_id) do update set status = 'active', joined_at = coalesce(public.group_members.joined_at, excluded.joined_at);
  end if;
  return new;
end;
$$;
create trigger group_add_owner after insert on public.groups
  for each row execute function private.group_add_owner();

create function private.group_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger group_touch before update on public.groups
  for each row execute function private.group_touch();

-- Joining a public group is instant; a private group needs the owner's approval.
create function private.group_member_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_privacy text;
  v_owner uuid;
begin
  select g.privacy, g.owner_id into v_privacy, v_owner from public.groups g where g.id = new.group_id;
  if v_privacy is null then
    raise exception 'Group not found' using errcode = 'P0002';
  end if;
  if tg_op = 'INSERT' then
    if not private.is_trusted_writer() then
      new.status := case when v_privacy = 'public' or new.user_id = v_owner then 'active' else 'pending' end;
      new.created_at := now();
    end if;
  else
    if new.group_id is distinct from old.group_id or new.user_id is distinct from old.user_id then
      raise exception 'Membership cannot move' using errcode = '42501';
    end if;
    if old.status = 'active' and new.status = 'pending' then
      raise exception 'An active member cannot become pending' using errcode = '42501';
    end if;
  end if;
  if new.status = 'active' and new.joined_at is null then
    new.joined_at := now();
  end if;
  return new;
end;
$$;
create trigger group_member_guard before insert or update on public.group_members
  for each row execute function private.group_member_guard();

-- Keep the member count, hand over ownership when the owner leaves, and notify.
create function private.group_member_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_group uuid := coalesce(new.group_id, old.group_id);
  v_name text;
  v_owner uuid;
  v_successor uuid;
  v_member_name text;
begin
  update public.groups g
     set member_count = (select count(*) from public.group_members m where m.group_id = v_group and m.status = 'active')
   where g.id = v_group;

  select g.name, g.owner_id into v_name, v_owner from public.groups g where g.id = v_group;
  if v_name is null then
    return null; -- the group itself is being deleted
  end if;

  if tg_op = 'DELETE' and (v_owner = old.user_id or v_owner is null) then
    -- The longest-standing member with an account in good standing takes over.
    select m.user_id into v_successor from public.group_members m
      join public.users u on u.id = m.user_id
     where m.group_id = v_group and m.status = 'active' and m.user_id <> old.user_id
       and coalesce(u.status, 'active') = 'active'
       and not coalesce(u.is_suspended, false)
       and not coalesce(u.is_banned, false)
       and not coalesce(u.delete_requested, false)
     order by m.joined_at nulls last, m.created_at limit 1;
    if v_successor is null then
      delete from public.groups where id = v_group;
    else
      update public.groups set owner_id = v_successor where id = v_group;
      perform public.create_notification(v_successor, 'group_update', 'You now run ' || v_name,
        'The previous owner left, so you now look after ' || v_name || '.', null, v_group, 'group',
        jsonb_build_object('kind', 'owner_handover', 'group_id', v_group));
    end if;
    return null;
  end if;

  if session_user in ('postgres', 'supabase_admin') and auth.uid() is null then
    return null; -- data migrations do not notify
  end if;

  if tg_op = 'INSERT' and new.status = 'pending' and v_owner is not null then
    select u.name into v_member_name from public.users u where u.id = new.user_id;
    perform public.create_notification(v_owner, 'group_update', 'Request to join ' || v_name,
      coalesce(v_member_name, 'Someone') || ' asked to join ' || v_name || '.', new.user_id, v_group, 'group',
      jsonb_build_object('kind', 'join_request', 'group_id', v_group));
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'active' then
    perform public.create_notification(new.user_id, 'group_update', 'You''re in',
      'Your request to join ' || v_name || ' was accepted.', v_owner, v_group, 'group',
      jsonb_build_object('kind', 'join_approved', 'group_id', v_group));
  end if;
  return null;
end;
$$;
create trigger group_member_changed after insert or update or delete on public.group_members
  for each row execute function private.group_member_changed();

-- Only members post in a group, and a post cannot move between groups.
create function private.guard_group_post() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.group_id is distinct from old.group_id and not private.is_trusted_writer() then
    raise exception 'A post cannot move between groups' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.group_id is not null then
    if not private.is_trusted_writer() and not exists (
      select 1 from public.group_members m
      where m.group_id = new.group_id and m.user_id = new.user_id and m.status = 'active'
    ) then
      raise exception 'Join the group to post in it' using errcode = '42501';
    end if;
    if new.category is distinct from 'General' then
      raise exception 'Group posts are general posts' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_group_post before insert or update of group_id on public.posts
  for each row execute function private.guard_group_post();

create function private.group_post_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.groups set last_post_at = new.created_at where id = new.group_id;
  return null;
end;
$$;
create trigger group_post_activity after insert on public.posts
  for each row when (new.group_id is not null) execute function private.group_post_activity();

-- Comments and likes need sight of the post.
create or replace function public.assert_post_social_engagement_enabled(p_post_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_category text;
begin
  select p.category into v_category from public.posts as p where p.id = p_post_id;
  if lower(btrim(coalesce(v_category, ''))) = any (array['event', 'for sale', 'selling', 'giveaway', 'business', 'marketplace']) then
    raise exception 'Likes and comments are unavailable for events, business posts and marketplace listings'
      using errcode = '23514';
  end if;
  if not private.is_trusted_writer() and not private.can_view_post(p_post_id) then
    raise exception 'Join the group to take part' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.guard_restricted_post_likes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_category text;
  v_old_likes uuid[] := coalesce(old.liked_by, array[]::uuid[]);
  v_new_likes uuid[] := coalesce(new.liked_by, array[]::uuid[]);
begin
  -- Removing an old like remains allowed so stale reactions can be cleared.
  if exists (
    select 1 from unnest(v_new_likes) as likes(new_like)
    where not (new_like = any(v_old_likes))
  ) then
    select p.category into v_category from public.posts as p where p.id = new.id;
    if lower(btrim(coalesce(v_category, ''))) = any (array['event', 'for sale', 'selling', 'giveaway', 'business', 'marketplace']) then
      raise exception 'Likes are unavailable for events, business posts and marketplace listings'
        using errcode = '23514';
    end if;
    if new.group_id is not null and not private.is_trusted_writer() and not private.can_view_group_content(new.group_id) then
      raise exception 'Join the group to take part' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

alter publication supabase_realtime add table public.group_members;

-- ── Move the approved clubs across, keeping their IDs so old links still work ─
insert into public.groups (id, name, description, avatar_url, privacy, owner_id, state, lga, created_at, last_post_at)
select c.id,
       left(btrim(c.name), 60),
       left(coalesce(c.description, ''), 500),
       c.avatar_url,
       case when c.privacy = 'open' then 'public' else 'private' end,
       coalesce(c.owner_id, c.created_by),
       c.state, c.lga, c.created_at, c.last_activity_at
from public.communities c
where c.type = 'interest' and c.approval_status = 'approved';

insert into public.group_members (group_id, user_id, status, created_at, joined_at)
select m.community_id, m.user_id, 'active', m.joined_at, m.joined_at
from public.community_memberships m
join public.groups g on g.id = m.community_id
where m.status = 'active'
on conflict (group_id, user_id) do nothing;

insert into public.group_members (group_id, user_id, status, created_at)
select r.community_id, r.user_id, 'pending', r.created_at
from public.community_join_requests r
join public.groups g on g.id = r.community_id
where r.status = 'pending'
on conflict (group_id, user_id) do nothing;

-- Club posts become group posts. Posts in the automatic LGA communities move to
-- the neighbourhood feed of that area, since those communities are going away.
insert into public.posts (id, user_id, author_name, author_image, text, image_urls, video_urls,
  category, visibility, moderation_status, is_edited, liked_by, state, lga, ward,
  timestamp, created_at, updated_at, group_id)
select p.id, p.author_id, p.author_name, p.author_image, p.content,
       coalesce(p.image_urls, '{}'), coalesce(p.video_urls, '{}'),
       'General', 'public', p.moderation_status, coalesce(p.is_edited, false),
       coalesce((select array_agg(l.user_id) from public.community_post_likes l where l.post_id = p.id), '{}'),
       coalesce(case when c.type = 'interest' then u.home_state end, c.state, u.home_state),
       coalesce(case when c.type = 'interest' then u.home_lga end, c.lga, u.home_lga),
       case when c.type = 'interest' then u.home_ward else coalesce(c.ward, u.home_ward) end,
       p.created_at, p.created_at, p.updated_at,
       case when c.type = 'interest' then c.id end
from public.community_posts p
join public.communities c on c.id = p.community_id
left join public.users u on u.id = p.author_id
where (c.type = 'interest' and c.approval_status = 'approved') or c.type in ('lga', 'ward')
on conflict (id) do nothing;

insert into public.comments (id, user_id, post_id, author_name, author_image, text, timestamp, parent_id, like_count, created_at, updated_at)
select cc.id, cc.author_id, cc.post_id, cc.author_name, cc.author_image, cc.content, cc.created_at,
       null, coalesce(cc.like_count, 0), cc.created_at, cc.updated_at
from public.community_comments cc
join public.posts p on p.id = cc.post_id
where cc.parent_comment_id is null
on conflict (id) do nothing;

insert into public.comments (id, user_id, post_id, author_name, author_image, text, timestamp, parent_id, like_count, created_at, updated_at)
select cc.id, cc.author_id, cc.post_id, cc.author_name, cc.author_image, cc.content, cc.created_at,
       cc.parent_comment_id, coalesce(cc.like_count, 0), cc.created_at, cc.updated_at
from public.community_comments cc
join public.comments parent on parent.id = cc.parent_comment_id
where cc.parent_comment_id is not null
on conflict (id) do nothing;

insert into public.comment_likes (comment_id, user_id, created_at)
select l.comment_id, l.user_id, l.created_at
from public.community_comment_likes l
join public.comments c on c.id = l.comment_id
on conflict do nothing;

-- ── Retire the automatic ward and LGA communities ───────────────────────────
drop trigger if exists tr_auto_join_ward_community on public.users;
drop function if exists public.fn_auto_join_ward_community();
delete from public.communities where type in ('ward', 'lga');
