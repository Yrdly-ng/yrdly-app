import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { EventFinanceError } from '@/lib/events/event-finance-error';
import { paylukEventFinanceEnabled } from '@/lib/events/payluk-event-finance-config';
import { getPaylukEventEarnings, reconcilePaylukEventWithdrawal } from '@/lib/events/payluk-event-finance';

export const dynamic = 'force-dynamic';

/** Organiser-only ticket earnings. Reading never starts a transfer; refresh only reconciles existing ones. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { data: { user }, error } = await getAuthenticatedUser(request);
    if (error || !user) return NextResponse.json({ error: 'Invalid session' }, { status: error?.status || 401 });
    const { id } = await params;
    if (!paylukEventFinanceEnabled()) return NextResponse.json({ enabled: false, provider: 'payluk' });
    const summary = await getPaylukEventEarnings(id, user.id);
    if (request.nextUrl.searchParams.get('refresh') !== 'true') return NextResponse.json(summary);
    const open = summary.withdrawals.filter(w => ['submitting', 'pending'].includes(w.status)).slice(0, 2);
    if (!open.length) return NextResponse.json(summary);
    for (const withdrawal of open) await reconcilePaylukEventWithdrawal(withdrawal.reference, user.id);
    return NextResponse.json(await getPaylukEventEarnings(id, user.id));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof EventFinanceError ? error.message : 'Ticket earnings are temporarily unavailable.' },
      { status: error instanceof EventFinanceError ? error.status : 503 },
    );
  }
}
