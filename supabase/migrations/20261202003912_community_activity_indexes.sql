CREATE INDEX IF NOT EXISTS idx_community_comments_activity
  ON public.community_comments (community_id, moderation_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_communities_discovery_activity
  ON public.communities (type, last_activity_at DESC, member_count DESC)
  WHERE approval_status='approved' AND privacy<>'invite';
