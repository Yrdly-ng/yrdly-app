"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Search,
  MessageSquare,
  Plus,
  Trash2,
  X,
  ShoppingBag,
  UsersRound,
} from "lucide-react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/shared/utils";
import { ConversationScreen } from "@/components/messages/ConversationScreen";
import { CreateGroupChatDialog } from "@/components/messages/CreateGroupChatDialog";

import { getUserActivityStatus } from "@/lib/activity/online-status";
import { VerifiedBadge } from "@/components/VerifiedBadge";

import { getConversationType } from "@/lib/messages/conversation-context";


type ConvType = "friend" | "marketplace" | "briefcase" | "event" | "group";
type FilterTab = "all" | "friends" | "groups" | "marketplace" | "business" | "events";

interface Conversation {
  id: string;
  type: ConvType;
  participantId: string;
  participantName: string;
  participantAvatar: string | null;
  lastMessage: string;
  timestamp: string;
  unreadCount: number;
  isVerified?: boolean;
  isOnline: boolean;
  lastSeen: string | null;
  context?: {
    itemId?: string;
    itemTitle?: string;
    itemImage?: string;
    itemPrice?: number;
  };
  deleted_by?: string[];
  groupMemberCount?: number;
  isGroup?: boolean;
}

function timeLabel(ts: string): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffHrs = diffMs / (1000 * 60 * 60);
    if (diffHrs < 24)
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  } catch {
    return "";
  }
}

