-- Restore the legacy moderation queue before the communities migration
-- extends its table_name constraint to include community content.

CREATE TABLE IF NOT EXISTS public.moderation_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id uuid NOT NULL,
  table_name text NOT NULL
    CHECK (table_name = ANY (ARRAY['posts','events','businesses','catalog_items','users'])),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status = ANY (ARRAY['pending','approved','rejected','moderation_error'])),
  reason text,
  text_content text,
  image_urls text[],
  created_at timestamptz DEFAULT now(),
  reviewed_at timestamptz,
  reviewer_id uuid REFERENCES public.users(id),
  notes text
);

ALTER TABLE public.moderation_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can update moderation queue" ON public.moderation_queue;
CREATE POLICY "Admins can update moderation queue" ON public.moderation_queue FOR UPDATE
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_admin = true));

DROP POLICY IF EXISTS "Admins can view moderation queue" ON public.moderation_queue;
CREATE POLICY "Admins can view moderation queue" ON public.moderation_queue FOR SELECT
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_admin = true));

DROP POLICY IF EXISTS "Users can insert moderation queue items" ON public.moderation_queue;
CREATE POLICY "Users can insert moderation queue items" ON public.moderation_queue FOR INSERT
WITH CHECK (auth.uid() = user_id);
