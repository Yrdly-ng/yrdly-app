import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { NotificationService } from '@/lib/notifications/server-notification-service';
import { captureWebError } from '@/lib/telemetry/sentry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const HOUR_MS = 3_600_000;
const BATCH = 50;

/**
 * Booking upkeep, called every 15 minutes by Supabase Cron (see the booking reminders migration):
 * - reminds both parties a day and two hours before a confirmed appointment;
 * - cancels requests the business never answered once their time has passed, and tells both sides.
 * Each step claims a booking with a conditional update first, so overlapping runs never notify twice.
 * Notifications reuse the booking_confirmed and booking_cancelled types every app version can open.
 */
function authorized(request: NextRequest) {
  const header = request.headers.get('authorization');
  return [process.env.BOOKING_JOBS_SECRET, process.env.CRON_SECRET]
    .some((secret) => !!secret && header === `Bearer ${secret}`);
}

type BookingRow = {
  id: string;
  customer_id: string;
  appointment_time: string;
  service: { name: string | null } | { name: string | null }[] | null;
  business: { name: string | null; owner_id: string | null } | { name: string | null; owner_id: string | null }[] | null;
};

const one = <T,>(value: T | T[] | null): T | null => (Array.isArray(value) ? value[0] ?? null : value);

function lagosTime(iso: string) {
  return new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  }).format(new Date(iso));
}

const SELECT = 'id, customer_id, appointment_time, service:service_offerings(name), business:businesses(name, owner_id)';

async function notifyBoth(booking: BookingRow, type: 'booking_confirmed' | 'booking_cancelled', title: string,
  customerMessage: string, providerMessage: string) {
  const business = one(booking.business);
  const sends = [
    NotificationService.createNotification({
      userId: booking.customer_id, type, title, message: customerMessage,
      relatedId: booking.id, relatedType: 'booking', data: { bookingId: booking.id },
    }),
  ];
  if (business?.owner_id) {
    sends.push(NotificationService.createNotification({
      userId: business.owner_id, type, title, message: providerMessage,
      relatedId: booking.id, relatedType: 'booking', data: { bookingId: booking.id },
    }));
  }
  const results = await Promise.allSettled(sends);
  return results.filter((result) => result.status === 'fulfilled').length;
}

async function sendReminders(window: '24h' | '2h', now: number) {
  const column = window === '24h' ? 'reminder_24h_sent' : 'reminder_2h_sent';
  const from = new Date(now).toISOString();
  // The 24 h reminder is for appointments more than 2 hours away; closer ones get the 2 h reminder only.
  const lower = window === '24h' ? new Date(now + 2 * HOUR_MS).toISOString() : from;
  const upper = new Date(now + (window === '24h' ? 24 : 2) * HOUR_MS).toISOString();
  const { data, error } = await supabaseAdmin.from('bookings').select(SELECT)
    .eq('status', 'confirmed').eq(column, false).gt('appointment_time', lower).lte('appointment_time', upper)
    .order('appointment_time').limit(BATCH);
  if (error) throw error;
  let sent = 0;
  for (const booking of (data ?? []) as unknown as BookingRow[]) {
    const { data: claimed, error: claimError } = await supabaseAdmin.from('bookings')
      .update(window === '2h' ? { reminder_2h_sent: true, reminder_24h_sent: true } : { reminder_24h_sent: true })
      .eq('id', booking.id).eq('status', 'confirmed').eq(column, false).select('id').maybeSingle();
    if (claimError || !claimed) continue;
    const service = one(booking.service)?.name || 'your appointment';
    const business = one(booking.business)?.name || 'the business';
    const when = lagosTime(booking.appointment_time);
    const title = window === '24h' ? 'Appointment tomorrow' : 'Appointment in 2 hours';
    sent += await notifyBoth(booking, 'booking_confirmed', title,
      `Reminder: ${service} with ${business}, ${when}.`,
      `Reminder: you have a booking for ${service}, ${when}.`);
  }
  return sent;
}

async function expireUnansweredRequests(now: number) {
  const { data, error } = await supabaseAdmin.from('bookings').select(SELECT)
    .eq('status', 'requested').in('payment_status', ['unpaid', 'failed'])
    .lte('appointment_time', new Date(now).toISOString())
    .order('appointment_time').limit(BATCH);
  if (error) throw error;
  let expired = 0;
  for (const booking of (data ?? []) as unknown as BookingRow[]) {
    const { data: claimed, error: claimError } = await supabaseAdmin.from('bookings')
      .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
      .eq('id', booking.id).eq('status', 'requested').select('id').maybeSingle();
    // A booking with a checkout still in progress is refused by the database and left for support.
    if (claimError || !claimed) continue;
    expired += 1;
    const service = one(booking.service)?.name || 'your booking';
    const business = one(booking.business)?.name || 'The business';
    const when = lagosTime(booking.appointment_time);
    await notifyBoth(booking, 'booking_cancelled', 'Booking request expired',
      `${business} didn't confirm ${service} for ${when} in time, so the request has closed. You can book another time.`,
      `A booking request for ${service} on ${when} closed because it wasn't confirmed before the appointment time.`);
  }
  return expired;
}

async function run(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const now = Date.now();
  try {
    const [expired, reminders2h, reminders24h] = [
      await expireUnansweredRequests(now),
      await sendReminders('2h', now),
      await sendReminders('24h', now),
    ];
    return NextResponse.json({ success: true, expired, reminders2h, reminders24h });
  } catch (error) {
    captureWebError(error, { operation: 'cron.booking_reminders' });
    return NextResponse.json({ error: 'Booking upkeep failed' }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
