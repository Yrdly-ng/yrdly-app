-- A historical marketplace index uses funds_held as an escrow status.
-- Add it before that migration is replayed on clean preview databases.
ALTER TYPE public.escrow_status ADD VALUE IF NOT EXISTS 'funds_held';
