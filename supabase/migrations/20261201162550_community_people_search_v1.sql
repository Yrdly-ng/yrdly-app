create or replace function private.search_discoverable_people(
  p_search text,
  p_filter text default 'all',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table(
  id uuid,
  name text,
  avatar_url text,
  username text,
  phone_verified boolean,
  distance_band text
)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_query text := left(btrim(coalesce(p_search, '')), 80);
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if length(v_query) < 2 then
    return;
  end if;
  if p_filter not in ('all', 'neighbors', 'mutuals', 'sellers') then
    raise exception 'Invalid people search filter';
  end if;

  return query
  select
    u.id,
    u.name,
    u.avatar_url,
    u.username,
    coalesce(u.phone_verified, false),
    'On YRDLY'::text
  from public.users u
  where u.id <> v_user_id
    and u.discoverable is true
    and coalesce(u.is_banned, false) is false
    and coalesce(u.is_suspended, false) is false
    and coalesce(u.status, 'active') = 'active'
    and (
      u.name ilike '%' || replace(replace(v_query, '%', '\\%'), '_', '\\_') || '%'
      or u.username ilike '%' || replace(replace(v_query, '%', '\\%'), '_', '\\_') || '%'
    )
    and not (v_user_id = any(coalesce(u.blocked_users, '{}'::uuid[])))
    and not exists (
      select 1 from public.users viewer
      where viewer.id = v_user_id
        and u.id = any(coalesce(viewer.blocked_users, '{}'::uuid[]))
    )
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = v_user_id and b.blocked_id = u.id)
         or (b.blocker_id = u.id and b.blocked_id = v_user_id)
    )
    and (
      p_filter not in ('mutuals', 'sellers')
      or (p_filter = 'mutuals' and exists (
        select 1
        from public.followers f1
        join public.followers f2
          on f2.follower_id = u.id and f2.following_id = v_user_id
        where f1.follower_id = v_user_id and f1.following_id = u.id
      ))
      or (p_filter = 'sellers' and exists (
        select 1 from public.posts p
        where p.user_id = u.id and p.category = 'For Sale' and p.is_sold is false
      ))
    )
  order by
    case when lower(coalesce(u.username, '')) = lower(v_query) then 0 else 1 end,
    u.name,
    u.id
  limit greatest(1, least(coalesce(p_limit, 20), 50))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;

create or replace function public.search_discoverable_people(
  p_search text,
  p_filter text default 'all',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table(
  id uuid,
  name text,
  avatar_url text,
  username text,
  phone_verified boolean,
  distance_band text
)
language sql
security definer
set search_path to ''
as $function$
  select * from private.search_discoverable_people(
    p_search, p_filter, p_limit, p_offset
  );
$function$;

revoke all on function private.search_discoverable_people(text, text, integer, integer) from public;
revoke all on function public.search_discoverable_people(text, text, integer, integer) from public, anon;
grant execute on function public.search_discoverable_people(text, text, integer, integer) to authenticated;