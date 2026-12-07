-- Restore legacy business reviews before integrity and aggregate migrations
-- create unique indexes and review triggers.

CREATE TABLE IF NOT EXISTS public.business_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  rating integer CHECK (rating >= 1 AND rating <= 5),
  comment text,
  created_at timestamptz DEFAULT now(),
  transaction_id uuid REFERENCES public.escrow_transactions(id) ON DELETE SET NULL,
  verified_purchase boolean DEFAULT false,
  CONSTRAINT check_verified_purchase CHECK (transaction_id IS NULL OR verified_purchase = true)
);

ALTER TABLE public.business_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view business reviews" ON public.business_reviews;
CREATE POLICY "Anyone can view business reviews" ON public.business_reviews FOR SELECT USING (true);

DROP POLICY IF EXISTS "Users can delete their own reviews" ON public.business_reviews;
CREATE POLICY "Users can delete their own reviews" ON public.business_reviews FOR DELETE
USING (auth.uid() = user_id AND created_at > now() - interval '24 hours');

CREATE INDEX IF NOT EXISTS idx_business_reviews_business_id ON public.business_reviews(business_id);
CREATE INDEX IF NOT EXISTS idx_business_reviews_user_id ON public.business_reviews(user_id);
