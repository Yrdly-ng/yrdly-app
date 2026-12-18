import { NextResponse } from 'next/server';
import { paylukEventCheckoutEnabled } from '@/lib/events/payluk-event-checkout';
import { paylukEventWithdrawalsEnabled } from '@/lib/events/payluk-event-finance-config';
import { stagedBookingPaymentsEnabled } from '@/lib/bookings/staged-booking-config';
import { deliveryPaymentEnabled, shipbubbleQuoteConfig } from '@/lib/marketplace/shipbubble-quote';

export const dynamic = 'force-dynamic';

/**
 * Which money features this deployment can actually complete. Clients read it to
 * hide options that would otherwise end in "temporarily unavailable". Booleans only:
 * no keys, amounts or provider details.
 */
export function GET() {
  const delivery = shipbubbleQuoteConfig();
  return NextResponse.json({
    paidTickets: paylukEventCheckoutEnabled(),
    eventWithdrawals: paylukEventWithdrawalsEnabled(),
    bookingPayments: stagedBookingPaymentsEnabled(),
    delivery: delivery !== null,
    deliveryPayment: deliveryPaymentEnabled(delivery),
  }, { headers: { 'cache-control': 'public, max-age=60, s-maxage=60' } });
}
