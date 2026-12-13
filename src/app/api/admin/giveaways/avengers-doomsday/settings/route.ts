import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { brandedSupabaseUrl } from "@/lib/supabase/supabase-url";
import { campaignActor } from "@/lib/campaigns/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    await campaignActor(request, true);
    const body = await request.json().catch(() => null);
    if (typeof body?.enabled !== "boolean" || typeof body?.pushEnabled !== "boolean" ||
        typeof body?.reason !== "string" || body.reason.trim().length < 3 || body.reason.length > 1000)
      return NextResponse.json({ error: "Invalid giveaway settings." }, { status: 400 });
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
    const client = createSupabaseClient(
      brandedSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL || ""),
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      { global: { headers: { Authorization: authorization } }, auth: { autoRefreshToken: false, persistSession: false } },
    );
    const { data, error } = await client.rpc("admin_set_avengers_giveaway_state", {
      p_enabled: body.enabled, p_push_enabled: body.pushEnabled, p_reason: body.reason.trim(),
    });
    if (error) return NextResponse.json({ error: error.message || "Could not update giveaway settings." }, { status: 409 });
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update giveaway settings.";
    return NextResponse.json({ error: message }, { status: message.includes("Administrator") ? 403 : 503 });
  }
}
