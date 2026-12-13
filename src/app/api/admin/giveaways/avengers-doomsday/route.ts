import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { brandedSupabaseUrl } from "@/lib/supabase/supabase-url";
import { getAuthenticatedUser } from "@/lib/supabase/supabase-server";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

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
    supabaseAdmin.from("avengers_giveaway_completions").select("*").order("completed_at", { ascending: true }).limit(20),
  ]);
  if (campaignError || entriesError) return NextResponse.json({ error: "Giveaway administration data is unavailable." }, { status: 503 });
  const ids = (entries ?? []).map(entry => entry.user_id);
  const { data: profiles, error: profilesError } = ids.length
    ? await supabaseAdmin.from("users").select("id,name,username").in("id", ids)
    : { data: [], error: null };
  if (profilesError) return NextResponse.json({ error: "Could not load winner profiles." }, { status: 503 });
  const { data: preferences, error: preferencesError } = ids.length
    ? await supabaseAdmin.from("avengers_giveaway_preferences").select("user_id,preferred_cinema").in("user_id", ids)
    : { data: [], error: null };
  if (preferencesError) return NextResponse.json({ error: "Could not load cinema preferences." }, { status: 503 });
  const byId = new Map((profiles ?? []).map(profile => [profile.id, profile]));
  const cinemaById = new Map((preferences ?? []).map(preference => [preference.user_id, preference.preferred_cinema]));
  return NextResponse.json({
    campaign,
    entries: (entries ?? []).map(entry => ({
      ...entry, profile: byId.get(entry.user_id) ?? null,
      preferred_cinema: cinemaById.get(entry.user_id) ?? null,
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
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
