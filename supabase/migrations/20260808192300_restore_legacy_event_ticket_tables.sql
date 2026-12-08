-- Restore the legacy event and ticket tables that predate the versioned
-- migration history. These stable base objects must exist before the 20261003
-- launch/security migrations add refund, payment and check-in protections.
-- The public_profile_data foreign keys are intentionally added by the later
-- profile-isolation migration; these base references match the legacy users FK.

CREATE TABLE IF NOT EXISTS public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  category text NOT NULL DEFAULT 'General',
  cover_image_url text,
  location_address text,
  location_online boolean DEFAULT false,
  online_link text,
  lat numeric,
  lng numeric,
  ward text,
  lga text,
  state text,
  start_time timestamptz NOT NULL,
  end_time timestamptz,
  timezone text NOT NULL DEFAULT 'Africa/Lagos',
  status text NOT NULL DEFAULT 'DRAFT',
  visibility text NOT NULL DEFAULT 'PUBLIC',
  payout_mode text NOT NULL DEFAULT 'POST_EVENT',
  payout_released_at timestamptz,
  payment_subaccount_id text,
  published_at timestamptz,
  scheduled_publish_at timestamptz,
  attendee_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  share_count integer DEFAULT 0,
  image_urls text[] DEFAULT '{}',
  video_urls text[],
  moderation_status text NOT NULL DEFAULT 'approved',
  is_archived boolean DEFAULT false,
  location_geom extensions.geography
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_status_check' AND conrelid = 'public.events'::regclass) THEN
    ALTER TABLE public.events ADD CONSTRAINT events_status_check
      CHECK (status = ANY (ARRAY['DRAFT','PUBLISHED','CANCELLED','COMPLETED']));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_visibility_check' AND conrelid = 'public.events'::regclass) THEN
    ALTER TABLE public.events ADD CONSTRAINT events_visibility_check
      CHECK (visibility = ANY (ARRAY['PUBLIC','WARD_ONLY','LGA_ONLY','UNLISTED']));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_payout_mode_check' AND conrelid = 'public.events'::regclass) THEN
    ALTER TABLE public.events ADD CONSTRAINT events_payout_mode_check
      CHECK (payout_mode = ANY (ARRAY['INSTANT','POST_EVENT']));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_moderation_status_check' AND conrelid = 'public.events'::regclass) THEN
    ALTER TABLE public.events ADD CONSTRAINT events_moderation_status_check
      CHECK (moderation_status = ANY (ARRAY['pending','approved','rejected','moderation_error']));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.ticket_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  price numeric NOT NULL DEFAULT 0,
  capacity integer,
  sold integer NOT NULL DEFAULT 0,
  is_visible boolean NOT NULL DEFAULT true,
  sale_ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ticket_tiers_price_check CHECK (price >= 0)
);

CREATE TABLE IF NOT EXISTS public.tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  tier_id uuid NOT NULL REFERENCES public.ticket_tiers(id) ON DELETE CASCADE,
  attendee_name text NOT NULL,
  attendee_email text NOT NULL,
  attendee_phone text,
  status text NOT NULL DEFAULT 'PAID'
    CHECK (status = ANY (ARRAY['PAID','USED','REFUNDED','CANCELLED'])),
  payment_tx_ref text,
  payment_provider_ref text,
  amount_paid numeric NOT NULL DEFAULT 0,
  scanned_at timestamptz,
  scanned_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ticket_code text NOT NULL UNIQUE,
  qr_data text,
  expires_at timestamptz,
  is_archived boolean DEFAULT false,
  is_used boolean NOT NULL DEFAULT false,
  checked_in boolean NOT NULL DEFAULT false,
  checked_in_at timestamptz
);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
