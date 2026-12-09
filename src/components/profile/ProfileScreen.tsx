"use client";
import { ProfilePicture } from "@/components/profile/ProfilePicture";

import { useState, useEffect, useCallback, useMemo, useRef as reactUseRef } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ArrowLeft, MapPin, Calendar, Users, MessageCircle, ShoppingBag,
  Briefcase, CalendarDays, Clock, Heart, MoreHorizontal, UserMinus,
  Ticket, Package, ChevronRight, TrendingUp, Shield, Check, X, BadgeCheck, Star, Play, Bookmark, Settings, Camera
} from "lucide-react";
import { ShareIcon } from "@/components/icons/ShareIcon";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import { useRouter } from "next/navigation";
import type { User, Post } from "@/types/index";
import { NotificationTriggers } from "@/lib/notifications/notification-triggers";
import { FriendsList } from "../people/FriendsList";
import { useToast } from "@/hooks/use-toast";
import { ActivityIndicator } from "@/components/feed/ActivityIndicator";
import Image from "next/image";
import { ProfileQuickAccess } from "./ProfileQuickAccess";
import { EmptyState } from "@/components/ui/empty-state";
import { CreateBusinessDialog } from "../businesses/CreateBusinessDialog";
import { BusinessCreatorOnboarding } from "../businesses/BusinessCreatorOnboarding";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { ProfilePostGridItem } from "@/components/profile/ProfilePostGridItem";
import { supportsPostEngagement } from "@/lib/posts/post-engagement";
import { RightRail } from "@/components/layout/RightRail";
import { useFriendshipGlobal } from "@/hooks/use-friendship-global";
import { GlassCard } from "@/components/ui/glass-card";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const GREEN = "hsl(var(--primary))";

interface ProfileScreenProps {
  onBack?: () => void;
  user?: User;
  isOwnProfile?: boolean;
  targetUserId?: string;
  targetUser?: User;
}

// ─── Tab pill bar ────────────────────────────────────────────────────────────
const TABS = [
  { key: "posts", label: "Posts" },
  { key: "texts", label: "Texts" },
  { key: "saved", label: "Saved" },
];

