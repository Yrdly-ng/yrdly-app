-- Evaluate auth.uid() once per statement rather than once per candidate row
-- in the group-chat invite and message-insert policies.
ALTER POLICY group_chat_invites_select_authorized
ON public.group_chat_invites
USING (
  is_group_chat_admin(conversation_id)
  OR (
    created_by = (SELECT auth.uid())
    AND is_group_chat_member(conversation_id)
  )
);

ALTER POLICY "Participants can send messages"
ON public.messages
WITH CHECK (
  sender_id = (SELECT auth.uid())
  AND is_messages_participant(conversation_id)
  AND COALESCE(message_type, 'user'::text) = 'user'::text
  AND system_event IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.conversations c
    WHERE c.id = messages.conversation_id
      AND (
        c.type IS DISTINCT FROM 'group'::text
        OR EXISTS (
          SELECT 1
          FROM public.conversation_members cm
          WHERE cm.conversation_id = c.id
            AND cm.user_id = (SELECT auth.uid())
            AND cm.status = 'active'::text
        )
      )
  )
);
