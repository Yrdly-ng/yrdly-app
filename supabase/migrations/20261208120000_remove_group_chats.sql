-- Remove group chats permanently.
--
-- Direct, marketplace, business and event conversations are untouched.
-- The conversation_members table and the is_group_chat_* helpers stay for now:
-- row-level-security policies on messages, conversations and storage still call
-- them, and rewriting those policies belongs in its own reviewed change. With no
-- group conversations left and creation blocked below, they never match a row.

-- 1. Group data, children first.
DELETE FROM public.notifications
WHERE type IN ('group_message', 'group_invite', 'group_update', 'group_mention');

-- typing_status exists in production but no migration creates it, so a fresh
-- replay (Supabase preview branches, local resets) would fail here. Skip it there.
DO $$
BEGIN
  IF to_regclass('public.typing_status') IS NOT NULL THEN
    DELETE FROM public.typing_status
    WHERE conversation_id IN (SELECT id FROM public.conversations WHERE type = 'group');
  END IF;
END
$$;

DELETE FROM public.messages
WHERE conversation_id IN (SELECT id FROM public.conversations WHERE type = 'group');

DELETE FROM public.conversation_members
WHERE conversation_id IN (SELECT id FROM public.conversations WHERE type = 'group');

DELETE FROM public.group_chat_invites;
DELETE FROM public.group_chat_audit_log;

DELETE FROM public.conversations WHERE type = 'group';

-- 2. Account deletion must stop touching the tables dropped below.
CREATE OR REPLACE FUNCTION public.account_deletion_redact_conversations(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.conversations
  set participant_ids = array_remove(participant_ids, p_user_id),
      admin_ids = array_remove(admin_ids, p_user_id::text),
      last_message_read_by = array_remove(last_message_read_by, p_user_id::text),
      deleted_by = array_remove(deleted_by, p_user_id::text),
      typing = '{}'::jsonb,
      last_message_text = case when last_message_sender_id = p_user_id then null else last_message_text end,
      last_message_sender_id = case when last_message_sender_id = p_user_id then null else last_message_sender_id end,
      last_message_id = case when last_message_sender_id = p_user_id then null else last_message_id end,
      last_message_timestamp = case when last_message_sender_id = p_user_id then null else last_message_timestamp end,
      created_by = case when created_by = p_user_id then null else created_by end,
      updated_at = now()
  where p_user_id = any(participant_ids)
     or created_by = p_user_id
     or p_user_id::text = any(coalesce(admin_ids, '{}'::text[]));

  update public.conversation_members
  set added_by = case when added_by = p_user_id then null else added_by end,
      removed_by = case when removed_by = p_user_id then null else removed_by end
  where added_by = p_user_id or removed_by = p_user_id;
end;
$function$;

-- 3. Group-only tables and functions.
DROP TABLE public.group_chat_invites;
DROP TABLE public.group_chat_audit_log;

DROP FUNCTION public.create_group_conversation(text, text, uuid[]);
DROP FUNCTION public.update_group_conversation(uuid, text, text, boolean);
DROP FUNCTION public.add_group_members(uuid, uuid[]);
DROP FUNCTION public.remove_group_member(uuid, uuid);
DROP FUNCTION public.change_group_member_role(uuid, uuid, text);
DROP FUNCTION public.transfer_group_ownership(uuid, uuid);
DROP FUNCTION public.leave_group_conversation(uuid);
DROP FUNCTION public.hide_group_conversation(uuid);
DROP FUNCTION public.unhide_group_conversation(uuid);
DROP FUNCTION public.set_group_chat_mute(uuid, timestamp with time zone);
DROP FUNCTION public.create_group_chat_invite(uuid, timestamp with time zone, integer);
DROP FUNCTION public.join_group_chat_invite(text);
DROP FUNCTION public.revoke_group_chat_invite(uuid, uuid);
DROP FUNCTION public.set_group_avatar(uuid, text);
DROP FUNCTION private.insert_group_system_message(uuid, uuid, text, text, uuid);

-- 4. Group conversations can no longer be created by any route.
ALTER TABLE public.conversations DROP CONSTRAINT conversations_type_check;
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_type_check
  CHECK (type = ANY (ARRAY['friend'::text, 'marketplace'::text, 'business'::text, 'briefcase'::text, 'event'::text]));
