"use client";

import { lazy, Suspense, useState } from "react";
import { Users, Store, UsersRound } from "lucide-react";
import { CommunityScreen } from "@/components/communities/CommunityScreen";
import { BusinessesScreen } from "@/components/businesses/BusinessesScreen";
import { Skeleton } from "@/components/ui/skeleton";

const CommunityDirectory = lazy(() =>
  import("@/components/communities/CommunityDirectory").then((module) => ({
    default: module.CommunityDirectory,
  })),
);

type Section = "people" | "businesses" | "groups";

const SECTIONS: { key: Section; label: string; icon: typeof Users; description: string }[] = [
  { key: "people", label: "People", icon: Users, description: "Meet members and grow your circle." },
  { key: "businesses", label: "Businesses", icon: Store, description: "Get to know business owners and local entrepreneurs." },
  { key: "groups", label: "Groups", icon: UsersRound, description: "Find communities built around your area and interests." },
];

export default function CommunityPage() {
  const [section, setSection] = useState<Section>("people");

  return (
    <main className="mx-auto min-h-full w-full max-w-6xl space-y-5 px-4 pb-28 pt-5 font-yrdly-body text-foreground sm:px-6 sm:pt-8">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">YRDLY network</p>
        <h1 className="font-yrdly-display text-3xl font-bold tracking-tight sm:text-4xl">Community</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          Discover people, businesses and communities across YRDLY.
        </p>
      </header>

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
              <Icon size={17} aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </nav>

      <section aria-label={SECTIONS.find((item) => item.key === section)?.description}>
        {section === "people" && <CommunityScreen mode="nearby" communitiesContent={<Suspense fallback={<Skeleton className="h-24 w-full rounded-2xl" />}><CommunityDirectory embedded /></Suspense>} />}
        {section === "businesses" && <BusinessesScreen backTarget="/community" />}
        {section === "groups" && (
          <Suspense fallback={<div className="space-y-3"><Skeleton className="h-24 w-full rounded-2xl" /><Skeleton className="h-24 w-full rounded-2xl" /></div>}>
            <CommunityDirectory embedded />
          </Suspense>
        )}
      </section>
    </main>
  );
}
