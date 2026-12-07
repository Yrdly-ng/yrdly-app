-- Marketplace indexes include these lifecycle values. Add them before the
-- historical safety and escrow concurrency migrations are replayed.
ALTER TYPE public.escrow_status ADD VALUE IF NOT EXISTS 'funds_held';
ALTER TYPE public.escrow_status ADD VALUE IF NOT EXISTS 'processing';
ALTER TYPE public.escrow_status ADD VALUE IF NOT EXISTS 'reconciliation_required';
