-- Secure group-chat foundation. This migration deliberately replaces the disabled
-- group-chat write paths with server-authorized membership and message operations.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS members_can_invite boolean NOT NULL DEFAULT false;

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS message_type text NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS system_event jsonb,
  ADD COLUMN IF NOT EXISTS deleted_for_everyone_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_for_everyone_by uuid REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.messages
  ADD CONSTRAINT messages_message_type_check
  CHECK (message_type IN ('user', 'system'));

-- Treat client-supplied timestamps and deletion/receipt markers as untrusted.
-- System messages are inserted only by the private SECURITY DEFINER helper.
CREATE OR REPLACE FUNCTION private.guard_message_receipts()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF current_user IN ('postgres','supabase_admin') OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.message_type, 'user') <> 'user' OR NEW.system_event IS NOT NULL THEN
      RAISE EXCEPTION 'System messages are server-generated' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := now();
    NEW.timestamp := now();
    NEW.message_type := 'user';
    NEW.system_event := NULL;
    NEW.deleted_by := '{}'::text[];
    NEW.deleted_for_everyone_at := NULL;
    NEW.deleted_for_everyone_by := NULL;
    NEW.delivered_by := '{}'::text[];
    NEW.read_by := '{}'::text[];
    NEW.is_read := false;
  ELSE
    IF NEW.delivered_by IS DISTINCT FROM OLD.delivered_by THEN
      RAISE EXCEPTION 'Delivery receipts require recipient acknowledgement' USING ERRCODE = '42501';
    END IF;
    IF NEW.is_read IS DISTINCT FROM OLD.is_read AND auth.uid() = OLD.sender_id THEN
      RAISE EXCEPTION 'Senders cannot acknowledge their own messages' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- System messages are immutable even though participants can update their own
-- message text and per-user read/delete receipts through the existing policy.
CREATE OR REPLACE FUNCTION public.check_message_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF auth.role() = 'service_role' OR current_user IN ('postgres','supabase_admin') THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['text','content','image_url','video_url','media_url','media_type','read_by','deleted_by','is_read','updated_at','edited_at'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['text','content','image_url','video_url','media_url','media_type','read_by','deleted_by','is_read','updated_at','edited_at']) THEN
    RAISE EXCEPTION 'Message identity is immutable' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(OLD.message_type, 'user') = 'system'
    AND ROW(NEW.text, to_jsonb(NEW)->'content', NEW.image_url, NEW.video_url, NEW.media_url, NEW.media_type)
      IS DISTINCT FROM
        ROW(OLD.text, to_jsonb(OLD)->'content', OLD.image_url, OLD.video_url, OLD.media_url, OLD.media_type) THEN
    RAISE EXCEPTION 'System messages are immutable' USING ERRCODE = '42501';
  END IF;

  IF ROW(NEW.text,to_jsonb(NEW)->'content',NEW.image_url,NEW.video_url,NEW.media_url,NEW.media_type) IS DISTINCT FROM
     ROW(OLD.text,to_jsonb(OLD)->'content',OLD.image_url,OLD.video_url,OLD.media_url,OLD.media_type) THEN
    IF OLD.sender_id IS DISTINCT FROM auth.uid() OR OLD.created_at < now() - interval '15 minutes' THEN
      RAISE EXCEPTION 'Only the sender can edit recent content' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF ARRAY(SELECT x FROM unnest(COALESCE(NEW.read_by,'{}'::text[])) x WHERE x <> auth.uid()::text ORDER BY x)
      IS DISTINCT FROM ARRAY(SELECT x FROM unnest(COALESCE(OLD.read_by,'{}'::text[])) x WHERE x <> auth.uid()::text ORDER BY x)
    OR ARRAY(SELECT x FROM unnest(COALESCE(NEW.deleted_by,'{}'::text[])) x WHERE x <> auth.uid()::text ORDER BY x)
      IS DISTINCT FROM ARRAY(SELECT x FROM unnest(COALESCE(OLD.deleted_by,'{}'::text[])) x WHERE x <> auth.uid()::text ORDER BY x) THEN
    RAISE EXCEPTION 'Read and deletion markers belong to each participant' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

-- Permit a dedicated notification type for users added to a group chat.
ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (
    (
      type = ANY (ARRAY[
        'friend_request'::text, 'friend_request_accepted'::text, 'friend_request_declined'::text,
        'message'::text, 'message_reaction'::text, 'post_like'::text, 'post_comment'::text,
        'post_share'::text, 'event_invite'::text, 'event_reminder'::text, 'event_cancelled'::text,
        'event_updated'::text, 'marketplace_item_sold'::text, 'marketplace_item_interest'::text,
        'marketplace_message'::text, 'community_update'::text, 'system_announcement'::text,
        'welcome'::text, 'profile_view'::text, 'mention'::text, 'payment_successful'::text,
        'item_shipped'::text, 'delivery_confirmed'::text, 'funds_released'::text, 'dispute_opened'::text,
        'dispute_resolved'::text, 'payout_processed'::text, 'payout_failed'::text,
        'catalog_item_inquiry'::text, 'business_review_received'::text, 'catalog_item_out_of_stock'::text,
        'new_follower'::text
      ])
    )
    OR type = 'event_team_invite'::text
    OR type = 'ticket_purchase'::text
    OR type = ANY ('{booking_requested,booking_confirmed,booking_cancelled,booking_no_show,quote_estimated,quote_converted,appeal_decided}'::text[])
    OR type = 'ticket_confirmed'::text
    OR type = 'daily_challenge_reward'::text
    OR type = 'group_invite'::text
  );

CREATE TABLE IF NOT EXISTS public.conversation_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left', 'removed')),
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  removed_at timestamptz,
  removed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  muted_until timestamptz,
  UNIQUE (conversation_id, user_id)
);

