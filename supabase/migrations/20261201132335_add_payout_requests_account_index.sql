-- Frequently queried payout requests by seller-account linkage.
-- Production stats showed 156 rows and 1,334 sequential scans; no index
-- previously led with account_id.
CREATE INDEX IF NOT EXISTS idx_payout_requests_account_id
  ON public.payout_requests (account_id);
