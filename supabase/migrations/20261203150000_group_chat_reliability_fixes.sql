BEGIN;

-- Group members must be allowed to acknowledge messages. Direct conversations
-- retain their existing participant check; groups additionally require active
-- membership so removed members cannot write receipts.
CREATE OR REPLACE FUNCTION public.acknowledge_messages(
  p_message_ids uuid[],
  p_read boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR NOT public.is_current_session_active() THEN
    RAISE EXCEPTION 'Active session required' USING ERRCODE = '28000';
  END IF;

  IF p_message_ids IS NULL OR cardinality(p_message_ids) > 50 THEN
    RAISE EXCEPTION 'Invalid receipt batch' USING ERRCODE = '22023';
  END IF;

  UPDATE public.messages m
  SET
    delivered_by = CASE
      WHEN actor::text = ANY(coalesce(m.delivered_by, '{}'::text[])) THEN coalesce(m.delivered_by, '{}'::text[])
      ELSE array_append(coalesce(m.delivered_by, '{}'::text[]), actor::text)
    END,
    read_by = CASE
      WHEN NOT p_read OR actor::text = ANY(coalesce(m.read_by, '{}'::text[]))
        THEN m.read_by
      ELSE array_append(coalesce(m.read_by, '{}'::text[]), actor::text)
    END,
    is_read = CASE WHEN p_read THEN true ELSE m.is_read END
  FROM public.conversations c
  WHERE m.id = ANY(p_message_ids)
    AND m.conversation_id = c.id
    AND actor = ANY(c.participant_ids)
    AND actor <> m.sender_id
    AND (
      c.type IS DISTINCT FROM 'group'
      OR EXISTS (
        SELECT 1
        FROM public.conversation_members cm
        WHERE cm.conversation_id = c.id
          AND cm.user_id = actor
          AND cm.status = 'active'
      )
    )
    AND (
      NOT actor::text = ANY(coalesce(m.delivered_by, '{}'::text[]))
      OR (p_read AND NOT actor::text = ANY(coalesce(m.read_by, '{}'::text[])))
    );
END;
$$;

REVOKE ALL ON FUNCTION public.acknowledge_messages(uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_messages(uuid[], boolean) TO authenticated;

-- Keep conversation previews deterministic for both direct and group chats.
-- Updating last_message_id also lets delete-for-everyone recompute the preview.
CREATE OR REPLACE FUNCTION public.tr_on_message_inserted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.conversations
  SET
    last_message_id = NEW.id,
    last_message_text = COALESCE(
      NULLIF(NEW.text, ''),
      CASE
        WHEN NEW.media_type = 'video' OR NEW.video_url IS NOT NULL THEN '🎬 Video'
        WHEN NEW.media_type = 'image' OR NEW.image_url IS NOT NULL THEN '📷 Photo'
        WHEN NEW.media_url IS NOT NULL THEN 'Media'
        ELSE ''
      END
    ),
    last_message_timestamp = COALESCE(NEW.created_at, NEW.timestamp, now()),
    last_message_sender_id = NEW.sender_id,
    deleted_by = ARRAY[]::uuid[],
    updated_at = now()
  WHERE id = NEW.conversation_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_on_message_inserted ON public.messages;
CREATE TRIGGER tr_on_message_inserted
AFTER INSERT ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.tr_on_message_inserted();

-- Trigger functions are invoked by PostgreSQL, not through the Data API.
-- Revoke direct RPC execution because this function runs with elevated privileges.
REVOKE ALL ON FUNCTION public.tr_on_message_inserted() FROM PUBLIC, anon, authenticated;

-- Reply references are constrained to the same conversation.
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS reply_to_message_id uuid
  REFERENCES public.messages(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.guard_message_reply_target()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_conversation_id uuid;
BEGIN
  IF NEW.reply_to_message_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT conversation_id
    INTO target_conversation_id
  FROM public.messages
  WHERE id = NEW.reply_to_message_id;

  IF target_conversation_id IS NULL OR target_conversation_id <> NEW.conversation_id THEN
    RAISE EXCEPTION 'Reply target must belong to the same conversation'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_message_reply_target() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_message_reply_target ON public.messages;
CREATE TRIGGER guard_message_reply_target
BEFORE INSERT OR UPDATE OF reply_to_message_id, conversation_id ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.guard_message_reply_target();

-- The notification type is guarded by a database allowlist. Preserve the
-- deployed expression and add the new group_message type without weakening it.
DO $migration$
DECLARE
  existing_expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO existing_expression
  FROM pg_constraint
  WHERE conrelid = 'public.notifications'::regclass
    AND conname = 'notifications_type_check'
    AND contype = 'c';

  IF existing_expression IS NULL THEN
    RAISE EXCEPTION 'Expected notifications_type_check constraint is missing';
  END IF;

  ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
  EXECUTE format(
    'ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK ((%s) OR type = ANY(%L::text[])) NOT VALID',
    existing_expression,
    '{group_message}'
  );
END;
$migration$;

ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_type_check;

COMMIT;
NOTIFY pgrst, 'reload schema';
