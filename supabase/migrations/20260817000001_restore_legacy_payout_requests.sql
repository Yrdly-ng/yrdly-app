-- Restore the legacy payout request ledger before payout-reservation and
-- automatic-recovery migrations add their attempt and reconciliation fields.
-- Existing production tables are left unchanged by CREATE TABLE IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS public.payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  account_id uuid REFERENCES public.seller_accounts(id) ON DELETE CASCADE,
  amount numeric NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status = ANY (ARRAY['pending','processing','completed','failed','cancelled'])),
  requested_at timestamptz DEFAULT now(),
  processed_at timestamptz,
  failure_reason text,
  transaction_reference text
);

ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;
