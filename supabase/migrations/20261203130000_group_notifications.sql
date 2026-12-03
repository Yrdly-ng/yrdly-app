-- Group-specific notification types and audit-event visibility for the actor.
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
    OR type = 'group_update'::text
    OR type = 'group_mention'::text
  );

DROP POLICY IF EXISTS group_chat_audit_log_select_admins
  ON public.group_chat_audit_log;

CREATE POLICY group_chat_audit_log_select_actor_or_admin
  ON public.group_chat_audit_log
  FOR SELECT TO authenticated
  USING (
    (actor_id = auth.uid() AND public.is_current_session_active())
    OR public.is_group_chat_admin(conversation_id)
  );

-- Enforce idempotency under concurrent notification retries, not just in API code.
CREATE UNIQUE INDEX IF NOT EXISTS notifications_group_message_delivery_unique
  ON public.notifications (user_id, (data ->> 'messageId'))
  WHERE type IN ('message', 'group_mention') AND data ? 'messageId';

CREATE UNIQUE INDEX IF NOT EXISTS notifications_group_event_delivery_unique
  ON public.notifications (user_id, (data ->> 'auditId'))
  WHERE type IN ('group_invite', 'group_update') AND data ? 'auditId';
