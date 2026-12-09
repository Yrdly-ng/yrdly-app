import { supabase } from "@/lib/supabase/supabase";
import { authenticatedFetch } from "@/lib/auth/authenticated-fetch";
import { StorageService } from "@/lib/media/storage-service";
import type { Post } from "@/types";

/**
 * Groups: small circles of neighbours (an estate, a hobby, a church, a club).
 * Public groups are open to everyone; private groups need the owner's approval
 * and keep their posts to members. Group posts are ordinary posts with group_id.
 */
export type GroupPrivacy = "public" | "private";
export type MembershipStatus = "active" | "pending";

export interface Group {
  id: string;
  name: string;
  description: string;
  avatar_url: string | null;
  privacy: GroupPrivacy;
  owner_id: string | null;
  state: string | null;
  lga: string | null;
  member_count: number;
  last_post_at: string | null;
  created_at: string;
}

export interface GroupMember {
  user_id: string;
  status: MembershipStatus;
  joined_at: string | null;
  created_at: string;
  profile?: { id: string; name: string | null; avatar_url: string | null } | null;
}

export interface GroupInput {
  name: string;
  description: string;
  privacy: GroupPrivacy;
  avatar_url?: string | null;
}

export const GROUP_NAME_MIN = 3;
export const GROUP_NAME_MAX = 60;
export const GROUP_DESCRIPTION_MAX = 500;

export const POST_WITH_AUTHOR = `
  *,
  user:public_profiles!posts_user_id_fkey(id, name, avatar_url, created_at, verified_seller, phone_verified),
  group:groups(id, name)
`;

/** Validates what a person typed before it is sent. Returns a message, or null. */
export function validateGroupInput(input: Partial<GroupInput>): string | null {
  const name = (input.name ?? "").trim();
  if (name.length < GROUP_NAME_MIN) return `Give the group a name of at least ${GROUP_NAME_MIN} characters.`;
  if (name.length > GROUP_NAME_MAX) return `Keep the name under ${GROUP_NAME_MAX} characters.`;
  if ((input.description ?? "").length > GROUP_DESCRIPTION_MAX)
    return `Keep the description under ${GROUP_DESCRIPTION_MAX} characters.`;
  if (input.privacy !== "public" && input.privacy !== "private") return "Choose who can join.";
  return null;
}

let myGroupIdsCache: { userId: string; ids: Promise<string[]> } | null = null;

