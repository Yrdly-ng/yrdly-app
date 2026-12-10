"use client";

import React, { useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  House,
  Compass,
  MapPin,
  ChatCircle,
  User,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { ProfileDropdown } from "@/components/profile/ProfileDropdown";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { NotificationsDropdown } from "@/components/notifications/NotificationsDropdown";
import { SearchDialog } from "@/components/search/SearchDialog";
import { supabase } from "@/lib/supabase/supabase";
import { cn } from "@/lib/shared/utils";
import { AlertService, type Alert } from "@/lib/notifications/alert-service";
import { Siren, X } from "@phosphor-icons/react";
import { CreateMenuOverlay } from "@/components/layout/CreateMenuOverlay";
import { Topbar } from "./Topbar";
import { BottomNav } from "./BottomNav";
import { Sidebar } from "./Sidebar";
import { getPageWidthTier } from "@/lib/shared/layout-utils";
import { noteNavigation } from "@/lib/navigation/safe-back";

interface MainLayoutProps {
  children: React.ReactNode;
}

const navItems = [
  { href: "/home", label: "Home", icon: House },
  {
    href: "/explore",
    label: "Explore",
    icon: Compass,
    matchPaths: ["/explore", "/marketplace", "/events", "/businesses", "/communities", "/groups", "/campaigns"],
  },
  { href: "/map", label: "Map", icon: MapPin },
  { href: "/messages", label: "Messages", icon: ChatCircle },
  { href: "/profile", label: "Profile", icon: User },
];

export function MainLayout({ children }: MainLayoutProps) {
  const pathname = usePathname();
  useEffect(() => {
    noteNavigation(pathname);
  }, [pathname]);
  const router = useRouter();
  const { user, profile } = useAuth();
  const [showProfile, setShowProfile] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [urgentAlert, setUrgentAlert] = useState<Alert | null>(null);
  const [urgentAlertDismissed, setUrgentAlertDismissed] = useState(false);

  const isChatPage =
    (pathname.startsWith("/messages/") && pathname !== "/messages") ||
    pathname.includes("/chat");
  const isMapPage = pathname === "/map";
  const isCreationPage = ["/posts/create", "/marketplace/create", "/events/create"].includes(pathname);
  const isHomePage = pathname === "/home";
  // Detail pages (a listing, business, event, post or someone's profile) bring
  // their own back control and actions, so on phones they get the whole screen:
  // no global top bar above them and no tab bar under their action bar.
  const detailMatch = pathname.match(/^\/(marketplace|businesses|events|posts|profile)\/([^/]+)\/?$/);
  const isDetailPage =
    !!detailMatch &&
    !["create", "edit", "new", "payouts", "payout-settings", "purchases", "sold-items"].includes(detailMatch[2]);
  const isMessagesPage = pathname === "/messages" || pathname.startsWith("/messages");
  const isExplorePage = pathname === "/explore";
  const isEdgeToEdgePage = isMessagesPage || isExplorePage;
  const isBusinessOrEventsPage =
    pathname.startsWith("/businesses") ||
    pathname.startsWith("/events") ||
    pathname === "/my-events";
  const isMarketplacePage = pathname.startsWith("/marketplace");
  const isPostsPage = pathname.startsWith("/posts");
  const isProfilePage = pathname.startsWith("/profile");
  const isWidePage =
    pathname.startsWith("/campaigns") ||
    isHomePage ||
    isEdgeToEdgePage ||
    isBusinessOrEventsPage ||
    isMarketplacePage ||
    isPostsPage ||
    isProfilePage;

  const currentNavItem = navItems.find(
    (item) =>
      pathname === item.href ||
      (item.href !== "/home" && pathname.startsWith(item.href)) ||
      (item as { matchPaths?: string[] }).matchPaths?.some((p) =>
        pathname === p || pathname.startsWith(p + "/")
      )
  );
  const pageTitle = currentNavItem?.label || "Home";

  useEffect(() => {
    if (!user) return;

    const fetchUnreadCount = async () => {
      const { count, error } = await supabase
        .from("notifications")
        .select("*", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("is_read", false);

      if (!error) setUnreadCount(count || 0);
    };

    fetchUnreadCount();

    const ch = supabase
      .channel("notification_count")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        fetchUnreadCount
      )
      .subscribe();

    window.addEventListener("notifications_read", fetchUnreadCount);

    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener("notifications_read", fetchUnreadCount);
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;

    const fetchUnreadMessagesCount = async () => {
      try {
        const { data, error } = await supabase
          .from("conversations")
          .select("id, type, participant_ids, context, last_message_timestamp, deleted_by")
          .contains("participant_ids", [user.id]);

        if (error) return;

        // Keep the per-conversation latest-message semantics, but avoid a
        // sequential network waterfall. A small concurrency limit prevents
        // large inboxes from creating an unbounded burst of database requests.
        const unreadCandidates = (data || []).filter((conv) => {
          if (conv.deleted_by?.includes(user.id)) return false;

          const readReceiptStr = conv.context?.read_receipts?.[user.id];
          const readReceiptDate = readReceiptStr
            ? new Date(readReceiptStr).getTime()
            : 0;
          const lastMsgDate = conv.last_message_timestamp
            ? new Date(conv.last_message_timestamp).getTime()
            : 0;

          return !(readReceiptDate >= lastMsgDate && lastMsgDate > 0);
        });

        let unreadChatsCount = 0;
        const batchSize = 8;

        for (let index = 0; index < unreadCandidates.length; index += batchSize) {
          const batch = unreadCandidates.slice(index, index + batchSize);
          const latestMessages = await Promise.all(
            batch.map(async (conv) => {
              if (conv.type === "marketplace") {
                const { data: message } = await supabase
                  .from("chat_messages")
                  .select("sender_id, metadata")
                  .eq("chat_id", conv.id)
                  .order("created_at", { ascending: false })
                  .limit(1)
                  .maybeSingle();

                return message &&
                  message.sender_id !== user.id &&
                  !message.metadata?.isRead;
              }

              const { data: message } = await supabase
                .from("messages")
                .select("sender_id, read_by")
                .eq("conversation_id", conv.id)
                .order("created_at", { ascending: false })
                .limit(1)
                .maybeSingle();

              return message &&
                message.sender_id !== user.id &&
                !message.read_by?.includes(user.id);
            })
          );

          unreadChatsCount += latestMessages.filter(Boolean).length;
        }

        setUnreadMessagesCount(unreadChatsCount);
      } catch {}
    };

    fetchUnreadMessagesCount();

    const ch = supabase
      .channel("conversations_count")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversations" },
        fetchUnreadMessagesCount
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [user]);

  /* ── Urgent safety alert banner (port of mobile AlertBanner overlay) ── */
  useEffect(() => {
    if (!user) return;

    const checkUrgentAlert = async () => {
      const alert = await AlertService.getActiveAlert();
      setUrgentAlert(alert);
      setUrgentAlertDismissed(() => {
        if (!alert || typeof window === "undefined") return false;
        try {
          return window.localStorage.getItem(`yrdly_alert_dismissed_${alert.id}`) === "1" ||
                 window.localStorage.getItem(`yrdly_dismissed_alert_${alert.id}`) === "true";
        } catch {
          return false;
        }
      });
    };

    checkUrgentAlert();

    const ch = supabase
      .channel("safety_alerts_urgent")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "safety_alerts" },
        checkUrgentAlert
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [user]);

  const dismissUrgentAlert = () => {
    if (urgentAlert && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(`yrdly_alert_dismissed_${urgentAlert.id}`, "1");
        window.localStorage.setItem(`yrdly_dismissed_alert_${urgentAlert.id}`, "true");
      } catch {}
    }
    setUrgentAlertDismissed(true);
  };

  const showUrgentBanner =
    !isChatPage && !isMapPage && !!urgentAlert && !urgentAlertDismissed;

  return (
    <>
      {!isMapPage && (
        <Sidebar
          unreadMessages={unreadMessagesCount}
          unreadNotifications={unreadCount}
          onSearch={() => setShowSearch(true)}
          onNotifications={() => setShowNotifications(!showNotifications)}
          onProfile={() => setShowProfile(!showProfile)}
          onCreate={() => setCreateMenuOpen(true)}
          profile={profile}
          navItems={navItems.filter((i) => i.href !== "/profile")}
          pathname={pathname}
        />
      )}

      {!isChatPage && !isMapPage && !isCreationPage && !isDetailPage && (
        <Topbar
          unreadMessages={unreadMessagesCount}
          unreadNotifications={unreadCount}
          onSearch={() => setShowSearch(true)}
          onNotifications={() => setShowNotifications(!showNotifications)}
          onProfile={() => setShowProfile(!showProfile)}
          onCreate={() => setCreateMenuOpen(true)}
          profile={profile}
          title={pageTitle}
          navItems={navItems}
          pathname={pathname}
        />
      )}

      <div
        className={cn(
          "flex min-h-[100dvh] bg-[var(--c-bg)]",
          isMapPage
            ? ""
            : isChatPage || isCreationPage || isDetailPage
            ? "pt-0 lg:pl-64"
            : "pt-14 lg:pt-0 lg:pl-64"
        )}
      >
        <main
          className={cn(
            "flex-1 w-full min-w-0",
            isCreationPage
              ? "px-0 py-0 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] lg:px-6 lg:py-4"
              : isMapPage || isChatPage
              ? "h-[100dvh] p-0 overflow-hidden"
              : isEdgeToEdgePage
              ? "h-[calc(100dvh-56px)] lg:h-[100dvh] p-0 pb-[calc(max(env(safe-area-inset-bottom),12px)+80px)] lg:pb-0 overflow-y-auto overflow-x-hidden"
              : isDetailPage
              ? "p-0 pb-[calc(env(safe-area-inset-bottom)+1rem)] lg:px-6 lg:py-4"
              : "px-4 md:px-6 py-4 pb-[calc(max(env(safe-area-inset-bottom),12px)+80px)] lg:pb-4"
          )}
        >
          {showUrgentBanner && urgentAlert && (
            <div
              className="sticky top-14 lg:top-4 z-40 flex items-start gap-3 px-4 py-3 rounded-2xl mb-3 shadow-lg"
              style={{
                background: "rgba(239,68,68,0.10)",
                border: "1px solid rgba(239,68,68,0.3)",
                borderLeft: "3px solid #ef4444",
                backdropFilter: "blur(20px)",
                WebkitBackdropFilter: "blur(20px)",
              }}
            >
              <Siren size={20} weight="fill" color="#ef4444" className="flex-shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <button
                  onClick={() => router.push("/alerts")}
                  className="block text-left text-[0.9375rem] font-bold text-foreground leading-snug hover:underline"
                >
                  {urgentAlert.title}
                </button>
                <p className="text-[0.8125rem] text-[var(--c-text-muted)] leading-snug mt-0.5 line-clamp-2">
                  {urgentAlert.area ? `${urgentAlert.area} · ` : ""}
                  {urgentAlert.description}
                </p>
              </div>
              <button
                onClick={dismissUrgentAlert}
                aria-label="Dismiss alert"
                className="flex-shrink-0 flex items-center justify-center w-7 h-7 rounded-full text-[var(--c-text-muted)] hover:bg-black/10 transition-colors"
              >
                <X size={14} weight="bold" />
              </button>
            </div>
          )}

          <ErrorBoundary>
            {isMapPage ? (
              <div className="w-full h-[100dvh]">{children}</div>
            ) : isChatPage ? (
              <div className="w-full h-full">
                {children}
              </div>
            ) : isMessagesPage ? (
              <div className="w-full h-full">
                {children}
              </div>
            ) : isExplorePage ? (
              <div className="w-full min-h-full">
                {children}
              </div>
            ) : isHomePage ? (
              <div className="w-full max-w-[680px] mx-auto lg:max-w-none">
                {children}
              </div>
            ) : isWidePage ? (
              <div className="w-full">
                {children}
              </div>
            ) : (
              <div className={cn("w-full", getPageWidthTier(pathname))}>
                {children}
              </div>
            )}
          </ErrorBoundary>
        </main>

      </div>

      {!isChatPage && !isMapPage && !isCreationPage && !isDetailPage && (
        <BottomNav
          navItems={navItems.filter((i) => i.href !== "/map")}
          pathname={pathname}
          onCreateMenu={() => setCreateMenuOpen(true)}
          unreadMessages={unreadMessagesCount}
        />
      )}

      {showProfile && (
        <ProfileDropdown onClose={() => setShowProfile(false)} />
      )}

      <NotificationsDropdown
        isOpen={showNotifications}
        onClose={() => setShowNotifications(false)}
      />

      <SearchDialog open={showSearch} onOpenChange={setShowSearch} />

      <CreateMenuOverlay
        open={createMenuOpen}
        onClose={() => setCreateMenuOpen(false)}
      />
    </>
  );
}
