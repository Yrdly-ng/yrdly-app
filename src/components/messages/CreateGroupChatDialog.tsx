"use client";

import { useState } from "react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { NotificationTriggers } from "@/lib/notifications/notification-triggers";
import { supabase } from "@/lib/supabase/supabase";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Loader2, UsersRound } from "lucide-react";

type GroupFriend = {
  id: string;
  name: string;
  username?: string | null;
  avatar_url?: string | null;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  friends: GroupFriend[];
  onCreated: (conversationId: string) => void;
};

export function CreateGroupChatDialog({ open, onOpenChange, friends, onCreated }: Props) {
  const { user } = useAuth();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const toggleMember = (id: string, checked: boolean) => {
    setSelected((current) => checked ? [...new Set([...current, id])] : current.filter((item) => item !== id));
  };

  const handleCreate = async () => {
    if (title.trim().length < 2 || selected.length < 1 || loading) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc("create_group_conversation", {
        p_title: title.trim(),
        p_description: description.trim() || null,
        p_member_ids: selected,
      });
      if (error) throw error;
      const conversationId = typeof data === "string" ? data : data?.id;
      if (!conversationId) throw new Error("The group could not be created.");
      if (user?.id) {
        await NotificationTriggers.onGroupMembersAdded(conversationId, selected, user.id);
        await NotificationTriggers.onGroupEvent(conversationId, user.id);
      }
      setTitle("");
      setDescription("");
      setSelected([]);
      onOpenChange(false);
      onCreated(conversationId);
    } catch (error: any) {
      toast.error(error?.message || "Could not create the group chat.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (!next && !loading) {
        setTitle("");
        setDescription("");
        setSelected([]);
      }
      onOpenChange(next);
    }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UsersRound className="h-5 w-5" /> Create a group chat</DialogTitle>
          <DialogDescription>
            Start a group conversation with your mutual connections. You can manage members and invite links after creating it.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="group-chat-title">Group name</label>
            <Input id="group-chat-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={60} placeholder="e.g. Weekend football" />
            <p className="text-xs text-muted-foreground">{title.trim().length}/60 characters · at least 2 required</p>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="group-chat-description">Description (optional)</label>
            <Textarea id="group-chat-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} rows={2} placeholder="What is this group about?" />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">Add friends</p>
              <span className="text-xs text-muted-foreground">{selected.length} selected</span>
            </div>
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border p-2">
              {friends.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">You need mutual connections to start a group chat.</p>
              ) : friends.map((friend) => (
                <label key={friend.id} className="flex cursor-pointer items-center gap-3 rounded-md p-2 hover:bg-muted/60">
                  <Checkbox checked={selected.includes(friend.id)} onCheckedChange={(checked) => toggleMember(friend.id, checked === true)} />
                  <Avatar className="h-9 w-9">
                    <AvatarImage src={friend.avatar_url || undefined} />
                    <AvatarFallback>{friend.name?.slice(0, 1)?.toUpperCase() || "?"}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{friend.name}</span>
                    {friend.username && <span className="block truncate text-xs text-muted-foreground">@{friend.username}</span>}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>Cancel</Button>
          <Button onClick={handleCreate} disabled={loading || title.trim().length < 2 || selected.length < 1}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UsersRound className="mr-2 h-4 w-4" />}
            Create group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
