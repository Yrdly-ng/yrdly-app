"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Search, UserPlus, Users } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { GlassCard } from "@/components/ui/glass-card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useFriendshipGlobal } from "@/hooks/use-friendship-global";
import { supabase } from "@/lib/supabase/supabase";

type PeopleFilter = "recommended" | "all" | "neighbors" | "mutuals";
type Person = {
  id: string;
  name: string | null;
  avatar_url: string | null;
  username: string | null;
  phone_verified: boolean;
  distance_band: string;
};

const PAGE_SIZE = 20;

function PersonCard({ person }: { person: Person }) {
  const router = useRouter();
  const friendship = useFriendshipGlobal(person.id);

  return (
    <GlassCard className="rounded-2xl" contentClassName="flex min-w-0 items-center gap-3 p-3.5">
      <button
        type="button"
        onClick={() => router.push(`/profile/${person.id}`)}
        className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-label={`View ${person.name || "member"}'s profile`}
      >
        <Avatar className="h-12 w-12">
          <AvatarImage src={person.avatar_url || undefined} />
          <AvatarFallback>{person.name?.charAt(0).toUpperCase() || "Y"}</AvatarFallback>
        </Avatar>
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => router.push(`/profile/${person.id}`)}
            className="block max-w-full truncate text-left text-sm font-semibold hover:underline"
          >
            {person.name || "YRDLY member"}
          </button>
          {person.phone_verified && <BadgeCheck size={15} className="shrink-0 text-primary" aria-label="Phone verified" />}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {person.username ? `@${person.username}` : person.distance_band || "On YRDLY"}
        </p>
      </div>
      {friendship.status === "none" && (
        <button
          type="button"
          onClick={() => void friendship.addFriend()}
          disabled={friendship.isLoading}
          className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-primary/40 px-3 text-xs font-semibold text-primary disabled:opacity-50"
        >
          <UserPlus size={14} /> {friendship.isLoading ? "Sending…" : "Add"}
        </button>
      )}
      {friendship.status === "request_sent" && (
        <span className="shrink-0 text-xs text-muted-foreground">Requested</span>
      )}
      {friendship.status === "request_received" && (
        <button
          type="button"
          onClick={() => void friendship.acceptRequest()}
          disabled={friendship.isLoading}
          className="min-h-10 shrink-0 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          Accept
        </button>
      )}
      {friendship.status === "friends" && (
        <span className="shrink-0 text-xs font-medium text-muted-foreground">Friends</span>
      )}
    </GlassCard>
  );
}

export function PeopleDirectory() {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PeopleFilter>("recommended");
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searched, setSearched] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const searchTerm = query.trim().replace(/[^\p{L}\p{N}\s'@._-]/gu, " ").replace(/\s+/g, " ").trim().replace(/^@/, "");

  const fetchPage = useCallback(async (nextPage: number, append: boolean) => {
    if ((searchTerm.length < 2 && filter !== "recommended") || !user?.id) return;
    const request = ++requestId.current;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const { data, error: searchError } = filter === "recommended"
        ? await supabase.rpc("recommended_people", {
            p_search: searchTerm.length >= 2 ? searchTerm : null,
            p_limit: PAGE_SIZE,
            p_offset: nextPage * PAGE_SIZE,
          })
        : await supabase.rpc("search_discoverable_people", {
            p_search: searchTerm,
            p_filter: filter,
            p_limit: PAGE_SIZE,
            p_offset: nextPage * PAGE_SIZE,
          });
      if (request !== requestId.current) return;
      if (searchError) throw searchError;
      const rows = (data || []) as Person[];
      setPeople((current) => append ? [...current, ...rows] : rows);
      setPage(nextPage);
      setHasMore(rows.length === PAGE_SIZE);
      setSearched(true);
    } catch {
      if (request === requestId.current) {
        setError("We couldn't search for people right now. Please try again.");
        if (!append) setPeople([]);
      }
    } finally {
      if (request === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [filter, searchTerm, user?.id]);

  useEffect(() => {
    requestId.current += 1;
    if ((searchTerm.length < 2 && filter !== "recommended") || !user?.id) {
      setPeople([]);
      setLoading(false);
      setLoadingMore(false);
      setSearched(false);
      setHasMore(false);
      setError(null);
      return;
    }
    const timer = window.setTimeout(() => void fetchPage(0, false), 250);
    return () => {
      window.clearTimeout(timer);
      requestId.current += 1;
    };
  }, [fetchPage, filter, searchTerm, user?.id]);

  const filters: { key: PeopleFilter; label: string }[] = [
    { key: "recommended", label: "Recommended" },
    { key: "all", label: "All People" },
    { key: "neighbors", label: "My Area" },
    { key: "mutuals", label: "Mutual Connections" },
  ];

  return (
    <section className="space-y-4">
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          aria-label="Search people"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search people by name or username…"
          autoComplete="off"
          className="h-12 w-full rounded-2xl border border-border bg-card pl-11 pr-4 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
      </div>
      {!user && <p className="text-sm text-muted-foreground">Sign in to discover people on YRDLY.</p>}
      {user && (
        <div role="group" aria-label="People filters" className="flex flex-wrap gap-2">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={filter === item.key}
              onClick={() => setFilter(item.key)}
              className={`min-h-9 rounded-full px-4 text-xs font-semibold transition-colors ${filter === item.key ? "bg-primary text-primary-foreground" : "border border-border bg-card text-muted-foreground hover:bg-muted"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
      {query.trim().length < 2 && user && filter !== "recommended" && (
        <div className="rounded-2xl border border-dashed border-border px-5 py-7 text-center">
          <Users className="mx-auto mb-2 h-7 w-7 text-muted-foreground" />
          <p className="text-sm font-medium">Find people on YRDLY</p>
          <p className="mt-1 text-xs text-muted-foreground">Enter at least two letters of a name or username to search.</p>
        </div>
      )}
      {(loading || loadingMore) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {[1, 2, 3, 4].map((item) => <Skeleton key={item} className="h-[76px] rounded-2xl" />)}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm text-destructive">
          <p>{error}</p>
          <button type="button" onClick={() => void fetchPage(0, false)} className="mt-2 font-semibold underline">Try again</button>
        </div>
      )}
      {!loading && searched && !error && people.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center">
          <p className="text-sm font-medium">No people found</p>
          <p className="mt-1 text-xs text-muted-foreground">{filter === "neighbors" ? "Set your home state, LGA and ward in your profile to find people in your area." : "Try another name or spelling."}</p>
        </div>
      )}
      {!loading && people.length > 0 && (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            {people.map((person) => <PersonCard key={person.id} person={person} />)}
          </div>
          {hasMore && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => void fetchPage(page + 1, true)}
                disabled={loadingMore}
                className="min-h-10 rounded-full border border-border px-5 text-sm font-semibold disabled:opacity-50"
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
