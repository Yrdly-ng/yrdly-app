-- Keep nearby marketplace search public without bypassing posts RLS.
-- The previous SECURITY DEFINER implementation returned posts without applying
-- moderation, visibility, account-status, group, or maintenance-gate policies.
BEGIN;

CREATE OR REPLACE FUNCTION public.search_posts_by_distance(
  lat double precision,
  lng double precision,
  radius_meters double precision,
  filter_category text DEFAULT NULL,
  filter_min_price double precision DEFAULT NULL,
  filter_max_price double precision DEFAULT NULL,
  filter_condition text DEFAULT NULL,
  sort_order text DEFAULT 'Newest'
)
RETURNS SETOF public.posts
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT p.*
  FROM public.posts AS p
  WHERE
    p.category = 'For Sale'
    AND (p.is_sold IS FALSE OR p.is_sold IS NULL)
    AND p.location_geom IS NOT NULL
    AND p.group_id IS NULL
    AND p.moderation_status = 'approved'
    AND COALESCE(p.visibility, 'public') ILIKE 'public'
    AND private.is_account_publicly_visible(p.user_id)
    AND extensions.st_dwithin(
      p.location_geom,
      extensions.st_point(lng, lat)::extensions.geography,
      radius_meters
    )
    AND (filter_category IS NULL OR p.sub_category = filter_category)
    AND (filter_min_price IS NULL OR p.price >= filter_min_price)
    AND (filter_max_price IS NULL OR p.price <= filter_max_price)
    AND (filter_condition IS NULL OR p.condition = filter_condition)
  ORDER BY
    CASE WHEN sort_order = 'Price: Low to High' THEN p.price END ASC NULLS LAST,
    CASE WHEN sort_order = 'Price: High to Low' THEN p.price END DESC NULLS LAST,
    CASE WHEN sort_order = 'Newest' THEN p.created_at END DESC NULLS LAST,
    extensions.st_distance(
      p.location_geom,
      extensions.st_point(lng, lat)::extensions.geography
    ) ASC;
$function$;

-- This remains an intentionally public marketplace-search RPC, but it now runs
-- with the caller's privileges and is constrained by posts RLS.
REVOKE ALL ON FUNCTION public.search_posts_by_distance(
  double precision, double precision, double precision, text,
  double precision, double precision, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.search_posts_by_distance(
  double precision, double precision, double precision, text,
  double precision, double precision, text, text
) TO anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
