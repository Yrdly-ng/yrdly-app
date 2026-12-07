-- The user profile table predates the repository migration history.
-- Restore its stable base columns before legacy RLS policies and later
-- additive migrations run in clean Supabase Preview environments.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'onboarding_step' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.onboarding_step AS ENUM (
      'signup', 'email_verification', 'profile_setup', 'welcome', 'tour', 'completed'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  email text,
  username text,
  avatar_url text,
  bio text,
  location jsonb,
  friends uuid[] DEFAULT '{}',
  blocked_users uuid[] DEFAULT '{}',
  notification_settings jsonb DEFAULT '{"comments":true,"messages":true,"postLikes":true,"postUpdates":true,"dailyPrompts":true,"eventInvites":true,"friendRequests":true}'::jsonb,
  is_online boolean DEFAULT false,
  last_seen timestamptz,
  onboarding_status public.onboarding_step DEFAULT 'signup',
  profile_completed boolean DEFAULT false,
  onboarding_completed_at timestamptz,
  tour_completed boolean DEFAULT false,
  welcome_message_sent boolean DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  interests text[] DEFAULT '{}',
  share_location boolean DEFAULT true,
  current_location jsonb,
  location_updated_at timestamptz,
  is_admin boolean NOT NULL DEFAULT false,
  email_reminders_enabled boolean NOT NULL DEFAULT true,
  digest_reminder_sent_at timestamptz,
  role text NOT NULL DEFAULT 'user',
  discoverable boolean NOT NULL DEFAULT true,
  legal_name text,
  review_count integer DEFAULT 0,
  rating numeric DEFAULT 0,
  verified_seller boolean DEFAULT false,
  phone text,
  phone_verified boolean NOT NULL DEFAULT false,
  phone_verified_at timestamptz,
  delete_requested_at timestamptz,
  delete_requested boolean DEFAULT false,
  home_state text,
  home_lga text,
  home_ward text,
  home_lat double precision,
  home_lng double precision,
  no_show_count integer NOT NULL DEFAULT 0,
  late_cancellation_count integer NOT NULL DEFAULT 0,
  is_flagged boolean NOT NULL DEFAULT false,
  is_suspended boolean NOT NULL DEFAULT false,
  is_banned boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active',
  suspension_reason text,
  suspended_at timestamptz,
  nearby_enabled boolean NOT NULL DEFAULT false,
  payluk_customer_id text,
  account_erased_at timestamptz
);
