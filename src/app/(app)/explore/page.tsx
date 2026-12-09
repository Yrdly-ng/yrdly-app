"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PeopleScreen, type PeopleMode } from "@/components/people/PeopleScreen";
import { GroupsDirectory } from "@/components/groups/GroupsDirectory";
import { MarketplaceScreen } from "@/components/marketplace/MarketplaceScreen";
import { EventsScreen } from "@/components/events/EventsScreen";
import { BusinessesScreen } from "@/components/businesses/BusinessesScreen";
import { Skeleton } from "@/components/ui/skeleton";
import { useMarketplaceActions } from "@/hooks/use-marketplace-actions";
import { AlertService } from "@/lib/notifications/alert-service";
import { Compass, ShoppingBag, Calendar, Briefcase, Users } from "lucide-react";

type ExploreTab = "discover" | "groups" | "marketplace" | "events" | "businesses";

const DISCOVER_MODES: { key: PeopleMode; label: string }[] = [
  { key: "nearby", label: "Nearby" },
  { key: "circle", label: "My Connections" },
];

const TABS: { key: ExploreTab; label: string; icon: any }[] = [
  { key: "discover", label: "People", icon: Compass },
  { key: "groups", label: "Groups", icon: Users },
  { key: "marketplace", label: "Marketplace", icon: ShoppingBag },
  { key: "events", label: "Events", icon: Calendar },
  { key: "businesses", label: "Business", icon: Briefcase },
];

function MarketplaceTab() {
  const { handleItemClick, handleMessageSeller } = useMarketplaceActions();
  return (
    <MarketplaceScreen
      embedded
      onItemClick={handleItemClick}
      onMessageSeller={handleMessageSeller}
    />
  );
}

function ExploreContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab") as ExploreTab | null;
  const requestedTab: ExploreTab =
    tabParam && TABS.some((t) => t.key === tabParam) ? tabParam : "discover";

  const [activeAlerts, setActiveAlerts] = useState(0);
  const requestedMode = searchParams.get("mode");
  // Old links to the communities mode now open Groups.
  const activeTab: ExploreTab = requestedTab === "discover" && requestedMode === "communities" ? "groups" : requestedTab;
  const discoverMode: PeopleMode = requestedMode === "circle" ? "circle" : "nearby";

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
    params.delete("mode");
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
      case "groups":
        return <GroupsDirectory />;
      case "marketplace":
        return <MarketplaceTab />;
      case "events":
        return <EventsScreen embedded />;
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
        return <PeopleScreen mode={discoverMode} showModeToggle={false} />;
    }
  }, [activeTab, discoverMode]);

  return (
    <div className="w-full min-h-full px-4 pb-10 md:px-6">
      {/* One heading, then the sections as underline tabs: each section's
          own screen does not repeat a page title. */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-yrdly-display text-2xl font-bold tracking-tight text-foreground">Explore</h1>
        {activeAlerts > 0 && (
          <button
            type="button"
            onClick={() => router.push("/alerts")}
            className="flex min-h-9 items-center gap-1.5 rounded-full bg-[#C4161C]/[0.08] px-3 text-[13px] font-semibold text-[#C4161C]"
          >
            <span className="h-2 w-2 rounded-full bg-[#C4161C]" aria-hidden="true" />
            {activeAlerts} active alert{activeAlerts > 1 ? "s" : ""}
          </button>
        )}
      </div>

      <div
        role="tablist"
        aria-label="Explore sections"
        className="mb-4 mt-2 flex gap-5 overflow-x-auto border-b border-[var(--c-border)] scrollbar-hide"
      >
        {TABS.map(({ key, label }) => {
          const isActive = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => selectTab(key)}
              className={`relative -mb-px shrink-0 whitespace-nowrap border-b-2 py-3 text-[15px] font-semibold transition-colors ${
                isActive
                  ? "border-[var(--yrdly-action)] text-foreground"
                  : "border-transparent text-[var(--yrdly-label)] hover:text-foreground"
              }`}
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
                className={`h-9 shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition-colors ${
                  isActive
                    ? "border-[#111511] bg-[#111511] text-white dark:border-white dark:bg-white dark:text-[#111511]"
                    : "border-[var(--c-border)] bg-card text-foreground"
                }`}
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
