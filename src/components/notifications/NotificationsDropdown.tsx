"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { Bell, UserPlus, MessageCircle, Heart, Calendar, Check, X, MoreHorizontal, MessageSquare } from "lucide-react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import { useFriendshipContext } from "@/contexts/FriendshipContext";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNowStrict } from 'date-fns';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { playNotificationSound } from "@/lib/notifications/sound";
import { prepareNotificationNavigation } from "@/lib/notifications/notification-navigation";

const GREEN = "hsl(var(--primary))";
const GREEN_LIGHT = "#82DB7E";
const CARD = "var(--c-card)";
const SURFACE = "var(--c-bg)";
const FONT = "var(--font-work-sans)";
const RALEWAY = "var(--font-raleway)";

interface NotificationsDropdownProps {
  isOpen: boolean;
  onClose: () => void;
  onNotificationCountChange?: (count: number) => void;
}

interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string;
  data?: any;
  is_read: boolean;
  created_at: string;
  from_user_id?: string;
  from_user_name?: string;
  from_user_avatar?: string;
  related_id?: string;
  related_type?: string;
}

// Map types to circular badge colors and icons
function getNotificationBadge(type: string) {
  switch (type) {
    case 'friend_request':
      return { icon: UserPlus, bg: "#006ec9", fg: "#ffffff" }; // Blue
    case 'post_like':
      return { icon: Heart, bg: "#82DB7E", fg: "#123B17", fill: true }; // Green
    case 'message':
      return { icon: MessageSquare, bg: "#4da24e", fg: "#ffffff" }; // Green
    case 'post_comment':
      return { icon: MessageCircle, bg: "#a5c8ff", fg: "#00315f" }; // Light Blue
    case 'event_invite':
      return { icon: Calendar, bg: "#fbbc04", fg: "#3f2b00" }; // Yellow/Orange
    default:
      return { icon: Bell, bg: "var(--c-card2)", fg: "var(--c-text)" }; // Gray
  }
}

