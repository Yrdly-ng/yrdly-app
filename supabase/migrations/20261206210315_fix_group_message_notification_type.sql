-- The notification allowlist already includes group_message through
-- 20261203150000_group_chat_reliability_fixes.sql. Add database-level
-- idempotency for group_message retries, including concurrent delivery races.
CREATE UNIQUE INDEX IF NOT EXISTS notifications_group_chat_message_delivery_unique
  ON public.notifications (user_id, (data ->> 'messageId'))
  WHERE type = 'group_message' AND data ? 'messageId';
