-- Restore private chat media buckets before the media-access hardening
-- migration validates and locks down their ownership-aware storage policies.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('chat-images', 'chat-images', false, 10485760,
    ARRAY['image/jpeg','image/png','image/gif','image/webp','image/heic','image/heif','image/avif']::text[]),
  ('chat-videos', 'chat-videos', false, 15728640,
    ARRAY['video/mp4','video/webm','video/quicktime']::text[])
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- The group-chat deletion trigger relies on this function. It is defined here
-- before later security migrations revoke direct execution from client roles.
CREATE OR REPLACE FUNCTION public.reset_conversation_deleted_by()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.conversations
  SET deleted_by = '{}'::text[],
      updated_at = NOW()
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$function$;