function TabBar({ active, onChange }: { active: string; onChange: (k: string) => void }) {
  return (
    <div
      className="flex items-center justify-around p-1 rounded-full border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] backdrop-blur-md font-yrdly-body"
    >
      {TABS.map(({ key, label }) => {
        const isActive = active === key;
        return (
          <button
            key={key}
            onClick={() => onChange(key)}
            aria-pressed={isActive}
            className={`flex-1 min-h-11 py-2 rounded-full text-sm font-bold uppercase tracking-wider transition-all text-center ${
              isActive
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-[var(--yrdly-label)] hover:text-foreground"
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function SavedItemCard({ item, onClick }: { item: any; onClick: () => void }) {
  const category = String(item.category || "General");
  const isEvent = category === "Event";
  const isBusiness = category === "Business";
  const isListing = category === "For Sale" || category === "Giveaway";
  const isVideo = !isEvent && !isBusiness && (!!item.video_url || !!item.video_urls?.length || !!item.video_thumbnail_url);
  const image = item.video_thumbnail_url || item.image_url || item.image_urls?.[0] || null;
  const title = item.title || item.text || item.name || "Saved item";
  const excerpt = item.title && item.text && item.title !== item.text
    ? item.text
    : item.description || null;
  const typeLabel = isEvent
    ? "Event"
    : isBusiness
      ? "Business"
      : isListing
        ? "Marketplace listing"
        : isVideo
          ? "Video post"
          : image
            ? "Photo post"
            : "Text post";

  return (
    <GlassCard
      onClick={onClick}
      className="group rounded-2xl p-3 sm:p-4 cursor-pointer transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <div className="flex items-center justify-between gap-3 mb-2.5">
        <span className="text-[0.65rem] font-bold uppercase tracking-wider text-[var(--yrdly-label)] font-yrdly-display">
          {typeLabel}
        </span>
        <Bookmark className="w-4 h-4 flex-shrink-0 text-primary" aria-label="Saved" />
      </div>
      <div className={image ? "flex items-start gap-3 sm:gap-4" : "block"}>
        {image && (
          <div className="relative w-24 h-24 sm:w-28 sm:h-28 flex-shrink-0 overflow-hidden rounded-xl bg-[var(--yrdly-glass-bg)]">
            <Image src={image} alt="" fill sizes="(max-width: 640px) 96px, 112px" className="object-cover transition-transform duration-200 group-hover:scale-[1.03]" />
            {isVideo && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                <Play className="w-7 h-7 text-white fill-white drop-shadow" />
              </span>
            )}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm sm:text-[0.95rem] font-semibold leading-snug text-foreground line-clamp-3 font-yrdly-display">
            {title}
          </p>
          {excerpt && (
            <p className="mt-1.5 text-xs sm:text-sm leading-relaxed text-[var(--yrdly-label)] line-clamp-2 font-yrdly-body">
              {excerpt}
            </p>
          )}
          {isListing && typeof item.price === "number" && (
            <p className="mt-2 text-sm font-bold text-primary font-yrdly-display">
              {new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(item.price)}
            </p>
          )}
        </div>
      </div>
    </GlassCard>
  );
}

function isMediaPost(p: any): boolean {
  return !!p.image_url || !!(p.image_urls && p.image_urls.length > 0) || !!p.video_url || !!(p.video_urls && p.video_urls.length > 0) || !!p.video_thumbnail_url;
}

export function ProfileScreen({ onBack, user, isOwnProfile = true, targetUserId, targetUser: externalTargetUser }: ProfileScreenProps) {
  const router = useRouter();
  const { user: currentUser, profile: currentProfile } = useAuth();
  const { toast } = useToast();

  const [profileData, setProfileData] = useState<any>(null);
  const [userPosts, setUserPosts] = useState<Post[]>([]);
  const [savedPosts, setSavedPosts] = useState<any[]>([]);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("posts");
  const [showFriendsList, setShowFriendsList] = useState(false);
  const [showRemoveFriendDialog, setShowRemoveFriendDialog] = useState(false);
  const [stats, setStats] = useState({ friends: 0, events: 0, followers: 0, following: 0 });
  const hasTriggeredViewRef = reactUseRef<boolean>(false);

  const [isFollowing, setIsFollowing] = useState(false);
  const [targetFollowsMe, setTargetFollowsMe] = useState(false);
  const [isMutualFollow, setIsMutualFollow] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [isCreateBusinessOpen, setIsCreateBusinessOpen] = useState(false);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [hasBusiness, setHasBusiness] = useState(false);
  const [userBusinessId, setUserBusinessId] = useState<string | null>(null);

  useEffect(() => {
    if (!currentUser?.id) return;

    const refreshOwnedBusiness = async () => {
      const { data } = await supabase
        .from("businesses")
        .select("id")
        .eq("owner_id", currentUser.id)
        .eq("is_active", true)
        .order("created_at", { ascending: false })
        .limit(1);
      setHasBusiness(!!data?.length);
      setUserBusinessId(data?.[0]?.id || null);
    };

    refreshOwnedBusiness();
    const channel = supabase
      .channel(`owned-business:${currentUser.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "businesses", filter: `owner_id=eq.${currentUser.id}` },
        () => refreshOwnedBusiness()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentUser?.id]);

  const targetUser = externalTargetUser || user || currentUser;
  const targetProfile = externalTargetUser ? null : (user ? null : currentProfile);
  const isExternalProfile = !!targetUserId && targetUserId !== currentUser?.id;
  const actualIsOwnProfile = isOwnProfile !== undefined ? isOwnProfile : !isExternalProfile;

  const mediaPosts = useMemo(() => userPosts.filter(isMediaPost), [userPosts]);
  const textPosts  = useMemo(() => userPosts.filter((p) => !isMediaPost(p)), [userPosts]);

  const fetchSavedPosts = useCallback(async () => {
    if (!targetUser) return;
    setLoadingSaved(true);
    try {
      const [postRes, eventRes, businessRes] = await Promise.all([
        supabase.from('post_bookmarks').select('post_id, created_at, posts(*)').eq('user_id', targetUser.id),
        supabase.from('event_bookmarks').select('event_id, created_at, events(*)').eq('user_id', targetUser.id),
        supabase.from('business_favorites').select('business_id, created_at, businesses(*)').eq('user_id', targetUser.id),
      ]);

      const extractedPosts = (postRes.data || [])
        .filter((item: any) => item.posts != null && item.posts.moderation_status !== 'rejected')
        .map((item: any) => ({ ...item.posts, bookmark_created_at: item.created_at }));

      const extractedEvents = (eventRes.data || [])
        .filter((item: any) => item.events != null)
        .map((item: any) => ({
          id: item.events.id,
          text: item.events.title,
          title: item.events.title,
          image_urls: item.events.image_urls?.length ? item.events.image_urls : item.events.cover_image_url ? [item.events.cover_image_url] : [],
          category: 'Event',
          event_link: `/events/${item.events.id}`,
          bookmark_created_at: item.created_at,
        }));

      const extractedBusinesses = (businessRes.data || [])
        .filter((item: any) => item.businesses?.is_active === true)
        .map((item: any) => ({
          id: item.businesses.id,
          text: item.businesses.name,
          title: item.businesses.name,
          image_urls: item.businesses.logo_url || item.businesses.logo || item.businesses.cover_image || item.businesses.image_urls?.[0] ? [item.businesses.logo_url || item.businesses.logo || item.businesses.cover_image || item.businesses.image_urls?.[0]] : [],
          category: 'Business',
          event_link: `/businesses/${item.businesses.id}`,
          bookmark_created_at: item.created_at,
        }));

      const combined = [...extractedPosts, ...extractedEvents, ...extractedBusinesses].sort(
        (a, b) => new Date(b.bookmark_created_at).getTime() - new Date(a.bookmark_created_at).getTime()
      );
      setSavedPosts(combined);
    } catch (e) {
      console.error('Error fetching saved items:', e);
    } finally {
      setLoadingSaved(false);
    }
  }, [targetUser]);

  useEffect(() => {
    if (activeTab === "saved") {
      fetchSavedPosts();
    }
  }, [activeTab, fetchSavedPosts]);

  // ── Shared friendship hook (only active when viewing another user's profile) ──
  const friendship = useFriendshipGlobal(
    !actualIsOwnProfile && targetUser?.id !== currentUser?.id ? targetUser?.id : undefined
  );
  const friendshipStatus = friendship.status;

  const refreshProfileData = useCallback(async () => {
    if (!targetUser) return;
    const { data } = await supabase.from('public_profiles').select('*').eq("id", targetUser.id).single();
    if (data) { setStats((p) => ({ ...p, friends: data.friend_count || 0 })); setProfileData(data); }
  }, [targetUser]);

  useEffect(() => { if (targetUser) refreshProfileData(); }, [targetUser?.id, refreshProfileData, targetUser]);

  useEffect(() => {
    if (!targetUser) return;
    const fetch = async () => {
      const { data: userData } = await supabase.from('public_profiles').select('*').eq("id", targetUser.id).single();
      if (userData) setProfileData(userData);

      const [postsRes, followersRes, followingRes] = await Promise.all([
        supabase.from("posts").select("*, group:groups(id, name)").eq("user_id", targetUser.id).order("timestamp", { ascending: false }).limit(40),
        supabase.from("followers").select("id", { count: "exact", head: true }).eq("following_id", targetUser.id),
        supabase.from("followers").select("id", { count: "exact", head: true }).eq("follower_id", targetUser.id),
      ]);

      if (currentUser?.id && targetUser.id !== currentUser.id) {
        const [{ data: fData }, { data: reciprocalFollow }] = await Promise.all([
          supabase.from('followers').select('id').eq('follower_id', currentUser.id).eq('following_id', targetUser.id).maybeSingle(),
          supabase.from('followers').select('id').eq('follower_id', targetUser.id).eq('following_id', currentUser.id).maybeSingle(),
        ]);
        setIsFollowing(!!fData);
        setTargetFollowsMe(!!reciprocalFollow);
        setIsMutualFollow(!!fData && !!reciprocalFollow);
      } else {
        setTargetFollowsMe(false);
        setIsMutualFollow(false);
      }

      setUserPosts(postsRes.data || []);
      setStats({
        friends: userData?.friends?.length || 0,
        events: 0,
        followers: followersRes.count || 0,
        following: followingRes.count || 0,
      });
      setLoading(false);
      
      if (!hasTriggeredViewRef.current && currentUser?.id && targetUser.id !== currentUser.id) {
          hasTriggeredViewRef.current = true;
          NotificationTriggers.onProfileView(targetUser.id, currentUser.id).catch(console.error);
      }
    };
    fetch();
  }, [targetUser, targetProfile, currentUser, hasTriggeredViewRef]);

  const handleToggleFollow = async () => {
    if (!currentUser || !targetUser) return;
    setFollowLoading(true);
    try {
      if (isFollowing) {
        const { error } = await supabase.from('followers').delete().eq('follower_id', currentUser.id).eq('following_id', targetUser.id);
        if (error) throw error;
        setIsFollowing(false);
        setIsMutualFollow(false);
      } else {
        const { error } = await supabase.from('followers').insert({ follower_id: currentUser.id, following_id: targetUser.id });
        if (error) throw error;
        setIsFollowing(true);
        setIsMutualFollow(targetFollowsMe);
        void NotificationTriggers.onNewFollower(currentUser.id, targetUser.id);
      }
    } catch (e: any) {
      toast({ variant: 'destructive', description: e.message });
    } finally {
      setFollowLoading(false);
    }
  };

  const getProfileShareUrl = () => {
    const profileId = targetUser?.id || targetUserId;
    return profileId ? `https://app.yrdly.ng/profile/${encodeURIComponent(profileId)}` : null;
  };

  const handleShareProfile = async () => {
    const url = getProfileShareUrl();
    if (!url) return;
    const shareData = {
      title: `${name} on YRDLY`,
      text: `Check out ${name}'s profile on YRDLY!`,
      url,
    };
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share(shareData);
      } else {
        await navigator.clipboard.writeText(url);
        toast({ title: "Profile link copied!" });
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(url);
        toast({ title: "Profile link copied!" });
      } catch {
        toast({ variant: "destructive", title: "Could not share profile", description: "Please copy the profile link and try again." });
      }
    }
  };

  const handleMessageMutual = async () => {
    if (!currentUser || !targetUser || !isMutualFollow) return;
    const participantIds = [currentUser.id, targetUser.id].sort();
    try {
      const { data: conversations, error: lookupError } = await supabase
        .from('conversations')
        .select('id, participant_ids, type')
        .contains('participant_ids', [currentUser.id]);
      if (lookupError) throw lookupError;
      const existing = conversations?.find((conversation) =>
        conversation.type === 'friend' &&
        conversation.participant_ids?.length === 2 &&
        participantIds.every((id) => conversation.participant_ids.includes(id))
      );
      let conversationId = existing?.id;
      if (!conversationId) {
        const { data, error } = await supabase
          .from('conversations')
          .insert({ participant_ids: participantIds, type: 'friend' })
          .select('id')
          .single();
        if (error) throw error;
        conversationId = data.id;
      }
      router.push(`/messages/${conversationId}`);
    } catch (error) {
      console.error('Unable to start mutual-follow conversation:', error);
      toast({ variant: 'destructive', title: 'Could not start a conversation', description: 'Please try again.' });
    }
  };

  if (loading) {
    return (
      <div className="p-4 space-y-5 max-w-2xl mx-auto min-h-[100dvh] bg-[var(--yrdly-dark)]">
        <Skeleton className="h-64 w-full rounded-[11px]" />
        <Skeleton className="h-20 w-full rounded-[11px]" />
      </div>
    );
  }

  const displayUser = profileData || targetUser;
  const displayProfile = isExternalProfile ? profileData : (targetProfile ?? profileData);
  const name = (displayProfile as any)?.name || (displayUser as any)?.name || "Anonymous";
  const username = (displayProfile as any)?.username || (displayUser as any)?.user_metadata?.username || (displayUser as any)?.email?.split("@")[0] || null;
  const bio = (displayProfile as any)?.bio;
  const avatarUrl = (displayProfile as any)?.avatar_url || (displayUser as any)?.avatar_url;
  
  const formattedLocation = [
    (displayProfile as any)?.home_ward,
    (displayProfile as any)?.home_lga,
    (displayProfile as any)?.home_state || (displayProfile as any)?.location?.state
  ].filter(Boolean).join(", ") || null;

  const isVerifiedUser = !!(displayProfile as any)?.is_verified || !!(displayProfile as any)?.phone_verified;
  const isVerifiedSeller = !!(displayProfile as any)?.verified_seller;
  const viewerLga = (currentProfile as any)?.home_lga || (currentUser as any)?.user_metadata?.home_lga || null;

  return (
    <div className="pb-28 max-w-2xl lg:max-w-4xl min-[1440px]:max-w-7xl mx-auto px-yrdly-md pt-4 min-h-[100dvh] bg-[var(--yrdly-dark)] text-foreground font-yrdly-body min-[1440px]:grid min-[1440px]:grid-cols-[minmax(0,1fr)_340px] min-[1440px]:gap-6 items-start">
      <div className="min-w-0">
        {/* ── Top Header ── */}
        <div className="flex items-center justify-between py-2 mb-4">
          {onBack ? (
            <button aria-label="Back" onClick={onBack} className="w-11 h-11 rounded-xl flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)]">
              <ArrowLeft className="w-4 h-4 text-foreground" />
            </button>
          ) : <div className="w-11" />}

          <h1 className="text-base font-bold text-foreground font-yrdly-display">
            Profile
          </h1>

          {actualIsOwnProfile ? (
            <button
              onClick={() => router.push("/settings")}
              className="w-11 h-11 rounded-xl flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] transition-colors hover:bg-white/5"
              title="Settings"
            >
              <Settings className="w-4 h-4 text-[var(--yrdly-label)]" />
            </button>
          ) : <div className="w-11" />}
        </div>

        {/* ── Identity Block (Mobile Parity + Desktop Redesign) ── */}
        <section className="mb-6">
          <div className="flex items-start gap-4 mb-4">
            {/* Avatar with Camera Icon Overlay */}
            <div className="relative flex-shrink-0">
              <div className="w-20 h-20 lg:w-28 lg:h-28 rounded-full overflow-hidden border-2 border-primary/30 bg-[var(--yrdly-glass-bg)] transition-all">
                <ProfilePicture src={avatarUrl} name={name} className="w-20 h-20 lg:w-28 lg:h-28" />
              </div>
              {actualIsOwnProfile && (
                <button
                  onClick={() => router.push("/settings/profile")}
                  className="absolute -bottom-2 -right-2 w-11 h-11 rounded-full flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  title="Edit Photo"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-background" style={{ background: GREEN }}>
                    <Camera className="w-3 h-3 text-black" />
                  </span>
                </button>
              )}
            </div>

            {/* Name & Handle & Desktop Inline Stats */}
            <div className="flex-1 min-w-0 pt-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h2 className="text-xl lg:text-2xl font-bold text-foreground truncate font-yrdly-display">
                    {name}
                  </h2>
                  {isVerifiedUser && <VerifiedBadge size={16} />}
                </div>

                {/* Desktop Action Button */}
                <div className="hidden lg:flex lg:items-center lg:gap-2">
                  {actualIsOwnProfile ? (
                    <button
                      onClick={() => router.push("/settings/profile")}
                      className="min-h-11 px-5 rounded-full border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] text-sm font-semibold text-muted-foreground font-yrdly-body transition-colors hover:bg-white/5"
                    >
                      Edit Profile
                    </button>
                  ) : (
                    <button
                      onClick={handleToggleFollow}
                      disabled={followLoading}
                      className={`min-h-11 px-5 rounded-full text-sm font-bold font-yrdly-body transition-all flex items-center gap-1.5 ${
                        isFollowing
                          ? "bg-[var(--yrdly-glass-bg)] border border-[var(--yrdly-glass-border)] text-foreground hover:bg-white/10"
                          : "bg-primary text-primary-foreground hover:opacity-90"
                      } disabled:opacity-50`}
                    >
                      {isFollowing ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> Following
                        </>
                      ) : (
                        "Follow"
                      )}
                    </button>
                  )}
                  <button
                    onClick={handleShareProfile}
                    className="min-h-11 px-4 rounded-full border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] text-sm font-semibold text-foreground font-yrdly-body transition-colors hover:bg-white/10 flex items-center gap-1.5"
                    aria-label="Share profile"
                  >
                    <ShareIcon className="w-3.5 h-3.5" /> Share
                  </button>
                  
                  {!actualIsOwnProfile && isMutualFollow && (
                    <button
                      onClick={handleMessageMutual}
                      className="min-h-11 px-4 rounded-full border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] text-sm font-semibold text-foreground font-yrdly-body transition-colors hover:bg-white/10 flex items-center gap-1.5"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> Message
                    </button>
                  )}
                </div>
              </div>

              {username && (
                <p className="text-xs text-[var(--yrdly-label)] mt-0.5 font-yrdly-body">
                  @{username}
                </p>
              )}

              {formattedLocation && (
                <div className="flex items-center gap-1 mt-1.5 text-xs text-[var(--yrdly-label)]">
                  <MapPin className="w-3 h-3 text-primary" />
                  <span className="truncate font-yrdly-body">{formattedLocation}</span>
                </div>
              )}

              {/* Inline Stats on Desktop */}
              <div className="hidden lg:flex items-center gap-6 mt-3 text-xs text-[var(--yrdly-label)] font-yrdly-body">
                <div>
                  <span className="font-extrabold text-foreground text-sm font-yrdly-display mr-1">
                    {userPosts.length}
                  </span>
                  posts
                </div>
                <button
                  onClick={() => router.push(`/network/${targetUser?.id}?mode=followers`)}
                  className="hover:opacity-80 transition-opacity"
                >
                  <span className="font-extrabold text-foreground text-sm font-yrdly-display mr-1">
                    {stats.followers.toLocaleString()}
                  </span>
                  followers
                </button>
                <button
                  onClick={() => router.push(`/network/${targetUser?.id}?mode=following`)}
                  className="hover:opacity-80 transition-opacity"
                >
                  <span className="font-extrabold text-foreground text-sm font-yrdly-display mr-1">
                    {stats.following.toLocaleString()}
                  </span>
                  following
                </button>
              </div>
            </div>
          </div>

          {/* Bio */}
          {bio && (
            <p className="text-sm text-foreground/90 leading-relaxed mb-4 font-yrdly-body">
              {bio}
            </p>
          )}

          {/* Mobile Action Button */}
          <div className="lg:hidden flex items-center gap-2">
            {actualIsOwnProfile ? (
              <button
                onClick={() => router.push("/settings/profile")}
                className="min-h-11 px-5 rounded-full border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] text-sm font-semibold text-muted-foreground font-yrdly-body transition-colors hover:bg-white/5"
              >
                Edit Profile
              </button>
            ) : (
              <button
                onClick={handleToggleFollow}
                disabled={followLoading}
                className={`min-h-11 px-5 rounded-full text-sm font-bold font-yrdly-body transition-all flex items-center gap-1.5 ${
                  isFollowing
                    ? "bg-[var(--yrdly-glass-bg)] border border-[var(--yrdly-glass-border)] text-foreground hover:bg-white/10"
                    : "bg-primary text-primary-foreground hover:opacity-90"
                } disabled:opacity-50`}
              >
                {isFollowing ? (
                  <>
                    <Check className="w-3.5 h-3.5" /> Following
                  </>
                ) : (
                  "Follow"
                )}
              </button>
            )}
            <button
              onClick={handleShareProfile}
              className="min-h-11 px-4 rounded-full border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] text-sm font-semibold text-foreground font-yrdly-body transition-colors hover:bg-white/10 flex items-center gap-1.5"
              aria-label="Share profile"
            >
              <ShareIcon className="w-3.5 h-3.5" /> Share
            </button>
            
            {!actualIsOwnProfile && isMutualFollow && (
              <button
                onClick={handleMessageMutual}
                className="min-h-11 px-4 rounded-full border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] text-sm font-semibold text-foreground font-yrdly-body transition-colors hover:bg-white/10 flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" /> Message
              </button>
            )}
          </div>
        </section>

        {/* ── Stats Bar (3-Column, hidden on lg+) ── */}
        <div className="flex lg:hidden items-center justify-between py-3 mb-5 border-y border-[var(--yrdly-glass-border)]">
          <div className="flex-1 text-center">
            <p className="text-xl font-extrabold text-foreground font-yrdly-display">
              {userPosts.length}
            </p>
            <p className="text-xs text-[var(--yrdly-label)] mt-0.5 font-yrdly-body">
              Posts
            </p>
          </div>
          <div className="w-[1px] h-8 bg-[var(--yrdly-glass-border)]" />
          <button
            className="flex-1 text-center transition-opacity hover:opacity-80"
            onClick={() => router.push(`/network/${targetUser?.id}?mode=followers`)}
          >
            <p className="text-xl font-extrabold text-foreground font-yrdly-display">
              {stats.followers.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--yrdly-label)] mt-0.5 font-yrdly-body">
              Followers
            </p>
          </button>
          <div className="w-[1px] h-8 bg-[var(--yrdly-glass-border)]" />
          <button
            className="flex-1 text-center transition-opacity hover:opacity-80"
            onClick={() => router.push(`/network/${targetUser?.id}?mode=following`)}
          >
            <p className="text-xl font-extrabold text-foreground font-yrdly-display">
              {stats.following.toLocaleString()}
            </p>
            <p className="text-xs text-[var(--yrdly-label)] mt-0.5 font-yrdly-body">
              Following
            </p>
          </button>
        </div>

        {/* ── Quick Access (hidden on min-[1440px] where RightRail has it) ── */}
        {actualIsOwnProfile && (
          <div className="mb-5 min-[1440px]:hidden">
            <ProfileQuickAccess
              variant="chips"
              hasBusiness={hasBusiness}
              onOpenStore={() => {
                if (hasBusiness && userBusinessId) {
                  router.push(`/businesses/${userBusinessId}`);
                } else if (hasBusiness) {
                  router.push('/businesses');
                } else {
                  setIsOnboardingOpen(true);
                }
              }}
            />
            <BusinessCreatorOnboarding
              isOpen={isOnboardingOpen}
              onClose={() => setIsOnboardingOpen(false)}
              onContinue={() => {
                setIsOnboardingOpen(false);
                setIsCreateBusinessOpen(true);
              }}
            />
            <CreateBusinessDialog open={isCreateBusinessOpen} onOpenChange={setIsCreateBusinessOpen} />
          </div>
        )}

        {/* ── Tabs ── */}
        <TabBar active={activeTab} onChange={setActiveTab} />

        <div className="mt-5">
          {/* Posts tab (Media Posts) */}
          {activeTab === "posts" && (
            mediaPosts.length > 0 ? (
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {mediaPosts.map((post: Post) => (
                  <ProfilePostGridItem
                    key={post.id}
                    post={post}
                    onPress={() => router.push(`/posts/${post.id}`)}
                  />
                ))}
              </div>
            ) : (
              <EmptyState icon={<Camera className="h-6 w-6" />} title="No photos yet" body={actualIsOwnProfile ? "Share a photo of your street, a find or a moment nearby." : "Posts with photos or videos show up here."} action={actualIsOwnProfile ? { label: "Share a photo", href: "/posts/create" } : undefined} className="py-10" />
            )
          )}

          {/* Texts tab (Text-only Posts) */}
          {activeTab === "texts" && (
            textPosts.length > 0 ? (
              <div className="space-y-3">
                {textPosts.map((post: Post) => (
                  <GlassCard
                    key={post.id}
                    className="p-4 rounded-[11px] cursor-pointer"
                    onClick={() => router.push(`/posts/${post.id}`)}
                  >
                    <p className="text-foreground text-sm font-medium line-clamp-4 font-yrdly-body">{post.text}</p>
                    <div className="flex items-center justify-between mt-3 text-xs text-[var(--yrdly-label)] font-yrdly-body">
                      <span className="text-[0.65rem] font-bold uppercase tracking-wider font-yrdly-display">{post.category || "General"}</span>
                      <div className="flex items-center gap-3">
                        {supportsPostEngagement(post.category) && <span className="flex items-center gap-1"><Heart className="w-3.5 h-3.5" />{post.liked_by?.length || 0}</span>}
                      </div>
                    </div>
                  </GlassCard>
                ))}
              </div>
            ) : (
              <EmptyState icon={<MessageCircle className="h-6 w-6" />} title="No posts yet" body={actualIsOwnProfile ? "Ask a question or share an update with your neighbours." : "Posts without photos show up here."} action={actualIsOwnProfile ? { label: "Write a post", href: "/posts/create" } : undefined} className="py-10" />
            )
          )}

          {/* Saved tab */}
          {activeTab === "saved" && (
            loadingSaved ? (
              <div className="p-4 text-center text-sm text-[var(--yrdly-label)]">Loading saved items…</div>
            ) : savedPosts.length > 0 ? (
              <div className="space-y-3">
                {savedPosts.map((item) => (
                  <SavedItemCard
                    key={item.id}
                    item={item}
                    onClick={() => {
                      if (item.event_link) {
                        router.push(item.event_link);
                      } else if (item.category === "For Sale" || item.category === "Giveaway") {
                        router.push(`/marketplace/${item.id}`);
                      } else {
                        router.push(`/posts/${item.id}`);
                      }
                    }}
                  />
                ))}
              </div>
            ) : (
              <EmptyState icon={<Bookmark className="h-6 w-6" />} title="Nothing saved yet" body="Tap the bookmark on any post, listing or event to keep it here." className="py-10" />
            )
          )}
        </div>
      </div>

      {/* ── Desktop Right Rail (1440px+) ── */}
      <div className="hidden min-[1440px]:block">
        <RightRail
          hasBusiness={hasBusiness}
          userBusinessId={userBusinessId}
          onOpenStore={() => {
            if (hasBusiness && userBusinessId) {
              router.push(`/businesses/${userBusinessId}`);
            } else if (hasBusiness) {
              router.push('/businesses');
            } else {
              setIsOnboardingOpen(true);
            }
          }}
          isOwnProfile={actualIsOwnProfile}
          viewerLga={viewerLga}
          viewerId={currentUser?.id}
          profileUserId={targetUser?.id}
        />
      </div>
    </div>
  );
}
