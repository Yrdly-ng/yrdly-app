BEGIN;
CREATE OR REPLACE FUNCTION private.sync_community_last_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      JOIN public.community_posts parent ON parent.id=cm.post_id AND parent.moderation_status='approved'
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
        JOIN public.community_posts parent ON parent.id=cm.post_id AND parent.moderation_status='approved'
        WHERE cm.community_id=OLD.community_id AND cm.moderation_status='approved'
      ) activity
    )
    WHERE c.id=OLD.community_id;
  END IF;

  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$
;
UPDATE public.communities c
SET last_activity_at = (
  SELECT max(activity_at)
  FROM (
    SELECT max(p.created_at) AS activity_at
    FROM public.community_posts p
    WHERE p.community_id=c.id AND p.moderation_status='approved'
    UNION ALL
    SELECT max(cm.created_at) AS activity_at
    FROM public.community_comments cm
    JOIN public.community_posts parent ON parent.id=cm.post_id AND parent.moderation_status='approved'
    WHERE cm.community_id=c.id AND cm.moderation_status='approved'
  ) activity
);
COMMIT;
