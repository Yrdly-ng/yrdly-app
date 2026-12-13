import { NextResponse } from "next/server";
import { campaignActor } from "@/lib/campaigns/server";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { NotificationService } from "@/lib/notifications/server-notification-service";

export const dynamic = "force-dynamic";
const BATCH_SIZE = 50;

export async function POST(request: Request) {
  try {
    await campaignActor(request, true);
    const body = await request.json().catch(() => ({}));
    const cursor = body?.afterUserId;
    if (cursor != null && (typeof cursor !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cursor))) {
      return NextResponse.json({ error: "Invalid batch cursor." }, { status: 400 });
    }
    const { data: campaign, error: campaignError } = await supabaseAdmin
      .from("avengers_giveaway_campaign").select("enabled,push_enabled,starts_at,ends_at")
      .eq("id", true).single();
    if (campaignError || !campaign)
      return NextResponse.json({ error: "Giveaway settings are unavailable." }, { status: 503 });
    if (!campaign.enabled || !campaign.push_enabled || Date.now() < Date.parse(campaign.starts_at) ||
        (campaign.ends_at && Date.now() >= Date.parse(campaign.ends_at))) {
      return NextResponse.json({ error: "Giveaway announcements are disabled." }, { status: 409 });
    }

    let query = supabaseAdmin.from("users")
      .select("id,notification_settings")
      .eq("status", "active").eq("is_suspended", false).eq("is_banned", false)
      .is("account_erased_at", null).order("id", { ascending: true }).limit(BATCH_SIZE);
    if (cursor) query = query.gt("id", cursor);
    const { data: users, error: usersError } = await query;
    if (usersError) return NextResponse.json({ error: "Could not load announcement recipients." }, { status: 503 });

    let sent = 0, skipped = 0, failed = 0;
    for (const recipient of users ?? []) {
      const preferences = recipient.notification_settings ?? {};
      const optedOut = preferences.postUpdates === false;
      const { data: existing, error: ledgerError } = await supabaseAdmin
        .from("avengers_giveaway_push_deliveries").select("status")
        .eq("user_id", recipient.id).maybeSingle();
      if (ledgerError) { failed++; continue; }
      if (existing?.status === "sent" || existing?.status === "skipped" || existing?.status === "queued") { skipped++; continue; }
      if (optedOut) {
        await supabaseAdmin.from("avengers_giveaway_push_deliveries").upsert(
          { user_id: recipient.id, status: "skipped", last_error: "Recipient opted out of post updates." },
          { onConflict: "user_id" },
        );
        skipped++;
        continue;
      }
      const { error: queueError } = await supabaseAdmin.from("avengers_giveaway_push_deliveries").upsert(
        { user_id: recipient.id, status: "queued", last_error: null, attempted_at: new Date().toISOString() },
        { onConflict: "user_id" },
      );
      if (queueError) { failed++; continue; }
      try {
        const notificationId = await NotificationService.createNotification({
          userId: recipient.id,
          type: "system_announcement",
          title: "Avengers: Doomsday Giveaway",
          message: "The YRDLY giveaway is open. Get 20 genuine likes on one public post and refer 10 new users. The first five to complete both requirements each win one cinema ticket.",
          relatedType: "giveaway",
          data: { url: "/giveaway/avengers-doomsday", campaign: "avengers-doomsday" },
        });
        await supabaseAdmin.from("avengers_giveaway_push_deliveries").update({
          status: "sent", notification_id: notificationId, delivered_at: new Date().toISOString(), last_error: null,
        }).eq("user_id", recipient.id);
        sent++;
      } catch (error) {
        await supabaseAdmin.from("avengers_giveaway_push_deliveries").update({
          status: "failed", last_error: error instanceof Error ? error.message.slice(0, 500) : "Notification failed",
        }).eq("user_id", recipient.id);
        failed++;
      }
    }
    const nextCursor = users?.length === BATCH_SIZE ? users[users.length - 1].id : null;
    return NextResponse.json({ processed: users?.length ?? 0, sent, skipped, failed, nextCursor }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Announcement batch failed.";
    const status = message.includes("Administrator") ? 403 : 503;
    return NextResponse.json({ error: message }, { status });
  }
}
