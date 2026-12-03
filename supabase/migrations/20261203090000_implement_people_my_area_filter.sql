-- Give the People "My Area" filter real server-side semantics.
-- The client continues to pass the existing "neighbors" filter value for
-- compatibility; no public RPC signature or result shape changes.

CREATE OR REPLACE FUNCTION private.query_nearby_people(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_meters integer DEFAULT 10000,
  p_filter text DEFAULT 'all',
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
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
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_origin extensions.geography(point, 4326);
  v_home_state text;
  v_home_lga text;
  v_home_ward text;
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

  SELECT NULLIF(btrim(u.home_state), ''), NULLIF(btrim(u.home_lga), ''), NULLIF(btrim(u.home_ward), '')
    INTO v_home_state, v_home_lga, v_home_ward
  FROM public.users u
  WHERE u.id = v_user_id
    AND u.nearby_enabled IS TRUE
    AND u.discoverable IS TRUE
    AND COALESCE(u.is_banned, false) IS FALSE
    AND COALESCE(u.is_suspended, false) IS FALSE
    AND COALESCE(u.status, 'active') = 'active';

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_origin := extensions.st_setsrid(
    extensions.st_makepoint(p_longitude, p_latitude), 4326
  )::extensions.geography;

  RETURN QUERY
  SELECT
    u.id,
    u.name,
    u.avatar_url,
    u.username,
    COALESCE(u.phone_verified, false),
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
    AND COALESCE(u.is_banned, false) IS FALSE
    AND COALESCE(u.is_suspended, false) IS FALSE
    AND COALESCE(u.status, 'active') = 'active'
    AND NOT (v_user_id = ANY(COALESCE(u.blocked_users, '{}'::uuid[])))
    AND NOT EXISTS (
      SELECT 1 FROM public.users viewer
      WHERE viewer.id = v_user_id
        AND u.id = ANY(COALESCE(viewer.blocked_users, '{}'::uuid[]))
    )
    AND extensions.st_dwithin(np.location, v_origin, p_radius_meters)
    AND (p_search IS NULL OR btrim(p_search) = '' OR u.name ILIKE '%' || btrim(p_search) || '%')
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = v_user_id AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = v_user_id)
    )
    AND (
      p_filter = 'all'
      OR (
        p_filter = 'neighbors'
        AND (
          (
            v_home_ward IS NOT NULL
            AND u.home_ward IS NOT NULL
            AND lower(btrim(u.home_ward)) = lower(btrim(v_home_ward))
            AND (v_home_lga IS NULL OR lower(btrim(COALESCE(u.home_lga, ''))) = lower(btrim(v_home_lga)))
            AND (v_home_state IS NULL OR lower(btrim(COALESCE(u.home_state, ''))) = lower(btrim(v_home_state)))
          )
          OR (
            v_home_ward IS NULL
            AND v_home_lga IS NOT NULL
            AND lower(btrim(COALESCE(u.home_lga, ''))) = lower(btrim(v_home_lga))
            AND (v_home_state IS NULL OR lower(btrim(COALESCE(u.home_state, ''))) = lower(btrim(v_home_state)))
          )
          OR (
            v_home_ward IS NULL
            AND v_home_lga IS NULL
            AND v_home_state IS NOT NULL
            AND lower(btrim(COALESCE(u.home_state, ''))) = lower(btrim(v_home_state))
          )
        )
      )
      OR (
        p_filter = 'mutuals'
        AND EXISTS (
          SELECT 1
          FROM public.followers viewer_follow
          JOIN public.followers viewer_back
            ON viewer_back.follower_id = viewer_follow.following_id
           AND viewer_back.following_id = v_user_id
          JOIN public.followers candidate_follow
            ON candidate_follow.follower_id = u.id
           AND candidate_follow.following_id = viewer_follow.following_id
          JOIN public.followers candidate_back
            ON candidate_back.follower_id = viewer_follow.following_id
           AND candidate_back.following_id = u.id
          WHERE viewer_follow.follower_id = v_user_id
            AND viewer_follow.following_id <> u.id
        )
      )
      OR (
        p_filter = 'sellers'
        AND EXISTS (
          SELECT 1 FROM public.posts p
          WHERE p.user_id = u.id AND p.category = 'For Sale' AND p.is_sold IS FALSE
        )
      )
    )
  ORDER BY extensions.st_distance(np.location, v_origin), u.id
  LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$$;

