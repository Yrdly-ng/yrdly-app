-- The PostGIS extension may be installed in the extensions schema on clean
-- Supabase branches. Keep public first for existing production installations,
-- and include extensions so the RPC resolves geography and spatial functions.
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
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT *
  FROM public.posts
  WHERE
    category = 'For Sale'
    AND (is_sold IS FALSE OR is_sold IS NULL)
    AND location_geom IS NOT NULL
    AND st_dwithin(location_geom, st_point(lng, lat)::geography, radius_meters)
    AND (filter_category IS NULL OR sub_category = filter_category)
    AND (filter_min_price IS NULL OR price >= filter_min_price)
    AND (filter_max_price IS NULL OR price <= filter_max_price)
    AND (filter_condition IS NULL OR condition = filter_condition)
  ORDER BY
    CASE WHEN sort_order = 'Price: Low to High' THEN price END ASC NULLS LAST,
    CASE WHEN sort_order = 'Price: High to Low' THEN price END DESC NULLS LAST,
    CASE WHEN sort_order = 'Newest' THEN created_at END DESC NULLS LAST,
    st_distance(location_geom, st_point(lng, lat)::geography) ASC;
$$;
