-- Reconstruct the escrow/catalog baseline that exists in production but was
-- never represented by an initial migration. Kept alongside the historical
-- additive migration so Supabase Preview can replay the complete local history.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'escrow_status' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.escrow_status AS ENUM (
      'pending', 'paid', 'shipped', 'delivered', 'completed', 'disputed',
      'cancelled', 'creating_escrow', 'reconciling', 'funds_held'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_method' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.payment_method AS ENUM ('card', 'bank_transfer', 'mobile_money', 'wallet');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.escrow_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id text NOT NULL,
  buyer_id uuid,
  seller_id uuid,
  amount numeric NOT NULL,
  commission numeric NOT NULL,
  total_amount numeric NOT NULL,
  seller_amount numeric NOT NULL,
  status public.escrow_status NOT NULL DEFAULT 'pending',
  payment_method public.payment_method NOT NULL,
  delivery_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  paid_at timestamptz,
  shipped_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  dispute_reason text,
  dispute_resolved_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  payment_reference text,
  payment_provider text DEFAULT 'flutterwave',
  flutterwave_tx_ref text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Production already has this field, but clean preview reconstruction did not.
ALTER TABLE public.escrow_transactions
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.catalog_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid,
  title text NOT NULL,
  description text,
  price numeric NOT NULL,
  images text[],
  category text,
  in_stock boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  quantity integer DEFAULT 1,
  inventory_count integer DEFAULT 0,
  moderation_status text NOT NULL DEFAULT 'approved'
    CHECK (moderation_status IN ('pending', 'approved', 'rejected', 'moderation_error'))
);
