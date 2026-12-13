import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { brandedSupabaseUrl } from "@/lib/supabase/supabase-url";
import { getAuthenticatedUser } from "@/lib/supabase/supabase-server";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

export const dynamic = "force-dynamic";

function userClient(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  return createSupabaseClient(
    brandedSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL || ""),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    },
  );
}

export async function GET(request: Request) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to view giveaway progress." }, { status: 401 });
  const client = userClient(request);
  if (!client) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
  const { data, error: readError } = await client.rpc("read_avengers_giveaway");
  if (readError) return NextResponse.json({ error: "Giveaway information is temporarily unavailable." }, { status: 503 });
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: "Sign in to update your giveaway progress." }, { status: 401 });
  const client = userClient(request);
  if (!client) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
  const { data, error: rpcError } = await client.rpc("sync_avengers_giveaway_completion");
  if (rpcError) return NextResponse.json({ error: rpcError.message || "Could not update giveaway progress." }, { status: 409 });
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
