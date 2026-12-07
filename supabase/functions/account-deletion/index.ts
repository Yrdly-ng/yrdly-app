import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function namedKey(name: string): string {
  try {
    const value = JSON.parse(Deno.env.get(name) || "{}");
    return Object.values(value).find((item): item is string => typeof item === "string") || "";
  } catch {
    return "";
  }
}

function failIf(error: { message?: string } | null, operation: string) {
  if (error) {
    throw new Error(operation + ": " + (error.message || "database operation failed"), { cause: error });
  }
}

async function hasRows(admin: any, table: string, build: (query: any) => any) {
  let query = admin.from(table).select("*", { count: "exact", head: true });
  query = build(query);
  const { count, error } = await query;
  failIf(error, "Could not verify retention requirements in " + table);
  return (count || 0) > 0;
}

async function removeOwnedStorage(admin: any, userId: string) {
  const { data, error } = await admin.rpc("account_deletion_storage_objects", { p_user_id: userId });
  failIf(error, "Could not enumerate account-owned storage objects");

  const grouped = new Map<string, string[]>();
  for (const object of data || []) {
    if (!object.bucket_id || !object.name) continue;
    const paths = grouped.get(object.bucket_id) || [];
    paths.push(object.name);
    grouped.set(object.bucket_id, paths);
  }

  for (const [bucket, paths] of grouped) {
    for (let offset = 0; offset < paths.length; offset += 1000) {
      const { error: removeError } = await admin.storage.from(bucket).remove(paths.slice(offset, offset + 1000));
      failIf(removeError, "Could not remove account-owned media from " + bucket);
    }
  }
  return [...grouped.values()].reduce((total, paths) => total + paths.length, 0);
}

