import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { EventFinanceError } from '@/lib/events/event-finance-error';
import { paylukEventEnvironment } from '@/lib/events/payluk-event-finance-config';
import { advancePaylukEventWithdrawal, requestPaylukEventWithdrawal } from '@/lib/events/payluk-event-finance';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const publicWithdrawal = (row: Record<string, unknown> | null | undefined) =>
  row ? { id: row.id, reference: row.reference, status: row.status, amount_kobo: row.amount_kobo } : null;

/**
 * Organiser-confirmed withdrawal of matured ticket proceeds to their verified payout account.
 * The request reserves the exact confirmed balance; the bank transfer itself is advanced
 * one bounded step at a time (here, by resumeReference, or by the scheduled worker).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { data: { user }, error } = await getAuthenticatedUser(request);
    if (error || !user) return NextResponse.json({ error: 'Invalid session' }, { status: error?.status || 401 });
    const input = await request.json().catch(() => null);
    if (!input || typeof input !== 'object') return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    if (input.provider !== undefined && input.provider !== 'payluk') return NextResponse.json({ error: 'Invalid payment provider.' }, { status: 400 });
    const { id } = await params;
    const sandbox = paylukEventEnvironment() === 'test';
    if (input.resumeReference !== undefined) {
      if (typeof input.resumeReference !== 'string' || !/^evt-plk-[a-f0-9-]{36}$/.test(input.resumeReference)) {
        return NextResponse.json({ error: 'Invalid withdrawal reference.' }, { status: 400 });
      }
      const withdrawal = await advancePaylukEventWithdrawal(input.resumeReference, user.id, id);
      return NextResponse.json({ success: true, sandbox, withdrawal: publicWithdrawal(withdrawal) });
    }
    const withdrawal = await requestPaylukEventWithdrawal(id, user.id, {
      confirm: input.confirm, expectedAmountKobo: input.expectedAmountKobo,
    });
    return NextResponse.json({ success: true, sandbox, withdrawal: publicWithdrawal(withdrawal) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof EventFinanceError ? error.message : 'The withdrawal could not be confirmed. Refresh its status before retrying.' },
      { status: error instanceof EventFinanceError ? error.status : 503 },
    );
  }
}
