import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { requestCourierPickup } from '@/lib/marketplace/shipbubble-dispatch';

export const maxDuration = 60;

/** The seller asks the courier the buyer paid for to collect the order. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) {
    return NextResponse.json({ error: 'Sign in to request a pickup.' }, { status: error?.status === 503 ? 503 : error?.status === 403 ? 403 : 401 });
  }
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: 'Invalid order reference.' }, { status: 400 });

  const limit = await supabaseAdmin.rpc('consume_rate_limit', {
    p_user_id: user.id, p_endpoint: '/api/transactions/delivery/pickup', p_max_requests: 3, p_window_seconds: 60,
  });
  if (limit.error) return NextResponse.json({ error: 'Pickup requests are temporarily unavailable.' }, { status: 503 });
  if (!limit.data) return NextResponse.json({ error: 'Wait a minute before trying again.' }, { status: 429 });

  const result = await requestCourierPickup(id.data, user.id);
  return result.status === 200
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: result.error }, { status: result.status });
}
