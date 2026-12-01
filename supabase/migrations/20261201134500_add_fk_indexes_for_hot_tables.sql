-- Index foreign-key columns on frequently queried tables identified by
-- production pg_stat_user_tables and Supabase's unindexed-FK advisor.
-- communities.created_by has two FK constraints but a single index covers both.
CREATE INDEX IF NOT EXISTS idx_communities_created_by
  ON public.communities (created_by);

CREATE INDEX IF NOT EXISTS idx_campaign_sale_evidence_participation_id
  ON public.campaign_sale_evidence (participation_id);

CREATE INDEX IF NOT EXISTS idx_posts_daily_prompt_id
  ON public.posts (daily_prompt_id);

CREATE INDEX IF NOT EXISTS idx_followers_following_id
  ON public.followers (following_id);

CREATE INDEX IF NOT EXISTS idx_catalog_items_transaction_id
  ON public.catalog_items (transaction_id);

CREATE INDEX IF NOT EXISTS idx_conversations_last_message_sender_id
  ON public.conversations (last_message_sender_id);

CREATE INDEX IF NOT EXISTS idx_conversations_created_by
  ON public.conversations (created_by);

CREATE INDEX IF NOT EXISTS idx_payment_reconciliation_flags_transaction_id
  ON public.payment_reconciliation_flags (transaction_id);

CREATE INDEX IF NOT EXISTS idx_community_comments_community_id
  ON public.community_comments (community_id);

CREATE INDEX IF NOT EXISTS idx_community_comments_author_id
  ON public.community_comments (author_id);
