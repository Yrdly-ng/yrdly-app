-- Versioned baseline objects used by the legacy security migrations.
-- These tables predate the repository's migration history in production.
-- IF NOT EXISTS keeps this migration harmless on the production schema while
-- allowing empty Supabase Preview branches to replay the subsequent policies.

CREATE TABLE IF NOT EXISTS public.alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  subject_name text,
  subject_age integer,
  subject_photo_url text,
  last_seen_address text,
  radius_km integer,
  contact_info text,
  source text,
  is_resolved boolean DEFAULT false,
  resolved_at timestamptz,
  created_at timestamptz DEFAULT now(),
  created_by uuid,
  expires_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL,
  opened_by uuid NOT NULL,
  dispute_reason text NOT NULL,
  buyer_evidence jsonb,
  seller_evidence jsonb,
  admin_notes text,
  resolution text,
  status text NOT NULL DEFAULT 'open',
  resolved_by uuid,
  refund_amount numeric,
  seller_amount numeric,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  resolved_at timestamptz,
  provider_submission_status text NOT NULL DEFAULT 'pending',
  provider_submission_error text,
  provider_seller_reply_status text NOT NULL DEFAULT 'pending',
  provider_seller_reply_error text
);

CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_ids uuid[] NOT NULL DEFAULT '{}',
  last_message_id uuid,
  last_message_text text,
  last_message_sender_id uuid,
  last_message_timestamp timestamptz,
  last_message_is_read boolean,
  last_message_read_by uuid[],
  typing jsonb DEFAULT '{}'::jsonb,
  type text,
  item_id uuid,
  item_title text,
  item_image text,
  item_price numeric,
  business_id uuid,
  business_name text,
  business_logo text,
  context jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  deleted_by uuid[],
  title text,
  avatar_url text,
  created_by uuid,
  admin_ids uuid[] DEFAULT '{}',
  invite_code text,
  is_invite_link_active boolean NOT NULL DEFAULT false,
  description text,
  members_can_invite boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  sender_id uuid NOT NULL,
  text text,
  image_url text,
  timestamp timestamptz DEFAULT now(),
  is_read boolean DEFAULT false,
  read_by uuid[],
  created_at timestamptz DEFAULT now(),
  video_url text,
  media_url text,
  media_type text,
  deleted_by uuid[],
  delivered_by uuid[] NOT NULL DEFAULT '{}',
  message_type text NOT NULL DEFAULT 'text',
  system_event jsonb,
  deleted_for_everyone_at timestamptz,
  deleted_for_everyone_by uuid,
  reply_to_message_id uuid
);

-- Legacy administrator session registry referenced by later security hardening.
CREATE TABLE IF NOT EXISTS public.admin_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_token text NOT NULL UNIQUE,
  ip_address text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
