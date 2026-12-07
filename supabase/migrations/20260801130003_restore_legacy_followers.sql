-- Restore the legacy social follow graph before feed visibility policies
-- and account-visibility helpers reference it.

CREATE TABLE IF NOT EXISTS public.followers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  following_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  CONSTRAINT followers_follower_id_following_id_key UNIQUE (follower_id, following_id)
);

ALTER TABLE public.followers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Followers are viewable by everyone" ON public.followers;
CREATE POLICY "Followers are viewable by everyone" ON public.followers FOR SELECT USING (true);

DROP POLICY IF EXISTS "Users can delete their own follows" ON public.followers;
CREATE POLICY "Users can delete their own follows" ON public.followers FOR DELETE
USING (auth.uid() = follower_id);

DROP POLICY IF EXISTS "Users can insert their own follows" ON public.followers;
CREATE POLICY "Users can insert their own follows" ON public.followers FOR INSERT
WITH CHECK (auth.uid() = follower_id);

DROP POLICY IF EXISTS "Users can remove their followers" ON public.followers;
CREATE POLICY "Users can remove their followers" ON public.followers FOR DELETE
USING (auth.uid() = following_id);