-- Preserve the two legacy group conversations and their existing participants.
-- The original creator becomes owner; legacy admin_ids remain admins.
INSERT INTO public.conversation_members (
  conversation_id, user_id, role, status, added_by, joined_at
)
SELECT
  c.id,
  participant.user_id,
  CASE
    WHEN participant.user_id = c.created_by THEN 'owner'
    WHEN participant.user_id::text = ANY(COALESCE(c.admin_ids, '{}'::text[])) THEN 'admin'
    ELSE 'member'
  END,
  'active',
  CASE WHEN participant.user_id = c.created_by THEN NULL ELSE c.created_by END,
  COALESCE(c.created_at, now())
FROM public.conversations c
CROSS JOIN LATERAL unnest(COALESCE(c.participant_ids, '{}'::uuid[])) AS participant(user_id)
WHERE c.type = 'group'
ON CONFLICT (conversation_id, user_id) DO NOTHING;

-- Retire legacy short invite codes; only hashed, expiring, capped invite tokens
-- are valid for the restored group-chat experience.
UPDATE public.conversations
SET invite_code = NULL, is_invite_link_active = false
WHERE type = 'group';

CREATE INDEX IF NOT EXISTS conversation_members_user_status_idx
  ON public.conversation_members(user_id, status, conversation_id);
CREATE INDEX IF NOT EXISTS conversation_members_conversation_status_idx
  ON public.conversation_members(conversation_id, status, role);

