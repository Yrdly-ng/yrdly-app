BEGIN;

-- Group photos are public display assets, but only active group owners/admins
-- may upload or remove files for their own conversation.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('group-avatars', 'group-avatars', true, 5242880, ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = true, file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp'];

DROP POLICY IF EXISTS group_avatars_upload_admin ON storage.objects;
CREATE POLICY group_avatars_upload_admin ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'group-avatars'
  AND EXISTS (
    SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id::text = (storage.foldername(name))[1]
      AND cm.user_id = auth.uid()
      AND cm.status = 'active'
      AND cm.role IN ('owner', 'admin')
  )
);

DROP POLICY IF EXISTS group_avatars_update_admin ON storage.objects;
CREATE POLICY group_avatars_update_admin ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'group-avatars'
  AND EXISTS (
    SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id::text = (storage.foldername(name))[1]
      AND cm.user_id = auth.uid()
      AND cm.status = 'active'
      AND cm.role IN ('owner', 'admin')
  )
)
WITH CHECK (
  bucket_id = 'group-avatars'
  AND EXISTS (
    SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id::text = (storage.foldername(name))[1]
      AND cm.user_id = auth.uid()
      AND cm.status = 'active'
      AND cm.role IN ('owner', 'admin')
  )
);

DROP POLICY IF EXISTS group_avatars_delete_admin ON storage.objects;
CREATE POLICY group_avatars_delete_admin ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'group-avatars'
  AND EXISTS (
    SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id::text = (storage.foldername(name))[1]
      AND cm.user_id = auth.uid()
      AND cm.status = 'active'
      AND cm.role IN ('owner', 'admin')
  )
);

CREATE OR REPLACE FUNCTION public.set_group_avatar(
  p_conversation_id uuid,
  p_avatar_url text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  actor_role text;
BEGIN
  IF actor IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;

  SELECT cm.role INTO actor_role
  FROM public.conversation_members cm
  JOIN public.conversations c ON c.id = cm.conversation_id
  WHERE cm.conversation_id = p_conversation_id
    AND cm.user_id = actor
    AND cm.status = 'active'
    AND c.type = 'group';

  IF actor_role IS NULL OR actor_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only group owners and admins can change the group photo' USING ERRCODE = '42501';
  END IF;

  IF p_avatar_url IS NOT NULL AND (
    length(p_avatar_url) > 2048
    OR p_avatar_url NOT LIKE '%/storage/v1/object/public/group-avatars/' || p_conversation_id::text || '/%'
  ) THEN
    RAISE EXCEPTION 'Invalid group photo reference' USING ERRCODE = '22023';
  END IF;

  UPDATE public.conversations
  SET avatar_url = p_avatar_url,
      updated_at = now()
  WHERE id = p_conversation_id AND type = 'group';

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.set_group_avatar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_group_avatar(uuid, text) TO authenticated;

COMMIT;
