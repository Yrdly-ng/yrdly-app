-- Consolidate People discovery filters and make legacy "neighbors" filtering real.
-- All location matching below uses profile-level home area, never exact coordinates.

CREATE OR REPLACE FUNCTION private.search_discoverable_people(
  p_search text,
  p_filter text DEFAULT 'all',
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  id uuid,
  name text,
  avatar_url text,
  username text,
  phone_verified boolean,
  distance_band text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $search_people$
DECLARE
  v_user_id uuid := auth.uid();
  v_query text := left(btrim(coalesce(p_search, '')), 80);
  v_filter text := lower(coalesce(p_filter, 'all'));
  v_home_state text;
  v_home_lga text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF v_query <> '' AND length(v_query) < 2 THEN
    RETURN;
  END IF;
  IF v_filter NOT IN ('all', 'neighbors', 'mutuals', 'sellers', 'recommended', 'my_area') THEN
    RAISE EXCEPTION 'Invalid people discovery filter';
  END IF;

  SELECT u.home_state, u.home_lga
  INTO v_home_state, v_home_lga
  FROM public.users u
  WHERE u.id = v_user_id;

  RETURN QUERY
  SELECT
    u.id,
    u.name,
    u.avatar_url,
    u.username,
    coalesce(u.phone_verified, false),
    'On YRDLY'::text
  FROM public.users u
  WHERE u.id <> v_user_id
    AND u.discoverable IS TRUE
    AND coalesce(u.is_banned, false) IS FALSE
    AND coalesce(u.is_suspended, false) IS FALSE
    AND coalesce(u.status, 'active') = 'active'
    AND (
      v_query = ''
      OR u.name ILIKE '%' || replace(replace(v_query, '%', '\\%'), '_', '\\_') || '%'
      OR u.username ILIKE '%' || replace(replace(v_query, '%', '\\%'), '_', '\\_') || '%'
    )
    AND NOT (v_user_id = ANY(coalesce(u.blocked_users, '{}'::uuid[])))
    AND NOT EXISTS (
      SELECT 1 FROM public.users viewer
      WHERE viewer.id = v_user_id
        AND u.id = ANY(coalesce(viewer.blocked_users, '{}'::uuid[]))
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = v_user_id AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = v_user_id)
    )
    AND (
      v_filter NOT IN ('mutuals', 'sellers')
      OR (v_filter = 'mutuals' AND EXISTS (
        SELECT 1
        FROM public.followers f1
        JOIN public.followers f2
          ON f2.follower_id = u.id AND f2.following_id = v_user_id
        WHERE f1.follower_id = v_user_id AND f1.following_id = u.id
      ))
      OR (v_filter = 'sellers' AND EXISTS (
        SELECT 1 FROM public.posts p
        WHERE p.user_id = u.id AND p.category = 'For Sale' AND p.is_sold IS FALSE
      ))
    )
    AND (
      v_filter NOT IN ('my_area', 'neighbors')
      OR (
        v_home_lga IS NOT NULL
        AND lower(btrim(coalesce(u.home_lga, ''))) = lower(btrim(v_home_lga))
        AND (
          v_home_state IS NULL
          OR lower(btrim(coalesce(u.home_state, ''))) = lower(btrim(v_home_state))
        )
      )
      OR (
        v_home_lga IS NULL
        AND v_home_state IS NOT NULL
        AND lower(btrim(coalesce(u.home_state, ''))) = lower(btrim(v_home_state))
      )
    )
  ORDER BY
    CASE
      WHEN v_filter = 'recommended' AND EXISTS (
        SELECT 1 FROM public.followers f1
        JOIN public.followers f2
          ON f2.follower_id = u.id AND f2.following_id = v_user_id
        WHERE f1.follower_id = v_user_id AND f1.following_id = u.id
      ) THEN 0 ELSE 1
    END,
    CASE
      WHEN v_filter = 'recommended'
        AND v_home_lga IS NOT NULL
        AND lower(btrim(coalesce(u.home_lga, ''))) = lower(btrim(v_home_lga))
        AND (v_home_state IS NULL OR lower(btrim(coalesce(u.home_state, ''))) = lower(btrim(v_home_state)))
      THEN 0
      WHEN v_filter = 'recommended'
        AND v_home_lga IS NULL
        AND v_home_state IS NOT NULL
        AND lower(btrim(coalesce(u.home_state, ''))) = lower(btrim(v_home_state))
      THEN 0
      ELSE 1
    END,
    CASE WHEN lower(coalesce(u.username, '')) = lower(v_query) AND v_query <> '' THEN 0 ELSE 1 END,
    u.name,
    u.id
  LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$search_people$;