CREATE TABLE IF NOT EXISTS public.group_chat_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  max_uses integer,
  use_count integer NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  CONSTRAINT group_chat_invites_max_uses_check CHECK (max_uses IS NULL OR max_uses BETWEEN 1 AND 100),
  CONSTRAINT group_chat_invites_use_count_check CHECK (use_count >= 0)
);
CREATE INDEX IF NOT EXISTS group_chat_invites_conversation_idx
  ON public.group_chat_invites(conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.group_chat_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  target_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  action text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS group_chat_audit_log_conversation_idx
  ON public.group_chat_audit_log(conversation_id, created_at DESC);

ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_chat_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_chat_audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.conversation_members FROM anon, authenticated;
REVOKE ALL ON public.group_chat_invites FROM anon, authenticated;
REVOKE ALL ON public.group_chat_audit_log FROM anon, authenticated;
GRANT SELECT ON public.conversation_members TO authenticated;
GRANT SELECT ON public.group_chat_invites TO authenticated;
GRANT SELECT ON public.group_chat_audit_log TO authenticated;

CREATE OR REPLACE FUNCTION public.is_group_chat_member(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_current_session_active()
    AND EXISTS (
      SELECT 1
      FROM public.conversation_members cm
      JOIN public.conversations c ON c.id = cm.conversation_id
      WHERE cm.conversation_id = p_conversation_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
        AND c.type = 'group'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_group_chat_admin(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_current_session_active()
    AND EXISTS (
      SELECT 1
      FROM public.conversation_members cm
      JOIN public.conversations c ON c.id = cm.conversation_id
      WHERE cm.conversation_id = p_conversation_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
        AND cm.role IN ('owner', 'admin')
        AND c.type = 'group'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_group_chat_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversations c
    WHERE c.id = p_conversation_id
      AND c.type = 'group'
  );
$$;

CREATE POLICY conversation_members_select_active
  ON public.conversation_members
  FOR SELECT TO authenticated
  USING (public.is_group_chat_member(conversation_id));

CREATE POLICY group_chat_invites_select_authorized
  ON public.group_chat_invites
  FOR SELECT TO authenticated
  USING (public.is_group_chat_admin(conversation_id) OR (created_by = auth.uid() AND public.is_group_chat_member(conversation_id)));

CREATE POLICY group_chat_audit_log_select_admins
  ON public.group_chat_audit_log
  FOR SELECT TO authenticated
  USING (public.is_group_chat_admin(conversation_id));

-- Group membership is the source of truth. These restrictive guards prevent a
-- stale legacy participant_ids array from granting access after a member leaves.
CREATE POLICY group_conversations_active_member_guard
  ON public.conversations
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING (type IS DISTINCT FROM 'group' OR public.is_group_chat_member(id));

CREATE POLICY group_messages_active_member_guard
  ON public.messages
  AS RESTRICTIVE
  FOR ALL TO authenticated
  USING (
    NOT public.is_group_chat_conversation(conversation_id)
    OR public.is_group_chat_member(conversation_id)
  )
  WITH CHECK (
    NOT public.is_group_chat_conversation(conversation_id)
    OR public.is_group_chat_member(conversation_id)
  );

CREATE OR REPLACE FUNCTION private.insert_group_system_message(
  p_conversation_id uuid,
  p_actor_id uuid,
  p_event text,
  p_text text,
  p_target_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_message_id uuid;
BEGIN
  INSERT INTO public.messages (
    conversation_id, sender_id, text, created_at, timestamp,
    message_type, system_event
  )
  VALUES (
    p_conversation_id, p_actor_id, p_text, now(), now(),
    'system',
    jsonb_build_object('event', p_event, 'target_user_id', p_target_user_id)
  )
  RETURNING id INTO v_message_id;
  RETURN v_message_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_group_conversation(
  p_title text,
  p_description text DEFAULT NULL,
  p_member_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_members uuid[];
  v_participants uuid[];
  v_conversation_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(cardinality(p_member_ids), 0) > 99 THEN
    RAISE EXCEPTION 'A group can have at most 100 members';
  END IF;
  IF length(btrim(coalesce(p_title, ''))) < 2 OR length(btrim(p_title)) > 60 THEN
    RAISE EXCEPTION 'Group name must be between 2 and 60 characters';
  END IF;
  IF length(btrim(coalesce(p_description, ''))) > 300 THEN
    RAISE EXCEPTION 'Group description cannot exceed 300 characters';
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(COALESCE(p_member_ids, '{}'::uuid[])) AS ids(x)
    WHERE x IS NOT NULL AND x <> v_user_id
    ORDER BY x
  ) INTO v_members;

  IF cardinality(v_members) < 1 THEN
    RAISE EXCEPTION 'Select at least one friend to create a group';
  END IF;
  IF cardinality(v_members) > 99 THEN
    RAISE EXCEPTION 'A group can have at most 100 members';
  END IF;

  IF EXISTS (
    SELECT 1 FROM unnest(v_members) AS ids(member_id)
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.followers f1
      JOIN public.followers f2
        ON f2.follower_id = ids.member_id AND f2.following_id = v_user_id
      WHERE f1.follower_id = v_user_id AND f1.following_id = ids.member_id
    )
  ) THEN
    RAISE EXCEPTION 'You can add only mutual connections to a new group';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_members) AS ids(member_id)
    JOIN public.users u ON u.id = ids.member_id
    WHERE COALESCE(u.is_banned, false)
       OR COALESCE(u.is_suspended, false)
       OR COALESCE(u.status, 'active') <> 'active'
  ) THEN
    RAISE EXCEPTION 'One or more selected people cannot join a group';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_members) AS ids(member_id)
    JOIN public.user_blocks b
      ON (b.blocker_id = v_user_id AND b.blocked_id = ids.member_id)
      OR (b.blocker_id = ids.member_id AND b.blocked_id = v_user_id)
  ) THEN
    RAISE EXCEPTION 'A blocked relationship prevents this group invitation';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_members) AS first_member(member_id)
    JOIN unnest(v_members) AS second_member(member_id)
      ON first_member.member_id < second_member.member_id
    JOIN public.user_blocks b
      ON (b.blocker_id = first_member.member_id AND b.blocked_id = second_member.member_id)
      OR (b.blocker_id = second_member.member_id AND b.blocked_id = first_member.member_id)
  ) THEN
    RAISE EXCEPTION 'Blocked users cannot be added to the same group';
  END IF;

  v_participants := ARRAY[v_user_id] || v_members;

  INSERT INTO public.conversations (
    type, participant_ids, title, description, created_by, admin_ids,
    members_can_invite, created_at, updated_at, deleted_by
  )
  VALUES (
    'group', v_participants, btrim(p_title), NULLIF(btrim(coalesce(p_description, '')), ''),
    v_user_id, '{}'::text[], false, now(), now(), '{}'::text[]
  )
  RETURNING id INTO v_conversation_id;

  INSERT INTO public.conversation_members(conversation_id, user_id, role, status, added_by)
  VALUES (v_conversation_id, v_user_id, 'owner', 'active', NULL);

  INSERT INTO public.conversation_members(conversation_id, user_id, role, status, added_by)
  SELECT v_conversation_id, member_id, 'member', 'active', v_user_id
  FROM unnest(v_members) AS ids(member_id);

  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, action, metadata)
  VALUES (v_conversation_id, v_user_id, 'group_created', jsonb_build_object('member_count', cardinality(v_participants)));

  PERFORM private.insert_group_system_message(v_conversation_id, v_user_id, 'group_created', 'Group created.');
  RETURN v_conversation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_group_conversation(
  p_conversation_id uuid,
  p_title text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_members_can_invite boolean DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.conversations
  WHERE id = p_conversation_id AND type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  SELECT role INTO v_role
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id AND status = 'active';
  IF v_role IS NULL OR v_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only group owners and admins can update group details' USING ERRCODE = '42501';
  END IF;
  IF p_title IS NOT NULL AND (length(btrim(p_title)) < 2 OR length(btrim(p_title)) > 60) THEN
    RAISE EXCEPTION 'Group name must be between 2 and 60 characters';
  END IF;
  IF p_description IS NOT NULL AND length(btrim(p_description)) > 300 THEN
    RAISE EXCEPTION 'Group description cannot exceed 300 characters';
  END IF;
  IF p_members_can_invite IS NOT NULL AND v_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the group owner can change member invitation permissions' USING ERRCODE = '42501';
  END IF;

  UPDATE public.conversations
  SET title = COALESCE(NULLIF(btrim(p_title), ''), title),
      description = CASE WHEN p_description IS NULL THEN description ELSE NULLIF(btrim(p_description), '') END,
      members_can_invite = COALESCE(p_members_can_invite, members_can_invite),
      updated_at = now()
  WHERE id = p_conversation_id AND type = 'group';

  IF p_members_can_invite = false THEN
    UPDATE public.group_chat_invites i
    SET revoked_at = now()
    WHERE i.conversation_id = p_conversation_id
      AND i.revoked_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id
          AND cm.user_id = i.created_by
          AND cm.status = 'active'
          AND cm.role = 'member'
      );
  END IF;

  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, action, metadata)
  VALUES (p_conversation_id, v_user_id, 'group_updated',
    jsonb_build_object('title_changed', p_title IS NOT NULL, 'description_changed', p_description IS NOT NULL, 'member_invites_changed', p_members_can_invite IS NOT NULL));
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_group_members(
  p_conversation_id uuid,
  p_member_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_members_can_invite boolean;
  v_participants uuid[];
  v_new_members uuid[];
  v_active_count integer := 0;
  v_added integer := 0;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(cardinality(p_member_ids), 0) > 50 THEN
    RAISE EXCEPTION 'Add no more than 50 members at a time';
  END IF;
  SELECT c.members_can_invite, c.participant_ids
    INTO v_members_can_invite, v_participants
  FROM public.conversations c
  WHERE c.id = p_conversation_id AND c.type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;

  SELECT role INTO v_role
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id AND status = 'active';
  IF v_role IS NULL OR (v_role NOT IN ('owner', 'admin') AND NOT COALESCE(v_members_can_invite, false)) THEN
    RAISE EXCEPTION 'You do not have permission to add members' USING ERRCODE = '42501';
  END IF;

  SELECT count(*)::integer INTO v_active_count
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND status = 'active';

  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(COALESCE(p_member_ids, '{}'::uuid[])) AS ids(x)
    WHERE x IS NOT NULL
      AND x <> v_user_id
      AND NOT EXISTS (
        SELECT 1 FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id
          AND cm.user_id = x
          AND cm.status = 'active'
      )
    ORDER BY x
  ) INTO v_new_members;

  IF cardinality(v_new_members) = 0 THEN
    UPDATE public.conversations
    SET participant_ids = ARRAY(
      SELECT cm.user_id FROM public.conversation_members cm
      WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active'
      ORDER BY cm.user_id
    )
    WHERE id = p_conversation_id;
    RETURN 0;
  END IF;
  IF cardinality(v_new_members) > 50 OR v_active_count + cardinality(v_new_members) > 100 THEN
    RAISE EXCEPTION 'A group can have at most 100 members; add fewer people';
  END IF;

  IF EXISTS (
    SELECT 1 FROM unnest(v_new_members) AS ids(member_id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.followers f1
      JOIN public.followers f2
        ON f2.follower_id = ids.member_id AND f2.following_id = v_user_id
      WHERE f1.follower_id = v_user_id AND f1.following_id = ids.member_id
    )
  ) THEN
    RAISE EXCEPTION 'You can add only your mutual connections';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_new_members) AS ids(member_id)
    JOIN public.users u ON u.id = ids.member_id
    WHERE COALESCE(u.is_banned, false)
       OR COALESCE(u.is_suspended, false)
       OR COALESCE(u.status, 'active') <> 'active'
  ) THEN
    RAISE EXCEPTION 'One or more selected people cannot join this group';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_new_members) AS ids(new_member)
    JOIN public.conversation_members cm ON cm.conversation_id = p_conversation_id AND cm.status = 'active'
    JOIN public.user_blocks b
      ON (b.blocker_id = cm.user_id AND b.blocked_id = ids.new_member)
      OR (b.blocker_id = ids.new_member AND b.blocked_id = cm.user_id)
  ) THEN
    RAISE EXCEPTION 'A block between group members prevents this invitation';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_new_members) AS first_member(member_id)
    JOIN unnest(v_new_members) AS second_member(member_id)
      ON first_member.member_id < second_member.member_id
    JOIN public.user_blocks b
      ON (b.blocker_id = first_member.member_id AND b.blocked_id = second_member.member_id)
      OR (b.blocker_id = second_member.member_id AND b.blocked_id = first_member.member_id)
  ) THEN
    RAISE EXCEPTION 'Blocked users cannot be added to the same group';
  END IF;

  INSERT INTO public.conversation_members(conversation_id, user_id, role, status, added_by)
  SELECT p_conversation_id, member_id, 'member', 'active', v_user_id
  FROM unnest(v_new_members) AS ids(member_id)
  ON CONFLICT (conversation_id, user_id)
  DO UPDATE SET role = 'member', status = 'active', added_by = EXCLUDED.added_by,
                joined_at = now(), left_at = NULL, removed_at = NULL, removed_by = NULL, muted_until = NULL;

  UPDATE public.conversations
  SET participant_ids = ARRAY(
        SELECT cm.user_id FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active'
        ORDER BY cm.user_id
      ),
      updated_at = now()
  WHERE id = p_conversation_id;

  v_added := cardinality(v_new_members);
  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, action, metadata)
  VALUES (p_conversation_id, v_user_id, 'members_added', jsonb_build_object('member_ids', to_jsonb(v_new_members)));
  PERFORM private.insert_group_system_message(p_conversation_id, v_user_id, 'members_added', 'New members were added to the group.');
  RETURN v_added;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_group_member(
  p_conversation_id uuid,
  p_member_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor_role text;
  v_target_role text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.conversations
  WHERE id = p_conversation_id AND type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  SELECT role INTO v_actor_role FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id AND status = 'active';
  SELECT role INTO v_target_role FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = p_member_id AND status = 'active';
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'admin') OR v_target_role IS NULL THEN
    RAISE EXCEPTION 'You do not have permission to remove this member' USING ERRCODE = '42501';
  END IF;
  IF p_member_id = v_user_id OR v_target_role = 'owner' THEN
    RAISE EXCEPTION 'The group owner cannot be removed; transfer ownership first';
  END IF;
  IF v_actor_role <> 'owner' AND v_target_role <> 'member' THEN
    RAISE EXCEPTION 'Only the owner can remove another admin' USING ERRCODE = '42501';
  END IF;

  UPDATE public.conversation_members
  SET status = 'removed', removed_at = now(), removed_by = v_user_id
  WHERE conversation_id = p_conversation_id AND user_id = p_member_id;

  UPDATE public.group_chat_invites
  SET revoked_at = now()
  WHERE conversation_id = p_conversation_id
    AND created_by = p_member_id
    AND revoked_at IS NULL;

  UPDATE public.conversations
  SET participant_ids = ARRAY(
        SELECT cm.user_id FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active'
        ORDER BY cm.user_id
      ),
      admin_ids = ARRAY(
        SELECT cm.user_id::text FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active' AND cm.role = 'admin'
        ORDER BY cm.user_id
      ),
      updated_at = now()
  WHERE id = p_conversation_id;

  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, target_user_id, action)
  VALUES (p_conversation_id, v_user_id, p_member_id, 'member_removed');
  PERFORM private.insert_group_system_message(p_conversation_id, v_user_id, 'member_removed', 'A member was removed from the group.', p_member_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.change_group_member_role(
  p_conversation_id uuid,
  p_member_id uuid,
  p_role text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor_role text;
  v_target_role text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.conversations
  WHERE id = p_conversation_id AND type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  SELECT role INTO v_actor_role FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id AND status = 'active';
  SELECT role INTO v_target_role FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = p_member_id AND status = 'active';
  IF v_actor_role IS DISTINCT FROM 'owner' OR v_target_role IS NULL OR v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Only the owner can change another member role' USING ERRCODE = '42501';
  END IF;
  IF p_role NOT IN ('admin', 'member') THEN
    RAISE EXCEPTION 'A member role must be admin or member';
  END IF;
  IF p_role = 'admin' AND NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_member_id
      AND NOT COALESCE(u.is_banned, false)
      AND NOT COALESCE(u.is_suspended, false)
      AND COALESCE(u.status, 'active') = 'active'
  ) THEN
    RAISE EXCEPTION 'Only active accounts can become group admins';
  END IF;

  UPDATE public.conversation_members SET role = p_role
  WHERE conversation_id = p_conversation_id AND user_id = p_member_id;

  IF p_role = 'member' THEN
    UPDATE public.group_chat_invites
    SET revoked_at = now()
    WHERE conversation_id = p_conversation_id
      AND created_by = p_member_id
      AND revoked_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.conversations c
        WHERE c.id = p_conversation_id AND c.members_can_invite = false
      );
  END IF;

  UPDATE public.conversations
  SET admin_ids = ARRAY(
        SELECT cm.user_id::text FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active' AND cm.role = 'admin'
        ORDER BY cm.user_id
      ),
      updated_at = now()
  WHERE id = p_conversation_id;

  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, target_user_id, action, metadata)
  VALUES (p_conversation_id, v_user_id, p_member_id, 'member_role_changed', jsonb_build_object('role', p_role));
  PERFORM private.insert_group_system_message(p_conversation_id, v_user_id, 'member_role_changed',
    CASE WHEN p_role = 'admin' THEN 'A member was promoted to admin.' ELSE 'An admin role was removed.' END, p_member_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_group_ownership(
  p_conversation_id uuid,
  p_new_owner_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_new_role text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.conversations
  WHERE id = p_conversation_id AND type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  SELECT role INTO v_role FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id AND status = 'active';
  SELECT role INTO v_new_role FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = p_new_owner_id AND status = 'active';
  IF v_role IS DISTINCT FROM 'owner' OR v_new_role IS NULL OR p_new_owner_id = v_user_id THEN
    RAISE EXCEPTION 'Only the owner can transfer ownership to another active member' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_new_owner_id
      AND NOT COALESCE(u.is_banned, false)
      AND NOT COALESCE(u.is_suspended, false)
      AND COALESCE(u.status, 'active') = 'active'
  ) THEN
    RAISE EXCEPTION 'Only an active account can become group owner';
  END IF;

  UPDATE public.conversation_members SET role = 'admin'
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id;
  UPDATE public.conversation_members SET role = 'owner'
  WHERE conversation_id = p_conversation_id AND user_id = p_new_owner_id;

  UPDATE public.conversations
  SET created_by = p_new_owner_id,
      participant_ids = ARRAY(
        SELECT cm.user_id FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active'
        ORDER BY cm.user_id
      ),
      admin_ids = ARRAY(
        SELECT cm.user_id::text FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active' AND cm.role = 'admin'
        ORDER BY cm.user_id
      ),
      updated_at = now()
  WHERE id = p_conversation_id;

  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, target_user_id, action)
  VALUES (p_conversation_id, v_user_id, p_new_owner_id, 'ownership_transferred');
  PERFORM private.insert_group_system_message(p_conversation_id, v_user_id, 'ownership_transferred', 'Group ownership was transferred.', p_new_owner_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_group_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.conversations
  WHERE id = p_conversation_id AND type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  SELECT role INTO v_role FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id AND status = 'active';
  IF v_role IS NULL THEN RAISE EXCEPTION 'You are not an active group member'; END IF;
  IF v_role = 'owner' THEN
    RAISE EXCEPTION 'Transfer group ownership before leaving';
  END IF;

  UPDATE public.conversation_members
  SET status = 'left', left_at = now()
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id;

  UPDATE public.group_chat_invites
  SET revoked_at = now()
  WHERE conversation_id = p_conversation_id
    AND created_by = v_user_id
    AND revoked_at IS NULL;

  UPDATE public.conversations
  SET participant_ids = ARRAY(
        SELECT cm.user_id FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active'
        ORDER BY cm.user_id
      ),
      admin_ids = ARRAY(
        SELECT cm.user_id::text FROM public.conversation_members cm
        WHERE cm.conversation_id = p_conversation_id AND cm.status = 'active' AND cm.role = 'admin'
        ORDER BY cm.user_id
      ),
      deleted_by = array_remove(COALESCE(deleted_by, '{}'::text[]), v_user_id::text),
      updated_at = now()
  WHERE id = p_conversation_id;

  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, action)
  VALUES (p_conversation_id, v_user_id, 'member_left');
  PERFORM private.insert_group_system_message(p_conversation_id, v_user_id, 'member_left', 'A member left the group.');
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.hide_group_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $group_hide$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active()
     OR NOT public.is_group_chat_member(p_conversation_id) THEN
    RAISE EXCEPTION 'Only active group members can hide this conversation' USING ERRCODE = '42501';
  END IF;
  UPDATE public.conversations
  SET deleted_by = CASE
    WHEN v_user_id::text = ANY(COALESCE(deleted_by, '{}'::text[])) THEN COALESCE(deleted_by, '{}'::text[])
    ELSE array_append(COALESCE(deleted_by, '{}'::text[]), v_user_id::text)
  END,
  updated_at = now()
  WHERE id = p_conversation_id AND type = 'group';
  RETURN true;