async function erasePersonalData(admin: any, userId: string, paylukCustomerId: string | null) {
  const id = userId;
  const now = new Date().toISOString();

  if (paylukCustomerId) {
    const { error } = await admin.from("payluk_customer_operation_locks").delete().eq("customer_id", paylukCustomerId);
    failIf(error, "Could not clear Payluk customer operation locks");
  }

  const { error: socialRefsError } = await admin.rpc("account_deletion_remove_social_references", { p_user_id: id });
  failIf(socialRefsError, "Could not remove account references from social content");

  // Remove private communications and transient account/device data.
  const deletes: Array<[string, string, string]> = [
    ["messages", "sender_id", id],
    ["chat_messages", "sender_id", id],
    ["business_messages", "sender_id", id],
    ["quote_messages", "sender_id", id],
    ["safety_alerts", "user_id", id],
    ["business_favorites", "user_id", id],
    ["post_bookmarks", "user_id", id],
    ["event_bookmarks", "user_id", id],
    ["comment_likes", "user_id", id],
    ["community_post_likes", "user_id", id],
    ["community_comment_likes", "user_id", id],
    ["community_submission_dismissals", "user_id", id],
    ["daily_prompt_reminders", "user_id", id],
    ["push_notification_deliveries", "user_id", id],
    ["push_subscriptions", "user_id", id],
    ["user_push_tokens", "user_id", id],
    ["notifications", "user_id", id],
    ["notifications", "sender_id", id],
    ["typing_status", "user_id", id],
    ["phone_verification_challenges", "user_id", id],
    ["rate_limits", "user_id", id],
    ["business_staff", "user_id", id],
    ["availability_exceptions", "staff_id", id],
    ["blog_editors", "user_id", id],
    ["business_carts", "buyer_id", id],
    ["campaign_participations", "owner_id", id],
    ["daily_challenge_events", "user_id", id],
    ["daily_challenge_participations", "user_id", id],
    ["daily_challenge_streaks", "user_id", id],
    ["item_chats", "buyer_id", id],
    ["item_chats", "seller_id", id],
    ["my_tickets", "user_id", id],
    ["notification_stats", "user_id", id],
    ["provider_availability", "staff_id", id],
    ["service_staff_assignments", "staff_id", id],
    ["verification_documents", "user_id", id],
    ["ticket_checkout_reservations", "buyer_id", id],
    ["community_memberships", "user_id", id],
    ["community_join_requests", "user_id", id],
    ["conversation_members", "user_id", id],
    ["event_team_members", "user_id", id],
    ["community_invites", "invited_user_id", id],
  ];
  for (const [table, column, value] of deletes) {
    const { error } = await admin.from(table).delete().eq(column, value);
    failIf(error, "Could not erase account data from " + table);
  }

  const { error: conversationError } = await admin.rpc("account_deletion_redact_conversations", { p_user_id: id });
  failIf(conversationError, "Could not redact shared conversation metadata");

  const orDeletes: Array<[string, string]> = [
    ["followers", "follower_id.eq." + id + ",following_id.eq." + id],
    ["friend_requests", "from_user_id.eq." + id + ",to_user_id.eq." + id],
    ["user_blocks", "blocker_id.eq." + id + ",blocked_id.eq." + id],
  ];
  for (const [table, filter] of orDeletes) {
    const { error } = await admin.from(table).delete().or(filter);
    failIf(error, "Could not erase account relationships from " + table);
  }

  // Keep moderation/financial references intact, but remove the user's authored text and media.
  const { error: postsError } = await admin.from("posts").update({
    user_id: null,
    author_name: "Deleted User",
    author_image: null,
    text: "[Content removed at account owner's request]",
    description: null,
    image_url: null,
    image_urls: null,
    author_location: null,
    location: null,
    state: null,
    lga: null,
    ward: null,
    video_thumbnail_url: null,
    video_urls: null,
    lat: null,
    lng: null,
    location_geom: null,
    updated_at: now,
  }).eq("user_id", id);
  failIf(postsError, "Could not redact account-authored marketplace/community posts");

  const { error: commentsError } = await admin.from("comments").update({
    user_id: null,
    author_name: "Deleted User",
    author_image: null,
    text: "[Comment removed at account owner's request]",
    reactions: {},
    updated_at: now,
  }).eq("user_id", id);
  failIf(commentsError, "Could not redact account-authored comments");

  const { error: communityPostsError } = await admin.from("community_posts").update({
    author_name: "Deleted User",
    author_image: null,
    content: "[Post removed at account owner's request]",
    image_urls: null,
    video_urls: null,
    mentioned_user_ids: [],
    updated_at: now,
  }).eq("author_id", id);
  failIf(communityPostsError, "Could not redact community posts");

  const { error: communityCommentsError } = await admin.from("community_comments").update({
    author_name: "Deleted User",
    author_image: null,
    content: "[Comment removed at account owner's request]",
    mentioned_user_ids: [],
    updated_at: now,
  }).eq("author_id", id);
  failIf(communityCommentsError, "Could not redact community comments");

  const { error: moderationError } = await admin.from("moderation_queue").update({
    text_content: null,
    image_urls: null,
  }).eq("user_id", id);
  failIf(moderationError, "Could not redact moderation queue content");

  const { error: communityReviewError } = await admin.from("community_content_reviews").update({
    content: "[Content removed at account owner's request]",
    image_urls: [],
    video_urls: [],
    mentioned_user_ids: [],
  }).eq("author_id", id);
  failIf(communityReviewError, "Could not redact retained community review content");

  const { error: reportsError } = await admin.from("reports").update({
    reporter_id: null,
    user_id: null,
  }).or("reporter_id.eq." + id + ",user_id.eq." + id);
  failIf(reportsError, "Could not anonymise retained report attribution");

  const { error: blogError } = await admin.from("blog_posts").update({
    created_by: null,
    author_name: "YRDLY Editorial Team",
    author_role: "Editorial",
    updated_at: now,
  }).eq("created_by", id);
  failIf(blogError, "Could not anonymise authored editorial metadata");

  const { error: cancellationDeliveryError } = await admin.from("event_cancellation_deliveries").update({
    attendee_name: "Deleted User",
    email: null,
    recipient_key: "deleted:" + id,
    last_error: null,
    lease_token: null,
    locked_until: null,
  }).eq("buyer_id", id);
  failIf(cancellationDeliveryError, "Could not anonymise event cancellation delivery records");

  const { error: businessReviewsError } = await admin.from("business_reviews").update({
    user_id: null,
    comment: null,
  }).eq("user_id", id);
  failIf(businessReviewsError, "Could not anonymise business reviews");

  const { error: userReviewsError } = await admin.from("user_reviews").update({
    comment: null,
  }).or("buyer_id.eq." + id + ",seller_id.eq." + id);
  failIf(userReviewsError, "Could not redact user review text");

  const { error: bookingError } = await admin.from("bookings").update({
    notes: null,
  }).or("customer_id.eq." + id + ",staff_id.eq." + id);
  failIf(bookingError, "Could not redact retained booking notes");

  const { error: escrowError } = await admin.from("escrow_transactions").update({
    delivery_details: {},
    dispute_reason: null,
    metadata: {},
  }).or("buyer_id.eq." + id + ",seller_id.eq." + id);
  failIf(escrowError, "Could not redact retained escrow delivery details");

  const { error: orderError } = await admin.from("business_orders").update({
    delivery_details: {},
    metadata: {},
  }).or("buyer_id.eq." + id + ",seller_id.eq." + id);
  failIf(orderError, "Could not redact retained business order delivery details");

  const { error: ticketError } = await admin.from("tickets").update({
    attendee_name: "Deleted User",
    attendee_email: "deleted+" + id + "@invalid.yrdly.ng",
    attendee_phone: null,
    qr_data: null,
  }).eq("buyer_id", id);
  failIf(ticketError, "Could not anonymise retained ticket records");

  const { error: payoutError } = await admin.from("payout_requests").update({
    account_id: null,
    receipt_snapshot: null,
  }).eq("seller_id", id);
  failIf(payoutError, "Could not redact retained payout details");

  const { error: sellerAccountError } = await admin.from("seller_accounts").delete().eq("user_id", id);
  failIf(sellerAccountError, "Could not remove saved seller bank and payout credentials");

  const { error: alertsError } = await admin.from("alerts").update({
    created_by: null,
    contact_info: null,
  }).eq("created_by", id);
  failIf(alertsError, "Could not anonymise retained safety alert attribution");

  const { error: profileError } = await admin.from("public_profile_data").update({
    name: "Deleted User",
    username: null,
    avatar_url: null,
    bio: null,
    interests: [],
    home_state: null,
    home_lga: null,
    verified_seller: false,
    phone_verified: false,
    rating: 0,
    review_count: 0,
    discoverable: false,
    is_online: false,
    last_seen: null,
    location: null,
    friend_count: 0,
    updated_at: now,
  }).eq("id", id);
  failIf(profileError, "Could not anonymise public profile");

  const { error: userError } = await admin.from("users").update({
    name: "Deleted User",
    email: null,
    username: null,
    avatar_url: null,
    bio: null,
    location: null,
    friends: [],
    blocked_users: [],
    notification_settings: {},
    is_online: false,
    last_seen: null,
    interests: [],
    share_location: false,
    current_location: null,
    location_updated_at: null,
    is_admin: false,
    email_reminders_enabled: false,
    digest_reminder_sent_at: null,
    role: "user",
    discoverable: false,
    legal_name: null,
    review_count: 0,
    rating: 0,
    verified_seller: false,
    phone: null,
    phone_verified: false,
    phone_verified_at: null,
    home_state: null,
    home_lga: null,
    home_ward: null,
    home_lat: null,
    home_lng: null,
    payluk_customer_id: null,
    home_location_geom: null,
    no_show_count: 0,
    late_cancellation_count: 0,
    is_flagged: false,
    is_suspended: true,
    is_banned: false,
    status: "deleted",
    suspension_reason: "Account deleted",
    suspended_at: now,
    nearby_enabled: false,
    updated_at: now,
  }).eq("id", id);
  failIf(userError, "Could not anonymise account profile");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || namedKey("SUPABASE_PUBLISHABLE_KEYS");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || namedKey("SUPABASE_SECRET_KEYS");
  if (!url || !anonKey || !serviceKey) return json({ error: "Deletion service is not configured" }, 503);

  const token = req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return json({ error: "Unauthorized" }, 401);

  const auth = createClient(url, anonKey, {
    global: { headers: { Authorization: "Bearer " + token } },
    auth: { persistSession: false },
  });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Unauthorized" }, 401);

  const active = await auth.rpc("is_current_session_active");
  if (active.error || active.data !== true) return json({ error: "Session revoked" }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const actorId = authData.user.id;

  let body: { action?: string; user_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }

  if (body.action === "request") {
    const { data: profile, error: profileError } = await admin.from("users")
      .select("id,is_admin,status,is_suspended")
      .eq("id", actorId)
      .maybeSingle();
    if (profileError || !profile) return json({ error: "Account unavailable" }, 404);
    if (profile.is_admin) return json({ error: "Transfer administrator access before requesting account deletion" }, 409);
    if (profile.status === "deleted") return json({ error: "This account has already been deleted" }, 410);

    const { data: existing, error: existingError } = await admin.from("account_deletion_audit")
      .select("id,status")
      .eq("user_id", actorId)
      .in("status", ["pending", "blocked", "processing"])
      .maybeSingle();
    failIf(existingError, "Could not check existing deletion request");

    let caseId = existing?.id;
    if (existing?.status === "processing") return json({ error: "Your deletion request is already being processed" }, 409);
    if (existing) {
      const { error } = await admin.from("account_deletion_audit").update({
        status: "pending",
        retention_reason: null,
        result: {},
        requested_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", existing.id);
      failIf(error, "Could not refresh deletion request");
    } else {
      const { data: createdCase, error } = await admin.from("account_deletion_audit")
        .insert({ user_id: actorId, status: "pending" })
        .select("id")
        .single();
      failIf(error, "Could not create deletion request");
      caseId = createdCase.id;
    }

    const { error: updateError } = await admin.from("users").update({
      delete_requested: true,
      delete_requested_at: new Date().toISOString(),
      is_suspended: true,
      suspension_reason: "Account deletion requested",
      suspended_at: new Date().toISOString(),
    }).eq("id", actorId);
    if (updateError) {
      if (caseId) await admin.from("account_deletion_audit").update({ status: "failed", retention_reason: "Could not mark the account as pending" }).eq("id", caseId);
      return json({ error: "Could not save the deletion request" }, 500);
    }
    return json({ success: true, status: "pending" });
  }

  if (!["list", "finalize"].includes(body.action || "")) {
    return json({ error: "Invalid action" }, 400);
  }

  const { data: actor, error: actorError } = await admin.from("users")
    .select("is_admin")
    .eq("id", actorId)
    .maybeSingle();
  if (actorError || !actor?.is_admin) return json({ error: "Administrator access required" }, 403);

  if (body.action === "list") {
    const { data: pendingUsers, error: pendingError } = await admin.from("users")
      .select("id,name,email,phone,avatar_url,created_at,delete_requested_at")
      .eq("delete_requested", true)
      .order("delete_requested_at", { ascending: false, nullsFirst: false });
    failIf(pendingError, "Could not load pending deletion requests");
    const { data: cases, error: auditError } = await admin.from("account_deletion_audit")
      .select("user_id,status,retention_reason,requested_at")
      .in("status", ["pending", "blocked", "processing", "failed"])
      .order("requested_at", { ascending: true });
    failIf(auditError, "Could not load deletion case statuses");
    const byUser: Record<string, any> = {};
    for (const item of cases || []) byUser[item.user_id] = item;
    return json({
      requests: (pendingUsers || []).map((item: any) => ({
        ...item,
        deletion_status: byUser[item.id]?.status || "pending",
        retention_reason: byUser[item.id]?.retention_reason || null,
      })),
    });
  }

  if (typeof body.user_id !== "string") return json({ error: "Invalid target account" }, 400);
  const targetId = body.user_id;
  if (targetId === actorId) return json({ error: "An administrator cannot finalize their own account deletion" }, 409);

  const { data: target, error: targetError } = await admin.from("users")
    .select("id,is_admin,delete_requested,status,delete_requested_at,payluk_customer_id")
    .eq("id", targetId)
    .maybeSingle();
  if (targetError || !target) return json({ error: "Deletion request not found" }, 404);
  if (!target.delete_requested) return json({ error: "No pending deletion request exists for this account" }, 409);
  if (target.is_admin) return json({ error: "Transfer administrator access before deleting this account" }, 409);

  // Legacy requests created before this function existed may not yet have been
  // suspended. Apply the same immediate access lock before any erasure checks.
  const { error: suspendError } = await admin.from("users").update({
    is_suspended: true,
    suspension_reason: "Account deletion requested",
    suspended_at: new Date().toISOString(),
  }).eq("id", targetId);
  failIf(suspendError, "Could not suspend the account pending deletion");

  const { data: deletionCase, error: caseError } = await admin.from("account_deletion_audit")
    .select("id,status,updated_at")
    .eq("user_id", targetId)
    .in("status", ["pending", "blocked", "failed", "processing"])
    .order("requested_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (caseError) return json({ error: "Could not load deletion audit case" }, 503);

  let caseId = deletionCase?.id;
  if (!deletionCase) {
    const { data: createdCase, error: createError } = await admin.from("account_deletion_audit")
      .insert({ user_id: targetId, status: "pending", requested_at: target.delete_requested_at || new Date().toISOString() })
      .select("id,status,updated_at")
      .single();
    failIf(createError, "Could not create legacy deletion audit case");
    caseId = createdCase.id;
  } else if (deletionCase.status === "processing" && Date.now() - new Date(deletionCase.updated_at).getTime() < 15 * 60 * 1000) {
    return json({ error: "This deletion is already being processed. Retry after 15 minutes if it remains stuck." }, 409);
  }

  if (!caseId) return json({ error: "Deletion audit case could not be created" }, 503);

  const blockers: string[] = [];
  const checks: Array<[string, string, (query: any) => any]> = [
    ["business ownership", "businesses", (q) => q.eq("owner_id", targetId)],
    ["event ownership", "events", (q) => q.eq("organizer_id", targetId)],
    ["community ownership", "communities", (q) => q.eq("owner_id", targetId)],
    ["active safety alert ownership", "alerts", (q) => q.eq("created_by", targetId).eq("is_resolved", false)],
    ["event cancellation delivery", "event_cancellation_deliveries", (q) => q.eq("buyer_id", targetId)],
    ["campaign sale evidence", "campaign_sale_evidence", (q) => q.or("seller_id.eq." + targetId + ",buyer_id.eq." + targetId)],
    ["active ticket checkout reservation", "ticket_checkout_reservations", (q) => q.eq("buyer_id", targetId).gt("expires_at", new Date().toISOString())],
    ["pending community ownership transfer", "community_ownership_transfers", (q) => q.or("offered_by.eq." + targetId + ",recipient_id.eq." + targetId)],
    ["active escrow transactions", "escrow_transactions", (q) => q.in("status", ["pending", "paid", "shipped", "delivered", "disputed", "creating_escrow", "reconciling"]).or("buyer_id.eq." + targetId + ",seller_id.eq." + targetId)],
    ["active bookings", "bookings", (q) => q.in("status", ["requested", "confirmed"]).or("customer_id.eq." + targetId + ",staff_id.eq." + targetId)],
    ["unsettled business orders", "business_orders", (q) => q.not("status", "in", '("completed","cancelled","refunded")').or("buyer_id.eq." + targetId + ",seller_id.eq." + targetId)],
    ["dispute evidence retention", "disputes", (q) => q.eq("opened_by", targetId)],
    ["pending payouts", "payout_requests", (q) => q.eq("status", "pending").eq("seller_id", targetId)],
    ["paid event tickets", "tickets", (q) => q.eq("status", "PAID").eq("buyer_id", targetId)],
    ["daily challenge reward records", "daily_challenge_winners", (q) => q.eq("user_id", targetId)],
    ["reward claims", "daily_challenge_reward_claims", (q) => q.eq("user_id", targetId)],
    ["open service quote requests", "quote_requests", (q) => q.eq("customer_id", targetId)],
    ["unsettled platform transactions", "transactions", (q) => q.not("status", "in", '("completed","cancelled","failed","refunded")').eq("user_id", targetId)],
  ];

  for (const [label, table, build] of checks) {
    try {
      if (await hasRows(admin, table, build)) blockers.push(label);
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Retention checks failed" }, 503);
    }
  }

  if (blockers.length) {
    const reason = "Manual review required before erasure: " + blockers.join(", ") + ".";
    const { error: blockedError } = await admin.from("account_deletion_audit").update({
      status: "blocked",
      retention_reason: reason,
      updated_at: new Date().toISOString(),
    }).eq("id", caseId);
    failIf(blockedError, "Could not record the retention hold");
    return json({ error: reason, status: "blocked", blockers }, 409);
  }

  const { error: processingError } = await admin.from("account_deletion_audit").update({
    status: "processing",
    processed_by: actorId,
    retention_reason: null,
    updated_at: new Date().toISOString(),
  }).eq("id", caseId);
  failIf(processingError, "Could not mark the deletion case as processing");

  try {
    const storageObjectsRemoved = await removeOwnedStorage(admin, targetId);

    // Erase personal content while the profile row still exists. Then revoke all
    // auth sessions, disable the Auth identity and retain a pseudonymous FK tombstone
    // so legally required financial, escrow, ticketing and audit records stay intact.
    await erasePersonalData(admin, targetId, target.payluk_customer_id || null);

    const { data: erasureResult, error: erasureError } = await admin.rpc("complete_account_erasure", {
      p_user_id: targetId,
      p_operator_user_id: actorId,
      p_storage_objects_deleted: storageObjectsRemoved,
    });
    failIf(erasureError, "Could not revoke authentication and complete profile erasure");

    const { error: completeError } = await admin.from("account_deletion_audit").update({
      status: "completed",
      processed_at: new Date().toISOString(),
      retention_reason: "Completed financial and moderation records remain pseudonymised against a non-authenticating Deleted User tombstone where retention is required.",
      result: { storage_objects_removed: storageObjectsRemoved, authentication_disabled: true, identity_tombstone_retained: true, personal_profile_anonymised: true },
      updated_at: new Date().toISOString(),
    }) .eq("id", caseId);
    failIf(completeError, "Could not record deletion completion");

    return json({ success: true, status: "completed", storage_objects_removed: storageObjectsRemoved, erasure: erasureResult });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Account erasure failed";
    await admin.from("account_deletion_audit").update({
      status: "failed",
      retention_reason: message.slice(0, 1000),
      updated_at: new Date().toISOString(),
    }).eq("id", caseId);
    return json({ error: "Account erasure could not be completed. The account remains suspended and the case can be retried by an administrator.", status: "failed" }, 500);
  }
});
