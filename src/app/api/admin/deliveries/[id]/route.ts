import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireReportAdmin } from '@/lib/moderation/report-review-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { shipbubbleQuoteConfig } from '@/lib/marketplace/shipbubble-quote';
import { attachShipment, clearFlag, confirmNotBooked, rebook, requote } from '@/lib/marketplace/shipbubble-support';

export const maxDuration = 60;

const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('attach'), shipmentId: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal('confirm_not_booked') }),
  z.object({ action: z.literal('requote') }),
  z.object({ action: z.literal('rebook'), token: z.string().min(40).max(4000) }),
  z.object({ action: z.literal('clear') }),
]);

/** Support actions on one courier order. Every change is checked against the order's current state. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireReportAdmin(request);
  if (auth.response) return auth.response;
  const adminId = auth.user.id;
  const id = z.string().uuid().safeParse((await params).id);
  const body = action.safeParse(await request.json().catch(() => null));
  if (!id.success || !body.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const config = shipbubbleQuoteConfig();
  if (!config) return NextResponse.json({ error: 'Courier delivery is off.' }, { status: 404 });

  const limit = await supabaseAdmin.rpc('consume_rate_limit', {
    p_user_id: adminId, p_endpoint: '/api/admin/deliveries', p_max_requests: 20, p_window_seconds: 60,
  });
  if (limit.error || !limit.data) return NextResponse.json({ error: 'Slow down and try again in a minute.' }, { status: 429 });

  try {
    const input = body.data;
    const result =
      input.action === 'attach' ? await attachShipment(config, id.data, input.shipmentId, adminId)
      : input.action === 'confirm_not_booked' ? await confirmNotBooked(id.data, adminId)
      : input.action === 'requote' ? await requote(config, id.data)
      : input.action === 'rebook' ? await rebook(config, id.data, input.token, adminId)
      : await clearFlag(id.data, adminId);
    console.info('[AdminDeliveries]', { action: input.action, transactionId: id.data, adminId, status: result.status });
    return result.status === 200
      ? NextResponse.json({ ok: true, ...(result.data ? { data: result.data } : {}) }, { headers: { 'Cache-Control': 'no-store' } })
      : NextResponse.json({ error: result.error }, { status: result.status });
  } catch (error) {
    console.error('[AdminDeliveries] Action failed', error);
    return NextResponse.json({ error: 'The action could not be completed.' }, { status: 503 });
  }
}
