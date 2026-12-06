-- Restore the group_message notification type used by web and native
-- group-message delivery, and enforce retry idempotency for that type.
ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (
    (
      type = ANY (ARRAY[
        'friend_request'::text, 'friend_request_accepted'::text, 'friend_request_declined'::text,
        'message'::text, 'group_message'::text, 'message_reaction'::text, 'post_like'::text, 'post_comment'::text,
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

-- The group-message endpoint emits type='group_message'. Keep retries
-- idempotent even when concurrent requests race before checking for an
-- existing notification.
CREATE UNIQUE INDEX IF NOT EXISTS notifications_group_chat_message_delivery_unique
  ON public.notifications (user_id, (data ->> 'messageId'))
  WHERE type = 'group_message' AND data ? 'messageId';