CREATE OR REPLACE FUNCTION private.search_discoverable_people(
  p_search text,
  p_filter text DEFAULT 'all',
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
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
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_query text := left(btrim(coalesce(p_search, '')), 80);
  v_home_state text;
  v_home_lga text;
  v_home_ward text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF length(v_query) < 2 THEN
    RETURN;
  END IF;
  IF p_filter NOT IN ('all', 'neighbors', 'mutuals', 'sellers') THEN
    RAISE EXCEPTION 'Invalid people search filter';
  END IF;

  SELECT NULLIF(btrim(u.home_state), ''), NULLIF(btrim(u.home_lga), ''), NULLIF(btrim(u.home_ward), '')
    INTO v_home_state, v_home_lga, v_home_ward
  FROM public.users u
  WHERE u.id = v_user_id;

  RETURN QUERY
  SELECT
    u.id,
    u.name,
    u.avatar_url,
    u.username,
    COALESCE(u.phone_verified, false),
    'On YRDLY'::text
  FROM public.users u
  WHERE u.id <> v_user_id
    AND u.discoverable IS TRUE
    AND COALESCE(u.is_banned, false) IS FALSE
    AND COALESCE(u.is_suspended, false) IS FALSE
    AND COALESCE(u.status, 'active') = 'active'
    AND (
      u.name ILIKE '%' || replace(replace(v_query, '%', '\\%'), '_', '\\_') || '%'
      OR u.username ILIKE '%' || replace(replace(v_query, '%', '\\%'), '_', '\\_') || '%'
    )
    AND NOT (v_user_id = ANY(COALESCE(u.blocked_users, '{}'::uuid[])))
    AND NOT EXISTS (
      SELECT 1 FROM public.users viewer
      WHERE viewer.id = v_user_id
        AND u.id = ANY(COALESCE(viewer.blocked_users, '{}'::uuid[]))
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = v_user_id AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = v_user_id)
    )
    AND (
      p_filter = 'all'
      OR (
        p_filter = 'neighbors'
        AND (
          (
            v_home_ward IS NOT NULL
            AND u.home_ward IS NOT NULL
            AND lower(btrim(u.home_ward)) = lower(btrim(v_home_ward))
            AND (v_home_lga IS NULL OR lower(btrim(COALESCE(u.home_lga, ''))) = lower(btrim(v_home_lga)))
            AND (v_home_state IS NULL OR lower(btrim(COALESCE(u.home_state, ''))) = lower(btrim(v_home_state)))
          )
          OR (
            v_home_ward IS NULL
            AND v_home_lga IS NOT NULL
            AND lower(btrim(COALESCE(u.home_lga, ''))) = lower(btrim(v_home_lga))
            AND (v_home_state IS NULL OR lower(btrim(COALESCE(u.home_state, ''))) = lower(btrim(v_home_state)))
          )
          OR (
            v_home_ward IS NULL
            AND v_home_lga IS NULL
            AND v_home_state IS NOT NULL
            AND lower(btrim(COALESCE(u.home_state, ''))) = lower(btrim(v_home_state))
          )
        )
      )
      OR (
        p_filter = 'mutuals'
        AND EXISTS (
          SELECT 1
          FROM public.followers f1
          JOIN public.followers f2
            ON f2.follower_id = u.id AND f2.following_id = v_user_id
          WHERE f1.follower_id = v_user_id AND f1.following_id = u.id
        )
      )
      OR (
        p_filter = 'sellers'
        AND EXISTS (
          SELECT 1 FROM public.posts p
          WHERE p.user_id = u.id AND p.category = 'For Sale' AND p.is_sold IS FALSE
        )
      )
    )
  ORDER BY
    CASE WHEN lower(COALESCE(u.username, '')) = lower(v_query) THEN 0 ELSE 1 END,
    u.name,
    u.id
  LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$$;


