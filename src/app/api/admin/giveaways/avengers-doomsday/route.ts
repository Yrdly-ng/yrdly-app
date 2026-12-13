import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { brandedSupabaseUrl } from "@/lib/supabase/supabase-url";
import { getAuthenticatedUser } from "@/lib/supabase/supabase-server";

export const dynamic = "force-dynamic";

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
