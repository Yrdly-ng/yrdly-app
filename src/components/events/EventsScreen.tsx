"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarDays,
  Plus,
  Search,
  Ticket,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useLocation } from "@/contexts/LocationContext";
import { getPublishedEvents } from "@/lib/events/event-service";
import {
  getEventPriceLabel,
  matchesEventDay,
} from "@/lib/events/event-presentation";
import type { Event } from "@/types/events";
import { EmptyState } from "@/components/ui/empty-state";
import { EventCard } from "./EventCard";
import { CategoryIcon } from "@/components/discovery/CategoryIcon";
import { EventCreatorOnboarding } from "./EventCreatorOnboarding";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatPrice } from "@/lib/shared/utils";

type Filter = "All" | "Today" | "This weekend" | "Free";
export function EventsScreen({ className, embedded = false }: { className?: string; embedded?: boolean }) {
  const router = useRouter();
  const { profile } = useAuth();
  const { activeFilter } = useLocation();
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [eventCategory, setEventCategory] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [paymentError, setPaymentError] = useState<{
    message: string;
    reference?: string;
  } | null>(null);
  const state = activeFilter?.state,
    lga = activeFilter?.lga,
    ward = activeFilter?.ward;
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("error");
    if (!code) return;
    const messages: Record<string, string> = {
      sold_out_payluk_refund_required:
        "The ticket tier sold out after payment. Contact support with the payment reference below to resolve the Payluk escrow.",
      payment_failed:
        "Your payment could not be confirmed. Please check your payment status before trying again.",
      verification_failed:
        "We could not verify the ticket payment. Contact support if you were charged.",
      payment_cancelled: "Payment was cancelled.",
    };
    setPaymentError({
      message: messages[code] || "Ticket checkout could not be completed.",
      reference: params.get("tx_ref") || undefined,
    });
  }, []);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(false);
    void getPublishedEvents({
      state: state || undefined,
      lga: lga || undefined,
      ward: ward || undefined,
    })
      .then((data) => {
        if (current) setEvents(data);
      })
      .catch(() => {
        if (current) setError(true);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [state, lga, ward, reload]);
  const actualEventCategories = useMemo(
    () => [...new Set(events.map((event) => event.category?.trim()).filter((name): name is string => !!name))].sort(),
    [events],
  );
  const visible = useMemo(
    () =>
      events.filter((event) => {
        if (eventCategory && event.category?.trim() !== eventCategory) return false;
        if (
          query.trim() &&
          ![event.title, event.category, event.location_address]
            .join(" ")
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        )
          return false;
        if (filter === "Free")
          return getEventPriceLabel(event, formatPrice) === "Free entry";
        return filter === "All" || matchesEventDay(event.start_time, filter);
      }),
    [events, query, filter, eventCategory],
  );
  const create = () =>
    profile?.phone_verified
      ? setOnboardingOpen(true)
      : router.push("/verify-phone");
  const filtersActive = !!query || filter !== "All" || !!eventCategory;
  const clearFilters = () => {
    setQuery("");
    setFilter("All");
    setEventCategory(null);
  };
  const chip = (active: boolean) =>
    cn(
      "inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-sm font-medium transition-colors",
      active
        ? "border-[#111511] bg-[#111511] text-white dark:border-white dark:bg-white dark:text-[#111511]"
        : "border-[var(--c-border)] bg-card text-foreground hover:border-[var(--yrdly-action)]/50",
    );

  return (
    <div className={cn("w-full space-y-4 pb-10 font-yrdly-body", className)}>
      <header className={embedded ? "sr-only" : "flex items-center justify-between gap-3"}>
        <h1 className="font-yrdly-display text-2xl font-bold tracking-tight">Events</h1>
      </header>

      <div className="flex items-center gap-2">
        <div role="search" className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl bg-[var(--surface-container)] px-3 focus-within:ring-2 focus-within:ring-primary">
          <Search className="h-5 w-5 shrink-0 text-[var(--yrdly-label)]" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search events"
            placeholder="Search events nearby"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-[var(--yrdly-label)] [&::-webkit-search-cancel-button]:appearance-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear event search"
              onClick={() => setQuery("")}
              className="-mr-1 flex h-10 w-10 items-center justify-center rounded-full text-[var(--yrdly-label)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={create}
          className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-4 w-4" />
          Create event
        </button>
      </div>

      {/* One control row: when, then what. */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-none md:mx-0 md:px-0" role="group" aria-label="Filter events">
        {(["All", "Today", "This weekend", "Free"] as const).map((item) => (
          <button type="button" key={item} aria-pressed={item === filter} onClick={() => setFilter(item)} className={cn(chip(item === filter), "gap-1.5")}>
            <CategoryIcon category={item} size={16} />
            {item}
          </button>
        ))}
        {actualEventCategories.length > 0 && (
          <span className="mx-1 w-px shrink-0 self-stretch bg-[var(--c-border)]" aria-hidden="true" />
        )}
        {actualEventCategories.map((category) => (
          <button
            type="button"
            key={category}
            aria-pressed={eventCategory === category}
            onClick={() => (eventCategory === category ? setEventCategory(null) : setEventCategory(category))}
            className={cn(chip(eventCategory === category), "gap-1.5")}
          >
            <CategoryIcon category={category} size={16} />
            {category}
          </button>
        ))}
      </div>

      {paymentError && (
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <p>{paymentError.message}</p>
          {paymentError.reference && (
            <p className="mt-2 break-all text-xs">Payment reference: {paymentError.reference}</p>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--c-border)] bg-card p-4">
          <p className="text-sm">We couldn’t refresh events. Please try again.</p>
          <button type="button" onClick={() => setReload((value) => value + 1)} className="min-h-10 px-3 text-sm font-semibold text-[var(--yrdly-action)]">
            Try again
          </button>
        </div>
      )}

      <section aria-label="Events" className="space-y-3">
        <div className="flex min-h-8 items-center justify-between gap-3">
          <p role="status" className="text-sm text-[var(--yrdly-label)]">
            {loading ? "Finding events…" : `${visible.length} ${visible.length === 1 ? "event" : "events"}`}
          </p>
          <nav aria-label="Your events" className="flex items-center gap-1 text-sm font-semibold">
            <Link href="/my-tickets" className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-2.5 text-[var(--yrdly-action)] hover:bg-[var(--yrdly-lime-tint)]">
              <Ticket className="h-4 w-4" /> Tickets
            </Link>
            <Link href="/my-events" className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-2.5 text-[var(--yrdly-action)] hover:bg-[var(--yrdly-lime-tint)]">
              <CalendarDays className="h-4 w-4" /> Hosting
            </Link>
            <Link href="/events/team" className="hidden min-h-9 items-center rounded-full px-2.5 text-[var(--yrdly-action)] hover:bg-[var(--yrdly-lime-tint)] sm:inline-flex">
              Team
            </Link>
          </nav>
        </div>

        {loading && events.length === 0 ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {[1, 2, 3, 4].map((item) => (
              <div key={item} className="flex gap-3 rounded-2xl border border-[var(--c-border)] bg-card p-3">
                <Skeleton className="h-[72px] w-14 rounded-xl" />
                <div className="flex-1 space-y-2 py-1">
                  <Skeleton className="h-4 w-3/4 rounded-md" />
                  <Skeleton className="h-3.5 w-1/2 rounded-md" />
                  <Skeleton className="h-3.5 w-1/4 rounded-md" />
                </div>
              </div>
            ))}
          </div>
        ) : visible.length > 0 ? (
          <ul className="grid gap-3 lg:grid-cols-2">
            {visible.map((event) => (
              <li key={event.id}>
                <EventCard
                  event={
                    {
                      ...event,
                      image_url: event.cover_image_url,
                      event_date: event.start_time,
                      event_location: event.location_address || [event.lga, event.state].filter(Boolean).join(", "),
                    } as any
                  }
                  onPress={() => router.push(`/events/${event.id}`)}
                />
              </li>
            ))}
          </ul>
        ) : (
          !error && (
            <EmptyState
              icon={<CalendarDays className="h-7 w-7" />}
              title={filtersActive ? "No matching events" : "Nothing planned nearby yet"}
              body={
                filtersActive
                  ? "Try another day or category, or clear your search."
                  : "Bring people together: host a meetup, a sale or a game night."
              }
              action={filtersActive ? { label: "Clear filters", onClick: clearFilters } : { label: "Host an event", onClick: create }}
            />
          )
        )}
      </section>
      <EventCreatorOnboarding
        isOpen={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onContinue={() => router.push("/events/create")}
      />
    </div>
  );
}