function NotificationItem({ notification, onMarkAsRead, onDelete, onClose }: {
  notification: Notification;
  onMarkAsRead: (id: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user: currentUser } = useAuth();
  const badgeConfig = getNotificationBadge(notification.type);
  const Icon = badgeConfig.icon;
  const { refreshUserStatus } = useFriendshipContext();

  // Navigate to the source of the notification, close dropdown, mark as read
  const handleNavigate = async () => {
    if (!currentUser) return;
    try {
      const result = await prepareNotificationNavigation({
        ...notification, sender_id: notification.from_user_id,
      });
      // Ignore a tap completed after an account switch.
      const { data: session } = await supabase.auth.getSession();
      if (session.session?.user.id !== currentUser.id) return;
      if (result.failed) {
        toast({ title: 'Could not open notification. Please try again.', variant: 'destructive' });
        return;
      }
      if (result.unavailable) toast({ title: 'This item was removed or is no longer accessible.' });
      if (!notification.is_read) onMarkAsRead(notification.id);
      onClose();
      router.push(result.destination);
    } catch {
      toast({ title: 'Could not open notification. Please try again.', variant: 'destructive' });
    }
  };

  const handleAction = async (action: string) => {
    if (action === 'accept_friend') {
      try {
            const toUserId = notification.user_id || currentUser?.id || "";
            let senderId = notification.from_user_id || "";
            if (!senderId && toUserId) {
              const { data: pending } = await supabase
                .from('friend_requests')
                .select('id, from_user_id')
                .eq('to_user_id', toUserId)
                .eq('status', 'pending')
                .order('created_at', { ascending: false })
                .limit(1);
              if (pending && pending.length >= 1) senderId = pending[0].from_user_id;
            }

            if (!senderId || !toUserId) throw new Error("Missing user identifiers");

            const { data: currentUserDataCheck } = await supabase.from('users').select('friends').eq('id', toUserId).single();
            if (currentUserDataCheck?.friends?.includes(senderId)) {
              toast({ title: "Already friends" });
              return;
            }

            // Insert into followers table for mutual follow
            try {
              await supabase.from("followers").insert({
                follower_id: toUserId,
                following_id: senderId,
              });
            } catch {}

            // Update friend_requests table for legacy compatibility
            try {
              const { data: allRequests } = await supabase.from('friend_requests').select('*').eq('from_user_id', senderId).eq('to_user_id', toUserId).order('created_at', { ascending: false }).limit(1);
              if (allRequests && allRequests.length > 0) {
                await supabase.from("friend_requests").update({ status: "accepted", updated_at: new Date().toISOString() }).eq("id", allRequests[0].id);
              }
            } catch {}

            // Update users.friends array for legacy compatibility
            try {
              const [{ data: meData }, { data: themData }] = await Promise.all([
                supabase.from("users").select("friends").eq("id", toUserId).single(),
                supabase.from("users").select("friends").eq("id", senderId).single(),
              ]);
              const myFriends = Array.from(new Set([...(meData?.friends || []), senderId]));
              const theirFriends = Array.from(new Set([...(themData?.friends || []), toUserId]));
              await Promise.all([
                supabase.from("users").update({ friends: myFriends }).eq("id", toUserId),
                supabase.from("users").update({ friends: theirFriends }).eq("id", senderId),
              ]);
            } catch {}

            try {
              const { NotificationTriggers } = await import('@/lib/notifications/notification-triggers');
              if (senderId) await NotificationTriggers.onFriendRequestAccepted(senderId, toUserId);
            } catch (error) { console.error(error); }

            // Sync global friendship state so all profile buttons update
            if (senderId) await refreshUserStatus(senderId);

            await onMarkAsRead(notification.id);
            toast({ title: "Friend request accepted!" });
      } catch (error: any) {
        console.error(error);
        toast({ variant: "destructive", title: "Error", description: error?.message || "Failed" });
      }
    } else if (action === 'decline_friend') {
      try {
            const toUserId = notification.user_id || currentUser?.id || "";
            let senderId = notification.from_user_id || "";
            if (!senderId && toUserId) {
              const { data: pending } = await supabase
                .from('followers')
                .select('follower_id')
                .eq('following_id', toUserId)
                .limit(1);
              if (pending && pending.length >= 1) senderId = pending[0].follower_id;
            }

            if (!senderId || !toUserId) throw new Error("Missing identifiers");

            await supabase.from('followers').delete().eq('follower_id', senderId).eq('following_id', toUserId);
            try {
              await supabase.from('friend_requests').delete().eq('from_user_id', senderId).eq('to_user_id', toUserId).eq('status', 'pending');
            } catch {}

            const { NotificationTriggers } = await import('@/lib/notifications/notification-triggers');
            await NotificationTriggers.onFriendRequestDeclined(senderId, toUserId);
            if (senderId) await refreshUserStatus(senderId);
            await onMarkAsRead(notification.id);
            toast({ title: "Friend request declined." });
      } catch (error: any) {
        console.error(error);
        toast({ variant: "destructive", title: "Error", description: error?.message || "Failed" });
      }
    } else if (action === 'reply_message') {
      toast({ title: "Opening conversation..." });
    }
  };

  return (
    <div
      className="px-4 py-4 flex gap-3 relative transition-colors cursor-pointer group"
      style={{
        background: notification.is_read ? "transparent" : "rgba(56,142,60,0.08)",
        borderBottom: "0.2px solid rgba(64,73,61,0.2)",
        opacity: notification.is_read ? 0.8 : 1,
      }}
      onClick={handleNavigate}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && handleNavigate()}
    >
      {/* Avatar + Badge */}
      <div className="relative flex-shrink-0">
        <Avatar className="w-10 h-10 ring-1 ring-[var(--c-border)]">
          <AvatarImage src={notification.from_user_avatar || "/placeholder.svg"} className="object-cover" />
          <AvatarFallback style={{ background: "var(--c-card2)", color: "var(--c-text)", fontSize: 14 }}>
            {notification.from_user_name?.charAt(0) || "U"}
          </AvatarFallback>
        </Avatar>
        <div
          className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center border-2"
          style={{ background: badgeConfig.bg, borderColor: CARD }}
        >
          <Icon className="w-3 h-3" style={{ color: badgeConfig.fg, fill: badgeConfig.fill ? badgeConfig.fg : "none" }} />
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0 flex flex-col justify-center">
        <div className="flex justify-between items-start gap-2">
          <p className="text-[0.9rem] text-foreground line-clamp-3 leading-snug" style={{ fontFamily: FONT }}>
            {notification.message}
          </p>
          <div className="flex items-center gap-2 flex-shrink-0 mt-0.5">
            {!notification.is_read && (
              <div className="w-2 h-2 rounded-full bg-primary"></div>
            )}
            {/* Actions Menu */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="text-muted-foreground hover:text-foreground transition-colors p-1"
                  onClick={(e) => e.stopPropagation()} // don't trigger row navigation
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" style={{ background: SURFACE, border: "1px solid rgba(130,219,126,0.2)", fontFamily: FONT, zIndex: 10000 }}>
                {!notification.is_read && (
                  <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onMarkAsRead(notification.id); }} className="text-foreground hover:bg-card cursor-pointer">
                    <Check className="w-4 h-4 mr-2 text-primary-light" /> Mark as Read
                  </DropdownMenuItem>
                )}
                {notification.type === 'friend_request' && (
                  <>
                    <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleAction('accept_friend'); }} className="text-foreground hover:bg-card cursor-pointer">
                      <UserPlus className="w-4 h-4 mr-2" style={{ color: "#006ec9" }} /> Accept
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleAction('decline_friend'); }} className="text-[#E53935] hover:bg-card cursor-pointer">
                      <X className="w-4 h-4 mr-2" /> Decline
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onDelete(notification.id); }} className="text-[#E53935] hover:bg-card cursor-pointer">
                  <X className="w-4 h-4 mr-2" /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <span className="text-xs mt-1 block" style={{ color: "var(--c-text-muted)", fontFamily: FONT }}>
          {formatDistanceToNowStrict(new Date(notification.created_at), { addSuffix: true })}
        </span>
        {notification.type === 'friend_request' && !notification.is_read && (
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); void handleAction('accept_friend'); }}
              className="h-8 rounded-full bg-[var(--yrdly-action)] px-4 text-xs font-semibold text-white dark:text-[#062B12]"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); void handleAction('decline_friend'); }}
              className="h-8 rounded-full border border-[var(--c-border)] px-4 text-xs font-semibold text-foreground"
            >
              Decline
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function NotificationsDropdown({ isOpen, onClose, onNotificationCountChange }: NotificationsDropdownProps) {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!user) return;
    const fetchNotifications = async () => {
      try {
        const { data } = await supabase.from('notifications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(30);
        if (data) {
          // Fetch sender profiles
          const senderIds = Array.from(new Set(data.map(notif => notif.sender_id || notif.data?.from_user_id).filter(Boolean)));
          let senderMap = new Map();
          if (senderIds.length > 0) {
            const { data: senders } = await supabase.from('public_profiles').select('id, name, avatar_url').in('id', senderIds);
            if (senders) {
              senderMap = new Map(senders.map(s => [s.id, s]));
            }
          }

          const formatted = data.map(notif => {
            const sId = notif.sender_id || notif.data?.from_user_id;
            const sender = sId ? senderMap.get(sId) : null;
            
            return {
              id: notif.id, user_id: notif.user_id, type: notif.type, title: notif.title,
              message: notif.message, data: notif.data, is_read: notif.is_read, created_at: notif.created_at,
              from_user_id: sId,
              from_user_name: sender?.name || notif.data?.fromUserName || notif.data?.from_user_name,
              from_user_avatar: sender?.avatar_url || notif.data?.from_user_avatar,
              related_id: notif.related_id,
              related_type: notif.related_type,
            };
          });
          setNotifications(formatted as Notification[]);
        }
        setLoading(false);
      } catch (e) { setLoading(false); }
    };

    fetchNotifications();

    const channelId = `notifications-${Math.random().toString(36).substring(2, 15)}`;
    const channel = supabase.channel(channelId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (payload) => {
        if (payload.eventType === 'INSERT') {
          const n = payload.new as any;
          playNotificationSound();
          setNotifications(prev => [{
            id: n.id, user_id: n.user_id, type: n.type, title: n.title, message: n.message, data: n.data,
            is_read: n.is_read, created_at: n.created_at, from_user_id: n.sender_id || n.data?.from_user_id,
            from_user_name: n.data?.fromUserName || n.data?.from_user_name, from_user_avatar: n.data?.from_user_avatar,
            related_id: n.related_id,
            related_type: n.related_type,
          }, ...prev.slice(0, 29)]);
        } else if (payload.eventType === 'UPDATE') {
          const u = payload.new as any;
          setNotifications(prev => prev.map(notif => notif.id === u.id ? { ...notif, is_read: u.is_read } : notif));
        } else if (payload.eventType === 'DELETE') {
          setNotifications(prev => prev.filter(notif => notif.id !== payload.old.id));
        }
      }).subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [user]);

  const unreadCount = notifications.filter(n => !n.is_read).length;

  // Report count up
  useEffect(() => {
    if (onNotificationCountChange) onNotificationCountChange(unreadCount);
  }, [unreadCount, onNotificationCountChange]);

  const handleMarkAsRead = async (id: string) => {
    try {
      await supabase.from('notifications').update({ is_read: true }).eq('id', id);
      setNotifications(prev => prev.map(notif => notif.id === id ? { ...notif, is_read: true } : notif));
      window.dispatchEvent(new Event("notifications_read"));
    } catch { toast({ title: "Error", description: "Failed to mark read.", variant: "destructive" }); }
  };

  const handleMarkAllRead = async () => {
    const unreadIds = notifications.filter(n => !n.is_read).map(n => n.id);
    if (unreadIds.length === 0) return;
    const promises = unreadIds.map(id => supabase.from('notifications').update({ is_read: true }).eq('id', id));
    await Promise.all(promises);
    setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    window.dispatchEvent(new Event("notifications_read"));
  };

  const handleDelete = async (id: string) => {
    try {
      await supabase.from('notifications').delete().eq('id', id);
      setNotifications(prev => prev.filter(notif => notif.id !== id));
    } catch { toast({ title: "Error", description: "Failed to delete.", variant: "destructive" }); }
  };

  if (!isOpen) return null;

  const shown = filter === 'unread' ? notifications.filter((n) => !n.is_read) : notifications;
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const groups = [
    { label: 'Today', items: shown.filter((n) => new Date(n.created_at) >= startOfToday) },
    { label: 'Earlier', items: shown.filter((n) => new Date(n.created_at) < startOfToday) },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      <div className="fixed inset-0 z-[110]" onClick={onClose} />
      <div 
        role="dialog" aria-label="Notifications" className="fixed top-20 right-4 left-4 sm:left-auto lg:left-[272px] lg:right-auto lg:top-auto lg:bottom-16 lg:max-h-[70vh] lg:overflow-y-auto sm:w-[380px] lg:w-[380px] shadow-[0_20px_40px_rgba(0,0,0,0.6)] z-[110] overflow-hidden rounded-2xl"
        style={{ background: 'var(--c-card)', border: "1px solid rgba(64,73,61,0.2)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex justify-between items-center px-4 py-4 border-b" style={{ borderColor: "rgba(64,73,61,0.1)" }}>
          <div className="flex items-center gap-2">
            <h2 className="font-bold text-[0.9375rem] text-foreground" style={{ fontFamily: RALEWAY }}>Notifications</h2>
            {unreadCount > 0 && (
              <span className="text-[0.625rem] font-bold px-1.5 py-0.5 rounded" style={{ background: "#4da24e", color: "#003207", fontFamily: FONT }}>
                {unreadCount}
              </span>
            )}
          </div>
          {unreadCount > 0 && (
            <button 
              onClick={handleMarkAllRead}
              className="text-xs font-semibold px-3 py-1.5 rounded-full transition-colors text-primary-light"
              style={{ border: `1px solid rgba(130,219,126,0.3)`, fontFamily: FONT }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(130,219,126,0.05)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              Mark all read
            </button>
          )}
        </div>

        <div className="flex gap-1.5 px-4 py-2.5 border-b" style={{ borderColor: "rgba(64,73,61,0.1)" }} role="tablist" aria-label="Filter notifications">
          {(['all', 'unread'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              onClick={() => setFilter(value)}
              className={`h-8 rounded-full px-3.5 text-xs font-semibold transition-colors ${filter === value ? 'bg-[var(--yrdly-action)] text-white dark:text-[#062B12]' : 'bg-[var(--c-card2)] text-[var(--c-text-muted)]'}`}
            >
              {value === 'all' ? 'All' : unreadCount > 0 ? `Unread (${unreadCount})` : 'Unread'}
            </button>
          ))}
        </div>

        {/* List */}
        <div className="max-h-[400px] overflow-y-auto" style={{ scrollbarWidth: "none" }}>
          {loading ? (
            <div className="p-4 space-y-3">
              <Skeleton className="h-16 w-full rounded-[11px]" style={{ background: SURFACE }} />
              <Skeleton className="h-16 w-full rounded-[11px]" style={{ background: SURFACE }} />
            </div>
          ) : groups.length > 0 ? (
            groups.map((group) => (
              <div key={group.label}>
                <p className="px-4 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--c-text-muted)", fontFamily: FONT }}>{group.label}</p>
                {group.items.map((notification) => (
                  <NotificationItem
                    key={notification.id}
                    notification={notification}
                    onMarkAsRead={handleMarkAsRead}
                    onDelete={handleDelete}
                    onClose={onClose}
                  />
                ))}
              </div>
            ))
          ) : (
            <div className="text-center py-10">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full mb-3" style={{ background: "rgba(56,142,60,0.1)" }}>
                <Bell className="h-6 w-6 text-primary-light" style={{ opacity: 0.7 }} />
              </div>
              <h3 className="text-sm font-semibold text-foreground" style={{ fontFamily: RALEWAY }}>{filter === 'unread' ? 'Nothing unread' : 'No notifications'}</h3>
              <p className="text-xs mt-1" style={{ color: "var(--c-text-muted)", fontFamily: FONT }}>You&apos;re all caught up.</p>
            </div>
          )}
        </div>

        {/* Footer */}
        {notifications.length > 0 && (
          <div className="px-4 py-3 text-center" style={{ background: "var(--c-card2)" }}>
            <button
              className="font-bold text-xs hover:underline"
              style={{ color: "#a5c8ff", fontFamily: FONT }}
              onClick={() => { onClose(); router.push('/notifications'); }}
            >
              View All Notifications
            </button>
          </div>
        )}
      </div>
    </>
  );
}
