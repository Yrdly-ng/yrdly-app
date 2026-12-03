"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { Users, UserPlus, MessageSquare, MapPin, Search, Sparkles, X } from "lucide-react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/supabase";
import { useToast } from "@/hooks/use-toast";
import { useFriendshipGlobal } from "@/hooks/use-friendship-global";
import {
  boundedPeopleRequest,
  loadNearbyPeople,
  publicPerson,
  type PublicPerson,
} from "@/lib/people/nearby";
import { Button } from "@/components/ui/button";
import { GlassCard } from "@/components/ui/glass-card";

const GREEN = "hsl(var(--primary))";

export type PeopleMode = "discover" | "connections";
type DiscoverFilter = "recommended" | "nearby" | "my_area" | "mutuals" | "all";
type ConnectionTab = "friends" | "requests" | "sent";

function UserActionButton({
  userId,
  onFriendAction,
  allowRemove = false,
}: {
  userId: string;
  onFriendAction?: () => void;
  allowRemove?: boolean;
}) {
  const friendship = useFriendshipGlobal(userId);
  const handle = async (action: () => Promise<void>) => {
    await action();
    onFriendAction?.();
  };

  switch (friendship.status) {
    case "none":
      return <button onClick={() => void handle(friendship.addFriend)} disabled={friendship.isLoading} className="rounded-full px-4 py-2 text-xs font-semibold border border-primary text-primary hover:bg-primary/10 disabled:opacity-50">{friendship.isLoading ? "…" : "Connect"}</button>;
    case "request_sent":
      return <span className="rounded-full px-4 py-2 text-xs border border-[var(--yrdly-glass-border)] text-muted-foreground">Pending</span>;
    case "friends":
      return allowRemove
        ? <button onClick={() => { if (window.confirm("Remove this connection?")) void handle(friendship.removeFriend); }} disabled={friendship.isLoading} className="rounded-full px-3 py-2 text-xs border border-[var(--yrdly-glass-border)] text-muted-foreground hover:text-red-500 disabled:opacity-50">{friendship.isLoading ? "…" : "Remove"}</button>
        : <span className="rounded-full px-4 py-2 text-xs border border-[var(--yrdly-glass-border)] text-muted-foreground">✓ Connected</span>;
    case "request_received":
      return <button onClick={() => void handle(friendship.acceptRequest)} disabled={friendship.isLoading} className="rounded-full px-4 py-2 text-xs font-semibold text-black disabled:opacity-50" style={{ background: GREEN }}>{friendship.isLoading ? "…" : "Accept"}</button>;
    default:
      return null;
  }
}

