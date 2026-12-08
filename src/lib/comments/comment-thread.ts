// Pure helpers for the comment thread, kept free of React and Supabase so they can be tested.

export type CommentStatus = 'pending' | 'failed';

export interface ThreadComment {
  id: string;
  userId: string;
  authorName: string;
  authorImage: string;
  text: string;
  timestamp: string;
  parentId: string | null;
  likeCount: number;
  isLikedByMe: boolean;
  likedByAuthor?: boolean;
  isVerified?: boolean;
  verifiedSeller?: boolean;
  status?: CommentStatus;
}

const byTime = (a: ThreadComment, b: ThreadComment) =>
  new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();

/**
 * Roots in conversation order, except comments the viewer just wrote, which sit on top
 * (newest first) the way Instagram pins your own fresh comment. Replies read oldest first.
 */
export function buildCommentTree(comments: ThreadComment[], pinnedIds: string[]) {
  const pinned = new Map(pinnedIds.map((id, index) => [id, index]));
  const roots = comments.filter((c) => !c.parentId);
  const top = roots
    .filter((c) => pinned.has(c.id))
    .sort((a, b) => (pinned.get(a.id) ?? 0) - (pinned.get(b.id) ?? 0));
  const rest = roots.filter((c) => !pinned.has(c.id)).sort(byTime);
  const replies: Record<string, ThreadComment[]> = {};
  for (const c of comments) if (c.parentId) (replies[c.parentId] ||= []).push(c);
  for (const list of Object.values(replies)) list.sort(byTime);
  return { roots: [...top, ...rest], replies };
}

/** Instagram-style compact age: now, 12s, 5m, 3h, 2d, 3w, 1y. */
export function compactAge(timestamp: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - new Date(timestamp).getTime()) / 1000));
  if (seconds < 5) return 'now';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 365)}y`;
}

/** Replies attach to their root, so answering a reply stays in the same thread. */
export function threadRootId(comment: Pick<ThreadComment, 'id' | 'parentId'>): string {
  return comment.parentId || comment.id;
}

/** True when a realtime insert is our own comment that an optimistic copy already shows. */
export function isEchoOfPending(
  comments: ThreadComment[],
  row: { user_id: string; text: string; parent_id: string | null },
  viewerId: string | undefined
): boolean {
  return (
    row.user_id === viewerId &&
    comments.some(
      (c) => !!c.status && c.text === row.text && (c.parentId || null) === (row.parent_id || null)
    )
  );
}
