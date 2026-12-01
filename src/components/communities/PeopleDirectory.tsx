"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, UserPlus, Users, MapPin } from "lucide-react";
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
  location: unknown;
};

function PersonCard({ person }: { person: Person }) {
  const router = useRouter();
  const friendship = useFriendshipGlobal(person.id);
  const location =
    person.location && typeof person.location === "object"
      ? [
          (person.location as Record<string, unknown>).lga,
          (person.location as Record<string, unknown>).state,
        ].filter((value): value is string => typeof value === "string" && !!value)
        : [];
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
        <button
          type="button"
          onClick={() => router.push(`/profile/${person.id}`)}
          className="block max-w-full truncate text-left text-sm font-semibold hover:underline"
        >
          {person.name || "YRDLY member"}
        </button>
        {location.length > 0 && (
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
            <MapPin size={12} /> {location.join(", ")}
          </p>
        )}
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
  const { user, profile } = useAuth();
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const term = query.trim();
    const searchTerm = term
      .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
      .replace(/\s+/g, " ")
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
        const { data, error: queryError } = await supabase
          .from("public_profiles")
          .select("id, name, avatar_url, location")
          .neq("id", user.id)
          .ilike("name", `%${searchTerm}%`)
          .order("name", { ascending: true })
          .limit(30);
        if (queryError) throw queryError;
        if (cancelled) return;
        const blocked = Array.isArray(profile?.blocked_users) ? profile.blocked_users : [];
        setPeople(((data || []) as Person[]).filter((person) => !blocked.includes(person.id)));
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
  }, [query, user?.id, profile?.blocked_users]);

  return (
    <section className="space-y-4">
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          aria-label="Search people"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search people by name…"
          autoComplete="off"
          className="h-12 w-full rounded-2xl border border-border bg-card pl-11 pr-4 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
      </div>
      {!user && <p className="text-sm text-muted-foreground">Sign in to discover people on YRDLY.</p>}
      {query.trim().length < 2 && user && (
        <div className="rounded-2xl border border-dashed border-border px-5 py-7 text-center">
          <Users className="mx-auto mb-2 h-7 w-7 text-muted-foreground" />
          <p className="text-sm font-medium">Find people on YRDLY</p>
          <p className="mt-1 text-xs text-muted-foreground">Enter at least two letters of a person&apos;s name to search.</p>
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