export const GroupService = {
  /** Groups for the directory: busiest first, optionally filtered by name. */
  async list(search = ""): Promise<Group[]> {
    let query = supabase.from("groups").select("*");
    const term = search.trim();
    if (term) query = query.ilike("name", `%${term.replace(/[%_,()]/g, " ")}%`);
    const { data, error } = await query
      .order("member_count", { ascending: false })
      .order("last_post_at", { ascending: false, nullsFirst: false })
      .limit(60);
    if (error) throw error;
    return (data ?? []) as Group[];
  },

  async get(id: string): Promise<Group | null> {
    const { data, error } = await supabase.from("groups").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return (data as Group | null) ?? null;
  },

  /** Every membership the person holds, pending requests included. */
  async memberships(userId: string): Promise<Record<string, MembershipStatus>> {
    const { data, error } = await supabase
      .from("group_members")
      .select("group_id, status")
      .eq("user_id", userId);
    if (error) throw error;
    return Object.fromEntries((data ?? []).map((row) => [row.group_id, row.status as MembershipStatus]));
  },

  /** IDs of the groups the person belongs to, cached for the feed. */
  myGroupIds(userId: string): Promise<string[]> {
    if (myGroupIdsCache?.userId !== userId) {
      const ids = (async () => {
        const { data, error } = await supabase
          .from("group_members")
          .select("group_id")
          .eq("user_id", userId)
          .eq("status", "active");
        if (error) return [];
        return (data ?? []).map((row) => row.group_id as string);
      })();
      myGroupIdsCache = { userId, ids };
    }
    return myGroupIdsCache.ids;
  },

  forgetMyGroups() {
    myGroupIdsCache = null;
  },

  async membership(groupId: string, userId: string): Promise<MembershipStatus | null> {
    const { data } = await supabase
      .from("group_members")
      .select("status")
      .eq("group_id", groupId)
      .eq("user_id", userId)
      .maybeSingle();
    return (data?.status as MembershipStatus | undefined) ?? null;
  },

  /** Joins a public group, or asks to join a private one. Returns the new status. */
  async join(groupId: string, userId: string): Promise<MembershipStatus> {
    const { error } = await supabase.from("group_members").insert({ group_id: groupId, user_id: userId });
    if (error && error.code !== "23505") throw error;
    GroupService.forgetMyGroups();
    return (await GroupService.membership(groupId, userId)) ?? "pending";
  },

  /** Leaves a group, or withdraws a request. */
  async leave(groupId: string, userId: string): Promise<void> {
    const { error } = await supabase.from("group_members").delete().eq("group_id", groupId).eq("user_id", userId);
    if (error) throw error;
    GroupService.forgetMyGroups();
  },

  async members(groupId: string, status: MembershipStatus = "active"): Promise<GroupMember[]> {
    const { data, error } = await supabase
      .from("group_members")
      .select("user_id, status, joined_at, created_at")
      .eq("group_id", groupId)
      .eq("status", status)
      .order(status === "active" ? "joined_at" : "created_at", { ascending: true })
      .limit(200);
    if (error) throw error;
    const rows = (data ?? []) as GroupMember[];
    if (!rows.length) return rows;
    const { data: profiles } = await supabase
      .from("public_profiles")
      .select("id, name, avatar_url")
      .in("id", rows.map((row) => row.user_id));
    const byId = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
    return rows.map((row) => ({ ...row, profile: byId.get(row.user_id) ?? null }));
  },

  /** Owner: let a pending request in. */
  async approve(groupId: string, userId: string): Promise<void> {
    const { error } = await supabase
      .from("group_members")
      .update({ status: "active" })
      .eq("group_id", groupId)
      .eq("user_id", userId);
    if (error) throw error;
  },

  /** Owner: decline a request or remove a member. */
  async remove(groupId: string, userId: string): Promise<void> {
    const { error } = await supabase.from("group_members").delete().eq("group_id", groupId).eq("user_id", userId);
    if (error) throw error;
  },

  async posts(groupId: string, before?: string | null, limit = 15): Promise<Post[]> {
    let query = supabase
      .from("posts")
      .select(POST_WITH_AUTHOR)
      .eq("group_id", groupId)
      .eq("moderation_status", "approved");
    if (before) query = query.lt("timestamp", before);
    const { data, error } = await query.order("timestamp", { ascending: false }).limit(limit);
    if (error) throw error;
    return (data ?? []) as Post[];
  },

  async uploadPhoto(userId: string, file: File): Promise<string> {
    if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
    if (file.size > 10 * 1024 * 1024) throw new Error("The photo must be 10 MB or smaller.");
    const extension = file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || "jpg";
    // The storage bucket keeps its original name; uploads stay in the person's folder.
    const path = `${userId}/groups/${crypto.randomUUID()}.${extension}`;
    const { error } = await StorageService.uploadFile("community-images", path, file, {
      contentType: file.type,
      cacheControl: "31536000",
    });
    if (error) throw error;
    return StorageService.getPublicUrl("community-images", path);
  },

  async create(input: GroupInput): Promise<Group> {
    const result = await authenticatedFetch<{ group: Group }>("/api/groups", input, "POST");
    GroupService.forgetMyGroups();
    return result.group;
  },

  async update(id: string, input: Partial<GroupInput>): Promise<Group> {
    const result = await authenticatedFetch<{ group: Group }>("/api/groups", { id, ...input }, "PATCH");
    return result.group;
  },

  async delete(id: string): Promise<void> {
    await authenticatedFetch("/api/groups", { id }, "DELETE");
    GroupService.forgetMyGroups();
  },
};
