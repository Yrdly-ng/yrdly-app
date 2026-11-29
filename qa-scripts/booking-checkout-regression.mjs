// Staging-only booking checkout regression. No payment provider is called.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { readQaEnv, readOutput, createAdminClient, QA_PREFIX } from './qa-common.mjs';

const { env, projectRef } = await readQaEnv();
assert.equal(projectRef, 'jxgpvvehajxegeeozlnl');
await mkdir('.qa-artifacts', { recursive: true });
const seed = await readOutput();
const admin = createAdminClient(env);
const businessId = randomUUID(), serviceId = randomUUID(), bookingId = randomUUID();
const appointment = new Date();
appointment.setUTCDate(appointment.getUTCDate() + 1);
appointment.setUTCHours(8, 0, 0, 0);
const results = [];
const ok = r => { if (r.error) throw new Error(`QA database operation failed (${r.error.code}): ${r.error.message}`); return r.data; };
const check = async (name, run) => { await run(); results.push({ name, passed: true }); console.log(`PASS ${name}`); };
const reserve = (buyer = seed.users.buyer, type = 'full') => admin.rpc('reserve_booking_checkout', { p_booking_id: bookingId, p_buyer_id: buyer, p_type: type });
try {
  const owner = ok(await admin.auth.admin.getUserById(seed.users.organizer)).user;
  assert.equal(owner.user_metadata.qa_prefix, QA_PREFIX);
  ok(await admin.from('businesses').insert({ id: businessId, owner_id: seed.users.organizer, name: `${QA_PREFIX} Booking Acceptance`, category: 'Other', location: { state: 'Lagos' }, mode: 'service', is_active: true, moderation_status: 'approved' }));
  ok(await admin.from('service_offerings').insert({ id: serviceId, business_id: businessId, name: `${QA_PREFIX} full-payment service`, price: 1234.56, duration_minutes: 60, is_active: true, requires_full_payment: true, deposit_required: true, deposit_amount: 1000 }));
  ok(await admin.from('provider_availability').insert({ business_id: businessId, staff_id: null, day_of_week: appointment.getUTCDay(), is_available: true, start_time: '09:00', end_time: '17:00' }));
  ok(await admin.from('bookings').insert({ id: bookingId, customer_id: seed.users.buyer, business_id: businessId, service_id: serviceId, appointment_time: appointment.toISOString(), end_time: new Date(appointment.getTime()+3600000).toISOString(), status: 'requested' }));
  await check('checkout rejects another buyer and a deposit downgrade', async () => {
    assert.equal((await reserve(seed.users.seller)).error?.message, 'booking_not_found');
    assert.equal((await reserve(seed.users.buyer, 'deposit')).error?.message, 'booking_payment_type_mismatch');
  });
  await check('checkout cannot begin before business acceptance', async () => {
    assert.match((await reserve()).error?.message || '', /Wait for the business to accept/);
    assert.equal(ok(await admin.from('escrow_transactions').select('id').eq('item_type','booking').eq('item_id',bookingId)).length, 0);
    assert.equal(ok(await admin.from('booking_payments').select('id').eq('booking_id',bookingId)).length, 0);
  });
  await check('business owner acceptance records the immutable price and staged terms', async () => {
    const client = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const { error } = await client.auth.signInWithPassword({ email: env.QA_ORGANIZER_EMAIL, password: env.QA_ORGANIZER_PASSWORD });
    if (error) throw new Error(`QA organizer sign-in failed: ${error.message}`);
    const booking = ok(await client.rpc('accept_service_booking', { p_booking_id: bookingId }));
    assert.equal(booking.id, bookingId); assert.equal(booking.status, 'confirmed');
    assert.equal(Number(booking.agreed_price), 1234.56); assert.ok(booking.accepted_at);
    assert.equal(booking.accepted_by, seed.users.organizer); assert.equal(booking.payment_flow, 'staged_50_50');
    await client.auth.signOut();
  });
  await check('staged checkout remains closed without creating a payment order', async () => {
    assert.match((await reserve()).error?.message || '', /Staged service checkout is not available yet/);
    assert.equal(ok(await admin.from('escrow_transactions').select('id').eq('item_type','booking').eq('item_id',bookingId)).length, 0);
    assert.equal(ok(await admin.from('booking_payments').select('id').eq('booking_id',bookingId)).length, 0);
    const booking = ok(await admin.from('bookings').select('status,payment_status,payment_flow,agreed_price').eq('id',bookingId).single());
    assert.equal(booking.status, 'confirmed'); assert.equal(booking.payment_status, 'unpaid');
    assert.equal(booking.payment_flow, 'staged_50_50'); assert.equal(Number(booking.agreed_price), 1234.56);
  });
  await check('anonymous callers cannot reserve booking checkout', async () => {
    const client = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    assert.equal((await client.rpc('reserve_booking_checkout', { p_booking_id: bookingId, p_buyer_id: seed.users.buyer })).error?.code, '42501');
  });
} finally {
  ok(await admin.from('booking_payments').delete().eq('booking_id',bookingId));
  ok(await admin.from('escrow_transactions').delete().eq('item_type','booking').eq('item_id',bookingId));
  ok(await admin.from('bookings').delete().eq('id',bookingId));
  ok(await admin.from('service_offerings').delete().eq('id',serviceId));
  ok(await admin.from('provider_availability').delete().eq('business_id',businessId));
  ok(await admin.from('businesses').delete().eq('id',businessId));
  await writeFile('.qa-artifacts/booking-checkout-regression.json', JSON.stringify({ projectRef, checkedAt: new Date().toISOString(), results }, null, 2), { mode: 0o600 });
}
