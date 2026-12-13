import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { brandedSupabaseUrl } from "@/lib/supabase/supabase-url";
import { getAuthenticatedUser } from "@/lib/supabase/supabase-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to record your referral." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(username))
    return NextResponse.json({ error: "Invalid referral link." }, { status: 400 });
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer "))
    return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
  const client = createSupabaseClient(
    brandedSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL || ""),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    { global: { headers: { Authorization: authorization } }, auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { data, error: rpcError } = await client.rpc("capture_avengers_giveaway_referral", { p_inviter_username: username });
  if (rpcError) return NextResponse.json({ error: rpcError.message || "Could not record this referral." }, { status: 409 });
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
