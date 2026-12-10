"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSafeBack } from "@/lib/navigation/safe-back";
import { ArrowLeft, Flag, Loader2, Lock, MoreHorizontal, Pencil, Trash2, UserPlus, Users, LogOut } from "lucide-react";
import { ShareIcon } from "@/components/icons/ShareIcon";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { PostCard } from "@/components/posts/PostCard";
import { GroupAvatar } from "@/components/groups/GroupAvatar";
import { GroupFormDialog } from "@/components/groups/GroupFormDialog";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabase/supabase";
import { GroupService, type Group, type GroupMember, type MembershipStatus } from "@/lib/groups/group-service";
import type { Post } from "@/types";

const PAGE = 15;

export function GroupScreen({ groupId }: { groupId: string }) {
  const router = useRouter();
  const goBack = useSafeBack("/explore");
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const [group, setGroup] = useState<Group | null>(null);
  const [status, setStatus] = useState<MembershipStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [posts, setPosts] = useState<Post[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<"leave" | "delete" | null>(null);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const isOwner = !!user && group?.owner_id === user.id;
  const isAdmin = (profile as { is_admin?: boolean } | null)?.is_admin === true;
  const isMember = status === "active";
  const canSeePosts = !!group && (group.privacy === "public" || isMember || isAdmin);

  const loadGroup = useCallback(async () => {
    try {
      const [found, membership] = await Promise.all([
        GroupService.get(groupId),
        user ? GroupService.membership(groupId, user.id) : Promise.resolve(null),
      ]);
      setGroup(found);
      setStatus(membership);
    } catch {
      setGroup(null);
    } finally {
      setLoading(false);
    }
  }, [groupId, user]);

  useEffect(() => {
    void loadGroup();
  }, [loadGroup]);

  const loadPosts = useCallback(async (before: string | null) => {
    setPostsLoading(true);
    try {
      const page = await GroupService.posts(groupId, before, PAGE);
      setPosts((current) => (before ? [...current, ...page.filter((p) => !current.some((c) => c.id === p.id))] : page));
      setHasMore(page.length === PAGE);
    } catch {
      if (!before) setPosts([]);
    } finally {
      setPostsLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    if (canSeePosts) void loadPosts(null);
  }, [canSeePosts, loadPosts]);

  const refreshPending = useCallback(async () => {
    if (!isOwner) return;
    const { count } = await supabase
      .from("group_members")
      .select("user_id", { count: "exact", head: true })
      .eq("group_id", groupId)
      .eq("status", "pending");
    setPendingCount(count ?? 0);
  }, [groupId, isOwner]);

  useEffect(() => {
    void refreshPending();
  }, [refreshPending]);

  const join = async () => {
    if (!user) return router.push("/login");
    if (!group) return;
    setBusy(true);
    try {
      const next = await GroupService.join(group.id, user.id);
      setStatus(next);
      if (next === "active") {
        setGroup({ ...group, member_count: group.member_count + 1 });
        toast({ title: `Welcome to ${group.name}` });
      } else {
        toast({ title: "Request sent", description: "You'll get a notification when you're in." });
      }
    } catch {
      toast({ variant: "destructive", title: "Could not join", description: "Please try again." });
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    if (!user || !group) return;
    setBusy(true);
    try {
      const wasActive = status === "active";
      await GroupService.leave(group.id, user.id);
      setStatus(null);
      if (wasActive) {
        toast({ title: `You left ${group.name}` });
        await loadGroup();
      }
    } catch {
      toast({ variant: "destructive", title: "Could not leave", description: "Please try again." });
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const deleteGroup = async () => {
    if (!group) return;
    setBusy(true);
    try {
      await GroupService.delete(group.id);
      toast({ title: "Group deleted" });
      router.replace("/explore?tab=groups");
    } catch (error) {
      toast({ variant: "destructive", title: "Could not delete", description: error instanceof Error ? error.message : undefined });
      setBusy(false);
      setConfirm(null);
    }
  };

  const share = async () => {
    if (!group) return;
    const url = `${window.location.origin}/groups/${group.id}`;
    try {
      if (navigator.share) await navigator.share({ title: group.name, text: `Join ${group.name} on Yrdly`, url });
      else {
        await navigator.clipboard.writeText(url);
        toast({ title: "Link copied", description: "Send it to your neighbours." });
      }
    } catch {
      /* the person closed the share sheet */
    }
  };

  const report = async () => {
    if (!user || !group) return;
    const { error } = await supabase.from("reports").insert({
      reporter_id: user.id,
      user_id: user.id,
      category: "group_report",
      subject: `Group report: ${group.name}`,
      description: `Reported group ${group.id}.`,
      status: "open",
    });
    toast(error ? { variant: "destructive", title: "Could not send the report" } : { title: "Thanks, our team will take a look" });
  };

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-2xl space-y-4 p-4">
        <Skeleton className="h-36 w-full rounded-3xl" />
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
    );
  }

  if (!group) {
    return (
      <div className="mx-auto max-w-md p-8 text-center">
        <p className="font-yrdly-display text-xl font-bold">This group isn&apos;t here any more</p>
        <p className="mt-1 text-sm text-[var(--yrdly-label)]">It may have been deleted by its owner.</p>
        <Button className="mt-5 rounded-full" onClick={() => router.push("/explore?tab=groups")}>See other groups</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl pb-28">
      <div className="flex items-center justify-between px-2 py-2">
        <Button variant="ghost" size="icon" aria-label="Back" className="rounded-full" onClick={goBack}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Group options" className="rounded-full">
              <MoreHorizontal className="h-5 w-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={share}><ShareIcon className="mr-2 h-4 w-4" /> Share group</DropdownMenuItem>
            {isOwner && <DropdownMenuItem onClick={() => setEditing(true)}><Pencil className="mr-2 h-4 w-4" /> Edit group</DropdownMenuItem>}
            {isMember && <DropdownMenuItem onClick={() => setConfirm("leave")}><LogOut className="mr-2 h-4 w-4" /> Leave group</DropdownMenuItem>}
            {!isOwner && user && <DropdownMenuItem onClick={report}><Flag className="mr-2 h-4 w-4" /> Report group</DropdownMenuItem>}
            {(isOwner || isAdmin) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setConfirm("delete")} className="text-destructive focus:text-destructive">
                  <Trash2 className="mr-2 h-4 w-4" /> Delete group
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <header className="mx-4 rounded-3xl border border-[var(--c-border)] bg-card p-5">
        <div className="flex items-start gap-4">
          <GroupAvatar name={group.name} url={group.avatar_url} size={72} />
          <div className="min-w-0 flex-1">
            <h1 className="font-yrdly-display text-2xl font-bold leading-tight">{group.name}</h1>
            <button
              type="button"
              onClick={() => (canSeePosts || isOwner) && setPeopleOpen(true)}
              className="mt-1 flex items-center gap-1.5 text-sm text-[var(--yrdly-label)] hover:underline"
            >
              {group.privacy === "private" ? <Lock className="h-3.5 w-3.5" aria-hidden /> : <Users className="h-3.5 w-3.5" aria-hidden />}
              {group.privacy === "private" ? "Private" : "Public"} · {group.member_count} {group.member_count === 1 ? "member" : "members"}
            </button>
          </div>
        </div>
        {group.description && <p className="mt-4 whitespace-pre-line text-[15px] leading-relaxed">{group.description}</p>}

        <div className="mt-5 flex flex-wrap gap-2">
          {isMember ? (
            <Button className="h-11 flex-1 rounded-full font-semibold" onClick={() => router.push(`/posts/create?group=${group.id}`)}>
              Write a post
            </Button>
          ) : status === "pending" ? (
            <Button variant="secondary" className="h-11 flex-1 rounded-full font-semibold" disabled={busy} onClick={leave}>
              Requested · Cancel
            </Button>
          ) : (
            <Button className="h-11 flex-1 rounded-full font-semibold" disabled={busy} onClick={join}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : group.privacy === "private" ? "Ask to join" : "Join group"}
            </Button>
          )}
          <Button variant="secondary" className="h-11 rounded-full px-4 font-semibold" onClick={share} aria-label="Invite neighbours">
            <UserPlus className="mr-1.5 h-4 w-4" aria-hidden /> Invite
          </Button>
          {isOwner && pendingCount > 0 && (
            <Button variant="secondary" className="h-11 rounded-full px-4 font-semibold" onClick={() => setPeopleOpen(true)}>
              {pendingCount} {pendingCount === 1 ? "request" : "requests"}
            </Button>
          )}
        </div>
      </header>

      <section aria-label="Group posts" className="mt-4 space-y-3 px-4">
        {!canSeePosts ? (
          <div className="rounded-3xl border border-dashed border-[var(--c-border)] p-8 text-center">
            <Lock className="mx-auto h-7 w-7 text-[var(--yrdly-label)]" aria-hidden />
            <p className="mt-3 font-semibold">Only members can see posts</p>
            <p className="mt-1 text-sm text-[var(--yrdly-label)]">Ask to join and the owner will let you in.</p>
          </div>
        ) : posts.length === 0 && !postsLoading ? (
          <div className="rounded-3xl border border-dashed border-[var(--c-border)] p-8 text-center">
            <p className="font-semibold">No posts yet</p>
            <p className="mt-1 text-sm text-[var(--yrdly-label)]">
              {isMember ? "Say hello and get the conversation going." : "Join to start the conversation."}
            </p>
          </div>
        ) : (
          posts.map((post) => (
            <PostCard key={post.id} post={post} hideGroupLabel onDelete={(id) => setPosts((current) => current.filter((p) => p.id !== id))} />
          ))
        )}
        {postsLoading && <Skeleton className="h-40 w-full rounded-2xl" />}
        {hasMore && !postsLoading && (
          <Button variant="secondary" className="w-full rounded-full" onClick={() => void loadPosts(posts[posts.length - 1]?.timestamp ?? null)}>
            Load more
          </Button>
        )}
      </section>

      <GroupPeopleSheet
        open={peopleOpen}
        onOpenChange={setPeopleOpen}
        group={group}
        isOwner={isOwner}
        onChanged={() => {
          void loadGroup();
          void refreshPending();
        }}
      />
      <GroupFormDialog open={editing} onOpenChange={setEditing} group={group} onSaved={(saved) => setGroup(saved)} />
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "delete" ? `Delete ${group.name}?` : `Leave ${group.name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "delete"
                ? "The group and all its posts will be removed for everyone. This can't be undone."
                : isOwner
                  ? "The longest-standing member will take over the group."
                  : group.privacy === "private"
                    ? "You'll need to ask again to rejoin."
                    : "You can join again at any time."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={confirm === "delete" ? deleteGroup : leave}>
              {confirm === "delete" ? "Delete" : "Leave"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Members, and for the owner, requests to approve. */
function GroupPeopleSheet({
  open,
  onOpenChange,
  group,
  isOwner,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: Group;
  isOwner: boolean;
  onChanged: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [requests, setRequests] = useState<GroupMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [active, pending] = await Promise.all([
        GroupService.members(group.id, "active"),
        isOwner ? GroupService.members(group.id, "pending") : Promise.resolve([]),
      ]);
      setMembers(active);
      setRequests(pending);
    } finally {
      setLoading(false);
    }
  }, [group.id, isOwner]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const act = async (userId: string, action: "approve" | "remove") => {
    setBusy(userId);
    try {
      if (action === "approve") await GroupService.approve(group.id, userId);
      else await GroupService.remove(group.id, userId);
      await load();
      onChanged();
    } catch {
      toast({ variant: "destructive", title: "That didn't work", description: "Please try again." });
    } finally {
      setBusy(null);
    }
  };

  const row = (member: GroupMember, actions: React.ReactNode) => (
    <li key={member.user_id} className="flex items-center gap-3 py-2">
      <button type="button" onClick={() => router.push(`/profile/${member.user_id}`)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Avatar className="h-10 w-10">
          <AvatarImage src={member.profile?.avatar_url ?? undefined} alt="" />
          <AvatarFallback>{member.profile?.name?.[0]?.toUpperCase() ?? "?"}</AvatarFallback>
        </Avatar>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{member.profile?.name ?? "Yrdly neighbour"}</span>
          {member.user_id === group.owner_id && <span className="block text-xs text-[var(--yrdly-action)]">Owner</span>}
        </span>
      </button>
      {actions}
    </li>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[80vh] overflow-y-auto rounded-t-3xl">
        <SheetHeader>
          <SheetTitle>People in {group.name}</SheetTitle>
          <SheetDescription>{group.member_count} {group.member_count === 1 ? "member" : "members"}</SheetDescription>
        </SheetHeader>
        {loading && !members.length ? (
          <div className="space-y-2 py-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full rounded-xl" />)}</div>
        ) : (
          <div className="space-y-4 py-2">
            {requests.length > 0 && (
              <section aria-labelledby="group-requests">
                <h3 id="group-requests" className="text-sm font-bold">Asking to join</h3>
                <ul>
                  {requests.map((member) =>
                    row(
                      member,
                      <div className="flex shrink-0 gap-2">
                        <Button size="sm" className="rounded-full" disabled={busy === member.user_id} onClick={() => void act(member.user_id, "approve")}>Accept</Button>
                        <Button size="sm" variant="secondary" className="rounded-full" disabled={busy === member.user_id} onClick={() => void act(member.user_id, "remove")}>Decline</Button>
                      </div>,
                    ),
                  )}
                </ul>
              </section>
            )}
            <section aria-labelledby="group-members">
              <h3 id="group-members" className="text-sm font-bold">Members</h3>
              <ul>
                {members.map((member) =>
                  row(
                    member,
                    isOwner && member.user_id !== group.owner_id ? (
                      <Button size="sm" variant="ghost" className="shrink-0 rounded-full text-destructive" disabled={busy === member.user_id} onClick={() => void act(member.user_id, "remove")}>
                        Remove
                      </Button>
                    ) : null,
                  ),
                )}
              </ul>
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
