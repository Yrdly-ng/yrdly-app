-- Ticketing and safety alert tables are part of the legacy production schema.
-- Restore the pre-additive base columns before the later check-in/review migrations.
CREATE TABLE IF NOT EXISTS public.tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL,
  event_id uuid NOT NULL,
  tier_id uuid NOT NULL,
  attendee_name text NOT NULL,
  attendee_email text NOT NULL,
  attendee_phone text,
  status text NOT NULL DEFAULT 'CANCELLED',
  payment_tx_ref text,
  payment_provider_ref text,
  amount_paid numeric NOT NULL DEFAULT 0,
  scanned_at timestamptz,
  scanned_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ticket_code text NOT NULL,
  qr_data text,
  expires_at timestamptz,
  is_archived boolean DEFAULT false,
  refund_status text,
  refund_requested_at timestamptz,
  purchase_ticket_index integer,
  payment_provider text,
  settlement_mode text NOT NULL DEFAULT 'unknown',
  is_test_payment boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.safety_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  severity text NOT NULL,
  type text NOT NULL,
  area_name text NOT NULL,
  state text,
  lga text,
  ward text,
  action text,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  is_resolved boolean NOT NULL DEFAULT false,
  resolved_at timestamptz
);
