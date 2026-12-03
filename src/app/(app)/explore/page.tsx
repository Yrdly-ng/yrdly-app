"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CommunityHub } from "@/components/communities/CommunityHub";
import { CommunityScreen, type PeopleMode } from "@/components/communities/CommunityScreen";
import { MarketplaceScreen } from "@/components/marketplace/MarketplaceScreen";
import { EventsScreen } from "@/components/events/EventsScreen";
import { BusinessesScreen } from "@/components/businesses/BusinessesScreen";
import { Skeleton } from "@/components/ui/skeleton";
import { useMarketplaceActions } from "@/hooks/use-marketplace-actions";
import { AlertService } from "@/lib/notifications/alert-service";
import { Compass, ShoppingBag, Calendar, Briefcase } from "lucide-react";

const GREEN = "hsl(var(--primary))";

type ExploreTab = "discover" | "marketplace" | "events" | "businesses";

const DISCOVER_MODES: { key: PeopleMode; label: string }[] = [
  { key: "nearby", label: "Discover" },
  { key: "communities", label: "Communities" },
  { key: "circle", label: "My Connections" },
];

const TABS: { key: ExploreTab; label: string; icon: any }[] = [
  { key: "discover", label: "Discover", icon: Compass },
  { key: "marketplace", label: "Marketplace", icon: ShoppingBag },
  { key: "events", label: "Events", icon: Calendar },
  { key: "businesses", label: "Business", icon: Briefcase },
];

function MarketplaceTab() {
  const { handleItemClick, handleMessageSeller } = useMarketplaceActions();
  return (
    <MarketplaceScreen
      onItemClick={handleItemClick}
      onMessageSeller={handleMessageSeller}
    />
  );
}

function ExploreContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab") as ExploreTab | null;
  const activeTab: ExploreTab =
    tabParam && TABS.some((t) => t.key === tabParam) ? tabParam : "discover";

  const [activeAlerts, setActiveAlerts] = useState(0);
  const requestedMode = searchParams.get("mode");
  const discoverMode: PeopleMode = requestedMode === "communities" || requestedMode === "circle" ? requestedMode : "nearby";

  useEffect(() => {
    let cancelled = false;
    AlertService.getActiveAlerts().then((alerts) => {
      if (!cancelled) {
        setActiveAlerts(alerts.filter((a) => a.status !== "resolved").length);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectTab = (tab: ExploreTab) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", tab);
    router.push(`/explore?${params}`, { scroll: false });
  };

  const selectDiscoverMode = (mode: PeopleMode) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", "discover");
    params.set("mode", mode);
    router.push(`/explore?${params}`, { scroll: false });
  };

  const tabContent = useMemo(() => {
    switch (activeTab) {
      case "marketplace":
        return <MarketplaceTab />;
      case "events":
        return <EventsScreen />;
      case "businesses":
        return (
          <Suspense
            fallback={
              <div className="grid grid-cols-2 gap-3.5 p-4">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-44 w-full rounded-2xl" />
                ))}
              </div>
            }
          >
            <BusinessesScreen backTarget="/explore?tab=businesses" />
          </Suspense>
        );
      default:
        return discoverMode === "communities" ? (
          <CommunityHub showHeader={false} />
        ) : (
          <CommunityScreen mode={discoverMode} showCommunitiesMode={false} showModeToggle={false} />
        );
    }
  }, [activeTab, discoverMode]);

  return (
    <div
      className="w-full min-h-full px-4 md:px-6 pt-4 pb-10"
      style={{ background: "var(--c-card)" }}
    >
      {/* ── Header Bar ── */}
      <div className="flex items-center justify-between pb-3 mb-2">
        <div>
          <h1 className="text-2xl font-bold text-foreground font-yrdly-display">
            Explore
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {activeAlerts > 0 && (
            <button
              onClick={() => router.push("/alerts")}
              className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-red-500/10 text-red-500 border border-red-500/20"
            >
              <span>
                {activeAlerts} Active Alert{activeAlerts > 1 ? "s" : ""}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* ── Top Filter Tabs (Mobile Parity) ── */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2 mb-4 scrollbar-hide">

        {TABS.map(({ key, label }) => {
          const isActive = activeTab === key;
          return (
            <button
              key={key}
              onClick={() => selectTab(key)}
              className="whitespace-nowrap rounded-full px-5 py-2.5 text-[0.8125rem] font-semibold transition-all shrink-0 font-yrdly-body"
              style={{
                background: isActive ? GREEN : "var(--yrdly-glass-bg)",
                color: isActive ? "#000" : "var(--yrdly-text-primary)",
                border: isActive
                  ? "none"
                  : "1px solid var(--yrdly-glass-border)",
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {activeTab === "discover" && (
        <div
          role="tablist"
          aria-label="Discover modes"
          className="flex items-center gap-2 overflow-x-auto pb-3 scrollbar-hide"
        >
          {DISCOVER_MODES.map(({ key, label }) => {
            const isActive = discoverMode === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => selectDiscoverMode(key)}
                className="whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-colors"
                style={{
                  background: isActive ? GREEN : "var(--yrdly-glass-bg)",
                  color: isActive ? "#000" : "var(--yrdly-text-primary)",
                  border: isActive ? "none" : "1px solid var(--yrdly-glass-border)",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* ── Main Tab Content ── */}
      <div>{tabContent}</div>
    </div>
  );
}

export default function ExplorePage() {
  return (
    <Suspense
      fallback={
        <div className="w-full h-full p-4 space-y-4">
          <Skeleton className="h-10 w-full rounded-full" />
          <div className="grid grid-cols-2 gap-4">
            <Skeleton className="h-48 rounded-xl" />
            <Skeleton className="h-48 rounded-xl" />
          </div>
        </div>
      }
    >
      <ExploreContent />
    </Suspense>
  );
}
