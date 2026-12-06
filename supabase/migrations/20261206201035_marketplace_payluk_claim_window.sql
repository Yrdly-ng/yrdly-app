ALTER TABLE public.escrow_transactions
  ADD COLUMN IF NOT EXISTS payluk_claim_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS payluk_claim_available_at timestamptz;

COMMENT ON COLUMN public.escrow_transactions.payluk_claim_started_at IS
  'One-time checkpoint for the Payluk seller claim request; prevents duplicate claims while the provider dispute window is open.';
COMMENT ON COLUMN public.escrow_transactions.payluk_claim_available_at IS
  'Provider-derived timestamp when Payluk permits the seller to request a claim.';
