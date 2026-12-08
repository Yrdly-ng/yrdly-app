-- Seller payout accounts predate the repository's migration history.
-- Restore the base table so the Paystack subaccount migration can be replayed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'account_type' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.account_type AS ENUM ('bank_account', 'mobile_money', 'digital_wallet');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'verification_status' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.verification_status AS ENUM ('pending', 'verified', 'rejected', 'expired');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'verification_level' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.verification_level AS ENUM ('basic', 'bank_account', 'identity', 'address');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.seller_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  account_type public.account_type NOT NULL,
  account_details jsonb NOT NULL,
  verification_status public.verification_status NOT NULL DEFAULT 'pending',
  verification_level public.verification_level NOT NULL DEFAULT 'basic',
  is_primary boolean DEFAULT false,
  is_active boolean DEFAULT true,
  verified_at timestamptz,
  rejected_reason text,
  verification_data jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  flutterwave_subaccount_id text,
  payout_enabled boolean DEFAULT false,
  account_updated_at timestamptz
);
