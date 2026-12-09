"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Plus, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useToast } from "@/hooks/use-toast";
import { GroupAvatar } from "@/components/groups/GroupAvatar";
import { GroupFormDialog } from "@/components/groups/GroupFormDialog";
import { GroupService, type Group, type MembershipStatus } from "@/lib/groups/group-service";

/** Explore → Groups: your groups first, then groups to discover, nearest first. */
export function GroupsDirectory() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const [groups, setGroups] = useState<Group[]>([]);
  const [memberships, setMemberships] = useState<Record<string, MembershipStatus>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (term: string) => {
    try {
      const [list, mine] = await Promise.all([
        GroupService.list(term),
        user ? GroupService.memberships(user.id) : Promise.resolve({}),
      ]);
      setGroups(list);
      setMemberships(mine);
    } catch {
      toast({ variant: "destructive", title: "Could not load groups" });
    } finally {
      setLoading(false);
    }
  }, [user, toast]);

  useEffect(() => {
    const timer = setTimeout(() => void load(search), search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  const { mine, discover } = useMemo(() => {
    const own = groups.filter((group) => memberships[group.id] === "active");
    const nearFirst = (group: Group) => (profile?.home_lga && group.lga === profile.home_lga ? 0 : 1);
    const rest = groups
      .filter((group) => memberships[group.id] !== "active")
      .sort((a, b) => nearFirst(a) - nearFirst(b));
    return { mine: own, discover: rest };
  }, [groups, memberships, profile?.home_lga]);

  const startGroup = () => {
    if (!user) return router.push("/login");
    if (!profile?.phone_verified) {
      toast({ title: "Verify your phone to start a group", description: "It keeps groups real and safe." });
      return router.push("/verify-phone");
    }
    setCreating(true);
  };

  const join = async (group: Group) => {
    if (!user) return router.push("/login");
    setBusy(group.id);
    try {
      const status = await GroupService.join(group.id, user.id);
      setMemberships((current) => ({ ...current, [group.id]: status }));
      if (status === "active") {
        setGroups((current) => current.map((g) => (g.id === group.id ? { ...g, member_count: g.member_count + 1 } : g)));
        toast({ title: `You joined ${group.name}` });
      } else {
        toast({ title: "Request sent", description: "The owner will let you in." });
      }
    } catch {
      toast({ variant: "destructive", title: "Could not join", description: "Please try again." });
    } finally {
      setBusy(null);
    }
  };

  const renderRow = (group: Group) => {
    const status = memberships[group.id];
    return (
      <li key={group.id}>
        <div className="flex items-center gap-3 rounded-2xl border border-[var(--c-border)] bg-card p-3">
          <button
            type="button"
            onClick={() => router.push(`/groups/${group.id}`)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <GroupAvatar name={group.name} url={group.avatar_url} size={52} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate font-yrdly-display text-[15px] font-bold">{group.name}</span>
                {group.privacy === "private" && <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--yrdly-label)]" aria-label="Private" />}
              </span>
              <span className="block text-xs text-[var(--yrdly-label)]">
                {group.member_count} {group.member_count === 1 ? "member" : "members"}
                {group.lga ? ` · ${group.lga}` : ""}
              </span>
              {group.description && (
                <span className="mt-0.5 line-clamp-1 block text-[13px] text-muted-foreground">{group.description}</span>
              )}
            </span>
          </button>
          {status === "active" ? null : status === "pending" ? (
            <span className="shrink-0 rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-[var(--yrdly-label)]">Requested</span>
          ) : (
            <Button
              size="sm"
              disabled={busy === group.id}
              onClick={() => void join(group)}
              className="h-9 shrink-0 rounded-full px-4 font-semibold"
            >
              {group.privacy === "private" ? "Ask to join" : "Join"}
            </Button>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-5 pb-24">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--yrdly-label)]" aria-hidden />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search groups"
            aria-label="Search groups"
            className="h-11 rounded-full pl-9"
          />
        </div>
        <Button onClick={startGroup} className="h-11 shrink-0 rounded-full px-4 font-semibold">
          <Plus className="mr-1 h-4 w-4" aria-hidden /> Start a group
        </Button>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full rounded-2xl" />)}
        </div>
      ) : (
        <>
          {mine.length > 0 && !search && (
            <section aria-labelledby="your-groups">
              <h2 id="your-groups" className="mb-2 font-yrdly-display text-base font-bold">Your groups</h2>
              <ul className="space-y-2">{mine.map(renderRow)}</ul>
            </section>
          )}
          <section aria-labelledby="discover-groups">
            {!search && mine.length > 0 && (
              <h2 id="discover-groups" className="mb-2 font-yrdly-display text-base font-bold">Discover</h2>
            )}
            {(search ? groups : discover).length > 0 ? (
              <ul className="space-y-2">{(search ? groups : discover).map(renderRow)}</ul>
            ) : (
              <div className="rounded-3xl border border-dashed border-[var(--c-border)] p-8 text-center">
                <Users className="mx-auto h-8 w-8 text-[var(--yrdly-action)]" aria-hidden />
                <p className="mt-3 font-yrdly-display text-lg font-bold">
                  {search ? "No groups match that" : "Be the first to start one"}
                </p>
                <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--yrdly-label)]">
                  Bring your estate, street, church or team together in one place.
                </p>
                {!search && (
                  <Button onClick={startGroup} className="mt-4 rounded-full px-5 font-semibold">Start a group</Button>
                )}
              </div>
            )}
          </section>
        </>
      )}

      <GroupFormDialog
        open={creating}
        onOpenChange={setCreating}
        onSaved={(group) => {
          toast({ title: `${group.name} is ready`, description: "Invite your neighbours to join." });
          router.push(`/groups/${group.id}`);
        }}
      />
    </div>
  );
}
