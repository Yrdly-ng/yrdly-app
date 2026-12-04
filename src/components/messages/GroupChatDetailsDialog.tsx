"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/supabase";
import { NotificationTriggers } from "@/lib/notifications/notification-triggers";
import { useToast } from "@/hooks/use-toast";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, UserPlus, VolumeX, Volume2, Crown, Shield, UserRound, Link2 } from "lucide-react";

type Member = {
  user_id: string;
  role: "owner" | "admin" | "member";
  name: string;
  username?: string | null;
  avatar_url?: string | null;
  muted_until?: string | null;
};

type Invite = {
  id: string;
  created_at: string;
  expires_at: string;
  max_uses: number | null;
  use_count: number;
  revoked_at: string | null;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
  currentUserId: string;
  onUpdated?: () => void;
  onLeave?: () => void;
};

export function GroupChatDetailsDialog({
  open, onOpenChange, conversationId, currentUserId, onUpdated, onLeave,
}: Props) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [membersCanInvite, setMembersCanInvite] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [friends, setFriends] = useState<Member[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [role, setRole] = useState<Member["role"] | null>(null);
  const [mutedUntil, setMutedUntil] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!open || !currentUserId) return;
    setLoading(true);
    try {
      const [
        { data: conversation, error: conversationError },
        { data: memberRows, error: memberError },
        { data: following, error: followingError },
        { data: followers, error: followersError },
      ] = await Promise.all([
        supabase.from("conversations").select("title,description,members_can_invite").eq("id", conversationId).single(),
        supabase.from("conversation_members").select("user_id,role,status,muted_until").eq("conversation_id", conversationId).eq("status", "active"),
        supabase.from("followers").select("following_id").eq("follower_id", currentUserId),
        supabase.from("followers").select("follower_id").eq("following_id", currentUserId),
      ]);
      if (conversationError) throw conversationError;
      if (memberError) throw memberError;
      if (followingError) throw followingError;
      if (followersError) throw followersError;
      setTitle(conversation?.title || "");
      setDescription(conversation?.description || "");
      setMembersCanInvite(!!conversation?.members_can_invite);

      const ids = (memberRows || []).map((row: any) => row.user_id);
      const { data: profiles } = ids.length
        ? await supabase.from("public_profiles").select("id,name,username,avatar_url").in("id", ids)
        : { data: [] as any[] };
      const profileMap = new Map((profiles || []).map((item: any) => [item.id, item]));
      const nextMembers: Member[] = (memberRows || []).map((row: any) => ({
        ...row,
        name: profileMap.get(row.user_id)?.name || "YRDLY member",
        username: profileMap.get(row.user_id)?.username,
        avatar_url: profileMap.get(row.user_id)?.avatar_url,
      }));
      setMembers(nextMembers);
      const me = nextMembers.find((item) => item.user_id === currentUserId);
      setRole(me?.role || null);
      setMutedUntil(me?.muted_until || null);

      const followerIds = new Set((followers || []).map((row: any) => row.follower_id));
      const friendIds = (following || []).map((row: any) => row.following_id).filter((id: string) => followerIds.has(id) && !ids.includes(id));
      const { data: friendProfiles } = friendIds.length
        ? await supabase.from("public_profiles").select("id,name,username,avatar_url").in("id", friendIds)
        : { data: [] as any[] };
      setFriends((friendProfiles || []).map((item: any) => ({
        user_id: item.id, role: "member", name: item.name || "YRDLY member",
        username: item.username, avatar_url: item.avatar_url,
      })));

      if (me?.role === "owner" || me?.role === "admin" || conversation?.members_can_invite) {
        const { data: inviteRows } = await supabase.from("group_chat_invites")
          .select("id,created_at,expires_at,max_uses,use_count,revoked_at")
          .eq("conversation_id", conversationId).order("created_at", { ascending: false });
        setInvites((inviteRows || []) as Invite[]);
      } else {
        setInvites([]);
      }
    } catch (error: any) {
      toast({ title: error?.message || "Could not load group details.", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [open, conversationId, currentUserId]);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      const { error } = await supabase.rpc("update_group_conversation", {
        p_conversation_id: conversationId,
        p_title: title.trim(),
        p_description: description.trim(),
        p_members_can_invite: role === "owner" ? membersCanInvite : null,
      });
      if (error) throw error;
      await NotificationTriggers.onGroupEvent(conversationId, 'group_updated');
      toast({ title: "Group details updated" });
      onUpdated?.();
      await load();
    } catch (error: any) {
      toast({ title: error?.message || "Could not update the group.", variant: "destructive" });
    } finally { setSaving(false); }
  };

  const setMute = async (hours: number | null) => {
    try {
      const muted = hours === null ? null : new Date(Date.now() + hours * 3600000).toISOString();
      const { error } = await supabase.rpc("set_group_chat_mute", {
        p_conversation_id: conversationId, p_muted_until: muted,
      });
      if (error) throw error;
      setMutedUntil(muted);
      toast({ title: muted ? "Group notifications muted" : "Group notifications unmuted" });
    } catch (error: any) { toast({ title: error?.message || "Could not update mute settings.", variant: "destructive" }); }
  };

  const addMembers = async () => {
    if (!selected.length) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("add_group_members", {
        p_conversation_id: conversationId, p_member_ids: selected,
      });
      if (error) throw error;
      await NotificationTriggers.onGroupEvent(conversationId, 'members_added');
      setSelected([]);
      toast({ title: "Members added" });
      await load();
      onUpdated?.();
    } catch (error: any) { toast({ title: error?.message || "Could not add members.", variant: "destructive" }); }
    finally { setSaving(false); }
  };

  const createInvite = async () => {
    try {
      const { data, error } = await supabase.rpc("create_group_chat_invite", {
        p_conversation_id: conversationId,
        p_expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        p_max_uses: 50,
      });
      if (error) throw error;
      const url = `https://app.yrdly.ng/group-invite/${data}`;
      await navigator.clipboard.writeText(url);
      toast({ title: "Invite link copied" });
      await load();
    } catch (error: any) { toast({ title: error?.message || "Could not create an invite link.", variant: "destructive" }); }
  };

  const revokeInvite = async (inviteId: string) => {
    try {
      const { error } = await supabase.rpc("revoke_group_chat_invite", {
        p_conversation_id: conversationId, p_invite_id: inviteId,
      });
      if (error) throw error;
      toast({ title: "Invite link revoked" });
      await load();
    } catch (error: any) { toast({ title: error?.message || "Could not revoke invite link.", variant: "destructive" }); }
  };

  const memberAction = async (rpc: string, args: Record<string, unknown>, success: string) => {
    setSaving(true);
    try {
      const { error } = await supabase.rpc(rpc, args);
      if (error) throw error;
      if (["remove_group_member", "change_group_member_role", "transfer_group_ownership"].includes(rpc)) {
        await NotificationTriggers.onGroupEvent(conversationId, rpc === 'remove_group_member' ? 'member_removed' : rpc === 'change_group_member_role' ? 'member_role_changed' : 'ownership_transferred');
      }
      toast({ title: success });
      await load();
      onUpdated?.();
    } catch (error: any) { toast({ title: error?.message || "Group action failed.", variant: "destructive" }); }
    finally { setSaving(false); }
  };

  const canInvite = role === "owner" || role === "admin" || (role === "member" && membersCanInvite);
  const isOwner = role === "owner";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Group details</DialogTitle>
          <DialogDescription>Manage members, notifications, permissions and invite links.</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : (
          <div className="space-y-6">
            <section className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="group-title">Group name</label>
                <Input id="group-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={60} disabled={role !== "owner" && role !== "admin"} />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="group-description">Description</label>
                <Textarea id="group-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} rows={2} disabled={role !== "owner" && role !== "admin"} />
              </div>
              {isOwner && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={membersCanInvite} onChange={(event) => setMembersCanInvite(event.target.checked)} />
                  Allow all members to add their mutual connections
                </label>
              )}
              {(role === "owner" || role === "admin") && (
                <Button onClick={save} disabled={saving}>Save group details</Button>
              )}
            </section>

            <section className="space-y-3 border-t pt-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Members ({members.length})</h3>
                <span className="text-xs text-muted-foreground">Owner · Admin · Member</span>
              </div>
              <div className="space-y-2">
                {members.map((member) => (
                  <div key={member.user_id} className="flex items-center gap-3 rounded-lg border p-2">
                    <Avatar className="h-9 w-9">
                      <AvatarImage src={member.avatar_url || undefined} />
                      <AvatarFallback>{member.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{member.name}</p>
                      <p className="text-xs text-muted-foreground">{member.role}</p>
                    </div>
                    {member.role === "owner" ? <Crown className="h-4 w-4 text-amber-500" /> : member.role === "admin" ? <Shield className="h-4 w-4 text-primary" /> : <UserRound className="h-4 w-4 text-muted-foreground" />}
                    {isOwner && member.role !== "owner" && (
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" disabled={saving} onClick={() => memberAction("change_group_member_role", {
                          p_conversation_id: conversationId, p_member_id: member.user_id,
                          p_role: member.role === "admin" ? "member" : "admin",
                        }, member.role === "admin" ? "Admin role removed" : "Member promoted to admin")}>
                          {member.role === "admin" ? "Demote" : "Make admin"}
                        </Button>
                        <Button size="sm" variant="outline" disabled={saving} onClick={() => {
                          if (confirm(`Transfer ownership to ${member.name}? You will become an admin.`)) {
                            void memberAction("transfer_group_ownership", {
                              p_conversation_id: conversationId, p_new_owner_id: member.user_id,
                            }, "Ownership transferred");
                          }
                        }}>Make owner</Button>
                      </div>
                    )}
                    {(role === "owner" || (role === "admin" && member.role === "member")) && member.role !== "owner" && member.user_id !== currentUserId && (
                      <Button size="sm" variant="ghost" className="text-destructive" disabled={saving} onClick={() => {
                        if (confirm(`Remove ${member.name} from this group?`)) {
                          void memberAction("remove_group_member", {
                            p_conversation_id: conversationId, p_member_id: member.user_id,
                          }, "Member removed");
                        }
                      }}>Remove</Button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {canInvite && friends.length > 0 && (
              <section className="space-y-3 border-t pt-4">
                <div className="flex items-center gap-2"><UserPlus className="h-4 w-4" /><h3 className="font-semibold">Add members</h3></div>
                <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border p-2">
                  {friends.map((friend) => (
                    <label key={friend.user_id} className="flex cursor-pointer items-center gap-3 rounded-md p-2 hover:bg-muted/60">
                      <input type="checkbox" className="h-4 w-4 accent-primary" checked={selected.includes(friend.user_id)} onChange={(event) => setSelected((current) => event.target.checked ? [...new Set([...current, friend.user_id])] : current.filter((id) => id !== friend.user_id))} />
                      <Avatar className="h-8 w-8"><AvatarImage src={friend.avatar_url || undefined} /><AvatarFallback>{friend.name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
                      <span className="truncate text-sm">{friend.name}</span>
                    </label>
                  ))}
                </div>
                <Button onClick={addMembers} disabled={saving || !selected.length}>Add selected members</Button>
              </section>
            )}

            {canInvite && (
              <section className="space-y-3 border-t pt-4">
                <div className="flex items-center justify-between gap-2">
                  <div><h3 className="font-semibold">Invite link</h3><p className="text-xs text-muted-foreground">Expires in 7 days · up to 50 uses</p></div>
                  <Button onClick={createInvite}><Link2 className="mr-2 h-4 w-4" />Create link</Button>
                </div>
                {(role === "owner" || role === "admin") && invites.map((invite) => (
                  <div key={invite.id} className="flex items-center justify-between gap-3 rounded-lg border p-2 text-xs">
                    <span>{invite.revoked_at ? "Revoked" : new Date(invite.expires_at).getTime() < Date.now() ? "Expired" : `${invite.use_count}/${invite.max_uses ?? "∞"} uses`}</span>
                    {!invite.revoked_at && <Button size="sm" variant="outline" onClick={() => revokeInvite(invite.id)}>Revoke</Button>}
                  </div>
                ))}
              </section>
            )}

            <section className="space-y-3 border-t pt-4">
              <div className="flex items-center justify-between">
                <div><h3 className="font-semibold">Notifications</h3><p className="text-xs text-muted-foreground">{mutedUntil && new Date(mutedUntil).getTime() > Date.now() ? `Muted until ${new Date(mutedUntil).toLocaleString()}` : "Notifications are on"}</p></div>
                {mutedUntil && new Date(mutedUntil).getTime() > Date.now()
                  ? <Button variant="outline" onClick={() => setMute(null)}><Volume2 className="mr-2 h-4 w-4" />Unmute</Button>
                  : <Button variant="outline" onClick={() => setMute(8)}><VolumeX className="mr-2 h-4 w-4" />Mute 8 hours</Button>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="ghost" onClick={() => setMute(1)}>1 hour</Button>
                <Button size="sm" variant="ghost" onClick={() => setMute(24 * 7)}>1 week</Button>
                <Button size="sm" variant="ghost" onClick={() => setMute(24 * 365)}>Forever</Button>
              </div>
            </section>

            <section className="space-y-3 border-t pt-4">
              <div>
                <h3 className="font-semibold">Group chat controls</h3>
                <p className="mt-1 text-xs text-muted-foreground">Hide this chat from your inbox, or leave the group to stop receiving its messages.</p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button variant="outline" onClick={async () => {
                  const { error } = await supabase.rpc("hide_group_conversation", { p_conversation_id: conversationId });
                  if (error) toast({ title: error.message, variant: "destructive" });
                  else {
                    toast({ title: "Group chat hidden", description: "Only hidden from your inbox." });
                    onOpenChange(false);
                    onLeave?.();
                  }
                }}>Hide group chat</Button>
                {isOwner ? (
                  <p className="text-xs text-muted-foreground">Transfer ownership before leaving this group.</p>
                ) : (
                  <Button variant="destructive" onClick={async () => {
                    const { error } = await supabase.rpc("leave_group_conversation", { p_conversation_id: conversationId });
                    if (error) toast({ title: error.message, variant: "destructive" });
                    else {
                      await NotificationTriggers.onGroupEvent(conversationId, 'member_left');
                      toast({ title: "You left the group" });
                      onOpenChange(false);
                      onLeave?.();
                    }
                  }}>Leave group</Button>
                )}
              </div>
              <div className="flex justify-end">
                <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              </div>
            </section>
          </div>
        )}

        <DialogFooter />
      </DialogContent>
    </Dialog>
  );
}
