"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, UserPlus, Users, BadgeCheck } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { GlassCard } from "@/components/ui/glass-card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useFriendshipGlobal } from "@/hooks/use-friendship-global";
import { supabase } from "@/lib/supabase/supabase";

type Person = {
  id: string;
  name: string | null;
  avatar_url: string | null;
  username: string | null;
  phone_verified: boolean;
  distance_band: string;
};

type PeopleFilter = "all" | "mutuals" | "sellers";

const FILTERS: { key: PeopleFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "mutuals", label: "Mutuals" },
  { key: "sellers", label: "Sellers" },
];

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
          {person.phone_verified && (
            <BadgeCheck size={15} className="shrink-0 text-primary" aria-label="Phone verified" />
          )}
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
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const searchTerm = query
      .trim()
      .replace(/[^\\p{L}\\p{N}\\s'-]/gu, " ")
      .replace(/\\s+/g, " ")
      .trim();
    if (searchTerm.length < 2 || !user?.id) {
      setPeople([]);
      setLoading(false);
      setSearched(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        // Use the same server-side privacy-safe RPC as the native app. It
        // enforces discoverability, blocks, account status and filter rules
        // before any profile data is returned to the browser.
        const { data, error: queryError } = await supabase.rpc("search_discoverable_people", {
          p_search: searchTerm,
          p_filter: filter,
          p_limit: 30,
          p_offset: 0,
        });
        if (queryError) throw queryError;
        if (cancelled) return;
        setPeople((data || []) as Person[]);
        setSearched(true);
      } catch {
        if (!cancelled) {
          setPeople([]);
          setError("We couldn't search for people right now. Please try again.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, filter, user?.id]);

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
      <div className="flex flex-wrap items-center gap-2" aria-label="People filters">
        {FILTERS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`min-h-9 rounded-full border px-4 text-xs font-semibold transition-colors ${filter === key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {!user && <p className="text-sm text-muted-foreground">Sign in to discover people on YRDLY.</p>}
      {query.trim().length < 2 && user && (
        <div className="rounded-2xl border border-dashed border-border px-5 py-7 text-center">
          <Users className="mx-auto mb-2 h-7 w-7 text-muted-foreground" />
          <p className="text-sm font-medium">Find people on YRDLY</p>
          <p className="mt-1 text-xs text-muted-foreground">Search by name or username. Only discoverable accounts appear.</p>
        </div>
      )}
      {loading && (
        <div className="grid gap-2 sm:grid-cols-2">
          {[1, 2, 3, 4].map((item) => <Skeleton key={item} className="h-[76px] rounded-2xl" />)}
        </div>
      )}
      {error && <p role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
      {!loading && searched && !error && people.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center">
          <p className="text-sm font-medium">No people found</p>
          <p className="mt-1 text-xs text-muted-foreground">Try another name or spelling.</p>
        </div>
      )}
      {!loading && people.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {people.map((person) => <PersonCard key={person.id} person={person} />)}
        </div>
      )}
    </section>
  );
}
