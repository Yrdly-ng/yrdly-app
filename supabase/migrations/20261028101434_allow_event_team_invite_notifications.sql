-- Preserve the deployed notification allowlist while admitting event-team invites.
-- The invite and notification share a transaction; rejecting this type rolled both back.
DO $migration$
DECLARE
  existing_expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO existing_expression
  FROM pg_constraint
  WHERE conrelid = 'public.notifications'::regclass
    AND conname = 'notifications_type_check' AND contype = 'c';

  -- A clean preview rebuild may not have the legacy hand-created check
  -- constraint. Reconstruct its original allowlist, then apply this migration's
  -- additive event-team invite change. Later notification migrations extend it.
  IF existing_expression IS NULL THEN
    existing_expression := $base$
      type = ANY (ARRAY[
        'friend_request','friend_request_accepted','friend_request_declined',
        'message','message_reaction','post_like','post_comment','post_share',
        'event_invite','event_reminder','event_cancelled','event_updated',
        'marketplace_item_sold','marketplace_item_interest','marketplace_message',
        'community_update','system_announcement','welcome','profile_view','mention',
        'payment_successful','item_shipped','delivery_confirmed','funds_released',
        'dispute_opened','dispute_resolved','payout_processed','payout_failed',
        'catalog_item_inquiry','business_review_received','catalog_item_out_of_stock',
        'new_follower'
      ]::text[])
    $base$;
  END IF;

  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
  EXECUTE format(
    'ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK ((%s) OR type = %L) NOT VALID',
    existing_expression, 'event_team_invite'
  );
END;
$migration$;

ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_type_check;
