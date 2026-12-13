import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { brandedSupabaseUrl } from "@/lib/supabase/supabase-url";
import { getAuthenticatedUser } from "@/lib/supabase/supabase-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to save your cinema." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const cinema = typeof body?.cinema === "string" ? body.cinema.trim() : "";
  if (cinema.length < 2 || cinema.length > 120)
    return NextResponse.json({ error: "Enter a valid cinema name." }, { status: 400 });
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const client = createSupabaseClient(
    brandedSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL || ""),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    { global: { headers: { Authorization: authorization } }, auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { data, error: rpcError } = await client.rpc("set_avengers_giveaway_cinema", { p_cinema: cinema });
  if (rpcError) return NextResponse.json({ error: rpcError.message || "Could not save cinema preference." }, { status: 409 });
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
