import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Keep dispute evidence, reports, bank logos and brand assets for safety/legal
// retention. All other account-owned user media buckets are eligible for erasure.
const ERASABLE_BUCKETS = new Set([
  "user-avatars", "post-images", "post-videos", "chat-images", "chat-videos",
  "community-images", "community-media", "pending-moderation",
  "quarantine", "catalog-items",
]);

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function failIf(error: { message?: string } | null, operation: string) {
  if (error) throw new Error(operation + ": " + (error.message || "database operation failed"));
}

async function hasRows(admin: any, table: string, build: (query: any) => any) {
  let query = admin.from(table).select("*", { count: "exact", head: true });
  query = build(query);
  const { count, error } = await query;
  failIf(error, "Could not verify retention requirements in " + table);
  return (count || 0) > 0;
}

async function removeOwnedStorage(admin: any, userId: string) {
  // PostgREST caps each response page. Gather every page before deleting so
  // removing an early page cannot shift later objects past the offset.
  const objects: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.rpc("list_account_storage_objects", { p_user_id: userId }).range(offset, offset + 999);
    failIf(error, "Could not inspect user-owned uploads");
    objects.push(...(data || []));
    if (!data || data.length < 1000) break;
  }

  const byBucket = new Map<string, string[]>();
  for (const object of objects) {
    if (!ERASABLE_BUCKETS.has(object.bucket_id) || !object.name) continue;
    const names = byBucket.get(object.bucket_id) || [];
    names.push(object.name);
    byBucket.set(object.bucket_id, names);
  }

  let deleted = 0;
  for (const [bucket, names] of byBucket.entries()) {
    for (let offset = 0; offset < names.length; offset += 100) {
      const batch = names.slice(offset, offset + 100);
      const { data, error: removeError } = await admin.storage.from(bucket).remove(batch);
      failIf(removeError, "Could not erase account-owned media from " + bucket);
      deleted += data?.length ?? batch.length;
    }
  }
  return deleted;
}

async function removeArrayReferences(admin: any, table: string, idColumn: string, arrayColumn: string, userId: string) {
  const { data, error } = await admin.from(table).select("id," + arrayColumn).contains(arrayColumn, [userId]);
  failIf(error, "Could not inspect " + table + " account references");
  for (const row of data || []) {
    const values = Array.isArray(row[arrayColumn]) ? row[arrayColumn] : [];
    const next = values.filter((value: unknown) => String(value) !== userId);
    const { error: updateError } = await admin.from(table).update({ [arrayColumn]: next }).eq(idColumn, row.id);
    failIf(updateError, "Could not remove account reference from " + table);
  }
}

async function redactConversationReferences(admin: any, userId: string) {
  const found = new Map<string, any>();
  const queries = [
    admin.from("conversations").select("id,participant_ids,admin_ids,last_message_read_by,deleted_by,last_message_sender_id,last_message_text,last_message_id,last_message_timestamp,created_by,typing").contains("participant_ids", [userId]),
    admin.from("conversations").select("id,participant_ids,admin_ids,last_message_read_by,deleted_by,last_message_sender_id,last_message_text,last_message_id,last_message_timestamp,created_by,typing").eq("created_by", userId),
  ];
  for (const query of queries) {
    const { data, error } = await query;
    failIf(error, "Could not inspect shared conversations");
    for (const row of data || []) found.set(row.id, row);
  }

  for (const row of found.values()) {
    const strip = (value: unknown) => Array.isArray(value) ? value.filter((item) => String(item) !== userId) : value;
    const isLastSender = row.last_message_sender_id === userId;
    const { error } = await admin.from("conversations").update({
      participant_ids: strip(row.participant_ids),
      admin_ids: strip(row.admin_ids),
      last_message_read_by: strip(row.last_message_read_by),
      deleted_by: strip(row.deleted_by),
      last_message_text: isLastSender ? null : row.last_message_text,
      last_message_sender_id: isLastSender ? null : row.last_message_sender_id,
      last_message_id: isLastSender ? null : row.last_message_id,
      last_message_timestamp: isLastSender ? null : row.last_message_timestamp,
      created_by: row.created_by === userId ? null : row.created_by,
      typing: {},
      updated_at: new Date().toISOString(),
    }).eq("id", row.id);
    failIf(error, "Could not redact shared conversation metadata");
  }

  const { error: addedByError } = await admin.from("conversation_members").update({ added_by: null }).eq("added_by", userId);
  failIf(addedByError, "Could not anonymise conversation invitation attribution");
  const { error: removedByError } = await admin.from("conversation_members").update({ removed_by: null }).eq("removed_by", userId);
  failIf(removedByError, "Could not anonymise conversation removal attribution");
  const { error: membersError } = await admin.from("conversation_members").delete().eq("user_id", userId);
  failIf(membersError, "Could not remove conversation membership");
  const { error: auditError } = await admin.from("group_chat_audit_log").update({
    actor_id: null,
    target_user_id: null,
    metadata: {},
  }).or("actor_id.eq." + userId + ",target_user_id.eq." + userId);
  failIf(auditError, "Could not anonymise group-chat audit attribution");
  const { error: inviteError } = await admin.from("group_chat_invites").update({
    revoked_at: new Date().toISOString(),
  }).eq("created_by", userId);
  failIf(inviteError, "Could not revoke account-created group invitations");
}