function ConversationItem({
  item,
  isActive,
  now,
  onSelect,
  onDelete,
}: {
  item: Conversation;
  isActive?: boolean;
  now: number;
  onSelect: (id: string, e?: React.MouseEvent) => void;
  onDelete: (id: string, e: React.MouseEvent) => void;
}) {
  const isUnread = item.unreadCount > 0;
  const activity = item.isGroup ? "offline" : getUserActivityStatus(item.isOnline, item.lastSeen, now);

  return (
    <button
      type="button"
      aria-label={item.isGroup ? `Open group chat ${item.participantName}` : `Open conversation with ${item.participantName}`}
      aria-pressed={isActive}
      onClick={(e) => onSelect(item.id, e)}
      className={cn(
        "group relative flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-container)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        isActive && "bg-[var(--yrdly-lime-tint)] hover:bg-[var(--yrdly-lime-tint)]",
      )}
    >
      {/* Avatar */}
      <div className="relative w-12 h-12 flex-shrink-0">
        {item.participantAvatar ? (
          <Image
            src={item.participantAvatar}
            alt={item.participantName}
            width={48}
            height={48}
            className="w-12 h-12 rounded-full object-cover"
            unoptimized
          />
        ) : (
          <div className="w-12 h-12 rounded-full flex items-center justify-center font-bold text-lg font-yrdly-display bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]">
            {item.participantName.charAt(0).toUpperCase()}
          </div>
        )}
        {activity !== "offline" && (
          <span
            role="img"
            aria-label={activity === "active" ? "Active" : "Away"}
            className={cn(
              "absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-[var(--c-card)]",
              activity === "active" ? "bg-[#2E9E55]" : "bg-[#E8A317]",
            )}
          />
        )}
      </div>

      {/* Details */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={cn(
                "text-base font-semibold truncate text-foreground font-yrdly-display",
                isUnread && "font-extrabold",
              )}
            >
              {item.participantName}
            </span>
            {item.isVerified && <VerifiedBadge size={15} type="user" />}
            {item.isGroup && <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{item.groupMemberCount || 0} members</span>}
          </div>
          <span
            className={cn(
              "text-[13px] tabular-nums flex-shrink-0",
              isUnread
                ? "text-[var(--yrdly-action)] font-semibold"
                : "text-[var(--yrdly-label)]",
            )}
          >
            {timeLabel(item.timestamp)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <p
            className={cn(
              "text-sm truncate",
              isUnread
                ? "text-foreground font-medium"
                : "text-[var(--yrdly-label)]",
            )}
          >
            {item.lastMessage}
          </p>
          {isUnread && (
            <span
              aria-label={`${item.unreadCount} unread`}
              className="flex h-5 min-w-5 flex-shrink-0 items-center justify-center rounded-full bg-[var(--yrdly-action)] px-1.5 text-[11px] font-bold text-white"
            >
              {item.unreadCount}
            </span>
          )}
        </div>

        {item.context?.itemTitle && (
          <div className="mt-1 flex items-center gap-1 text-[13px] text-[var(--yrdly-label)]">
            <ShoppingBag size={12} className="shrink-0" />
            <span className="truncate">{item.context.itemTitle}</span>
          </div>
        )}
      </div>

      {/* What the chat is about, at a glance */}
      {item.context?.itemTitle && item.context.itemImage && item.context.itemImage !== item.participantAvatar && (
        <Image
          src={item.context.itemImage}
          alt=""
          width={44}
          height={44}
          className="h-11 w-11 flex-shrink-0 rounded-lg object-cover"
          unoptimized
        />
      )}
    </button>
  );
}

interface MessagesScreenProps {
  initialConvId?: string;
}

export function MessagesScreen({ initialConvId }: MessagesScreenProps) {
  const { user } = useAuth();
  const router = useRouter();
  const { toast } = useToast();

  const [selectedConvId, setSelectedConvId] = useState<string | null>(
    initialConvId || null,
  );
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [searching, setSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterTab>("all");

  const [friends, setFriends] = useState<
    { id: string; name: string; username?: string | null; avatar_url: string | null }[]
  >([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [isNewMessageOpen, setIsNewMessageOpen] = useState(false);
  const [isNewGroupOpen, setIsNewGroupOpen] = useState(false);

  const FILTERS: { key: FilterTab; label: string }[] = [
    { key: "all", label: "All" },
    { key: "friends", label: "Friends" },
    { key: "groups", label: "Group chats" },
    { key: "marketplace", label: "Marketplace" },
    { key: "events", label: "Events" },
    { key: "business", label: "Business" },
  ];

  useEffect(() => {
    if (initialConvId) {
      setSelectedConvId(initialConvId);
    }
  }, [initialConvId]);

  const fetchConversations = useCallback(async () => {
    if (!user) return;
    try {
      const { data, error } = await supabase
        .from("conversations")
        .select("*")
        .contains("participant_ids", [user.id])
        .order("updated_at", { ascending: false });

      if (error || !data) return;
      const conversationIds = data.map((conversation: any) => conversation.id);
      const groupIds = data.filter((conversation: any) => conversation.type === "group").map((conversation: any) => conversation.id);

      const [{ data: unreadData }, { data: groupMemberRows }] = await Promise.all([
        conversationIds.length
          ? supabase.from("messages")
              .select("conversation_id, read_by, sender_id, message_type, deleted_for_everyone_at")
              .neq("sender_id", user.id)
              .in("conversation_id", conversationIds)
          : Promise.resolve({ data: [] as any[] }),
        groupIds.length
          ? supabase.from("conversation_members")
              .select("conversation_id, user_id")
              .eq("status", "active")
              .in("conversation_id", groupIds)
          : Promise.resolve({ data: [] as any[] }),
      ]);

      const unreadCounts = (unreadData || [])
        .filter((curr: any) => curr.message_type !== "system" && !curr.deleted_for_everyone_at && !curr.read_by?.includes(user.id))
        .reduce((acc: Record<string, number>, curr: any) => {
          acc[curr.conversation_id] = (acc[curr.conversation_id] || 0) + 1;
          return acc;
        }, {});

      const otherUserIds = Array.from(new Set(
        data.filter((conversation: any) => conversation.type !== "group")
          .map((conversation: any) => conversation.participant_ids?.find((id: string) => id !== user.id))
          .filter(Boolean),
      )) as string[];
      const groupMemberUserIds = Array.from(new Set((groupMemberRows || []).map((row: any) => row.user_id))) as string[];
      const profileIds = Array.from(new Set([...otherUserIds, ...groupMemberUserIds]));

      let usersMap = new Map<string, any>();
      if (profileIds.length > 0) {
        const { data: usersData } = await supabase
          .from("public_profiles")
          .select("id, name, username, avatar_url, phone_verified, is_online, last_seen")
          .in("id", profileIds);
        if (usersData) usersMap = new Map(usersData.map((profile: any) => [profile.id, profile]));
      }

      const groupMembersByConversation = new Map<string, any[]>();
      (groupMemberRows || []).forEach((row: any) => {
        const current = groupMembersByConversation.get(row.conversation_id) || [];
        current.push(row);
        groupMembersByConversation.set(row.conversation_id, current);
      });

      const formatted: Conversation[] = data
        .filter((conversation: any) => conversation.type === "group"
          ? !conversation.deleted_by?.includes(user.id)
          : !conversation.deleted_by?.includes(user.id) || (unreadCounts[conversation.id] || 0) > 0)
        .map((conversation: any) => {
          const isGroup = conversation.type === "group";
          const otherId = isGroup ? null : conversation.participant_ids?.find((id: string) => id !== user.id);
          const otherUser = otherId ? usersMap.get(otherId) : null;
          const convType: ConvType = isGroup ? "group" : getConversationType(conversation);
          const groupMembers = groupMembersByConversation.get(conversation.id) || [];
          const groupNames = groupMembers
            .map((member: any) => usersMap.get(member.user_id)?.name)
            .filter(Boolean);
          const isBiz = !isGroup && (convType === "briefcase" || !!conversation.business_id);
          const participantName = isGroup
            ? conversation.title || groupNames.slice(0, 3).join(", ") || "Group chat"
            : isBiz
              ? conversation.business_name || conversation.item_title || otherUser?.name || "Business"
              : otherUser?.name || conversation.item_title || "Neighbour";
          const participantAvatar = isGroup
            ? conversation.avatar_url || null
            : isBiz && (conversation.business_image || conversation.item_image)
              ? conversation.business_image || conversation.item_image
              : otherUser?.avatar_url && !otherUser.avatar_url.startsWith("file://")
                ? otherUser.avatar_url
                : null;

          return {
            id: conversation.id,
            type: convType,
            isGroup,
            groupMemberCount: isGroup ? groupMembers.length : undefined,
            participantId: otherId || "",
            participantName,
            participantAvatar,
            lastMessage: conversation.last_message_text || conversation.last_message || (isGroup ? "Group chat started" : "Tap to chat"),
            timestamp: conversation.last_message_timestamp || conversation.updated_at || conversation.created_at,
            unreadCount: unreadCounts[conversation.id] || 0,
            isVerified: !isGroup && !!otherUser?.phone_verified,
            isOnline: !isGroup && !!otherUser?.is_online,
            lastSeen: !isGroup ? otherUser?.last_seen || null : null,
            context: !isGroup && (conversation.item_title || conversation.item_id || conversation.business_name)
              ? {
                  itemId: conversation.item_id,
                  itemTitle: conversation.item_title || conversation.business_name,
                  itemImage: conversation.item_image || conversation.business_image,
                  itemPrice: conversation.item_price,
                }
              : undefined,
          };
        });

      setConversations(formatted);
    } catch (e) {
      console.error("Fetch conversations error:", e);
    } finally {
      setLoading(false);
    }
  }, [user, initialConvId]);

  useEffect(() => {
    fetchConversations();

    if (!user) return;
    const channel = supabase
      .channel("conversations_realtime_web")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversations" },
        () => fetchConversations(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages" },
        () => fetchConversations(),
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, fetchConversations]);

  useEffect(() => {
    if (!user?.id) return;
    const refresh = () => {
      if (!document.hidden) {
        setNow(Date.now());
        void fetchConversations();
      }
    };
    const tick = setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 15000);
    const poll = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [user?.id, fetchConversations]);

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      if (activeFilter === "events" && c.type !== "event") return false;
      if (activeFilter === "friends" && c.type !== "friend") return false;
      if (activeFilter === "groups" && c.type !== "group") return false;
      if (activeFilter === "marketplace" && c.type !== "marketplace")
        return false;
      if (activeFilter === "business" && c.type !== "briefcase") return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          c.participantName.toLowerCase().includes(q) ||
          c.lastMessage.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [conversations, activeFilter, searchQuery]);

  const totalUnread = useMemo(() => {
    return conversations.reduce((sum, c) => sum + c.unreadCount, 0);
  }, [conversations]);

  const handleSelectConv = (id: string, e?: React.MouseEvent) => {
    setSelectedConvId(id);
    router.push(`/messages/${id}`);
  };

  const handleDeleteConversation = async (
    conversationId: string,
    e: React.MouseEvent,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) return;
    if (
      !confirm(
        conversations.find((conversation) => conversation.id === conversationId)?.isGroup
          ? "Hide this group chat from your Messages list? You will remain a member."
          : "Are you sure you want to delete this conversation? This action cannot be undone.",
      )
    )
      return;

    try {
      const target = conversations.find((conversation) => conversation.id === conversationId);
      if (target?.isGroup) {
        const { error } = await supabase.rpc("hide_group_conversation", { p_conversation_id: conversationId });
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from("conversations")
          .select("deleted_by")
          .eq("id", conversationId)
          .single();
        if (error) throw error;
        const currentDeletedBy = data.deleted_by || [];
        if (!currentDeletedBy.includes(user.id)) {
          const { error: updateError } = await supabase
            .from("conversations")
            .update({ deleted_by: [...currentDeletedBy, user.id] })
            .eq("id", conversationId);
          if (updateError) throw updateError;
        }
      }

        setConversations((prev) => prev.filter((c) => c.id !== conversationId));
        if (selectedConvId === conversationId) {
          setSelectedConvId(null);
          if (typeof window !== "undefined") {
            window.history.pushState(null, "", "/messages");
          }
        }
        toast({ title: "Conversation deleted" });
    } catch (e) {
      console.error("Failed to delete conversation", e);
      toast({ title: "Failed to delete conversation", variant: "destructive" });
    }
  };

  // Load connections for New Message dialog
  useEffect(() => {
    if (!user || (!isNewMessageOpen && !isNewGroupOpen)) return;
    const loadFriends = async () => {
      setFriendsLoading(true);
      try {
        const [{ data: following, error: followingError }, { data: followers, error: followersError }] = await Promise.all([
          supabase.from("followers").select("following_id").eq("follower_id", user.id),
          supabase.from("followers").select("follower_id").eq("following_id", user.id),
        ]);
        if (followingError) throw followingError;
        if (followersError) throw followersError;
        const followerIds = new Set((followers || []).map((row: any) => row.follower_id));
        const mutualIds = (following || []).map((row: any) => row.following_id).filter((id: string) => followerIds.has(id));
        if (mutualIds.length > 0) {
          const { data: friendsData, error: friendsError } = await supabase
            .from("public_profiles")
            .select("id, name, username, avatar_url")
            .in("id", mutualIds);
          if (friendsError) throw friendsError;
          setFriends(friendsData || []);
        } else {
          setFriends([]);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setFriendsLoading(false);
      }
    };
    loadFriends();
  }, [user, isNewMessageOpen, isNewGroupOpen]);

  const handleStartChat = async (friendId: string) => {
    if (!user) return;
    try {
      const sortedIds = [user.id, friendId].sort();
      const { data: existingConvs } = await supabase
        .from("conversations")
        .select("id, type")
        .contains("participant_ids", sortedIds);

      const existing = existingConvs?.find((c) => c.type === "friend");
      let cid: string;

      if (!existing) {
        const { data: newConv, error } = await supabase
          .from("conversations")
          .insert({
            participant_ids: sortedIds,
            type: "friend",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .select("id")
          .single();
        if (error) throw error;
        cid = newConv.id;
      } else {
        cid = existing.id;
      }

      setIsNewMessageOpen(false);
      handleSelectConv(cid);
    } catch (err) {
      toast({ title: "Failed to start chat", variant: "destructive" });
    }
  };

  return (
    <div className="w-full h-full bg-[var(--yrdly-dark)] overflow-hidden flex flex-col md:flex-row font-yrdly-body">
      {/* ── Left Sidebar (Conversations List) ── */}
      <div
        className={cn(
          "w-full md:w-[min(20rem,35%)] lg:w-[min(24rem,35%)] flex flex-col h-full shrink-0 border-r border-[var(--yrdly-glass-border)] bg-[var(--yrdly-dark)]",
          selectedConvId ? "hidden md:flex" : "flex",
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          {searching ? (
            <div className="flex items-center gap-3 w-full">
              <div className="flex-1 flex items-center gap-2 bg-surface border border-[var(--yrdly-glass-border)] rounded-full px-3.5 py-2">
                <Search className="w-4 h-4 text-foreground/75" />
                <input
                  autoFocus
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search messages"
                  placeholder="Search messages..."
                  className="w-full bg-transparent outline-none text-base text-foreground placeholder:text-foreground/75 font-yrdly-body"
                />
                {searchQuery.length > 0 && (
                  <button type="button" aria-label="Clear search" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setSearchQuery("")}>
                    <X className="w-4 h-4 text-foreground/75" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearching(false);
                  setSearchQuery("");
                }}
                className="text-sm font-semibold text-[var(--yrdly-action)] hover:opacity-80"
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground font-yrdly-display">
                  Messages
                </h1>
                {totalUnread > 0 && (
                  <span className="rounded-full bg-[var(--yrdly-action)] px-2 py-0.5 text-xs font-bold text-white">
                    {totalUnread}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Search messages"
                  onClick={() => setSearching(true)}
                  className="h-11 w-11 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full flex items-center justify-center text-foreground hover:bg-[var(--surface-container)] transition-all"
                >
                  <Search className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  aria-label="Create group chat"
                  title="Create group chat"
                  onClick={() => setIsNewGroupOpen(true)}
                  className="h-11 w-11 shrink-0 rounded-full flex items-center justify-center text-foreground hover:bg-[var(--surface-container)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <UsersRound className="h-4 w-4" />
                </button>
                <Dialog
                  open={isNewMessageOpen}
                  onOpenChange={setIsNewMessageOpen}
                >
                  <DialogTrigger asChild>
                    <button
                      type="button"
                      aria-label="New message"
                      className="h-11 w-11 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full flex items-center justify-center bg-primary text-primary-foreground transition-all hover:opacity-90"
                    >
                      <Plus className="w-5 h-5" />
                    </button>
                  </DialogTrigger>
                  <DialogContent className="bg-[var(--yrdly-dark)] border border-[var(--yrdly-glass-border)] text-foreground font-yrdly-body max-w-md rounded-2xl p-5">
                    <DialogHeader>
                      <DialogTitle className="font-yrdly-display font-bold text-lg">
                        New Chat
                      </DialogTitle>
                    </DialogHeader>

                    <div className="py-1 max-h-[280px] overflow-y-auto space-y-1">
                      {friendsLoading ? (
                        <div className="flex justify-center py-6">
                          <Skeleton className="w-6 h-6 rounded-full" />
                        </div>
                      ) : friends.length === 0 ? (
                        <div className="p-6 text-center text-xs text-foreground/75">
                          You have no connections to message yet.
                        </div>
                      ) : (
                        friends.map((friend) => (
                          <button
                            key={friend.id}
                            onClick={() => handleStartChat(friend.id)}
                            className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-white/5 transition-colors text-left"
                          >
                            <Avatar className="w-9 h-9 border border-[var(--yrdly-glass-border)]">
                              <AvatarImage
                                src={friend.avatar_url || "/placeholder.svg"}
                              />
                              <AvatarFallback className="bg-primary text-primary-foreground font-bold font-yrdly-display text-xs">
                                {friend.name?.charAt(0) || "?"}
                              </AvatarFallback>
                            </Avatar>
                            <div className="flex-1 overflow-hidden">
                              <p className="font-bold text-sm truncate text-foreground font-yrdly-display">
                                {friend.name}
                              </p>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </>
          )}
        </div>

        {/* Filter Pills */}
        {!searching && (
          <div className="px-4 mb-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
              {FILTERS.map((item) => {
                const active = activeFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveFilter(item.key)}
                    className={cn(
                      "min-h-11 px-3.5 py-2 rounded-full text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-all border flex-shrink-0",
                      active
                        ? "bg-[#82DB7E]/10 border-[#82DB7E]/30 text-[var(--yrdly-action)] font-bold"
                        : "bg-transparent border-[var(--yrdly-glass-border)] text-foreground/75 hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto divide-y divide-surface">
          {loading ? (
            <div className="space-y-2 p-4">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="flex items-center gap-3.5 p-3 rounded-2xl border border-[var(--yrdly-glass-border)] bg-card"
                >
                  <Skeleton className="w-12 h-12 rounded-full flex-shrink-0" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-3 w-48" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full px-6 text-center gap-4">
              <div className="w-16 h-16 rounded-3xl bg-surface border border-[var(--yrdly-glass-border)] flex items-center justify-center">
                <MessageSquare className="w-8 h-8 text-[var(--yrdly-action)]" />
              </div>
              <div>
                <h3 className="text-base font-bold font-yrdly-display text-foreground mb-1">
                  No messages yet
                </h3>
                <p className="text-xs text-muted-foreground max-w-xs">
                  Say hello to someone in your neighbourhood.
                </p>
              </div>
              <button
                type="button"
                onClick={() => router.push("/explore")}
                className="h-11 px-5 rounded-full bg-primary text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                Start a Conversation
              </button>
            </div>
          ) : (
            filteredConversations.map((item) => (
              <ConversationItem
                now={now}
                key={item.id}
                item={item}
                isActive={selectedConvId === item.id}
                onSelect={handleSelectConv}
                onDelete={handleDeleteConversation}
              />
            ))
          )}
        </div>
      </div>

      {/* ── Right Main Pane (Active Chat Screen) ── */}
      <div
        className={cn(
          "flex-1 flex flex-col h-full min-h-0 min-w-0 bg-[var(--yrdly-dark)]/50",
          !selectedConvId ? "hidden md:flex" : "flex",
        )}
      >
        {selectedConvId ? (
          <ConversationScreen
            key={selectedConvId}
            conversationId={selectedConvId}
            onBack={() => {
              setSelectedConvId(null);
              router.push("/messages");
            }}
            isEmbedded
          />
        ) : (
          <div className="flex flex-col items-center justify-center h-full p-8 text-center bg-[var(--yrdly-dark)]">
            <div className="w-20 h-20 rounded-3xl bg-surface border border-[var(--yrdly-glass-border)] flex items-center justify-center mb-4 text-[var(--yrdly-action)]">
              <MessageSquare className="w-10 h-10" />
            </div>
            <h2 className="text-xl font-bold font-yrdly-display text-foreground mb-1">
              Your Messages
            </h2>
            <p className="text-sm text-foreground/75 max-w-sm font-yrdly-body">
              Select a conversation from the sidebar to chat with neighbours,
              sellers, or local businesses.
            </p>
          </div>
        )}
      </div>
      <CreateGroupChatDialog
        open={isNewGroupOpen}
        onOpenChange={setIsNewGroupOpen}
        friends={friends}
        onCreated={(conversationId) => {
          void fetchConversations();
          handleSelectConv(conversationId);
        }}
      />
    </div>
  );
}
