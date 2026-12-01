"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import type { CampaignResponse, CampaignEntry } from "@/lib/campaigns/types";

export function ParticipatingBusinessesShowcase() {
  const [entries, setEntries] = useState<CampaignEntry[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/campaigns/small-businesses")
      .then((response) => response.ok ? response.json() : null)
      .then((data: CampaignResponse | null) => {
        if (!cancelled && Array.isArray(data?.snapshot?.entries)) {
          setEntries(data.snapshot.entries);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (entries.length < 2) return;
    const timer = window.setInterval(() => setActive((value) => (value + 1) % entries.length), 6000);
    return () => window.clearInterval(timer);
  }, [entries.length]);

  if (!entries.length) return null;
  const entry = entries[active];
  const move = (delta: number) => setActive((value) => (value + delta + entries.length) % entries.length);

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5" aria-label="Participating businesses">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">Meet the businesses</p>
          <h2 className="mt-1 font-yrdly-display text-lg font-bold">Local businesses worth discovering</h2>
        </div>
        <span className="text-xs text-muted-foreground">{active + 1}/{entries.length}</span>
      </div>
      <Link href={entry.profilePath || `/businesses/${entry.businessId}`} className="flex min-w-0 items-center gap-3 rounded-xl p-2 transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted">
          {entry.logoUrl ? <Image src={entry.logoUrl} alt="" width={64} height={64} className="h-full w-full object-cover" unoptimized /> : <span className="font-yrdly-display text-2xl font-bold text-primary">{entry.name.slice(0,1)}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-yrdly-display text-base font-bold">{entry.name}</p>
          <p className="mt-1 text-xs text-muted-foreground">Explore products and shop this business</p>
          <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary">Visit business <ArrowUpRight size={13}/></span>
        </div>
      </Link>
      <div className="mt-2 flex items-center justify-between">
        <p className="text-[11px] text-muted-foreground">Featuring businesses from our November community campaign</p>
        <div className="flex gap-1">
          <button type="button" aria-label="Previous business" onClick={() => move(-1)} className="grid h-8 w-8 place-items-center rounded-full border border-border"><ArrowLeft size={14}/></button>
          <button type="button" aria-label="Next business" onClick={() => move(1)} className="grid h-8 w-8 place-items-center rounded-full border border-border"><ArrowRight size={14}/></button>
        </div>
      </div>
    </section>
  );
}
