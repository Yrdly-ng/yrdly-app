-- Blog CMS for the YRDLY marketing site.
-- Public visitors can read published posts only. Writers must be listed in
-- public.blog_editors; there is no client write path for anyone else.

CREATE TABLE public.blog_editors (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION private.is_blog_editor()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.blog_editors WHERE user_id = (SELECT auth.uid())) $$;
REVOKE ALL ON FUNCTION private.is_blog_editor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_blog_editor() TO anon, authenticated;

CREATE TABLE public.blog_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 120),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 5 AND 200),
  excerpt text NOT NULL CHECK (length(btrim(excerpt)) BETWEEN 20 AND 400),
  category text NOT NULL CHECK (length(btrim(category)) BETWEEN 2 AND 60),
  read_time text NOT NULL DEFAULT '5 min read' CHECK (length(read_time) <= 30),
  cover_image text NOT NULL DEFAULT '/images/market.jpg' CHECK (cover_image ~ '^/images/[A-Za-z0-9._-]+$'),
  author_name text NOT NULL DEFAULT 'The YRDLY Team' CHECK (length(btrim(author_name)) BETWEEN 2 AND 80),
  author_role text NOT NULL DEFAULT 'Editorial' CHECK (length(btrim(author_role)) BETWEEN 2 AND 80),
  intro text NOT NULL CHECK (length(btrim(intro)) >= 40),
  sections jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sections) = 'array' AND jsonb_array_length(sections) <= 20),
  conclusion text NOT NULL CHECK (length(btrim(conclusion)) >= 20),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'draft' OR published_at IS NOT NULL)
);
CREATE INDEX blog_posts_published_idx ON public.blog_posts (published_at DESC) WHERE status = 'published';
CREATE INDEX blog_posts_created_by_idx ON public.blog_posts (created_by);

CREATE OR REPLACE FUNCTION private.blog_posts_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.status = 'published' AND NEW.published_at IS NULL THEN NEW.published_at := now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER blog_posts_touch BEFORE INSERT OR UPDATE ON public.blog_posts
  FOR EACH ROW EXECUTE FUNCTION private.blog_posts_touch();

ALTER TABLE public.blog_editors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blog_posts ENABLE ROW LEVEL SECURITY;

-- Editors may see only their own allow-list row; rows are managed by admins in SQL.
CREATE POLICY blog_editors_read_own ON public.blog_editors FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY blog_posts_public_read ON public.blog_posts FOR SELECT TO anon, authenticated
  USING (status = 'published' AND published_at <= now());
CREATE POLICY blog_posts_editor_read ON public.blog_posts FOR SELECT TO authenticated
  USING ((SELECT private.is_blog_editor()));
CREATE POLICY blog_posts_editor_insert ON public.blog_posts FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_blog_editor()));
CREATE POLICY blog_posts_editor_update ON public.blog_posts FOR UPDATE TO authenticated
  USING ((SELECT private.is_blog_editor())) WITH CHECK ((SELECT private.is_blog_editor()));
CREATE POLICY blog_posts_editor_delete ON public.blog_posts FOR DELETE TO authenticated
  USING ((SELECT private.is_blog_editor()));

-- Keep the platform-wide maintenance switch effective on the new tables.
CREATE POLICY yrdly_global_app_access_gate ON public.blog_editors AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING ((SELECT private.app_access_is_enabled())) WITH CHECK ((SELECT private.app_access_is_enabled()));
CREATE POLICY yrdly_global_app_access_gate ON public.blog_posts AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING ((SELECT private.app_access_is_enabled())) WITH CHECK ((SELECT private.app_access_is_enabled()));

REVOKE ALL ON public.blog_editors, public.blog_posts FROM anon, authenticated;
GRANT SELECT ON public.blog_posts TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.blog_posts TO authenticated;
GRANT SELECT ON public.blog_editors TO authenticated;
