"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Bookmark, CalendarDays } from "lucide-react";
import type { Post } from "@/types/index";
import { formatPrice } from "@/lib/shared/utils";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import {
  getEventDateInfo,
  getEventPriceLabel,
} from "@/lib/events/event-presentation";

interface EventCardProps {
  event: Post;
  onPress?: () => void;
  compact?: boolean;
}

export function EventCard({ event, onPress, compact = false }: EventCardProps) {
  const router = useRouter();
  const { user } = useAuth();
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const image = event.image_urls?.[0] || event.image_url;
  const date = getEventDateInfo(event.event_date);
  const location =
    typeof event.event_location === "string"
      ? event.event_location
      : event.event_location?.address;
  const price = getEventPriceLabel(event, formatPrice);
  useEffect(() => {
    let current = true;
    setSaved(false);
    if (user && event.id) {
      void supabase
        .from("event_bookmarks")
        .select("id")
        .eq("event_id", event.id)
        .eq("user_id", user.id)
        .maybeSingle()
        .then(({ data }) => {
          if (current) setSaved(!!data);
        });
    }
    return () => {
      current = false;
    };
  }, [user?.id, event.id]);
  const save = async () => {
    if (!user) {
      router.push("/login");
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const { error } = saved
        ? await supabase
            .from("event_bookmarks")
            .delete()
            .match({ event_id: event.id, user_id: user.id })
        : await supabase
            .from("event_bookmarks")
            .insert({ event_id: event.id, user_id: user.id });
      if (!error) setSaved(!saved);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  // A date-block row: when first, then what and where, then the price.
  // Scans like a calendar instead of a wall of posters.
  const start = event.event_date ? new Date(event.event_date) : null;
  return (
    <article className="group relative flex min-w-0 items-stretch rounded-2xl border border-[var(--c-border)] bg-card transition-colors hover:border-[var(--yrdly-action)]/40">
      <button
        type="button"
        onClick={() =>
          onPress ? onPress() : router.push(`/events/${event.id}`)
        }
        className="flex min-w-0 flex-1 items-stretch gap-3 rounded-2xl p-3 pr-14 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
        aria-label={`View ${event.title || "event"}`}
      >
        <span className="flex w-14 shrink-0 flex-col items-center justify-center rounded-xl bg-[var(--yrdly-lime-tint)] py-2 text-[var(--yrdly-action)]">
          {date && start ? (
            <>
              <span className="text-[11px] font-semibold uppercase tracking-wide">{date.month}</span>
              <span className="font-yrdly-display text-2xl font-bold leading-none text-foreground">{date.day}</span>
              <span className="mt-0.5 text-[11px] font-medium">
                {start.toLocaleDateString("en-NG", { weekday: "short" })}
              </span>
            </>
          ) : (
            <CalendarDays className="h-6 w-6" />
          )}
        </span>
        <span className="min-w-0 flex-1 py-0.5">
          <span className="line-clamp-2 text-[15px] font-semibold leading-5 text-foreground">
            {event.title || event.text || "Event"}
          </span>
          <span className="mt-1 block truncate text-[13px] text-[var(--yrdly-label)]">
            {date ? date.time : "Date to be announced"}
            {location ? ` · ${location}` : ""}
          </span>
          <span className={`mt-1 block text-[13px] font-semibold ${price === "Free entry" ? "text-[var(--yrdly-action)]" : "text-foreground"}`}>
            {price}
          </span>
        </span>
        {image && !compact && (
          <span className="relative hidden h-[72px] w-[72px] shrink-0 overflow-hidden rounded-xl bg-[var(--surface-container)] min-[420px]:block">
            <Image src={image} alt="" fill sizes="72px" className="object-cover" />
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving}
        aria-label={saved ? "Unsave event" : "Save event"}
        aria-pressed={saved}
        className="absolute right-1.5 top-1.5 flex h-10 w-10 items-center justify-center rounded-full text-[var(--yrdly-label)] hover:bg-[var(--surface-container)] focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
      >
        <Bookmark className={`h-[18px] w-[18px] ${saved ? "fill-[var(--yrdly-action)] text-[var(--yrdly-action)]" : ""}`} />
      </button>
    </article>
  );
}
export function EventCardCompact(props: EventCardProps) {
  return <EventCard {...props} compact />;
}