END;
$group_hide$;

CREATE OR REPLACE FUNCTION public.unhide_group_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $unhide_group$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active()
     OR NOT public.is_group_chat_member(p_conversation_id) THEN
    RAISE EXCEPTION 'Only active group members can reopen this conversation' USING ERRCODE = '42501';
  END IF;
  UPDATE public.conversations
  SET deleted_by = array_remove(COALESCE(deleted_by, '{}'::text[]), v_user_id::text),
      updated_at = now()
  WHERE id = p_conversation_id AND type = 'group';
  RETURN true;
END;
$unhide_group$;

CREATE OR REPLACE FUNCTION public.set_group_chat_mute(
  p_conversation_id uuid,
  p_muted_until timestamptz DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active()
     OR NOT public.is_group_chat_member(p_conversation_id) THEN
    RAISE EXCEPTION 'Only active group members can change their mute settings' USING ERRCODE = '42501';
  END IF;
  IF p_muted_until IS NOT NULL AND (p_muted_until <= now() OR p_muted_until > now() + interval '365 days') THEN
    RAISE EXCEPTION 'Mute expiry must be in the future and within one year';
  END IF;
  UPDATE public.conversation_members
  SET muted_until = p_muted_until
  WHERE conversation_id = p_conversation_id AND user_id = v_user_id AND status = 'active';
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_group_chat_invite(
  p_conversation_id uuid,
  p_expires_at timestamptz,
  p_max_uses integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_members_can_invite boolean;
  v_token text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.conversations
  WHERE id = p_conversation_id AND type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  SELECT cm.role, c.members_can_invite INTO v_role, v_members_can_invite
  FROM public.conversation_members cm
  JOIN public.conversations c ON c.id = cm.conversation_id
  WHERE cm.conversation_id = p_conversation_id AND cm.user_id = v_user_id
    AND cm.status = 'active' AND c.type = 'group';
  IF v_role IS NULL OR (v_role NOT IN ('owner', 'admin') AND NOT COALESCE(v_members_can_invite, false)) THEN
    RAISE EXCEPTION 'You do not have permission to create an invite link' USING ERRCODE = '42501';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at < now() + interval '1 minute' OR p_expires_at > now() + interval '30 days' THEN
    RAISE EXCEPTION 'Invite links must expire within 30 days';
  END IF;
  IF p_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invite use limit must be between 1 and 100';
  END IF;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.group_chat_invites(conversation_id, token_hash, created_by, expires_at, max_uses)
  VALUES (p_conversation_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_user_id, p_expires_at, p_max_uses);
  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, action, metadata)
  VALUES (p_conversation_id, v_user_id, 'invite_created', jsonb_build_object('expires_at', p_expires_at, 'max_uses', p_max_uses));
  RETURN v_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_group_chat_invite(p_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_invite public.group_chat_invites%ROWTYPE;
  v_conversation public.conversations%ROWTYPE;
  v_creator_role text;
  v_members_can_invite boolean;
  v_creator_active boolean;
  v_invite_conversation_id uuid;
  v_active_count integer := 0;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  IF length(coalesce(p_token, '')) < 32 OR length(p_token) > 128 THEN
    RAISE EXCEPTION 'Invalid invite link';
  END IF;

  SELECT conversation_id INTO v_invite_conversation_id
  FROM public.group_chat_invites
  WHERE token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  IF NOT FOUND THEN RAISE EXCEPTION 'This group invite link is invalid or expired'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_user_id
      AND (COALESCE(u.is_banned, false)
        OR COALESCE(u.is_suspended, false)
        OR COALESCE(u.status, 'active') <> 'active')
  ) THEN
    RAISE EXCEPTION 'Your account is not eligible to join group chats' USING ERRCODE = '42501';
  END IF;

  -- Lock in a consistent conversation-then-invite order to avoid deadlocks
  -- with invite revocation and other group administration operations.
  SELECT * INTO v_conversation
  FROM public.conversations
  WHERE id = v_invite_conversation_id AND type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;

  SELECT * INTO v_invite
  FROM public.group_chat_invites
  WHERE token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    AND conversation_id = v_invite_conversation_id
  FOR UPDATE;
  IF NOT FOUND OR v_invite.revoked_at IS NOT NULL OR v_invite.expires_at <= now()
     OR v_invite.max_uses IS NULL OR v_invite.use_count >= v_invite.max_uses THEN
    RAISE EXCEPTION 'This group invite link is invalid or expired';
  END IF;

  SELECT cm.role, c.members_can_invite,
         (NOT COALESCE(u.is_banned, false)
          AND NOT COALESCE(u.is_suspended, false)
          AND COALESCE(u.status, 'active') = 'active')
    INTO v_creator_role, v_members_can_invite, v_creator_active
  FROM public.conversation_members cm
  JOIN public.conversations c ON c.id = cm.conversation_id
  JOIN public.users u ON u.id = cm.user_id
  WHERE cm.conversation_id = v_conversation.id
    AND cm.user_id = v_invite.created_by
    AND cm.status = 'active';
  IF NOT FOUND OR NOT COALESCE(v_creator_active, false)
     OR (v_creator_role NOT IN ('owner', 'admin') AND NOT COALESCE(v_members_can_invite, false)) THEN
    RAISE EXCEPTION 'This group invite is no longer authorized';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id = v_conversation.id AND user_id = v_user_id AND status = 'removed'
  ) THEN
    RAISE EXCEPTION 'You were removed from this group; ask an owner or admin to add you again'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id = v_conversation.id AND user_id = v_user_id AND status = 'active'
  ) THEN
    UPDATE public.conversations
    SET participant_ids = ARRAY(
      SELECT cm.user_id FROM public.conversation_members cm
      WHERE cm.conversation_id = v_conversation.id AND cm.status = 'active'
      ORDER BY cm.user_id
    )
    WHERE id = v_conversation.id;
    RETURN v_conversation.id;
  END IF;
  SELECT count(*)::integer INTO v_active_count
  FROM public.conversation_members
  WHERE conversation_id = v_conversation.id AND status = 'active';
  IF v_active_count >= 100 THEN
    RAISE EXCEPTION 'This group has reached its 100-member limit';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.conversation_members cm
    JOIN public.user_blocks b
      ON (b.blocker_id = cm.user_id AND b.blocked_id = v_user_id)
      OR (b.blocker_id = v_user_id AND b.blocked_id = cm.user_id)
    WHERE cm.conversation_id = v_conversation.id AND cm.status = 'active'
  ) THEN
    RAISE EXCEPTION 'A block between you and a group member prevents joining';
  END IF;

  INSERT INTO public.conversation_members(conversation_id, user_id, role, status, added_by)
  VALUES (v_conversation.id, v_user_id, 'member', 'active', v_invite.created_by)
  ON CONFLICT (conversation_id, user_id)
  DO UPDATE SET role = 'member', status = 'active', added_by = EXCLUDED.added_by,
                joined_at = now(), left_at = NULL, removed_at = NULL, removed_by = NULL, muted_until = NULL;

  UPDATE public.conversations
  SET participant_ids = ARRAY(
        SELECT cm.user_id FROM public.conversation_members cm
        WHERE cm.conversation_id = v_conversation.id AND cm.status = 'active'
        ORDER BY cm.user_id
      ),
      updated_at = now()
  WHERE id = v_conversation.id;

  UPDATE public.group_chat_invites SET use_count = use_count + 1 WHERE id = v_invite.id;
  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, action)
  VALUES (v_conversation.id, v_user_id, 'member_joined_by_invite');
  PERFORM private.insert_group_system_message(v_conversation.id, v_user_id, 'member_joined', 'A member joined the group.');
  RETURN v_conversation.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_group_chat_invite(
  p_conversation_id uuid,
  p_invite_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_members_can_invite boolean;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.conversations
  WHERE id = p_conversation_id AND type = 'group'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group not found'; END IF;
  SELECT cm.role, c.members_can_invite INTO v_role, v_members_can_invite
  FROM public.conversation_members cm
  JOIN public.conversations c ON c.id = cm.conversation_id
  WHERE cm.conversation_id = p_conversation_id
    AND cm.user_id = v_user_id AND cm.status = 'active';
  IF v_role IS NULL OR (v_role NOT IN ('owner', 'admin') AND NOT COALESCE(v_members_can_invite, false)) THEN
    RAISE EXCEPTION 'You do not have permission to revoke this invite link' USING ERRCODE = '42501';
  END IF;
  UPDATE public.group_chat_invites
  SET revoked_at = now()
  WHERE id = p_invite_id AND conversation_id = p_conversation_id
    AND revoked_at IS NULL
    AND (v_role IN ('owner', 'admin') OR created_by = v_user_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Invite link not found or already revoked'; END IF;
  INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, action, metadata)
  VALUES (p_conversation_id, v_user_id, 'invite_revoked', jsonb_build_object('invite_id', p_invite_id));
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_message_for_me(p_message_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_conversation_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  SELECT m.conversation_id INTO v_conversation_id
  FROM public.messages m
  WHERE m.id = p_message_id;
  IF NOT FOUND OR NOT public.is_messages_participant(v_conversation_id) THEN
    RAISE EXCEPTION 'Message not found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = v_conversation_id AND c.type = 'group') THEN
    PERFORM 1 FROM public.conversation_members
    WHERE conversation_id = v_conversation_id AND user_id = v_user_id AND status = 'active'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Message not found'; END IF;
  END IF;
  UPDATE public.messages
  SET deleted_by = CASE
    WHEN v_user_id::text = ANY(COALESCE(deleted_by, '{}'::text[])) THEN COALESCE(deleted_by, '{}'::text[])
    ELSE array_append(COALESCE(deleted_by, '{}'::text[]), v_user_id::text)
  END
  WHERE id = p_message_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_message_for_everyone(p_message_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_message public.messages%ROWTYPE;
  v_conversation_type text;
  v_role text;
  v_created_at timestamptz;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;

  SELECT m.* INTO v_message
  FROM public.messages m
  WHERE m.id = p_message_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message not found';
  END IF;

  SELECT c.type INTO v_conversation_type
  FROM public.conversations c
  WHERE c.id = v_message.conversation_id;

  IF NOT FOUND OR NOT public.is_messages_participant(v_message.conversation_id) THEN
    RAISE EXCEPTION 'Message not found';
  END IF;
  IF v_conversation_type = 'group' THEN
    SELECT role INTO v_role
    FROM public.conversation_members
    WHERE conversation_id = v_message.conversation_id
      AND user_id = v_user_id AND status = 'active'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Message not found'; END IF;
  END IF;
  IF v_message.deleted_for_everyone_at IS NOT NULL THEN
    RETURN true;
  END IF;
  IF COALESCE(v_message.message_type, 'user') = 'system' THEN
    RAISE EXCEPTION 'System messages cannot be deleted';
  END IF;

  IF COALESCE(v_message.created_at, v_message.timestamp) IS NULL THEN
    RAISE EXCEPTION 'Message timestamp is unavailable; deletion cannot be authorized';
  END IF;
  v_created_at := LEAST(COALESCE(v_message.created_at, v_message.timestamp), COALESCE(v_message.timestamp, v_message.created_at), now());
  IF v_message.sender_id = v_user_id THEN
    IF v_created_at < now() - interval '15 minutes' THEN
      RAISE EXCEPTION 'You can only delete your own message for everyone within 15 minutes';
    END IF;
  ELSE
    IF v_conversation_type <> 'group' THEN
      RAISE EXCEPTION 'You can only delete your own messages';
    END IF;
    IF v_role IS NULL OR v_role NOT IN ('owner', 'admin') THEN
      RAISE EXCEPTION 'Only group admins can delete another member message';
    END IF;
    IF v_created_at < now() - interval '30 minutes' THEN
      RAISE EXCEPTION 'Group admins can only remove messages within 30 minutes';
    END IF;
  END IF;

  UPDATE public.messages
  SET text = 'This message was deleted',
      image_url = NULL,
      video_url = NULL,
      media_url = NULL,
      media_type = NULL,
      deleted_for_everyone_at = now(),
      deleted_for_everyone_by = v_user_id
  WHERE id = p_message_id;

  IF v_conversation_type = 'group' THEN
    INSERT INTO public.group_chat_audit_log(conversation_id, actor_id, target_user_id, message_id, action)
    VALUES (v_message.conversation_id, v_user_id, v_message.sender_id, p_message_id, 'message_deleted_for_everyone');
  END IF;

  UPDATE public.conversations c
  SET last_message_id = (
        SELECT m.id FROM public.messages m
        WHERE m.conversation_id = v_message.conversation_id
          AND m.deleted_for_everyone_at IS NULL
        ORDER BY COALESCE(m.created_at, m.timestamp) DESC, m.id DESC LIMIT 1
      ),
      last_message_text = (
        SELECT COALESCE(NULLIF(m.text, ''), CASE WHEN m.media_url IS NOT NULL OR m.image_url IS NOT NULL OR m.video_url IS NOT NULL THEN 'Media' END)
        FROM public.messages m
        WHERE m.conversation_id = v_message.conversation_id
          AND m.deleted_for_everyone_at IS NULL
        ORDER BY COALESCE(m.created_at, m.timestamp) DESC, m.id DESC LIMIT 1
      ),
      last_message_timestamp = (
        SELECT COALESCE(m.created_at, m.timestamp) FROM public.messages m
        WHERE m.conversation_id = v_message.conversation_id
          AND m.deleted_for_everyone_at IS NULL
        ORDER BY COALESCE(m.created_at, m.timestamp) DESC, m.id DESC LIMIT 1
      ),
      last_message_sender_id = (
        SELECT m.sender_id FROM public.messages m
        WHERE m.conversation_id = v_message.conversation_id
          AND m.deleted_for_everyone_at IS NULL
        ORDER BY COALESCE(m.created_at, m.timestamp) DESC, m.id DESC LIMIT 1
      ),
      updated_at = now()
  WHERE c.id = v_message.conversation_id AND c.last_message_id = p_message_id;

  RETURN true;
END;
$$;

DROP POLICY IF EXISTS "Participants can send direct messages" ON public.messages;
CREATE POLICY "Participants can send messages"
  ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND public.is_messages_participant(conversation_id)
    AND COALESCE(message_type, 'user') = 'user'
    AND system_event IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND (
          c.type IS DISTINCT FROM 'group'
          OR EXISTS (
            SELECT 1 FROM public.conversation_members cm
            WHERE cm.conversation_id = c.id
              AND cm.user_id = auth.uid()
              AND cm.status = 'active'
          )
        )
    )
  );

DROP POLICY IF EXISTS "Participants can update direct messages" ON public.messages;
CREATE POLICY "Participants can update messages"
  ON public.messages
  FOR UPDATE TO authenticated
  USING (public.is_messages_participant(conversation_id))
  WITH CHECK (public.is_messages_participant(conversation_id));

-- Direct client updates are limited to per-user receipts. Message content edits,
-- identity fields, system events and global deletion are handled by trusted RPCs.
REVOKE UPDATE ON public.messages FROM authenticated;
REVOKE UPDATE (
  id, conversation_id, sender_id, text, image_url, timestamp, is_read, read_by,
  created_at, video_url, media_url, media_type, deleted_by, delivered_by,
  message_type, system_event, deleted_for_everyone_at, deleted_for_everyone_by
) ON public.messages FROM authenticated;
GRANT UPDATE (read_by, is_read)
  ON public.messages TO authenticated;

DROP POLICY IF EXISTS "Users can delete their own direct messages" ON public.messages;

CREATE OR REPLACE FUNCTION public.edit_message(p_message_id uuid, p_text text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_message public.messages%ROWTYPE;
  v_created_at timestamptz;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'An active signed-in session is required' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_text, ''))) < 1 OR length(p_text) > 5000 THEN
    RAISE EXCEPTION 'Message text must be between 1 and 5000 characters';
  END IF;

  SELECT * INTO v_message
  FROM public.messages
  WHERE id = p_message_id
  FOR UPDATE;
  IF NOT FOUND OR v_message.sender_id <> v_user_id
     OR NOT public.is_messages_participant(v_message.conversation_id)
     OR COALESCE(v_message.message_type, 'user') <> 'user'
     OR v_message.deleted_for_everyone_at IS NOT NULL THEN
    RAISE EXCEPTION 'This message cannot be edited' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = v_message.conversation_id AND c.type = 'group'
  ) AND NOT public.is_group_chat_member(v_message.conversation_id) THEN
    RAISE EXCEPTION 'You are no longer a member of this group' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(v_message.created_at, v_message.timestamp) IS NULL THEN
    RAISE EXCEPTION 'Message timestamp is unavailable; edit cannot be authorized';
  END IF;
  v_created_at := LEAST(
    COALESCE(v_message.created_at, v_message.timestamp),
    COALESCE(v_message.timestamp, v_message.created_at),
    now()
  );
  IF v_created_at < now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'Messages can only be edited within 15 minutes of sending';
  END IF;

  UPDATE public.messages SET text = btrim(p_text) WHERE id = p_message_id;
  UPDATE public.conversations
  SET last_message_text = btrim(p_text), updated_at = now()
  WHERE id = v_message.conversation_id AND last_message_id = p_message_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION private.insert_group_system_message(uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_group_chat_conversation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_group_chat_member(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_group_chat_admin(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_group_conversation(text, text, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_group_conversation(uuid, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_group_members(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_group_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.change_group_member_role(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transfer_group_ownership(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.leave_group_conversation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hide_group_conversation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.unhide_group_conversation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_group_chat_mute(uuid, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_group_chat_invite(uuid, timestamptz, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_group_chat_invite(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_group_chat_invite(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_message_for_me(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_message_for_everyone(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.edit_message(uuid, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_group_chat_conversation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_group_chat_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_group_chat_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_group_conversation(text, text, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_group_conversation(uuid, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_group_members(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_group_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.change_group_member_role(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_group_ownership(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_group_conversation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hide_group_conversation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unhide_group_conversation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_group_chat_mute(uuid, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_group_chat_invite(uuid, timestamptz, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_group_chat_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_group_chat_invite(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_message_for_me(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_message_for_everyone(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_message(uuid, text) TO authenticated;
