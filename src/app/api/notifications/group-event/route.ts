import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/supabase-server";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { NotificationService } from "@/lib/notifications/server-notification-service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EVENT_AGE_MS = 10 * 60 * 1000;

export async function POST(request: NextRequest) {
  const { data: { user }, error: authError } = await getAuthenticatedUser(request);
  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: authError?.status === 503 ? 503 : 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body.conversationId !== "string" || !UUID.test(body.conversationId)) {
    return NextResponse.json({ error: "Invalid group event" }, { status: 400 });
  }

  const { data: rate, error: rateError } = await supabaseAdmin.rpc("consume_rate_limit", {
    p_user_id: user.id,
    p_endpoint: "/api/notifications/group-event",
    p_max_requests: 60,
    p_window_seconds: 60,
  });
  if (rateError || !rate) {
    return NextResponse.json({ error: "Notification unavailable" }, { status: rateError ? 503 : 429 });
  }

  const { data: audit, error: auditError } = await supabaseAdmin
    .from("group_chat_audit_log")
    .select("id,conversation_id,actor_id,target_user_id,action,metadata,created_at")
    .eq("conversation_id", body.conversationId)
    .eq("actor_id", user.id)
    .gte("created_at", new Date(Date.now() - MAX_EVENT_AGE_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (auditError) {
    return NextResponse.json({ error: "Could not verify group event" }, { status: 503 });
  }
  if (!audit || audit.actor_id !== user.id) {
    return NextResponse.json({ error: "Group event is not authorized" }, { status: 403 });
  }

  const eventAge = Date.now() - new Date(audit.created_at).getTime();
  if (!Number.isFinite(eventAge) || eventAge < -30_000 || eventAge > MAX_EVENT_AGE_MS) {
    return NextResponse.json({ error: "Group event has expired" }, { status: 410 });
  }

  const { data: conversation, error: conversationError } = await supabaseAdmin
    .from("conversations")
    .select("id,type,title")
    .eq("id", audit.conversation_id)
    .maybeSingle();
  if (conversationError || conversation?.type !== "group") {
    return NextResponse.json({ error: "Group not found" }, { status: 404 });
  }

  const { data: activeMembers, error: membersError } = await supabaseAdmin
    .from("conversation_members")
    .select("user_id,added_by,muted_until")
    .eq("conversation_id", audit.conversation_id)
    .eq("status", "active");
  if (membersError) {
    return NextResponse.json({ error: "Could not load group members" }, { status: 503 });
  }

  const activeIds = (activeMembers || []).map((member) => member.user_id);
  const metadata = audit.metadata && typeof audit.metadata === "object" ? audit.metadata : {};
  const addedIds = Array.isArray(metadata.member_ids)
    ? metadata.member_ids.filter((id: unknown): id is string => typeof id === "string" && UUID.test(id))
    : audit.action === "group_created"
      ? (activeMembers || []).filter((member) => member.added_by === user.id).map((member) => member.user_id)
      : [];

  let recipientIds: string[] = [];
  switch (audit.action) {
    case "group_created":
    case "members_added":
      recipientIds = activeIds.filter((id) => id !== user.id);
      break;
    case "member_removed":
      recipientIds = [...activeIds.filter((id) => id !== user.id), ...(audit.target_user_id ? [audit.target_user_id] : [])];
      break;
    case "member_role_changed":
    case "ownership_transferred":
    case "member_left":
    case "member_joined_by_invite":
    case "group_updated":
      recipientIds = activeIds.filter((id) => id !== user.id);
      break;
    default:
      return NextResponse.json({ sentCount: 0, ignored: true });
  }

  const forcedRecipients = new Set([
    ...(audit.action === "member_removed" && audit.target_user_id ? [audit.target_user_id] : []),
    ...addedIds,
  ]);
  const mutedIds = new Set(
    (activeMembers || [])
      .filter((member) => member.muted_until && new Date(member.muted_until).getTime() > Date.now())
      .map((member) => member.user_id)
  );
  recipientIds = Array.from(new Set(recipientIds)).filter((id) =>
    id !== user.id && UUID.test(id) && (forcedRecipients.has(id) || !mutedIds.has(id))
  );
  if (recipientIds.length === 0) {
    return NextResponse.json({ sentCount: 0, alreadyNotifiedCount: 0 });
  }

  const { data: membershipPreferences, error: preferencesError } = await supabaseAdmin
    .from("conversation_members")
    .select("user_id,muted_until")
    .eq("conversation_id", conversation.id)
    .in("user_id", recipientIds);
  if (preferencesError) {
    return NextResponse.json({ error: "Could not verify group notification preferences" }, { status: 503 });
  }
  const mutedIds = new Set((membershipPreferences || [])
    .filter((member) => member.muted_until && new Date(member.muted_until).getTime() > Date.now())
    .map((member) => member.user_id));
  recipientIds = recipientIds.filter((id) => !mutedIds.has(id));
  if (recipientIds.length === 0) {
    return NextResponse.json({ sentCount: 0, alreadyNotifiedCount: 0, mutedCount: mutedIds.size });
  }

  const { data: recipients, error: recipientError } = await supabaseAdmin
    .from("users")
    .select("id,name,status,is_banned,is_suspended")
    .in("id", recipientIds);
  if (recipientError) {
    return NextResponse.json({ error: "Could not resolve group notification recipients" }, { status: 503 });
  }
  const eligibleRecipients = (recipients || []).filter((recipient) =>
    recipient.status === "active" && !recipient.is_banned && !recipient.is_suspended
  );
  if (eligibleRecipients.length === 0) {
    return NextResponse.json({ sentCount: 0, alreadyNotifiedCount: 0 });
  }

  const { data: existing, error: existingError } = await supabaseAdmin
    .from("notifications")
    .select("user_id")
    .in("type", ["group_update", "group_invite"])
    .eq("related_id", conversation.id)
    .contains("data", { auditId: audit.id })
    .in("user_id", eligibleRecipients.map((recipient) => recipient.id));
  if (existingError) {
    return NextResponse.json({ error: "Could not verify notification delivery" }, { status: 503 });
  }
  const delivered = new Set((existing || []).map((row) => row.user_id));
  const pending = eligibleRecipients.filter((recipient) => !delivered.has(recipient.id));

  const { data: actor } = await supabaseAdmin
    .from("users")
    .select("name")
    .eq("id", audit.actor_id)
    .maybeSingle();
  const actorName = typeof actor?.name === "string" && actor.name.trim() ? actor.name.trim().slice(0, 80) : "A group member";
  const target = audit.target_user_id
    ? eligibleRecipients.find((recipient) => recipient.id === audit.target_user_id)
      || (await supabaseAdmin.from("users").select("id,name").eq("id", audit.target_user_id).maybeSingle()).data
    : null;
  const targetName = typeof target?.name === "string" && target.name.trim() ? target.name.trim().slice(0, 80) : "A member";
  const groupName = typeof conversation.title === "string" && conversation.title.trim() ? conversation.title.trim().slice(0, 80) : "the group";
  const role = typeof metadata.role === "string" ? metadata.role : "member";

  const results = await Promise.allSettled(pending.map((recipient) => {
    const isNewMember = ["group_created", "members_added"].includes(audit.action) && addedIds.includes(recipient.id);
    const isRemovedTarget = audit.action === "member_removed" && recipient.id === audit.target_user_id;
    const notificationType = isNewMember ? "group_invite" : "group_update";
    let message = "";
    if (isNewMember) message = "You were added to " + groupName + ".";
    if (audit.action === "members_added" && !isNewMember) message = "New members were added to " + groupName + ".";
    if (audit.action === "member_removed") {
      message = recipient.id === audit.target_user_id
        ? "You were removed from " + groupName + " by " + actorName + "."
        : targetName + " was removed from " + groupName + ".";
    }
    if (audit.action === "member_role_changed") {
      message = recipient.id === audit.target_user_id
        ? "Your role in " + groupName + " is now " + role + "."
        : targetName + "'s role in " + groupName + " changed to " + role + ".";
    }
    if (audit.action === "ownership_transferred") {
      message = recipient.id === audit.target_user_id
        ? "You are now the owner of " + groupName + "."
        : actorName + " transferred ownership of " + groupName + " to " + targetName + ".";
    }
    if (audit.action === "member_left") message = actorName + " left " + groupName + ".";
    if (audit.action === "member_joined_by_invite") message = actorName + " joined " + groupName + ".";
    if (audit.action === "group_updated") message = actorName + " updated " + groupName + ".";

    return NotificationService.createNotification({
      userId: recipient.id,
      type: notificationType,
      senderId: audit.actor_id,
      relatedId: isRemovedTarget ? undefined : conversation.id,
      relatedType: "conversation",
      title: isNewMember ? "Added to " + groupName : "Group update",
      message,
      data: {
        ...(isRemovedTarget ? {} : { conversationId: conversation.id }),
        auditId: audit.id,
        action: audit.action,
        targetUserId: audit.target_user_id,
        role,
        groupName,
      },
    });
  }));

  const sentCount = results.filter((result) => result.status === "fulfilled").length;
  const duplicateCount = results.filter((result) =>
    result.status === "rejected" && (result.reason as { code?: string })?.code === "23505"
  ).length;
  if (sentCount === 0 && pending.length > duplicateCount) {
    return NextResponse.json({ error: "Group notifications could not be delivered" }, { status: 503 });
  }

  return NextResponse.json({
    sentCount,
    alreadyNotifiedCount: eligibleRecipients.length - pending.length + duplicateCount,
  });
}