async function erasePersonalData(admin: any, userId: string, paylukCustomerId: string | null) {
  const id = userId;
  const now = new Date().toISOString();

  // Remove denormalised references from otherwise retained social records.
  await removeArrayReferences(admin, "posts", "id", "liked_by", id);
  await removeArrayReferences(admin, "posts", "id", "attendees", id);
  await removeArrayReferences(admin, "community_posts", "id", "mentioned_user_ids", id);
  await removeArrayReferences(admin, "community_comments", "id", "mentioned_user_ids", id);
  await removeArrayReferences(admin, "friend_requests", "id", "participant_ids", id);
  await redactConversationReferences(admin, id);

  if (paylukCustomerId) {
    const { error } = await admin.from("payluk_customer_operation_locks").delete().eq("customer_id", paylukCustomerId);
    failIf(error, "Could not clear Payluk customer operation locks");
  }

  const deletes: Array<[string, string]> = [
    ["messages", "sender_id"],
    ["chat_messages", "sender_id"],
    ["business_messages", "sender_id"],
    ["quote_messages", "sender_id"],
    ["safety_alerts", "user_id"],
    ["business_favorites", "user_id"],
    ["post_bookmarks", "user_id"],
    ["event_bookmarks", "user_id"],
    ["comment_likes", "user_id"],
    ["community_post_likes", "user_id"],
    ["community_comment_likes", "user_id"],
    ["community_submission_dismissals", "user_id"],
    ["daily_prompt_reminders", "user_id"],
    ["push_notification_deliveries", "user_id"],
    ["push_subscriptions", "user_id"],
    ["user_push_tokens", "user_id"],
    ["notifications", "user_id"],
    ["notifications", "sender_id"],
    ["typing_status", "user_id"],
    ["phone_verification_challenges", "user_id"],
    ["rate_limits", "user_id"],
    ["business_staff", "user_id"],
    ["availability_exceptions", "staff_id"],
    ["blog_editors", "user_id"],
    ["business_carts", "buyer_id"],
    ["campaign_participations", "owner_id"],
    ["daily_challenge_events", "user_id"],
    ["daily_challenge_participations", "user_id"],
    ["daily_challenge_streaks", "user_id"],
    ["item_chats", "buyer_id"],
    ["item_chats", "seller_id"],
    ["my_tickets", "user_id"],
    ["provider_availability", "staff_id"],
    ["service_staff_assignments", "staff_id"],
    ["verification_documents", "user_id"],
    ["ticket_checkout_reservations", "buyer_id"],
    ["community_memberships", "user_id"],
    ["community_join_requests", "user_id"],
    ["community_invites", "invited_user_id"],
    ["event_team_members", "user_id"],
  ];
  for (const [table, column] of deletes) {
    const { error } = await admin.from(table).delete().eq(column, id);
    failIf(error, "Could not erase account data from " + table);
  }

  const orDeletes: Array<[string, string]> = [
    ["followers", "follower_id.eq." + id + ",following_id.eq." + id],
    ["friend_requests", "from_user_id.eq." + id + ",to_user_id.eq." + id],
    ["user_blocks", "blocker_id.eq." + id + ",blocked_id.eq." + id],
  ];
  for (const [table, filter] of orDeletes) {
    const { error } = await admin.from(table).delete().or(filter);
    failIf(error, "Could not erase account relationships from " + table);
  }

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
  failIf(postsError, "Could not redact account-authored posts");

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
  failIf(escrowError, "Could not redact retained escrow details");

  const { error: orderError } = await admin.from("business_orders").update({
    delivery_details: {},
    metadata: {},
  }).or("buyer_id.eq." + id + ",seller_id.eq." + id);
  failIf(orderError, "Could not redact retained business order details");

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

  const { error: alertsError } = await admin.from("alerts").update({ created_by: null }).eq("created_by", id);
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
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return response({ error: "Erasure service is not configured" }, 500);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return response({ error: "Authentication required" }, 401);

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return response({ error: "Invalid session" }, 401);
  const operatorId = authData.user.id;

  let body: { action?: string; user_id?: string; userId?: string };
  try { body = await req.json(); } catch { return response({ error: "A valid JSON body is required" }, 400); }
  const action = body.action || (body.userId || body.user_id ? "finalize" : "");

  const { data: operator, error: operatorError } = await admin.from("users")
    .select("id,is_admin,delete_requested,account_erased_at")
    .eq("id", operatorId)
    .maybeSingle();
  if (operatorError || !operator) return response({ error: "Account profile unavailable" }, 404);

  if (action === "request") {
    if (operator.is_admin) return response({ error: "Transfer administrator access before requesting account deletion" }, 409);
    if (operator.account_erased_at) return response({ error: "This account has already been erased" }, 410);
    const now = new Date().toISOString();
    if (operator.delete_requested) {
      const { error } = await admin.from("users").update({
        is_suspended: true,
        suspension_reason: "Account deletion requested",
        suspended_at: now,
      }).eq("id", operatorId);
      if (error) return response({ error: "Could not suspend the account for its existing deletion request" }, 500);
      return response({ success: true, status: "pending" });
    }
    const { error } = await admin.from("users").update({
      delete_requested: true,
      delete_requested_at: now,
      is_suspended: true,
      suspension_reason: "Account deletion requested",
      suspended_at: now,
    }).eq("id", operatorId);
    if (error) return response({ error: "Could not save the account deletion request" }, 500);
    return response({ success: true, status: "pending" });
  }

  if (operator.is_admin !== true) return response({ error: "Administrator access required" }, 403);

  if (action === "list") {
    const { data: requests, error } = await admin.from("users")
      .select("id,name,email,phone,avatar_url,created_at,delete_requested_at,suspension_reason,account_erased_at")
      .eq("delete_requested", true)
      .is("account_erased_at", null)
      .order("delete_requested_at", { ascending: false, nullsFirst: false });
    if (error) return response({ error: "Could not load pending deletion requests" }, 500);
    return response({
      requests: (requests || []).map((item: any) => ({
        ...item,
        deletion_status: item.suspension_reason?.startsWith("Account deletion on hold") ? "blocked"
          : item.suspension_reason?.startsWith("Account deletion failed") ? "failed"
          : item.suspension_reason?.startsWith("Account deletion in progress") ? "processing"
          : "pending",
        retention_reason: item.suspension_reason?.startsWith("Account deletion on hold") ? item.suspension_reason : null,
      })),
    });
  }

  if (action !== "finalize") return response({ error: "Invalid action" }, 400);
  const targetId = body.user_id || body.userId;
  if (!targetId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)) {
    return response({ error: "A valid user ID is required" }, 400);
  }
  if (targetId === operatorId) return response({ error: "You cannot erase your own administrator account" }, 400);

  const { data: target, error: targetError } = await admin.from("users")
    .select("id,is_admin,delete_requested,delete_requested_at,account_erased_at,payluk_customer_id")
    .eq("id", targetId)
    .maybeSingle();
  if (targetError) return response({ error: "Could not verify the deletion request" }, 500);
  if (!target) return response({ error: "The requested account could not be found" }, 404);
  if (target.account_erased_at) return response({ success: true, alreadyCompleted: true });
  if (target.is_admin) return response({ error: "Administrator accounts require a separate privileged offboarding process" }, 409);
  if (target.delete_requested !== true) return response({ error: "This user has no pending account deletion request" }, 409);

  const blockers: string[] = [];
  const checks: Array<[string, string, (query: any) => any]> = [
    ["business ownership", "businesses", (q) => q.eq("owner_id", targetId)],
    ["event ownership", "events", (q) => q.eq("organizer_id", targetId)],
    ["community ownership", "communities", (q) => q.eq("owner_id", targetId)],
    ["pending community ownership transfer", "community_ownership_transfers", (q) => q.or("offered_by.eq." + targetId + ",recipient_id.eq." + targetId)],
    ["active safety alert ownership", "alerts", (q) => q.eq("created_by", targetId).eq("is_resolved", false)],
    ["event cancellation delivery", "event_cancellation_deliveries", (q) => q.eq("buyer_id", targetId)],
    ["campaign sale evidence", "campaign_sale_evidence", (q) => q.or("seller_id.eq." + targetId + ",buyer_id.eq." + targetId)],
    ["active ticket checkout reservation", "ticket_checkout_reservations", (q) => q.eq("buyer_id", targetId).gt("expires_at", new Date().toISOString())],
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
      return response({ error: error instanceof Error ? error.message : "Retention checks failed" }, 503);
    }
  }

  // A completed escrow can still have retained dispute evidence. Check both
  // sides of every historical escrow, not only the user who opened the dispute.
  const { data: relatedEscrows, error: relatedEscrowsError } = await admin.from("escrow_transactions")
    .select("id")
    .or("buyer_id.eq." + targetId + ",seller_id.eq." + targetId);
  if (relatedEscrowsError) return response({ error: "Could not inspect retained escrow dispute links" }, 503);
  if (relatedEscrows?.length) {
    try {
      if (await hasRows(admin, "disputes", (q) => q.in("transaction_id", relatedEscrows.map((row: any) => row.id)))) {
        blockers.push("dispute evidence retention");
      }
    } catch (error) {
      return response({ error: error instanceof Error ? error.message : "Dispute retention check failed" }, 503);
    }
  }

  if (blockers.length) {
    const reason = "Account deletion on hold: " + blockers.join(", ") + ". Resolve or transfer these obligations before retrying.";
    await admin.from("users").update({
      is_suspended: true,
      suspension_reason: reason,
      suspended_at: new Date().toISOString(),
    }).eq("id", targetId);
    return response({ error: reason, status: "blocked", blockers }, 409);
  }

  const { error: suspendError } = await admin.from("users").update({
    is_suspended: true,
    suspension_reason: "Account deletion in progress",
    suspended_at: new Date().toISOString(),
  }).eq("id", targetId);
  if (suspendError) return response({ error: "Could not suspend account for erasure" }, 500);

  try {
    const storageDeleted = await removeOwnedStorage(admin, targetId);
    await erasePersonalData(admin, targetId, target.payluk_customer_id || null);

    // Clear non-profile metadata before removing the Auth identity. If this
    // step fails, the request remains pending and the user remains suspended.
    const { error: finalProfileError } = await admin.from("users").update({
      is_admin: false,
      role: "user",
      verified_seller: false,
      rating: 0,
      review_count: 0,
      no_show_count: 0,
      late_cancellation_count: 0,
      is_flagged: false,
      email_reminders_enabled: false,
      digest_reminder_sent_at: null,
    }).eq("id", targetId);
    failIf(finalProfileError, "Could not finish anonymising account metadata");

    // Delete the Supabase Auth identity (including identities and sessions), not
    // merely ban/anonymise it. The public.users tombstone remains for retained
    // financial/audit references and is anonymised by complete_account_erasure.
    const { error: authDeleteError } = await admin.auth.admin.deleteUser(targetId);
    if (authDeleteError && !/user not found/i.test(authDeleteError.message)) throw authDeleteError;

    const { data: result, error: eraseError } = await admin.rpc("complete_account_erasure", {
      p_user_id: targetId,
      p_operator_user_id: operatorId,
      p_storage_objects_deleted: storageDeleted,
    });
    failIf(eraseError, "Could not complete the account erasure record");

    const { data: auditRows } = await admin.from("account_erasure_audit")
      .select("id,details")
      .eq("subject_user_id", targetId)
      .order("completed_at", { ascending: false })
      .limit(1);
    const audit = auditRows?.[0];
    if (audit) {
      await admin.from("account_erasure_audit").update({
        details: {
          ...(audit.details || {}),
          auth_identity_deleted: true,
          auth_identity_anonymized: false,
          personal_content_redacted: true,
          retained_record_categories: ["financial_transactions", "escrow_and_disputes", "ticketing_and_audit_history"],
        },
      }).eq("id", audit.id);
    }

    return response({ ...result, completed: true, auth_identity_deleted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Account erasure failed";
    await admin.from("users").update({
      is_suspended: true,
      suspension_reason: "Account deletion failed; administrator retry required",
      suspended_at: new Date().toISOString(),
    }).eq("id", targetId);
    return response({
      error: "Account erasure could not be completed. The account remains suspended and the request remains available for a safe retry.",
      internal_error: message.slice(0, 500),
    }, 500);
  }
});
