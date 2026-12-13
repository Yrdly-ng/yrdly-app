import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { brandedSupabaseUrl } from "@/lib/supabase/supabase-url";
import { getAuthenticatedUser } from "@/lib/supabase/supabase-server";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { NotificationService } from "@/lib/notifications/server-notification-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const { data: admin, error: adminError } = await supabaseAdmin.from("users")
    .select("is_admin").eq("id", user.id).maybeSingle();
  if (adminError) return NextResponse.json({ error: "Could not verify administrator access." }, { status: 503 });
  if (!admin?.is_admin) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const [{ data: campaign, error: campaignError }, { data: entries, error: entriesError }] = await Promise.all([
    supabaseAdmin.from("avengers_giveaway_campaign").select("*").eq("id", true).single(),
    supabaseAdmin.from("avengers_giveaway_completions").select("*").order("completed_at", { ascending: true }).limit(100),
  ]);
  if (campaignError || entriesError) return NextResponse.json({ error: "Giveaway administration data is unavailable." }, { status: 503 });
  const ids = (entries ?? []).map(entry => entry.user_id);
  const { data: profiles, error: profilesError } = ids.length
    ? await supabaseAdmin.from("users").select("id,name,username,status,is_banned,is_suspended,is_flagged,account_erased_at").in("id", ids).is("account_erased_at", null)
    : { data: [], error: null };
  if (profilesError) return NextResponse.json({ error: "Could not load winner profiles." }, { status: 503 });
  const [{ data: preferences, error: preferencesError }, { data: referralRows, error: referralsError }] = await Promise.all([
    ids.length
      ? supabaseAdmin.from("avengers_giveaway_preferences").select("user_id,preferred_cinema").in("user_id", ids)
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? supabaseAdmin.from("avengers_giveaway_referrals").select("inviter_id,referred_user_id").in("inviter_id", ids)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (preferencesError || referralsError) return NextResponse.json({ error: "Could not load giveaway verification details." }, { status: 503 });
  const postIds = (entries ?? []).map(entry => entry.qualifying_post_id);
  const { data: qualifyingPosts, error: postsError } = postIds.length
    ? await supabaseAdmin.from("posts").select("id,title,text,visibility,moderation_status").in("id", postIds)
    : { data: [], error: null };
  if (postsError) return NextResponse.json({ error: "Could not load qualifying posts." }, { status: 503 });
  const postById = new Map((qualifyingPosts ?? []).map(post => [post.id, post]));
  const referredIds = (referralRows ?? []).map(row => row.referred_user_id);
  const { data: referredProfiles, error: referredProfilesError } = referredIds.length
    ? await supabaseAdmin.from("users").select("id,name,username,status,created_at,phone_verified,is_flagged,is_suspended,is_banned,account_erased_at").in("id", referredIds)
    : { data: [], error: null };
  if (referredProfilesError) return NextResponse.json({ error: "Could not load referred-user details." }, { status: 503 });
  const byId = new Map((profiles ?? []).map(profile => [profile.id, profile]));
  const rankedEntries = (entries ?? []).filter(entry => {
    const profile = byId.get(entry.user_id);
    return entry.verification_status !== "rejected" && (entry.ticket_status === "issued" ||
      (profile?.status === "active" && !profile.is_banned && !profile.is_suspended && !profile.is_flagged));
  });
  const positionById = new Map(rankedEntries.map((entry, index) => [entry.user_id, index + 1]));
  const cinemaById = new Map((preferences ?? []).map(preference => [preference.user_id, preference.preferred_cinema]));
  const referredById = new Map((referredProfiles ?? []).map(profile => [profile.id, profile]));
  const referralsByInviter = new Map<string, typeof referredProfiles>();
  for (const row of referralRows ?? []) {
    const referred = referredById.get(row.referred_user_id);
    if (!referred || referred.account_erased_at || referred.status !== "active" || referred.is_banned || referred.is_suspended || referred.is_flagged) continue;
    const current = referralsByInviter.get(row.inviter_id) ?? [];
    current.push(referred);
    referralsByInviter.set(row.inviter_id, current);
  }
  return NextResponse.json({
    campaign,
    entries: (entries ?? []).map(entry => ({
      ...entry, profile: byId.get(entry.user_id) ?? null,
      position: positionById.get(entry.user_id) ?? null,
      waitlisted: (positionById.get(entry.user_id) ?? 0) > campaign.max_winners,
      preferred_cinema: cinemaById.get(entry.user_id) ?? null,
      qualifying_post: postById.get(entry.qualifying_post_id) ?? null,
      referrals: referralsByInviter.get(entry.user_id) ?? [],
    })),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const action = body?.action;
  const userId = body?.userId;
  const reason = body?.reason;
  if (!["approve", "reject", "issue_ticket"].includes(action) ||
      typeof userId !== "string" || typeof reason !== "string" ||
      reason.trim().length < 3 || reason.length > 1000)
    return NextResponse.json({ error: "Invalid giveaway administration request." }, { status: 400 });
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const client = createSupabaseClient(
    brandedSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL || ""),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    { global: { headers: { Authorization: authorization } }, auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { data, error: rpcError } = await client.rpc("admin_avengers_giveaway_action", {
    p_action: action, p_user_id: userId, p_reason: reason,
    p_cinema: typeof body.cinema === "string" ? body.cinema : null,
    p_ticket_reference: typeof body.ticketReference === "string" ? body.ticketReference : null,
  });
  if (rpcError) return NextResponse.json({ error: rpcError.message || "Administration action failed." }, { status: 403 });
  let notificationWarning: string | null = null;
  if (action === "issue_ticket") {
    try {
      await NotificationService.createNotification({
        userId,
        type: "system_announcement",
        title: "Your Avengers: Doomsday ticket is ready",
        message: "Your one cinema ticket has been issued. Open YRDLY to view your selected cinema and ticket reference.",
        relatedId: userId,
        relatedType: "giveaway",
        data: { url: "/giveaway/avengers-doomsday" },
      });
    } catch (notificationError) {
      console.error("[avengers-giveaway] ticket notification failed", notificationError);
      notificationWarning = "Ticket issued, but the notification could not be sent.";
    }
  }
  return NextResponse.json({ ...(data as object), notificationWarning }, { headers: { "Cache-Control": "private, no-store" } });
}
