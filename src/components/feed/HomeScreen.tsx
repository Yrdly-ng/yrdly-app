"use client";

import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
} from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-supabase-auth";
import { usePosts } from "@/hooks/use-posts";
import { useLocation } from "@/contexts/LocationContext";
import { PostCard } from "@/components/posts/PostCard";
import { PostSkeleton } from "@/components/posts/PostSkeleton";
import { LocationChip } from "@/components/location/LocationChip";
import { EventCreatorOnboarding } from "@/components/events/EventCreatorOnboarding";
import { MarketplaceCreatorOnboarding } from "@/components/marketplace/MarketplaceCreatorOnboarding";
import {
  Map,
  Bell,
  AlertTriangle,
  X,
  TrendingUp,
  LayoutGrid,
  Heart,
  ArrowUp,
} from "lucide-react";
import Image from "next/image";
import { Fragment } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { supabase } from "@/lib/supabase/supabase";
import { clientFeedState } from "@/lib/activity/client-feed-state";
import { ParticipatingBusinessesShowcase } from "@/components/campaigns/ParticipatingBusinessesShowcase";
import DailyPromptCard from "@/components/daily-prompts/DailyPromptCard";
import DailyChallengesCard from '@/components/daily-challenges/DailyChallengesCard';

const GREEN = "#82DB7E";

function HandshakeIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 42 42" fill="none">
      <defs>
        <linearGradient id="hg1" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="17.37%" stopColor="#FFD600" />
          <stop offset="85.3%" stopColor="#00D078" />
        </linearGradient>
      </defs>
      <path
        d="M6 22l5-5 4 2 5-5h4l5 5 4-2 5 5-9 7-5-3-5 3L6 22z"
        fill="url(#hg1)"
      />
      <path
        d="M14 19l3 8M28 19l-3 8"
        stroke="url(#hg1)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TicketIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 42 42" fill="none">
      <defs>
        <linearGradient id="tg1" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="17.37%" stopColor="#FF0048" />
          <stop offset="85.3%" stopColor="#7D00D0" />
        </linearGradient>
      </defs>
      <rect x="4" y="14" width="34" height="14" rx="3" fill="url(#tg1)" />
      <circle cx="4" cy="21" r="4" fill="var(--yrdly-dark)" />
      <circle cx="38" cy="21" r="4" fill="var(--yrdly-dark)" />
      <line
        x1="18"
        y1="14"
        x2="18"
        y2="28"
        stroke="var(--yrdly-dark)"
        strokeWidth="1.5"
        strokeDasharray="3 2"
      />
    </svg>
  );
}

interface Alert {
  id: string;
  title: string;
  description: string;
  severity: "information" | "caution" | "urgent";
  type: string;
  area_name: string;
  created_at: string;
}

interface HomeScreenProps {
  onViewProfile?: (user: unknown) => void;
}