export function CommunityScreen({
  className,
  mode,
  onModeChange,
  showModeToggle = true,
}: {
  className?: string;
  mode?: PeopleMode;
  onModeChange?: (mode: PeopleMode) => void;
  showModeToggle?: boolean;
}) {
  const { user: currentUser, profile, loading: authLoading, updateProfile } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const [localMode, setLocalMode] = useState<PeopleMode>("discover");
  const activeMode = mode ?? localMode;
  const setMode = (next: PeopleMode) => {
    setLocalMode(next);
    onModeChange?.(next);
  };

  const [discoverFilter, setDiscoverFilter] = useState<DiscoverFilter>("recommended");
  const [connectionTab, setConnectionTab] = useState<ConnectionTab>("friends");
  const [searchQuery, setSearchQuery] = useState("");
  const [connectionSearch, setConnectionSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [friends, setFriends] = useState<{ reqId: string; user: PublicPerson }[]>([]);
  const [pendingRequests, setPendingRequests] = useState<{ id: string; from_user: PublicPerson }[]>([]);
  const [sentRequests, setSentRequests] = useState<{ id: string; to_user: PublicPerson }[]>([]);
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [allDiscovered, setAllDiscovered] = useState<PublicPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [connectionsLoading, setConnectionsLoading] = useState(true);
  const [error, setError] = useState(false);
  const [connectionsError, setConnectionsError] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const [nearbyCoordinates, setNearbyCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [radiusMeters, setRadiusMeters] = useState(10000);
  const locationRequestInProgress = useRef(false);
  const userId = currentUser?.id;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const updateNearbyLocation = useCallback(async () => {
    if (!userId || locationRequestInProgress.current) return;
    locationRequestInProgress.current = true;
    setLocationBusy(true);
    setLocationError(null);
    if (!navigator.geolocation) {
      setLocationError("Location is unavailable in this browser.");
      setLocationBusy(false);
      locationRequestInProgress.current = false;
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const { error: presenceError } = await supabase.rpc("upsert_nearby_presence", {
            p_latitude: coords.latitude,
            p_longitude: coords.longitude,
          });
          if (presenceError) throw presenceError;
          setNearbyCoordinates({ latitude: coords.latitude, longitude: coords.longitude });
        } catch {
          setLocationError("Could not enable Nearby. Please try again.");
        } finally {
          setLocationBusy(false);
          locationRequestInProgress.current = false;
        }
      },
      () => {
        setLocationError("Allow location access in your browser to find people nearby.");
        setLocationBusy(false);
        locationRequestInProgress.current = false;
      },
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: 12_000 },
    );
  }, [userId]);

  const enableNearby = useCallback(async () => {
    if (!userId) return;
    try {
      if (!profile?.nearby_enabled) await updateProfile({ nearby_enabled: true });
      await updateNearbyLocation();
    } catch {
      setLocationError("Could not enable Nearby. Please try again.");
    }
  }, [profile?.nearby_enabled, updateNearbyLocation, updateProfile, userId]);

  useEffect(() => {
    if (activeMode === "discover" && discoverFilter === "nearby" && profile?.nearby_enabled && !nearbyCoordinates) {
      void updateNearbyLocation();
    }
  }, [activeMode, discoverFilter, profile?.nearby_enabled, nearbyCoordinates, updateNearbyLocation]);

  useEffect(() => {
    if (activeMode !== "discover" || discoverFilter !== "nearby" || !nearbyCoordinates || !profile?.nearby_enabled) return;
    const refreshPresence = () => {
      void supabase.rpc("upsert_nearby_presence", {
        p_latitude: nearbyCoordinates.latitude,
        p_longitude: nearbyCoordinates.longitude,
      });
    };
    refreshPresence();
    const timer = window.setInterval(refreshPresence, 10 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [activeMode, discoverFilter, nearbyCoordinates, profile?.nearby_enabled]);

  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    setFriends([]);
    setPendingRequests([]);
    setSentRequests([]);
    setFollowingIds([]);
    setConnectionsError(false);
    if (!userId || authLoading) {
      setConnectionsLoading(!!authLoading);
      return;
    }
    setConnectionsLoading(true);
    void boundedPeopleRequest(controller, async (signal) => {
      const [following, followers] = await Promise.all([
        supabase.from("followers")
          .select("following_id, following:public_profiles!followers_following_id_fkey(id,name,avatar_url,username,phone_verified,location)")
          .eq("follower_id", userId).abortSignal(signal),
        supabase.from("followers")
          .select("follower_id, follower:public_profiles!followers_follower_id_fkey(id,name,avatar_url,username,phone_verified,location)")
          .eq("following_id", userId).abortSignal(signal),
      ]);
      if (following.error || followers.error || !Array.isArray(following.data) || !Array.isArray(followers.data)) {
        throw new Error("Unable to load your connections");
      }
      const outgoing = new Set<string>(following.data.map((row) => row.following_id));
      const incoming = new Set<string>(followers.data.map((row) => row.follower_id));
      const mutualFriends = following.data.flatMap((row) => {
        const raw = Array.isArray(row.following) ? row.following[0] : row.following;
        const person = publicPerson(raw);
        return person && incoming.has(row.following_id) ? [{ reqId: row.following_id, user: person }] : [];
      });
      const incomingRequests = followers.data.flatMap((row) => {
        const raw = Array.isArray(row.follower) ? row.follower[0] : row.follower;
        const person = publicPerson(raw);
        return person && !outgoing.has(row.follower_id) ? [{ id: row.follower_id, from_user: person }] : [];
      });
      const outgoingRequests = following.data.flatMap((row) => {
        const raw = Array.isArray(row.following) ? row.following[0] : row.following;
        const person = publicPerson(raw);
        return person && !incoming.has(row.following_id) ? [{ id: row.following_id, to_user: person }] : [];
      });
      return { mutualFriends, incomingRequests, outgoingRequests, outgoing: [...outgoing] };
    }).then((result) => {
      if (disposed) return;
      setFriends(result.mutualFriends);
      setPendingRequests(result.incomingRequests);
      setSentRequests(result.outgoingRequests);
      setFollowingIds(result.outgoing);
    }).catch(() => {
      if (!disposed) setConnectionsError(true);
    }).finally(() => {
      if (!disposed) setConnectionsLoading(false);
    });
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [userId, authLoading, revision]);

  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    setAllDiscovered([]);
    setError(false);
    if (!userId || authLoading) {
      setLoading(!!authLoading);
      return;
    }
    if (activeMode !== "discover") {
      setLoading(false);
      return;
    }
    if (discoverFilter === "nearby" && (!profile?.nearby_enabled || !nearbyCoordinates)) {
      setLoading(false);
      return;
    }
    if (debouncedSearch.length === 1) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void boundedPeopleRequest(controller, async (signal) => {
      if (discoverFilter === "nearby") {
        return loadNearbyPeople(supabase, {
          coordinates: nearbyCoordinates!,
          radiusMeters,
          filter: "all",
          search: debouncedSearch,
          signal,
        });
      }
      const { data, error: searchError } = await supabase.rpc("search_discoverable_people", {
        p_search: debouncedSearch.length >= 2 ? debouncedSearch : null,
        p_filter: discoverFilter,
        p_limit: 50,
        p_offset: 0,
      }).abortSignal(signal);
      if (searchError || !Array.isArray(data)) throw new Error("Unable to load people");
      return data.map(publicPerson).filter((person): person is PublicPerson => !!person);
    }).then((people) => {
      if (!disposed) setAllDiscovered(people);
    }).catch(() => {
      if (!disposed) setError(true);
    }).finally(() => {
      if (!disposed) setLoading(false);
    });
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [userId, authLoading, activeMode, discoverFilter, debouncedSearch, profile?.nearby_enabled, nearbyCoordinates, radiusMeters, revision]);

  useEffect(() => {
    if (!currentUser) return;
    const channel = supabase.channel(`people-connections:${currentUser.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "followers", filter: `following_id=eq.${currentUser.id}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "followers", filter: `follower_id=eq.${currentUser.id}` }, refresh)
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [currentUser, refresh]);

  const handleRequestAction = async (followerId: string, action: "accepted" | "declined") => {
    if (!currentUser) return;
    try {
      if (action === "accepted") {
        const { error: insertError } = await supabase.from("followers").insert({ follower_id: currentUser.id, following_id: followerId });
        if (insertError) throw insertError;
      } else {
        const { error: deleteError } = await supabase.from("followers").delete().match({ follower_id: followerId, following_id: currentUser.id });
        if (deleteError) throw deleteError;
      }
      refresh();
    } catch {
      toast({ title: "Could not update request", description: "Please try again.", variant: "destructive" });
    }
  };

  const handleCancelSentRequest = async (followingId: string) => {
    if (!currentUser) return;
    try {
      const { error: deleteError } = await supabase.from("followers").delete().match({ follower_id: currentUser.id, following_id: followingId });
      if (deleteError) throw deleteError;
      refresh();
    } catch {
      toast({ title: "Could not cancel request", description: "Please try again.", variant: "destructive" });
    }
  };

  const handleMessageFriend = async (friendId: string) => {
    if (!currentUser) return;
    try {
      const { data: existing } = await supabase.from("conversations").select("id")
        .eq("type", "friend").contains("participant_ids", [currentUser.id, friendId]).limit(1).maybeSingle();
      if (existing) router.push(`/messages/${existing.id}`);
      else {
        const { data: created, error: createError } = await supabase.from("conversations")
          .insert({ type: "friend", participant_ids: [currentUser.id, friendId] }).select("id").single();
        if (createError) throw createError;
        if (created) router.push(`/messages/${created.id}`);
      }
    } catch {
      toast({ title: "Could not open conversation", description: "Please try again.", variant: "destructive" });
    }
  };

  const handleInvite = async () => {
    const shareUrl = `https://app.yrdly.ng/invite/${currentUser?.id || ""}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast({ title: "Invite link copied", description: "Share it with people you know." });
    } catch {
      toast({ title: "Invite link", description: shareUrl });
    }
  };

  const blocked = Array.isArray(profile?.blocked_users) ? profile.blocked_users : [];
  const displayedDiscoverList = useMemo(() => allDiscovered.filter((person) =>
    !blocked.includes(person.id) && (discoverFilter === "mutuals" || !followingIds.includes(person.id))
  ), [allDiscovered, blocked, discoverFilter, followingIds]);

  const normalize = connectionSearch.trim().toLowerCase();
  const filteredFriends = useMemo(() => friends.filter((friend) =>
    !normalize || [friend.user.name, friend.user.username].some((value) => (value || "").toLowerCase().includes(normalize))
  ), [friends, normalize]);
  const filteredRequests = useMemo(() => pendingRequests.filter((request) =>
    !normalize || [request.from_user.name, request.from_user.username].some((value) => (value || "").toLowerCase().includes(normalize))
  ), [pendingRequests, normalize]);
  const filteredSentRequests = useMemo(() => sentRequests.filter((request) =>
    !normalize || [request.to_user.name, request.to_user.username].some((value) => (value || "").toLowerCase().includes(normalize))
  ), [sentRequests, normalize]);

  const discoverFilters: { key: DiscoverFilter; label: string }[] = [
    { key: "recommended", label: "Recommended" },
    { key: "nearby", label: "Nearby" },
    { key: "my_area", label: "My Area" },
    { key: "mutuals", label: "Mutual Connections" },
    { key: "all", label: "All People" },
  ];

  const locationLabel = (person: PublicPerson) => person.location?.lga && person.location?.state
    ? `${person.location.lga}, ${person.location.state}`
    : person.location?.state || (discoverFilter === "my_area" ? "Your area" : person.distance_band || "On YRDLY");

  const searchField = (value: string, onChange: (next: string) => void, placeholder: string) => (
    <div className="relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="h-11 w-full rounded-xl border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] pl-10 pr-10 text-sm outline-none focus:border-primary" />
      {value && <button onClick={() => onChange("")} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"><X className="h-4 w-4" /></button>}
    </div>
  );

  return (
    <div className={`min-h-[60vh] pb-16 bg-[var(--yrdly-dark)] text-foreground ${className || ""}`}>
      <div className="w-full space-y-5">
        {showModeToggle && (
          <div className="flex rounded-full p-1 border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] backdrop-blur-md">
            <button onClick={() => setMode("discover")} aria-pressed={activeMode === "discover"} className={`min-h-11 flex-1 rounded-full text-xs font-semibold ${activeMode === "discover" ? "bg-[#82DB7E] text-black" : "text-muted-foreground"}`}>Discover</button>
            <button onClick={() => setMode("connections")} aria-pressed={activeMode === "connections"} className={`min-h-11 flex-1 rounded-full text-xs font-semibold ${activeMode === "connections" ? "bg-[#82DB7E] text-black" : "text-muted-foreground"}`}>My Connections {pendingRequests.length > 0 ? `(${pendingRequests.length})` : ""}</button>
          </div>
        )}

        {activeMode === "discover" && (
          <div className="space-y-4">
            {searchField(searchQuery, setSearchQuery, "Search people by name or username")}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {discoverFilters.map((filter) => (
                <button key={filter.key} onClick={() => setDiscoverFilter(filter.key)} aria-pressed={discoverFilter === filter.key}
                  className={`min-h-9 rounded-full px-4 text-xs font-semibold whitespace-nowrap border ${discoverFilter === filter.key ? "border-primary text-primary bg-primary/10" : "border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] text-foreground"}`}>{filter.label}</button>
              ))}
            </div>

            {discoverFilter === "nearby" && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>Within</span>
                {[5000, 10000, 25000].map((radius) => (
                  <button key={radius} onClick={() => setRadiusMeters(radius)} aria-pressed={radiusMeters === radius}
                    className={`rounded-full border px-3 py-1.5 ${radiusMeters === radius ? "border-primary text-primary" : "border-[var(--yrdly-glass-border)]"}`}>{radius / 1000} km</button>
                ))}
              </div>
            )}

            {loading ? (
              <div className="space-y-3">{[1,2,3,4].map((item) => <GlassCard key={item} className="flex items-center gap-3 p-3 rounded-2xl"><Skeleton className="h-12 w-12 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-20" /></div></GlassCard>)}</div>
            ) : error ? (
              <GlassCard className="p-6 text-center rounded-2xl space-y-3"><p className="text-sm text-muted-foreground">We couldn&apos;t load people. Please try again.</p><Button onClick={refresh} className="rounded-full">Retry</Button></GlassCard>
            ) : discoverFilter === "nearby" && !profile?.nearby_enabled ? (
              <GlassCard className="space-y-3 rounded-2xl p-5 text-center">
                <MapPin className="mx-auto h-7 w-7 text-primary" />
                <p className="font-semibold">Find people near you</p>
                <p className="text-sm text-muted-foreground">Nearby is optional. Your precise coordinates stay private and your presence expires after 30 minutes.</p>
                <Button onClick={() => void enableNearby()} disabled={locationBusy} className="min-h-11 rounded-full">{locationBusy ? "Getting location…" : "Enable Nearby"}</Button>
                {locationError && <p role="alert" className="text-sm text-destructive">{locationError}</p>}
              </GlassCard>
            ) : discoverFilter === "nearby" && !nearbyCoordinates ? (
              <div className="space-y-3 py-8 text-center"><p className="text-sm text-muted-foreground">{locationError || "Allow location access to discover opted-in people."}</p><Button onClick={() => void enableNearby()} disabled={locationBusy} className="rounded-full">{locationBusy ? "Getting location…" : "Retry location"}</Button></div>
            ) : displayedDiscoverList.length === 0 ? (
              <GlassCard className="flex flex-col items-center justify-center py-12 text-center rounded-3xl p-6">
                {discoverFilter === "nearby" ? <MapPin className="w-10 h-10 text-muted-foreground mb-3 opacity-50" /> : <Sparkles className="w-10 h-10 text-muted-foreground mb-3 opacity-50" />}
                <h3 className="text-sm font-semibold text-foreground mb-1">{discoverFilter === "my_area" ? "No one found in your area" : "No people found"}</h3>
                <p className="text-xs text-muted-foreground max-w-xs">{debouncedSearch.length === 1 ? "Enter at least 2 characters to search." : debouncedSearch.length >= 2 ? `No matches for "${debouncedSearch}".` : discoverFilter === "my_area" ? "Add your home LGA and state to your profile to find people in your area." : discoverFilter === "nearby" ? locationError || "No opted-in people within this radius right now." : "Try another filter or search for a name."}</p>
              </GlassCard>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-2">
                {displayedDiscoverList.map((person) => (
                  <GlassCard key={person.id} className="rounded-2xl transition-all hover:border-primary/40" contentClassName="flex items-center justify-between gap-3 p-3.5 w-full">
                    <Avatar className="w-12 h-12 cursor-pointer" onClick={() => router.push(`/profile/${person.id}`)}>
                      <AvatarImage src={person.avatar_url} />
                      <AvatarFallback style={{ background: GREEN, color: "#fff", fontWeight: 700 }}>{person.name?.charAt(0).toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold truncate cursor-pointer hover:underline" onClick={() => router.push(`/profile/${person.id}`)}>{person.name}</p>
                      <p className="flex items-center gap-1 text-xs text-muted-foreground truncate mt-0.5"><MapPin className="w-3 h-3 shrink-0" /><span>{locationLabel(person)}</span></p>
                    </div>
                    <UserActionButton userId={person.id} onFriendAction={refresh} />
                  </GlassCard>
                ))}
              </div>
            )}
          </div>
        )}

        {activeMode === "connections" && (
          <div className="space-y-4">
            {searchField(connectionSearch, setConnectionSearch, "Search your connections")}
            <div className="flex gap-2">
              {([
                { key: "friends", label: `Friends ${friends.length}` },
                { key: "requests", label: `Requests ${pendingRequests.length}` },
                { key: "sent", label: `Sent ${sentRequests.length}` },
              ] as { key: ConnectionTab; label: string }[]).map((tab) => (
                <button key={tab.key} onClick={() => setConnectionTab(tab.key)} aria-pressed={connectionTab === tab.key}
                  className={`flex-1 min-h-10 rounded-xl border text-xs font-semibold ${connectionTab === tab.key ? "border-primary text-primary bg-primary/10" : "border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] text-muted-foreground"}`}>{tab.label}</button>
              ))}
            </div>

            {connectionsLoading ? (
              <div className="space-y-3">{[1,2,3].map((item) => <GlassCard key={item} className="flex items-center gap-3 p-3 rounded-2xl"><Skeleton className="h-12 w-12 rounded-full" /><Skeleton className="h-4 w-32" /></GlassCard>)}</div>
            ) : connectionsError ? (
              <GlassCard className="p-6 text-center space-y-3 rounded-2xl"><p className="text-sm text-muted-foreground">We couldn&apos;t load your connections.</p><Button onClick={refresh} className="rounded-full">Retry</Button></GlassCard>
            ) : connectionTab === "friends" ? (
              filteredFriends.length === 0 ? (
                <GlassCard className="p-8 text-center rounded-2xl"><Users className="mx-auto h-8 w-8 text-muted-foreground mb-3" /><p className="text-sm font-semibold">No connections yet</p><p className="mt-1 text-xs text-muted-foreground">{connectionSearch ? "No matches for your search." : "Discover people and build your local network."}</p>{!connectionSearch && <Button onClick={() => setMode("discover")} className="mt-4 rounded-full">Discover people</Button>}</GlassCard>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-2">
                  {filteredFriends.map((friend) => (
                    <GlassCard key={friend.reqId} className="rounded-2xl" contentClassName="flex items-center gap-3 p-3.5">
                      <Avatar className="h-12 w-12 cursor-pointer" onClick={() => router.push(`/profile/${friend.user.id}`)}><AvatarImage src={friend.user.avatar_url} /><AvatarFallback>{friend.user.name?.charAt(0).toUpperCase()}</AvatarFallback></Avatar>
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold cursor-pointer" onClick={() => router.push(`/profile/${friend.user.id}`)}>{friend.user.name}</p><p className="truncate text-xs text-muted-foreground">@{friend.user.username || "user"}</p></div>
                      <button onClick={() => void handleMessageFriend(friend.user.id)} aria-label={`Message ${friend.user.name}`} className="rounded-full p-2 bg-primary/10 text-primary"><MessageSquare className="h-4 w-4" /></button>
                      <UserActionButton userId={friend.user.id} onFriendAction={refresh} allowRemove />
                    </GlassCard>
                  ))}
                </div>
              )
            ) : connectionTab === "requests" ? (
              filteredRequests.length === 0 ? (
                <GlassCard className="p-8 text-center rounded-2xl"><p className="text-sm text-muted-foreground">No incoming connection requests.</p></GlassCard>
              ) : (
                <div className="space-y-2">
                  {filteredRequests.map((request) => (
                    <GlassCard key={request.id} className="rounded-2xl" contentClassName="flex items-center gap-3 p-3.5">
                      <Avatar className="h-12 w-12 cursor-pointer" onClick={() => router.push(`/profile/${request.from_user.id}`)}><AvatarImage src={request.from_user.avatar_url} /><AvatarFallback>{request.from_user.name?.charAt(0).toUpperCase()}</AvatarFallback></Avatar>
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{request.from_user.name}</p><p className="truncate text-xs text-muted-foreground">@{request.from_user.username || "user"}</p></div>
                      <UserActionButton userId={request.id} onFriendAction={refresh} />
                      <button onClick={() => void handleRequestAction(request.id, "declined")} className="rounded-full border border-[var(--yrdly-glass-border)] px-3 py-2 text-xs">Decline</button>
                    </GlassCard>
                  ))}
                </div>
              )
            ) : (
              filteredSentRequests.length === 0 ? (
                <GlassCard className="p-8 text-center rounded-2xl"><p className="text-sm text-muted-foreground">You have no pending sent requests.</p></GlassCard>
              ) : (
                <div className="space-y-2">
                  {filteredSentRequests.map((request) => (
                    <GlassCard key={request.id} className="rounded-2xl" contentClassName="flex items-center gap-3 p-3.5">
                      <Avatar className="h-12 w-12 cursor-pointer" onClick={() => router.push(`/profile/${request.to_user.id}`)}><AvatarImage src={request.to_user.avatar_url} /><AvatarFallback>{request.to_user.name?.charAt(0).toUpperCase()}</AvatarFallback></Avatar>
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{request.to_user.name}</p><p className="truncate text-xs text-muted-foreground">@{request.to_user.username || "user"}</p></div>
                      <span className="text-xs text-muted-foreground">Pending</span>
                      <button onClick={() => void handleCancelSentRequest(request.id)} className="rounded-full border border-[var(--yrdly-glass-border)] px-3 py-2 text-xs">Cancel</button>
                    </GlassCard>
                  ))}
                </div>
              )
            )}

            <GlassCard className="flex items-center gap-3 rounded-2xl p-4">
              <div className="rounded-full bg-primary/10 p-3 text-primary"><UserPlus className="h-5 w-5" /></div>
              <div className="min-w-0 flex-1"><p className="text-sm font-semibold">Invite people to YRDLY</p><p className="text-xs text-muted-foreground">Bring neighbours and friends into your local network.</p></div>
              <Button onClick={handleInvite} className="rounded-full">Invite</Button>
            </GlassCard>
          </div>
        )}
      </div>
    </div>
  );
}