CREATE OR REPLACE FUNCTION public.search_discoverable_people(
  p_search text DEFAULT NULL,
  p_filter text DEFAULT 'all',
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  id uuid,
  name text,
  avatar_url text,
  username text,
  phone_verified boolean,
  distance_band text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $search_people_public$
  SELECT * FROM private.search_discoverable_people(
    p_search, p_filter, p_limit, p_offset
  );
$search_people_public$;

CREATE OR REPLACE FUNCTION public.nearby_people(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_meters integer DEFAULT 10000,
  p_filter text DEFAULT 'all',
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  id uuid,
  name text,
  avatar_url text,
  username text,
  phone_verified boolean,
  distance_band text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $nearby_people_public$
  SELECT * FROM private.query_nearby_people(
    p_latitude, p_longitude, p_radius_meters, p_filter, p_search, p_limit, p_offset
  );
$nearby_people_public$;

CREATE OR REPLACE FUNCTION private.query_nearby_people(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_meters integer DEFAULT 10000,
  p_filter text DEFAULT 'all',
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  id uuid,
  name text,
  avatar_url text,
  username text,
  phone_verified boolean,
  distance_band text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $nearby_people$
DECLARE
  v_user_id uuid := auth.uid();
  v_origin extensions.geography(point, 4326);
  v_home_state text;
  v_home_lga text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_latitude IS NULL OR p_longitude IS NULL
     OR p_latitude < -90 OR p_latitude > 90
     OR p_longitude < -180 OR p_longitude > 180 THEN
    RAISE EXCEPTION 'Invalid location';
  END IF;
  IF p_radius_meters IS NULL OR p_radius_meters < 1000 OR p_radius_meters > 25000 THEN
    RAISE EXCEPTION 'Radius must be between 1000 and 25000 meters';
  END IF;
  IF p_filter NOT IN ('all', 'neighbors', 'mutuals', 'sellers') THEN
    RAISE EXCEPTION 'Invalid Nearby filter';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_user_id
      AND u.nearby_enabled IS TRUE
      AND u.discoverable IS TRUE
      AND coalesce(u.is_banned, false) IS FALSE
      AND coalesce(u.is_suspended, false) IS FALSE
      AND coalesce(u.status, 'active') = 'active'
  ) THEN
    RETURN;
  END IF;

  SELECT u.home_state, u.home_lga
  INTO v_home_state, v_home_lga
  FROM public.users u
  WHERE u.id = v_user_id;

  v_origin := extensions.st_setsrid(
    extensions.st_makepoint(p_longitude, p_latitude), 4326
  )::extensions.geography;

  RETURN QUERY
  SELECT
    u.id,
    u.name,
    u.avatar_url,
    u.username,
    coalesce(u.phone_verified, false),
    CASE
      WHEN extensions.st_distance(np.location, v_origin) <= 1000 THEN 'Within 1 km'
      WHEN extensions.st_distance(np.location, v_origin) <= 5000 THEN 'Within 5 km'
      WHEN extensions.st_distance(np.location, v_origin) <= 10000 THEN 'Within 10 km'
      ELSE 'Within 25 km'
    END
  FROM private.nearby_presence np
  JOIN public.users u ON u.id = np.user_id
  WHERE np.user_id <> v_user_id
    AND np.expires_at > now()
    AND u.nearby_enabled IS TRUE
    AND u.discoverable IS TRUE
    AND coalesce(u.is_banned, false) IS FALSE
    AND coalesce(u.is_suspended, false) IS FALSE
    AND coalesce(u.status, 'active') = 'active'
    AND NOT (v_user_id = ANY(coalesce(u.blocked_users, '{}'::uuid[])))
    AND NOT EXISTS (
      SELECT 1 FROM public.users viewer
      WHERE viewer.id = v_user_id
        AND u.id = ANY(coalesce(viewer.blocked_users, '{}'::uuid[]))
    )
    AND extensions.st_dwithin(np.location, v_origin, p_radius_meters)
    AND (p_search IS NULL OR btrim(p_search) = '' OR u.name ILIKE '%' || btrim(p_search) || '%')
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = v_user_id AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = v_user_id)
    )
    AND (
      p_filter NOT IN ('mutuals', 'sellers')
      OR (p_filter = 'mutuals' AND EXISTS (
        SELECT 1
        FROM public.followers f1
        JOIN public.followers f2
          ON f2.follower_id = u.id AND f2.following_id = v_user_id
        WHERE f1.follower_id = v_user_id AND f1.following_id = u.id
      ))
      OR (p_filter = 'sellers' AND EXISTS (
        SELECT 1 FROM public.posts p
        WHERE p.user_id = u.id AND p.category = 'For Sale' AND p.is_sold IS FALSE
      ))
    )
    AND (
      p_filter <> 'neighbors'
      OR (
        v_home_lga IS NOT NULL
        AND lower(btrim(coalesce(u.home_lga, ''))) = lower(btrim(v_home_lga))
        AND (v_home_state IS NULL OR lower(btrim(coalesce(u.home_state, ''))) = lower(btrim(v_home_state)))
      )
      OR (
        v_home_lga IS NULL
        AND v_home_state IS NOT NULL
        AND lower(btrim(coalesce(u.home_state, ''))) = lower(btrim(v_home_state))
      )
    )
  ORDER BY extensions.st_distance(np.location, v_origin), u.id
  LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$nearby_people$;

REVOKE ALL ON FUNCTION private.search_discoverable_people(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.search_discoverable_people(text, text, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION private.query_nearby_people(double precision, double precision, integer, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.query_nearby_people(double precision, double precision, integer, text, text, integer, integer) TO service_role;