export function HomeScreen({ onViewProfile }: HomeScreenProps) {
  const { user, profile } = useAuth();
  const router = useRouter();
  const { activeFilter } = useLocation();
  const feedKey = JSON.stringify([
    activeFilter?.state,
    activeFilter?.lga,
    activeFilter?.ward,
  ]);
  useEffect(() => {
    if (!user?.id) return;
    const owner = user.id;
    const remember = () => {
      clientFeedState.scroll(
        owner,
        feedKey,
        document.querySelector("main")?.scrollTop || window.scrollY,
      );
    };
    window.addEventListener("yrdly:remember-feed", remember);
    const stored = clientFeedState.read(owner, feedKey);
    let attempts = 0,
      frame = 0;
    const restore = () => {
      const main = document.querySelector("main");
      if (stored && main) {
        main.scrollTop = stored.scrollTop;
        if (main.scrollTop + 1 < stored.scrollTop && attempts++ < 45)
          frame = requestAnimationFrame(restore);
      }
    };
    frame = requestAnimationFrame(restore);
    return () => {
      window.removeEventListener("yrdly:remember-feed", remember);
      cancelAnimationFrame(frame);
    };
  }, [user?.id, feedKey]);

  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [isCreateEventOpen, setIsCreateEventOpen] = useState(false);
  const [marketplaceOnboardingOpen, setMarketplaceOnboardingOpen] =
    useState(false);
  const [isCreateItemOpen, setIsCreateItemOpen] = useState(false);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [activeAlerts, setActiveAlerts] = useState<Alert[]>([]);

  // Sidebar data
  const [trendingPosts, setTrendingPosts] = useState<
    {
      id: string;
      category: string;
      snippet: string;
      image: string;
      like_count: number;
    }[]
  >([]);
  // ── Trending reorder animation (FLIP) ──
  const trendingRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const trendingPrevTops = useRef<Record<string, number>>({});
  const trendingPrevRanks = useRef<Record<string, number>>({});
  const [risingTrendingIds, setRisingTrendingIds] = useState<Set<string>>(
    new Set(),
  );
  const [recentListings, setRecentListings] = useState<
    { id: string; title: string; price: number; image: string }[]
  >([]);

  useEffect(() => {
    const fetchTrending = async () => {
      try {
        const since = new Date(
          Date.now() - 7 * 24 * 60 * 60 * 1000,
        ).toISOString();
        let query = supabase
          .from("posts")
          .select("id, category, title, text, image_url, image_urls, liked_by")
          .gte("created_at", since);

        if (activeFilter?.state) {
          query = query.eq("state", activeFilter.state);
        }
        if (activeFilter?.lga) {
          query = query.eq("lga", activeFilter.lga);
        }

        const { data } = await query.limit(50);

        const ranked = (data || [])
          .map((p: any) => ({
            id: p.id,
            category: p.category,
            snippet: p.title || p.text?.split("\n")[0] || "Post",
            image: p.image_urls?.[0] || p.image_url || "",
            like_count: Array.isArray(p.liked_by) ? p.liked_by.length : 0,
          }))
          .sort((a, b) => b.like_count - a.like_count)
          .slice(0, 3);

        // Capture current row positions before re-ordering (for the FLIP slide animation)
        const tops: Record<string, number> = {};
        Object.entries(trendingRowRefs.current).forEach(([id, el]) => {
          if (el) tops[id] = el.getBoundingClientRect().top;
        });
        trendingPrevTops.current = tops;

        // Work out which posts climbed the ranking (or are new) to give them a brief highlight
        const rising = new Set<string>();
        ranked.forEach((p, i) => {
          const prevRank = trendingPrevRanks.current[p.id];
          if (prevRank === undefined || i < prevRank) rising.add(p.id);
        });
        const nextRanks: Record<string, number> = {};
        ranked.forEach((p, i) => {
          nextRanks[p.id] = i;
        });
        trendingPrevRanks.current = nextRanks;

        if (rising.size > 0) {
          setRisingTrendingIds(rising);
          setTimeout(() => setRisingTrendingIds(new Set()), 900);
        }

        setTrendingPosts(ranked);
      } catch (e) {
        console.error("Error fetching trending posts:", e);
      }
    };
    fetchTrending();

    const interval = setInterval(fetchTrending, 4000);

    const ch = supabase
      .channel(
        `home_trending_posts_${Math.random().toString(36).substring(2, 7)}`,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "posts" },
        fetchTrending,
      )
      .subscribe();

    return () => {
      clearInterval(interval);
      supabase.removeChannel(ch);
    };
  }, [activeFilter]);

  // Slide rows smoothly into their new position instead of snapping (FLIP animation)
  useLayoutEffect(() => {
    Object.entries(trendingPrevTops.current).forEach(([id, prevTop]) => {
      const el = trendingRowRefs.current[id];
      if (!el) return;
      const newTop = el.getBoundingClientRect().top;
      const delta = prevTop - newTop;
      if (delta) {
        el.style.transition = "none";
        el.style.transform = `translateY(${delta}px)`;
        requestAnimationFrame(() => {
          el.style.transition = "transform 450ms cubic-bezier(0.22,1,0.36,1)";
          el.style.transform = "";
        });
      }
    });
  }, [trendingPosts]);

  useEffect(() => {
    const fetchListings = async () => {
      try {
        let query = supabase
          .from("posts")
          .select("id, title, text, price, image_url, image_urls")
          .eq("category", "For Sale")
          .eq("is_sold", false);

        if (activeFilter?.state) {
          query = query.eq("state", activeFilter.state);
        }
        if (activeFilter?.lga) {
          query = query.eq("lga", activeFilter.lga);
        }

        const { data } = await query
          .order("created_at", { ascending: false })
          .limit(3);

        const mapped = (data || []).map((item: any) => ({
          id: item.id,
          title: item.title || item.text?.split("\n")[0] || "Item",
          price: item.price || 0,
          image: item.image_urls?.[0] || item.image_url || "",
        }));

        setRecentListings(mapped);
      } catch (e) {
        console.error("Error fetching recent listings:", e);
      }
    };
    fetchListings();

    const ch = supabase
      .channel(
        `home_recent_listings_${Math.random().toString(36).substring(2, 7)}`,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "posts" },
        fetchListings,
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [activeFilter]);

  const {
    posts,
    loading,
    loadingMore,
    hasMore,
    loadMore,
    deletePost,
    createPost,
  } = usePosts(activeFilter);

  // Fetch unread notification count
  useEffect(() => {
    if (!user) return;
    const fetchUnread = async () => {
      const { count } = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("is_read", false);
      setUnreadNotifCount(count || 0);
    };
    fetchUnread();

    const channel = supabase
      .channel("unread_count_home")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        fetchUnread,
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user]);

  // Fetch active safety alerts
  useEffect(() => {
    const fetchAlerts = async () => {
      try {
        const twentyFourHoursAgo = new Date(
          Date.now() - 24 * 60 * 60 * 1000,
        ).toISOString();
        const { data } = await supabase
          .from("safety_alerts")
          .select("*")
          .eq("status", "approved")
          .gte("created_at", twentyFourHoursAgo)
          .order("created_at", { ascending: false })
          .limit(3);

        if (data) {
          const visible = data.filter(
            (a) =>
              !localStorage.getItem(`yrdly_dismissed_alert_${a.id}`) &&
              !localStorage.getItem(`yrdly_alert_dismissed_${a.id}`),
          );
          setActiveAlerts(visible as Alert[]);
        }
      } catch (e) {
        console.error(e);
      }
    };
    fetchAlerts();
  }, []);

  const handleSellClick = () => {
    if (!profile?.phone_verified) {
      router.push("/verify-phone");
      return;
    }
    setMarketplaceOnboardingOpen(true);
  };

  const handleEventClick = () => {
    if (!profile?.phone_verified) {
      router.push("/verify-phone");
      return;
    }
    setOnboardingOpen(true);
  };

  // Sentinel infinite scroll
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef(loadMore);

  useEffect(() => {
    loadMoreRef.current = loadMore;
  }, [loadMore]);

  useEffect(() => {
    if (loading || !hasMore) return;
    const el = loadMoreSentinelRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMoreRef.current();
        }
      },
      { rootMargin: "600px 0px" },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, posts.length]);

  return (
    <div className="w-full max-w-[680px] lg:max-w-none mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px] gap-6 pb-24">
      <div className="w-full max-w-none space-y-4 font-yrdly-body">
        {/* Neighbours first: an active alert (if any), the composer, then the
            feed. Promotions and daily cards sit inside the feed after real
            posts instead of stacking above them. */}
        {activeAlerts.length > 0 && (
          <div className="space-y-2">
            {activeAlerts.slice(0, 1).map((alert) => (
              <div
                key={alert.id}
                role="status"
                className="flex items-start gap-3 rounded-xl border border-[#C4161C]/25 bg-[#C4161C]/[0.06] p-3.5"
              >
                <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#C4161C]" />
                <button
                  type="button"
                  onClick={() => router.push(`/alerts/${alert.id}`)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="text-sm font-semibold text-foreground line-clamp-1">
                    {alert.title}
                    {alert.area_name && (
                      <span className="font-normal text-[var(--yrdly-label)]"> · {alert.area_name}</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-sm leading-snug text-[var(--yrdly-label)] line-clamp-2">
                    {alert.description}
                  </p>
                  {activeAlerts.length > 1 && (
                    <p className="mt-1 text-xs font-semibold text-[#C4161C]">
                      +{activeAlerts.length - 1} more {activeAlerts.length === 2 ? "alert" : "alerts"} nearby
                    </p>
                  )}
                </button>
                <button
                  type="button"
                  aria-label="Dismiss alert"
                  onClick={() => {
                    localStorage.setItem(`yrdly_dismissed_alert_${alert.id}`, "true");
                    setActiveAlerts((prev) => prev.filter((a) => a.id !== alert.id));
                  }}
                  className="-m-1 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-[var(--yrdly-label)] hover:bg-black/5 hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* ── Composer ── */}
        <button
          type="button"
          onClick={() => router.push("/posts/create")}
          className="flex w-full items-center gap-3 rounded-2xl border border-[var(--c-border)] bg-card p-3 text-left transition-colors hover:bg-[var(--surface-container)]"
        >
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--yrdly-lime-tint)]">
            {profile?.avatar_url ? (
              <Image
                src={profile.avatar_url}
                alt=""
                width={40}
                height={40}
                className="h-full w-full object-cover"
                unoptimized
              />
            ) : (
              <span className="font-yrdly-display text-sm font-bold text-[var(--yrdly-action)]">
                {profile?.name?.charAt(0)?.toUpperCase() || user?.email?.charAt(0)?.toUpperCase() || "?"}
              </span>
            )}
          </span>
          <span className="flex-1 truncate text-[15px] text-[var(--yrdly-label)]">
            Share something with your neighbours
          </span>
          <span className="flex h-9 shrink-0 items-center rounded-full bg-[hsl(var(--primary))] px-4 text-sm font-semibold text-white">
            Post
          </span>
        </button>

        {/* Onboarding Dialogs */}
        <EventCreatorOnboarding
          isOpen={onboardingOpen}
          onClose={() => setOnboardingOpen(false)}
          onContinue={() => router.push("/events/create")}
        />
        <MarketplaceCreatorOnboarding
          isOpen={marketplaceOnboardingOpen}
          onClose={() => setMarketplaceOnboardingOpen(false)}
          onContinue={() => router.push("/marketplace/create")}
        />

        {/* ── Feed List ── */}
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <PostSkeleton key={i} />
            ))}
          </div>
        ) : posts.length > 0 ? (
          <div className="space-y-3">
            {posts.map((post, index) => (
              <Fragment key={post.id}>
                <PostCard post={post} onDelete={deletePost} onCreatePost={createPost} />
                {index === 1 && <DailyPromptCard />}
                {index === 4 && <ParticipatingBusinessesShowcase />}
                {index === 7 && <DailyChallengesCard />}
              </Fragment>
            ))}
            {/* Short feeds still get the cards, after the posts. */}
            {posts.length < 2 && <DailyPromptCard />}
            {posts.length < 5 && <ParticipatingBusinessesShowcase />}
            {posts.length < 8 && <DailyChallengesCard />}

            {hasMore && (
              <div ref={loadMoreSentinelRef} className="flex justify-center py-4">
                {loadingMore && <PostSkeleton />}
              </div>
            )}
          </div>
        ) : (
          <>
            <EmptyState
              icon={<HandshakeIcon />}
              title="Your neighbourhood is quiet"
              body="Say hello, ask for a recommendation or share what's happening nearby."
              action={{ label: "Write the first post", href: "/posts/create" }}
            />
            <DailyPromptCard />
            <ParticipatingBusinessesShowcase />
          </>
        )}
      </div>

      {/* ── Right Sidebar (fixed in place, does not move while the feed scrolls) ── */}
      <div className="hidden lg:block relative shrink-0">
        <aside className="sticky top-6 flex min-w-0 w-full max-w-full flex-col gap-4 overflow-x-hidden font-yrdly-body items-start overflow-y-auto max-h-[calc(100dvh-24px)] pb-6 scrollbar-hide">
          <div className="w-full overflow-hidden rounded-2xl border border-[var(--c-border)] bg-card p-4">
            <div className="flex items-center gap-3 mb-4">
              <span
                className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ backgroundColor: "var(--yrdly-lime-tint)" }}
              >
                <TrendingUp size={17} className="text-[var(--yrdly-action)]" />
              </span>
              <h3 className="font-yrdly-display text-base font-semibold text-foreground">
                Trending nearby
              </h3>
            </div>
            {trendingPosts.length > 0 ? (
              trendingPosts.map((p) => (
                <div
                  key={p.id}
                  ref={(el) => {
                    trendingRowRefs.current[p.id] = el;
                  }}
                  onClick={() => router.push(`/posts/${p.id}`)}
                  className={`relative flex min-w-0 w-full max-w-full items-center gap-3 py-2.5 px-2 -mx-1 rounded-lg border-b border-[var(--yrdly-glass-border)] last:border-b-0 cursor-pointer transition-all duration-500 hover:bg-[var(--yrdly-glass-border)]/40 hover:ring-1 hover:ring-inset hover:ring-primary/40 ${
                    risingTrendingIds.has(p.id)
                      ? "ring-1 ring-inset ring-primary/60 bg-primary/5"
                      : ""
                  }`}
                >
                  <div className="w-11 h-11 rounded-lg overflow-hidden flex-shrink-0 bg-background flex items-center justify-center">
                    {p.image ? (
                      <Image
                        src={p.image}
                        alt={p.snippet}
                        width={44}
                        height={44}
                        className="w-full h-full object-cover"
                        unoptimized
                      />
                    ) : (
                      <span
                        className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                        style={{ backgroundColor: GREEN }}
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="min-w-0 break-words line-clamp-2 text-[15px] font-bold">
                      {p.snippet}
                    </div>
                    <div className="text-xs text-[var(--yrdly-label)] capitalize">
                      {p.category}
                    </div>
                  </div>
                  <span className="flex items-center gap-1 text-sm text-[var(--yrdly-label)] flex-shrink-0">
                    {risingTrendingIds.has(p.id) && (
                      <ArrowUp
                        size={13}
                        className="animate-bounce"
                        style={{ color: GREEN }}
                      />
                    )}
                    <Heart size={13} />
                    {p.like_count}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-xs text-[var(--yrdly-label)]">
                No trending posts yet.
              </p>
            )}
          </div>

          <div className="w-full overflow-hidden rounded-2xl border border-[var(--c-border)] bg-card p-4">
            <div className="flex items-center gap-3 mb-4">
              <span
                className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ backgroundColor: "var(--yrdly-lime-tint)" }}
              >
                <LayoutGrid size={17} className="text-[var(--yrdly-action)]" />
              </span>
              <h3 className="font-yrdly-display text-base font-semibold text-foreground">
                Fresh listings
              </h3>
            </div>
            {recentListings.length > 0 ? (
              recentListings.map((item) => (
                <div
                  key={item.id}
                  onClick={() => router.push(`/marketplace/${item.id}`)}
                  className="flex items-center gap-3.5 py-2.5 px-2 -mx-1 rounded-lg border-b border-[var(--yrdly-glass-border)] last:border-b-0 cursor-pointer transition-all hover:bg-[var(--yrdly-glass-border)]/40 hover:ring-1 hover:ring-inset hover:ring-primary/40"
                >
                  <div className="w-12 h-12 rounded-lg overflow-hidden flex-shrink-0 bg-background">
                    {item.image && (
                      <Image
                        src={item.image}
                        alt={item.title}
                        width={48}
                        height={48}
                        className="w-full h-full object-cover"
                        unoptimized
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-bold truncate">
                      {item.title}
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      ₦{item.price?.toLocaleString()}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-[var(--yrdly-label)]">
                No listings yet.
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
