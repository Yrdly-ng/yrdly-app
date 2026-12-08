BEGIN;
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS last_activity_at timestamptz;

UPDATE public.communities c
SET last_activity_at = activity.last_activity_at
FROM (
  SELECT community_id, max(created_at) AS last_activity_at
  FROM (
    SELECT community_id, created_at FROM public.community_posts WHERE moderation_status='approved'
    UNION ALL
    SELECT community_id, created_at FROM public.community_comments WHERE moderation_status='approved'
  ) activity_rows
  GROUP BY community_id
) activity
WHERE activity.community_id=c.id;

CREATE OR REPLACE FUNCTION private.sync_community_last_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  affected_community uuid;
BEGIN
  IF TG_OP='DELETE' THEN
    affected_community := OLD.community_id;
  ELSE
    affected_community := NEW.community_id;
  END IF;

  UPDATE public.communities c
  SET last_activity_at = (
    SELECT max(activity_at)
    FROM (
      SELECT max(p.created_at) AS activity_at
      FROM public.community_posts p
      WHERE p.community_id=affected_community AND p.moderation_status='approved'
      UNION ALL
      SELECT max(cm.created_at) AS activity_at
      FROM public.community_comments cm
      WHERE cm.community_id=affected_community AND cm.moderation_status='approved'
    ) activity
  )
  WHERE c.id=affected_community;

  IF TG_OP='UPDATE' AND OLD.community_id IS DISTINCT FROM NEW.community_id THEN
    UPDATE public.communities c
    SET last_activity_at = (
      SELECT max(activity_at)
      FROM (
        SELECT max(p.created_at) AS activity_at
        FROM public.community_posts p
        WHERE p.community_id=OLD.community_id AND p.moderation_status='approved'
        UNION ALL
        SELECT max(cm.created_at) AS activity_at
        FROM public.community_comments cm
        WHERE cm.community_id=OLD.community_id AND cm.moderation_status='approved'
      ) activity
    )
    WHERE c.id=OLD.community_id;
  END IF;

  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_community_last_activity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_sync_community_post_activity ON public.community_posts;
CREATE TRIGGER tr_sync_community_post_activity
AFTER INSERT OR UPDATE OF moderation_status, created_at, community_id OR DELETE
ON public.community_posts
FOR EACH ROW EXECUTE FUNCTION private.sync_community_last_activity();

DROP TRIGGER IF EXISTS tr_sync_community_comment_activity ON public.community_comments;
CREATE TRIGGER tr_sync_community_comment_activity
AFTER INSERT OR UPDATE OF moderation_status, created_at, community_id OR DELETE
ON public.community_comments
FOR EACH ROW EXECUTE FUNCTION private.sync_community_last_activity();

COMMENT ON COLUMN public.communities.last_activity_at IS 'Most recent approved post or comment timestamp; null when the community has no approved activity.';
COMMIT;
