-- The businesses table is part of the legacy production schema and is
-- referenced by the historical PostGIS migration before a base migration exists.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'business_mode' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.business_mode AS ENUM ('product', 'service', 'both');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name varchar NOT NULL,
  category varchar NOT NULL,
  description text,
  location jsonb NOT NULL,
  image_urls text[] DEFAULT '{}',
  rating numeric,
  review_count integer DEFAULT 0,
  hours text,
  phone text,
  email text,
  website text,
  owner_name text,
  owner_avatar text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  state text,
  lga text,
  ward text,
  admin_location jsonb,
  logo text,
  cover_image text,
  is_active boolean NOT NULL DEFAULT true,
  followers_count integer DEFAULT 0,
  view_count integer DEFAULT 0,
  logo_url text,
  lat double precision,
  lng double precision,
  moderation_status text NOT NULL DEFAULT 'approved',
  mode public.business_mode NOT NULL DEFAULT 'product',
  no_show_count integer NOT NULL DEFAULT 0,
  late_cancellation_count integer NOT NULL DEFAULT 0,
  is_flagged boolean NOT NULL DEFAULT false
);
