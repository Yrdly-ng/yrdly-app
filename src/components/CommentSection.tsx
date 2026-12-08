'use client';

import { useState, useEffect, useCallback, useRef, useMemo, FormEvent } from 'react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { MoreHorizontal, Heart, Trash2, Edit2, Flag, ArrowUp, Check, X, Copy } from 'lucide-react';
import { useAuth } from '@/hooks/use-supabase-auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase/supabase';
import { cn } from '@/lib/shared/utils';
import type { Post, User } from '@/types';
import { motion, AnimatePresence } from 'framer-motion';
import TextareaAutosize from 'react-textarea-autosize';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import {
    ThreadComment as Comment,
    buildCommentTree,
    compactAge,
    isEchoOfPending,
    threadRootId,
} from '@/lib/comments/comment-thread';

export const QUICK_REACTIONS = ['❤️', '🙌', '🔥', '👏', '😢', '😍', '😮', '😂'];

const REPORT_REASONS = ['Spam', 'Harassment or bullying', 'Hate speech', 'Inappropriate content', 'Other'];

interface CommentSectionProps {
    postId: string;
    post?: Post;
    author?: User | null;
    onCommentCountChange?: (count: number) => void;
    onClose?: () => void;
    variant?: 'default' | 'inline';
    hidePostPreview?: boolean;
}

function fmt(n: number) {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
    return String(n);
}

const mapRow = (c: any, liked = false, byAuthor = false): Comment => ({
    id: c.id,
    userId: c.user_id,
    authorName: c.author_name,
    authorImage: c.author_image || '',
    text: c.text,
    timestamp: c.timestamp,
    parentId: c.parent_id || null,
    likeCount: c.like_count || 0,
    isLikedByMe: liked,
    likedByAuthor: byAuthor,
    verifiedSeller: c.user?.verified_seller || false,
    isVerified: c.user?.verified_seller || c.user?.phone_verified || false,
});

/** Opens the person's profile; plain content when there is no saved user to link to. */
function ProfileLink({ userId, label, className, children }: { userId?: string | null; label: string; className?: string; children: ReactNode }) {
    if (!userId) return <span className={className}>{children}</span>;
    return (
        <Link href={`/profile/${userId}`} aria-label={`View ${label}'s profile`} className={cn(className, 'hover:opacity-80')}>
            {children}
        </Link>
    );
}

function CommentSkeleton() {
    return (
        <div className="space-y-5 px-4 pt-4 animate-pulse" aria-label="Loading comments">
            {['w-24', 'w-20', 'w-28', 'w-16'].map((w, i) => (
                <div key={i} className="flex gap-3">
                    <div className="h-8 w-8 rounded-full bg-[var(--yrdly-surface)]" />
                    <div className="flex-1 space-y-2 pt-1">
                        <div className={cn('h-2.5 rounded-full bg-[var(--yrdly-surface)]', w)} />
                        <div className={cn('h-3 rounded-full bg-[var(--yrdly-surface)]', i % 2 ? 'w-3/5' : 'w-4/5')} />
                    </div>
                </div>
            ))}
        </div>
    );
}