-- A lightweight recommendation feed: prioritize shared home area and interests,
-- while keeping the same discoverability and bidirectional block protections.
CREATE OR REPLACE FUNCTION public.recommended_people(
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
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
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_home_state text;
  v_home_lga text;
  v_home_ward text;
  v_interests text[];
  v_query text := left(btrim(coalesce(p_search, '')), 80);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT
    NULLIF(btrim(u.home_state), ''),
    NULLIF(btrim(u.home_lga), ''),
    NULLIF(btrim(u.home_ward), ''),
    COALESCE(u.interests, '{}'::text[])
  INTO v_home_state, v_home_lga, v_home_ward, v_interests
  FROM public.users u
  WHERE u.id = v_user_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    u.id,
    u.name,
    u.avatar_url,
    u.username,
    COALESCE(u.phone_verified, false),
    'On YRDLY'::text
  FROM public.users u
  WHERE u.id <> v_user_id
    AND u.discoverable IS TRUE
    AND COALESCE(u.is_banned, false) IS FALSE
    AND COALESCE(u.is_suspended, false) IS FALSE
    AND COALESCE(u.status, 'active') = 'active'
    AND (
      v_query = ''
      OR (
        length(v_query) >= 2
        AND (
          u.name ILIKE '%' || replace(replace(v_query, '%', '\\%'), '_', '\\_') || '%'
          OR u.username ILIKE '%' || replace(replace(v_query, '%', '\\%'), '_', '\\_') || '%'
        )
      )
    )
    AND NOT (v_user_id = ANY(COALESCE(u.blocked_users, '{}'::uuid[])))
    AND NOT EXISTS (
      SELECT 1 FROM public.users viewer
      WHERE viewer.id = v_user_id
        AND u.id = ANY(COALESCE(viewer.blocked_users, '{}'::uuid[]))
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = v_user_id AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = v_user_id)
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.followers f
      WHERE (f.follower_id = v_user_id AND f.following_id = u.id)
         OR (f.follower_id = u.id AND f.following_id = v_user_id)
    )
  ORDER BY
    (
      CASE
        WHEN v_home_ward IS NOT NULL
          AND lower(btrim(COALESCE(u.home_ward, ''))) = lower(v_home_ward)
          AND (v_home_lga IS NULL OR lower(btrim(COALESCE(u.home_lga, ''))) = lower(v_home_lga))
          AND (v_home_state IS NULL OR lower(btrim(COALESCE(u.home_state, ''))) = lower(v_home_state))
          THEN 5
        WHEN v_home_lga IS NOT NULL
          AND lower(btrim(COALESCE(u.home_lga, ''))) = lower(v_home_lga)
          AND (v_home_state IS NULL OR lower(btrim(COALESCE(u.home_state, ''))) = lower(v_home_state))
          THEN 3
        WHEN v_home_state IS NOT NULL
          AND lower(btrim(COALESCE(u.home_state, ''))) = lower(v_home_state)
          THEN 1
        ELSE 0
      END
      +
      (
        SELECT count(*)::integer
        FROM (
          SELECT unnest(COALESCE(u.interests, '{}'::text[]))
          INTERSECT
          SELECT unnest(COALESCE(v_interests, '{}'::text[]))
        ) shared_interests
      )
    ) DESC,
    u.created_at DESC,
    u.id
  LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$$;

REVOKE ALL ON FUNCTION public.recommended_people(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recommended_people(text, integer, integer) TO authenticated;
