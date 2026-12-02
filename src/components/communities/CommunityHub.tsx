"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Users, Store, UsersRound } from "lucide-react";
import { CommunityScreen } from "@/components/communities/CommunityScreen";
import { PeopleDirectory } from "@/components/communities/PeopleDirectory";
import { BusinessesScreen } from "@/components/businesses/BusinessesScreen";
import { Skeleton } from "@/components/ui/skeleton";

const CommunityDirectory = lazy(() =>
  import("@/components/communities/CommunityDirectory").then((module) => ({
    default: module.CommunityDirectory,
  })),
);

type Section = "people" | "businesses" | "groups";
const SECTIONS: { key: Section; label: string; icon: typeof Users }[] = [
  { key: "people", label: "People", icon: Users },
  { key: "businesses", label: "Businesses", icon: Store },
  { key: "groups", label: "Groups", icon: UsersRound },
];

export function CommunityHub({ showHeader = true }: { showHeader?: boolean }) {
  const searchParams = useSearchParams();
  const requestedSection = searchParams.get("section");
  const [section, setSection] = useState<Section>(
    requestedSection === "businesses" || requestedSection === "groups" ? requestedSection : "people",
  );

  useEffect(() => {
    if (requestedSection === "people" || requestedSection === "businesses" || requestedSection === "groups") {
      setSection(requestedSection);
    }
  }, [requestedSection]);

  const businessBackTarget = showHeader
    ? "/community?section=businesses"
    : "/explore?tab=discover&mode=communities";

  return (
    <div className="w-full space-y-5 pb-24 font-yrdly-body text-foreground">
      {showHeader && (
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">YRDLY network</p>
          <h1 className="font-yrdly-display text-3xl font-bold tracking-tight sm:text-4xl">Community</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            Discover people, businesses and groups across YRDLY.
          </p>
        </header>
      )}
      <nav aria-label="Community sections" className="grid grid-cols-3 gap-2 rounded-2xl border border-border bg-card p-1.5">
        {SECTIONS.map(({ key, label, icon: Icon }) => {
          const active = section === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => setSection(key)}
              className={`flex min-h-11 items-center justify-center gap-2 rounded-xl px-2 py-2 text-xs font-semibold transition-colors sm:text-sm ${active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
            >
              <Icon size={17} aria-hidden="true" /> {label}
            </button>
          );
        })}
      </nav>
      <section aria-label={`${section} directory`}>
        {section === "people" && (
          <div className="space-y-5">
            <PeopleDirectory />
            <div className="space-y-2">
              <h2 className="font-yrdly-display text-lg font-semibold">People nearby</h2>
              <CommunityScreen showCommunitiesMode={false} />
            </div>
          </div>
        )}
        {section === "businesses" && <BusinessesScreen backTarget={businessBackTarget} />}
        {section === "groups" && (
          <Suspense fallback={<div className="space-y-3"><Skeleton className="h-24 w-full rounded-2xl" /><Skeleton className="h-24 w-full rounded-2xl" /></div>}>
            <CommunityDirectory embedded communityType="interest" />
          </Suspense>
        )}
      </section>
    </div>
  );
}