export function CommentSection({
    postId,
    post,
    author,
    onCommentCountChange,
    variant = 'default',
    hidePostPreview,
}: CommentSectionProps) {
    const { user: currentUser, profile: userDetails, loading } = useAuth();
    const { toast } = useToast();
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    const [comments, setComments] = useState<Comment[]>([]);
    const [loadingComments, setLoadingComments] = useState(true);
    const [pinned, setPinned] = useState<string[]>([]);
    const [draft, setDraft] = useState('');
    const [replyingTo, setReplyingTo] = useState<Comment | null>(null);
    const [editing, setEditing] = useState<Comment | null>(null);
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [reportTarget, setReportTarget] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<Comment | null>(null);
    const [authTimeout, setAuthTimeout] = useState(false);
    const [poppedHeart, setPoppedHeart] = useState<string | null>(null);

    const postAuthorId = post?.user_id || author?.id || null;
    const commentsRef = useRef(comments);
    useEffect(() => { commentsRef.current = comments; }, [comments]);

    useEffect(() => {
        const t = setTimeout(() => { if (loading) setAuthTimeout(true); }, 5000);
        return () => clearTimeout(t);
    }, [loading]);
    const isAuthLoading = loading && !authTimeout;

    /* ── fetch + realtime ── */
    useEffect(() => {
        if (!postId || !currentUser) return;
        let active = true;
        setLoadingComments(true);
        setPinned([]);
        (async () => {
            const { data, error } = await supabase
                .from('comments')
                .select('*, user:public_profiles!comments_user_id_fkey(verified_seller, phone_verified)')
                .eq('post_id', postId)
                .order('timestamp', { ascending: true });
            if (!active) return;
            if (error || !data) { setLoadingComments(false); return; }
            const mine = new Set<string>();
            const byAuthor = new Set<string>();
            const likers = [currentUser.id, postAuthorId].filter(Boolean) as string[];
            if (data.length) {
                const { data: likes } = await supabase
                    .from('comment_likes')
                    .select('comment_id, user_id')
                    .in('user_id', likers)
                    .in('comment_id', data.map((c) => c.id));
                for (const l of likes || []) {
                    if (l.user_id === currentUser.id) mine.add(l.comment_id);
                    if (l.user_id === postAuthorId) byAuthor.add(l.comment_id);
                }
            }
            if (!active) return;
            setComments(data.map((c: any) => mapRow(c, mine.has(c.id), byAuthor.has(c.id))));
            setLoadingComments(false);
        })();

        const ch = supabase
            .channel(`comments_${postId}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'comments', filter: `post_id=eq.${postId}` }, (payload) => {
                if (payload.eventType === 'INSERT' && payload.new) {
                    const row = payload.new as any;
                    setComments((prev) =>
                        prev.some((c) => c.id === row.id) || isEchoOfPending(prev, row, currentUser.id)
                            ? prev
                            : [...prev, mapRow(row)]
                    );
                } else if (payload.eventType === 'UPDATE' && payload.new) {
                    const d = payload.new as any;
                    setComments((prev) => prev.map((c) => (c.id === d.id ? { ...c, text: d.text, likeCount: d.like_count || 0 } : c)));
                } else if (payload.eventType === 'DELETE') {
                    setComments((prev) => prev.filter((c) => c.id !== payload.old.id && c.parentId !== payload.old.id));
                }
            })
            .subscribe();
        return () => { active = false; supabase.removeChannel(ch); };
    }, [postId, currentUser, postAuthorId]);

    // The visible count follows the list, including comments still posting.
    useEffect(() => {
        if (!loadingComments) onCommentCountChange?.(comments.filter((c) => c.status !== 'failed').length);
    }, [comments, loadingComments, onCommentCountChange]);

    useEffect(() => {
        if (editing) {
            setDraft(editing.text);
            requestAnimationFrame(() => inputRef.current?.focus());
        }
    }, [editing]);

    /* ── posting: instant, with "Posting…", then confirmed or retryable ── */
    const persist = useCallback(async (tempId: string, text: string, parentId: string | null) => {
        if (!currentUser) return;
        const authorName = userDetails?.name || userDetails?.email || 'Anonymous';
        const { data, error } = await supabase
            .from('comments')
            .insert({ post_id: postId, user_id: currentUser.id, author_name: authorName, author_image: userDetails?.avatar_url || '', text, parent_id: parentId })
            .select()
            .single();
        if (error || !data) {
            setComments((prev) => prev.map((c) => (c.id === tempId ? { ...c, status: 'failed' } : c)));
            return;
        }
        setComments((prev) => prev.filter((c) => c.id !== data.id).map((c) => (c.id === tempId ? mapRow({ ...data, user: { phone_verified: userDetails?.phone_verified } }) : c)));
        setPinned((prev) => prev.map((id) => (id === tempId ? data.id : id)));
        try {
            const { NotificationTriggers } = await import('@/lib/notifications/notification-triggers');
            await Promise.all([
                NotificationTriggers.onPostCommented(postId, currentUser.id),
                NotificationTriggers.onMentionsInContent(currentUser.id, postId, text),
            ]);
        } catch { /* notifications are best effort */ }
    }, [currentUser, userDetails, postId]);

    const saveEdit = useCallback(async (comment: Comment, text: string) => {
        if (text === comment.text) return;
        setComments((prev) => prev.map((c) => (c.id === comment.id ? { ...c, text } : c)));
        const { error } = await supabase.from('comments').update({ text }).eq('id', comment.id);
        if (error) {
            setComments((prev) => prev.map((c) => (c.id === comment.id ? { ...c, text: comment.text } : c)));
            toast({ variant: 'destructive', title: 'Edit not saved', description: 'Try again in a moment.' });
        }
    }, [toast]);

    // Tapping a button blurs the textarea, which lowers the keyboard; the sheet then slides back
    // down under the finger, so the tap lands on the backdrop and closes the sheet unsent.
    // Keeping focus on the field while a composer button is pressed avoids that shift.
    const keepKeyboard = useCallback((e: { preventDefault: () => void }) => e.preventDefault(), []);

    const handleSubmit = useCallback((e?: FormEvent) => {
        e?.preventDefault();
        const text = draft.trim();
        if (!currentUser || !text) return;
        setDraft('');
        if (editing) {
            setEditing(null);
            void saveEdit(editing, text);
            return;
        }
        const parentId = replyingTo ? threadRootId(replyingTo) : null;
        const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setComments((prev) => [...prev, {
            id: tempId,
            userId: currentUser.id,
            authorName: userDetails?.name || userDetails?.email || 'Anonymous',
            authorImage: userDetails?.avatar_url || '',
            text,
            timestamp: new Date().toISOString(),
            parentId,
            likeCount: 0,
            isLikedByMe: false,
            isVerified: !!userDetails?.phone_verified,
            status: 'pending',
        }]);
        if (parentId) setExpanded((prev) => new Set(prev).add(parentId));
        else {
            setPinned((prev) => [tempId, ...prev]);
            requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' }));
        }
        setReplyingTo(null);
        void persist(tempId, text, parentId);
    }, [draft, currentUser, userDetails, editing, replyingTo, persist, saveEdit]);

    const retry = useCallback((comment: Comment) => {
        setComments((prev) => prev.map((c) => (c.id === comment.id ? { ...c, status: 'pending' } : c)));
        void persist(comment.id, comment.text, comment.parentId);
    }, [persist]);

    const addReaction = useCallback((emoji: string) => {
        const el = inputRef.current;
        if (el && typeof el.selectionStart === 'number') {
            const start = el.selectionStart;
            const end = el.selectionEnd ?? start;
            setDraft((prev) => prev.slice(0, start) + emoji + prev.slice(end));
            requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = start + emoji.length; });
        } else {
            setDraft((prev) => prev + emoji);
        }
    }, []);

    const handleLike = useCallback(async (comment: Comment) => {
        if (!currentUser || comment.status) return;
        const liked = !comment.isLikedByMe;
        const apply = (on: boolean) => setComments((prev) => prev.map((c) => c.id === comment.id ? {
            ...c,
            isLikedByMe: on,
            likeCount: Math.max(0, c.likeCount + (on ? 1 : -1)),
            likedByAuthor: currentUser.id === postAuthorId ? on : c.likedByAuthor,
        } : c));
        apply(liked);
        if (liked) { setPoppedHeart(comment.id); setTimeout(() => setPoppedHeart(null), 350); }
        // A database trigger keeps comments.like_count in step with comment_likes.
        const { error } = liked
            ? await supabase.from('comment_likes').insert({ comment_id: comment.id, user_id: currentUser.id })
            : await supabase.from('comment_likes').delete().eq('comment_id', comment.id).eq('user_id', currentUser.id);
        if (error) apply(!liked);
    }, [currentUser, postAuthorId]);

    const handleDelete = useCallback(async (comment: Comment) => {
        setDeleteTarget(null);
        const snapshot = commentsRef.current;
        setComments((prev) => prev.filter((c) => c.id !== comment.id && c.parentId !== comment.id));
        if (comment.status === 'failed') return;
        const { error } = await supabase.from('comments').delete().eq('id', comment.id).eq('user_id', currentUser?.id ?? '');
        if (error) {
            setComments(snapshot);
            toast({ variant: 'destructive', title: 'Could not delete comment' });
        }
    }, [currentUser?.id, toast]);

    const handleReport = useCallback(async (commentId: string, reason: string) => {
        if (!currentUser) return;
        try {
            const { error: primaryErr } = await supabase.from('comment_reports').insert({ comment_id: commentId, post_id: postId, reporter_id: currentUser.id, reason });
            if (primaryErr) {
                const { error: fallbackErr } = await supabase.from('reports').insert({
                    reporter_id: currentUser.id,
                    user_id: currentUser.id,
                    category: 'comment_report',
                    subject: `Comment Report: ${reason}`,
                    description: `Reported comment ${commentId} on post ${postId}. Reason: ${reason}`,
                    status: 'open',
                });
                if (fallbackErr) throw fallbackErr;
            }
            setComments((prev) => prev.filter((c) => c.id !== commentId));
            setReportTarget(null);
            toast({ title: 'Comment reported', description: "Thanks, we'll review it." });
        } catch {
            toast({ variant: 'destructive', title: 'Error', description: 'Could not submit report.' });
        }
    }, [currentUser, postId, toast]);

    const startReply = useCallback((comment: Comment) => {
        setEditing(null);
        setReplyingTo(comment);
        requestAnimationFrame(() => inputRef.current?.focus());
    }, []);

    const toggleThread = useCallback((id: string) => {
        setExpanded((prev) => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });
    }, []);

    const { roots, replies } = useMemo(() => buildCommentTree(comments, pinned), [comments, pinned]);

    /* ── one comment, Instagram layout: text left, heart and count right ── */
    const renderComment = (comment: Comment, isReply = false) => {
        const thread = replies[comment.id] || [];
        const isOpen = expanded.has(comment.id);
        const isOwn = currentUser?.id === comment.userId;
        const isAuthor = !!postAuthorId && comment.userId === postAuthorId;
        // A comment still sending has no saved row yet; link only once it exists.
        const profileId = comment.status ? null : comment.userId;
        return (
            <motion.div
                key={comment.id}
                layout="position"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, height: 0 }}
                className={cn(isReply ? 'pl-11 pt-3' : 'pt-4')}
            >
                <div className={cn('group flex items-start gap-3', comment.status === 'pending' && 'opacity-60')}>
                    <ProfileLink userId={profileId} label={comment.authorName} className="flex-shrink-0 rounded-full">
                        <Avatar className={cn('flex-shrink-0', isReply ? 'h-6 w-6' : 'h-8 w-8')}>
                            <AvatarImage src={comment.authorImage} />
                            <AvatarFallback className="text-[0.6875rem] bg-[var(--yrdly-g)] text-[#050505] font-bold">{comment.authorName?.charAt(0)}</AvatarFallback>
                        </Avatar>
                    </ProfileLink>

                    <div
                        className="flex-1 min-w-0"
                        onDoubleClick={() => { if (!comment.isLikedByMe) void handleLike(comment); }}
                    >
                        <div className="flex items-center gap-1 text-[0.75rem] leading-tight min-w-0">
                            <ProfileLink userId={profileId} label={comment.authorName} className="font-semibold text-[0.8125rem] text-foreground truncate">{comment.authorName}</ProfileLink>
                            {(comment.isVerified || comment.verifiedSeller) && (
                                <VerifiedBadge size={12} type={comment.verifiedSeller ? 'seller' : 'user'} />
                            )}
                            {comment.status !== 'pending' && <span className="text-[var(--yrdly-label)] whitespace-nowrap ml-0.5">{compactAge(comment.timestamp)}</span>}
                            {isAuthor && <span className="text-[var(--yrdly-label)] whitespace-nowrap">· Author</span>}
                            {comment.likedByAuthor && !isAuthor && (
                                <span className="text-[var(--yrdly-label)] whitespace-nowrap inline-flex items-center gap-0.5">
                                    · <Heart className="w-2.5 h-2.5 fill-red-500 text-red-500" /> by author
                                </span>
                            )}
                        </div>

                        <p className="text-[0.875rem] text-foreground leading-[1.35] mt-0.5 break-words whitespace-pre-wrap">{comment.text}</p>

                        <div className="flex items-center gap-4 mt-1.5 text-[0.75rem] font-semibold">
                            {comment.status === 'pending' ? (
                                <span className="text-[var(--yrdly-label)]">Posting…</span>
                            ) : comment.status === 'failed' ? (
                                <>
                                    <button onClick={() => retry(comment)} className="text-red-500 hover:underline">Couldn’t post. Retry</button>
                                    <button onClick={() => handleDelete(comment)} className="text-[var(--yrdly-label)] hover:text-foreground">Discard</button>
                                </>
                            ) : (
                                <>
                                    <button onClick={() => startReply(comment)} className="text-[var(--yrdly-muted)] hover:text-foreground">Reply</button>
                                    {isOwn && <button onClick={() => { setReplyingTo(null); setEditing(comment); }} className="text-[var(--yrdly-muted)] hover:text-foreground">Edit</button>}
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <button aria-label="More options" className="text-[var(--yrdly-label)] hover:text-foreground md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 transition-opacity">
                                                <MoreHorizontal className="h-4 w-4" />
                                            </button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="start" className="bg-card border-border rounded-2xl shadow-xl min-w-[150px] p-1.5">
                                            <DropdownMenuItem onClick={() => void navigator.clipboard?.writeText(comment.text)} className="rounded-xl cursor-pointer py-2 px-3 text-sm font-medium">
                                                <Copy className="mr-2 h-4 w-4" /> Copy
                                            </DropdownMenuItem>
                                            {isOwn ? (
                                                <DropdownMenuItem onClick={() => setDeleteTarget(comment)} className="text-red-500 focus:text-red-500 focus:bg-red-500/10 rounded-xl cursor-pointer py-2 px-3 text-sm font-medium">
                                                    <Trash2 className="mr-2 h-4 w-4" /> Delete
                                                </DropdownMenuItem>
                                            ) : (
                                                <DropdownMenuItem onClick={() => setReportTarget(comment.id)} className="text-red-500 focus:text-red-500 focus:bg-red-500/10 rounded-xl cursor-pointer py-2 px-3 text-sm font-medium">
                                                    <Flag className="mr-2 h-4 w-4" /> Report
                                                </DropdownMenuItem>
                                            )}
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </>
                            )}
                        </div>
                    </div>

                    {!comment.status && (
                        <button
                            onClick={() => handleLike(comment)}
                            aria-label={comment.isLikedByMe ? 'Unlike comment' : 'Like comment'}
                            aria-pressed={comment.isLikedByMe}
                            className="w-7 flex-shrink-0 flex flex-col items-center pt-1.5 text-[var(--yrdly-label)] hover:text-foreground"
                        >
                            <motion.span animate={poppedHeart === comment.id ? { scale: [1, 1.35, 1] } : { scale: 1 }} transition={{ duration: 0.3 }}>
                                <Heart className={cn('w-[0.875rem] h-[0.875rem]', comment.isLikedByMe && 'fill-red-500 text-red-500')} />
                            </motion.span>
                            {comment.likeCount > 0 && <span className="text-[0.6875rem] mt-0.5">{fmt(comment.likeCount)}</span>}
                        </button>
                    )}
                </div>

                {thread.length > 0 && isOpen && (
                    <AnimatePresence initial={false}>
                        {thread.map((reply) => renderComment(reply, true))}
                    </AnimatePresence>
                )}
                {thread.length > 0 && (
                    <button onClick={() => toggleThread(comment.id)} className="flex items-center gap-3 mt-3 ml-11 text-[0.75rem] font-semibold text-[var(--yrdly-muted)] hover:text-foreground">
                        <span className="w-6 h-px bg-[var(--yrdly-label)]" />
                        {isOpen ? 'Hide replies' : `View ${thread.length} more ${thread.length === 1 ? 'reply' : 'replies'}`}
                    </button>
                )}
            </motion.div>
        );
    };

    if (isAuthLoading) return <CommentSkeleton />;
    if (!currentUser) return <div className="p-4 text-center text-muted-foreground text-sm">Sign in to view comments.</div>;

    const banner = editing ? 'Editing your comment' : replyingTo ? `Replying to ${replyingTo.authorName}` : null;
    const hasText = draft.trim().length > 0;

    const composer = (
        <div className="flex-shrink-0 w-full bg-background/95 backdrop-blur-xl border-t border-[var(--yrdly-glass-border)] px-3 pt-2.5 pb-[max(10px,env(safe-area-inset-bottom))] z-20">
            {banner ? (
                <div className="mb-2 flex items-center justify-between rounded-xl bg-[var(--yrdly-surface)] px-3 py-1.5 text-xs text-[var(--yrdly-muted)]">
                    <span className="truncate">{banner}</span>
                    <button type="button" aria-label="Cancel" onMouseDown={keepKeyboard} onClick={() => { setReplyingTo(null); if (editing) { setEditing(null); setDraft(''); } }} className="hover:text-foreground">
                        <X className="w-3.5 h-3.5" />
                    </button>
                </div>
            ) : (
                <div className="mb-2 flex items-center justify-between px-2">
                    {QUICK_REACTIONS.map((emoji) => (
                        <button key={emoji} type="button" onMouseDown={keepKeyboard} onClick={() => addReaction(emoji)} aria-label={`Add ${emoji}`} className="text-[1.375rem] leading-none transition-transform hover:scale-125 active:scale-90">
                            {emoji}
                        </button>
                    ))}
                </div>
            )}
            <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
                <Avatar className="h-8 w-8 flex-shrink-0">
                    <AvatarImage src={userDetails?.avatar_url} />
                    <AvatarFallback className="text-xs bg-[var(--yrdly-g)] text-[#050505] font-bold">{userDetails?.name?.charAt(0) || 'U'}</AvatarFallback>
                </Avatar>
                <div className="flex-1 flex items-center rounded-[22px] border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-surface)] pl-4 pr-1 py-1 min-h-[42px]">
                    <TextareaAutosize
                        ref={inputRef}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        placeholder={editing ? 'Edit your comment…' : replyingTo ? `Reply to ${replyingTo.authorName}…` : 'Join the conversation…'}
                        aria-label="Write a comment"
                        minRows={1}
                        maxRows={5}
                        maxLength={500}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                                e.preventDefault();
                                handleSubmit();
                            }
                            if (e.key === 'Escape' && (editing || replyingTo)) { setEditing(null); setReplyingTo(null); setDraft(''); }
                        }}
                        className="flex-1 bg-transparent py-1.5 text-[0.9375rem] text-foreground outline-none placeholder:text-[var(--yrdly-label)] resize-none"
                    />
                    <AnimatePresence>
                        {hasText && (
                            <motion.button
                                type="submit"
                                onMouseDown={keepKeyboard}
                                initial={{ scale: 0, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ scale: 0, opacity: 0 }}
                                transition={{ type: 'spring', stiffness: 500, damping: 28 }}
                                aria-label={editing ? 'Save comment' : 'Post comment'}
                                className="ml-1.5 h-8 w-8 flex-shrink-0 rounded-full bg-[var(--yrdly-action)] text-[var(--yrdly-dark)] flex items-center justify-center"
                            >
                                {editing ? <Check className="w-4 h-4" strokeWidth={2.5} /> : <ArrowUp className="w-4 h-4" strokeWidth={2.5} />}
                            </motion.button>
                        )}
                    </AnimatePresence>
                </div>
            </form>
        </div>
    );

    const list = loadingComments && comments.length === 0 ? (
        <CommentSkeleton />
    ) : roots.length === 0 ? (
        <div className="py-12 text-center">
            <p className="font-yrdly-display text-lg font-bold text-foreground">No comments yet</p>
            <p className="text-sm text-[var(--yrdly-muted)] mt-1">Start the conversation.</p>
        </div>
    ) : (
        <AnimatePresence initial={false}>{roots.map((c) => renderComment(c))}</AnimatePresence>
    );

    const dialogs = (
        <>
            <AlertDialog open={!!reportTarget} onOpenChange={(open) => { if (!open) setReportTarget(null); }}>
                <AlertDialogContent className="bg-card border-border text-foreground rounded-[24px] max-w-[400px]">
                    <AlertDialogHeader className="text-center">
                        <AlertDialogTitle>Report comment</AlertDialogTitle>
                        <AlertDialogDescription>Why are you reporting this?</AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="flex flex-col gap-2 mt-2">
                        {REPORT_REASONS.map((reason) => (
                            <button key={reason} type="button" onClick={() => reportTarget && handleReport(reportTarget, reason)} className="w-full text-left px-4 py-3 rounded-[14px] border border-border hover:bg-accent text-sm font-medium transition-colors">
                                {reason}
                            </button>
                        ))}
                    </div>
                    <AlertDialogFooter className="mt-2">
                        <AlertDialogCancel className="w-full mt-0 bg-transparent hover:bg-accent text-foreground border border-border rounded-[14px] h-12 font-semibold">Cancel</AlertDialogCancel>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
                <AlertDialogContent className="bg-card border-border text-foreground rounded-[24px] max-w-[400px]">
                    <AlertDialogHeader className="text-center">
                        <AlertDialogTitle>Delete comment?</AlertDialogTitle>
                        <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="flex-col sm:flex-col gap-2 mt-4">
                        <AlertDialogAction onClick={() => deleteTarget && handleDelete(deleteTarget)} className="w-full bg-red-600 hover:bg-red-700 text-white rounded-[14px] h-12 font-semibold">Delete</AlertDialogAction>
                        <AlertDialogCancel className="w-full mt-0 bg-transparent hover:bg-accent text-foreground border border-border rounded-[14px] h-12 font-semibold">Cancel</AlertDialogCancel>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );

    if (variant === 'inline') {
        return (
            <div className="flex flex-col h-auto relative">
                <div ref={scrollRef} className="pr-3 pl-4 pb-4 overflow-y-auto flex-1 overscroll-contain" style={{ maxHeight: 'min(60vh, 420px)' }}>
                    {list}
                </div>
                {composer}
                {dialogs}
            </div>
        );
    }

    return (
        <div className="flex flex-col w-full h-full overflow-hidden relative bg-background">
            <div className="md:hidden flex-shrink-0 border-b border-[var(--yrdly-glass-border)] py-3 text-center">
                <h2 className="text-[0.9375rem] font-semibold text-foreground">Comments</h2>
            </div>
            {!hidePostPreview && post && author && (
                <div className="px-4 pt-4 pb-3 flex-shrink-0 border-b border-[var(--yrdly-glass-border)] flex gap-3">
                    <ProfileLink userId={author.id} label={author.name} className="flex-shrink-0 rounded-full">
                        <Avatar className="h-8 w-8 flex-shrink-0">
                            <AvatarImage src={author.avatar_url} />
                            <AvatarFallback className="text-xs bg-[var(--yrdly-g)] text-[#050505] font-bold">{author.name?.charAt(0)}</AvatarFallback>
                        </Avatar>
                    </ProfileLink>
                    <p className="text-[0.875rem] text-foreground leading-[1.35]">
                        <ProfileLink userId={author.id} label={author.name} className="font-semibold mr-1.5">{author.name}</ProfileLink>
                        {post.text}
                    </p>
                </div>
            )}
            <div ref={scrollRef} className="pr-3 pl-4 pb-4 overflow-y-auto flex-1 overscroll-contain">
                {list}
            </div>
            {composer}
            {dialogs}
        </div>
    );
}
