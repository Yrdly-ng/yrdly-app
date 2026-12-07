-- The posts and comments tables predate the versioned migration history.
-- Restore their stable baseline before the historical PostGIS migration alters posts.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'post_category' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.post_category AS ENUM ('General', 'Event', 'For Sale', 'Business', 'Giveaway');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  author_name text NOT NULL,
  author_image text,
  text text NOT NULL,
  description text,
  image_url text,
  image_urls text[],
  "timestamp" timestamptz DEFAULT now(),
  comment_count integer DEFAULT 0,
  category public.post_category NOT NULL,
  title text,
  event_date text,
  event_time text,
  event_link text,
  event_location jsonb,
  attendees text[] DEFAULT '{}',
  price numeric,
  liked_by uuid[] DEFAULT '{}',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  is_sold boolean DEFAULT false,
  sold_to_user_id uuid,
  sold_at timestamptz,
  transaction_id uuid,
  author_location jsonb,
  location jsonb,
  state text,
  lga text,
  ward text,
  video_thumbnail_url text,
  image_width numeric,
  image_height numeric,
  sub_category text,
  condition text,
  negotiable boolean DEFAULT false,
  view_count integer DEFAULT 0,
  share_count integer DEFAULT 0,
  visibility text DEFAULT 'public',
  video_urls text[],
  lat double precision,
  lng double precision,
  moderation_status text NOT NULL DEFAULT 'approved',
  is_edited boolean DEFAULT false,
  daily_prompt_id uuid,
  daily_challenge_id uuid
);

CREATE TABLE IF NOT EXISTS public.comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  post_id uuid,
  author_name text NOT NULL,
  author_image text,
  text text NOT NULL,
  "timestamp" timestamptz DEFAULT now(),
  parent_id uuid,
  reactions jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  like_count integer DEFAULT 0,
  moderation_hidden boolean NOT NULL DEFAULT false
);

-- Legacy post-comment reactions were present in production but absent from the
-- checked-in migration history. Restore the composite-key table before later
-- engagement-guard migrations attach their triggers.
CREATE TABLE IF NOT EXISTS public.comment_likes (
  comment_id uuid NOT NULL REFERENCES public.comments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (comment_id, user_id)
);

-- Restore the legacy saved-post relation before later advisor migrations index it.
CREATE TABLE IF NOT EXISTS public.post_bookmarks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  user_id uuid NOT NULL,
  post_id uuid NOT NULL,
  UNIQUE (user_id, post_id)
);
ALTER TABLE public.post_bookmarks ENABLE ROW LEVEL SECURITY;
