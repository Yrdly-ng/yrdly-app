const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

const read = path => readFileSync(path, 'utf8');
// The app targets ES2017+; ES5 output would break instanceof on Error subclasses.
const transpile = path => ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const KEY = 'sb_sandbox_fixture';
const env = { SHIPBUBBLE_DELIVERY_ENABLED: 'true', SHIPBUBBLE_API_KEY: KEY };

function load(path, deps, globals = {}) {
  const exports = {};
  const names = ['exports', 'require', 'process', ...Object.keys(globals)];
  new Function(...names, transpile(path))(exports, name => {
    if (name in deps) return deps[name];
    if (name.startsWith('.') || name.startsWith('@/')) throw new Error('Unstubbed dependency ' + name);
    return require(name);
  }, { env }, ...Object.values(globals));
  return exports;
}

/** A single escrow row and a query builder that applies eq() filters, as PostgREST would. */
function fakeDb(row) {
  const state = { row: structuredClone(row), updates: [] };
  const field = (obj, key) => {
    if (!key.includes('->>')) return obj[key];
    const [column, name] = key.split('->>');
    return obj[column]?.[name];
  };
  const builder = () => {
    const filters = [];
    let patch = null;
    const b = {
      select: () => b,
      eq: (key, value) => { filters.push([key, value]); return b; },
      update: value => { patch = value; return b; },
      maybeSingle: async () => {
        const match = state.row && filters.every(([k, v]) => String(field(state.row, k)) === String(v));
        if (!patch) return { data: match ? structuredClone(state.row) : null, error: null };
        if (!match) return { data: null, error: null };
        state.row = { ...state.row, ...structuredClone(patch) };
        state.updates.push(patch);
        return { data: { id: state.row.id }, error: null };
      },
      then: (resolve, reject) => b.maybeSingle().then(resolve, reject),
    };
    return b;
  };
  // Like postgrest-js, each select() or update() on a table handle starts a fresh request.
  return { state, client: { from: () => ({ select: () => builder().select(), update: value => builder().update(value) }) } };
}

const sizes = {};
new Function('exports', 'process', transpile('src/lib/marketplace/package-sizes.ts'))(sizes, { env: {} });
const categories = {};
new Function('exports', transpile('src/lib/marketplace/shipbubble-categories.ts'))(categories);

function services({ fetch = () => assert.fail('unexpected provider call'), db, escrow, notes = [] } = {}) {
  const quote = load('src/lib/marketplace/shipbubble-quote.ts', { './package-sizes': sizes, './shipbubble-categories': categories }, { fetch });
  const shipments = load('src/lib/marketplace/shipbubble-shipments.ts', {}, { fetch });
  const state = {};
  new Function('exports', transpile('src/lib/payments/payment-state.ts'))(state);
  const admin = { supabaseAdmin: db?.client };
  const cart = load('src/lib/marketplace/business-cart-delivery.ts', { '@/lib/supabase/supabase-admin': admin, './package-sizes': sizes });
  const tracking = load('src/lib/marketplace/shipbubble-tracking.ts', {
    '@/lib/supabase/supabase-admin': admin,
    '@/lib/notifications/server-notification-service': { NotificationService: { createNotification: async n => { notes.push(n); } } },
    './shipbubble-shipments': shipments,
  });
  const dispatch = load('src/lib/marketplace/shipbubble-dispatch.ts', {
    '@/lib/supabase/supabase-admin': admin,
    '@/lib/payments/payluk-service': { PaylukService: { verifyEscrow: async () => escrow } },
    '@/lib/payments/payment-state': state,
    './shipbubble-quote': quote,
    './shipbubble-shipments': shipments,
    './business-cart-delivery': cart,
  });
  return { quote, shipments, tracking, dispatch, cart, notes };
}

const ok = data => new Response(JSON.stringify({ status: 'success', data }));
const provider = { requestToken: 'req-1', serviceCode: 'bubble', courierId: 'bubble-id' };

function paidOrder(quoteModule, overrides = {}) {
  const config = quoteModule.shipbubbleQuoteConfig();
  const token = quoteModule.sealDeliveryQuote(config, {
    buyerId: 'buyer', itemId: 'item', priceKobo: 10_000_000, feeKobo: 400_000, courierName: 'Bubble Express',
    expiresAt: Date.now() + 10 * 60_000, provider, ...overrides.quote,
  });
  return {
    id: 'tx-1', buyer_id: 'buyer', seller_id: 'seller', item_id: 'item', item_type: 'catalog_item', status: 'paid',
    amount: 100000, commission: 3000, payluk_tx_ref: 'pay-token', payluk_escrow_id: 'esc-1',
    metadata: { payluk_fee_mode: 'native_commission_delivery_v1', delivery_fee_kobo: 400_000 },
    delivery_details: { option: 'shipbubble', quote: token, quote_id: 'q', fee_kobo: 400_000, delivery_status: 'awaiting_seller' },
    ...overrides.row,
  };
}
const fundedEscrow = { id: 'esc-1', status: 'ONGOING', amount: 100000, whoPays: 'seller', additionalFee: 4000 };

function shipbubble({ wallet = 999_045, booking } = {}) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    const path = url.split('/shipping/')[1];
    calls.push({ path, body: options.body ? JSON.parse(options.body) : undefined });
    if (path === 'wallet/balance') return ok({ balance: wallet, currency: 'NGN' });
    if (path === 'labels') return booking();
    assert.fail('unexpected ' + path);
  };
  return { fetch, calls };
}

test('tracking links are shown only for public HTTPS pages', () => {
  const { safeTrackingUrl } = services().shipments;
  assert.equal(safeTrackingUrl('https://track.shipbubble.com/SB-1'), 'https://track.shipbubble.com/SB-1');
  for (const bad of ['http://track.shipbubble.com/x', 'https://localhost:5000/orders/tracking/x', 'javascript:alert(1)', 'https://a:b@x.com', 7, null]) {
    assert.equal(safeTrackingUrl(bad), null);
  }
});

test('shipment replies are read defensively', () => {
  const { parseShipment } = services().shipments;
  assert.deepEqual(parseShipment({ order_id: 'SB-6BAD4363F17C', status: 'Picked_Up', tracking_url: 'https://t.example/1', courier: { name: 'Darum NG', tracking_code: '2232' }, payment: { shipping_fee: 630 } }),
    { orderId: 'SB-6BAD4363F17C', status: 'picked_up', trackingUrl: 'https://t.example/1', courierName: 'Darum NG', trackingCode: '2232', deliveryPin: null, pickupPin: null, shippingFeeKobo: 63000 });
  const pins = parseShipment({ order_id: 'SB-1', status: 'pending', courier: { delivery_pin: 4821, pickup_pin: '0093' } });
  assert.deepEqual([pins.deliveryPin, pins.pickupPin], ['4821', '0093']);
  assert.equal(parseShipment({ order_id: 'SB-1', courier: { delivery_pin: '<script>' } }).deliveryPin, null);
  assert.equal(parseShipment({ order_id: '../x', status: 'pending' }), null);
  assert.equal(parseShipment({ order_id: 'SB-1', status: 'lost' }).status, null);
});

test('shipment lookup reads the live list shape (data is the array) and the documented one', async () => {
  const row = { order_id: 'SB-871A0B2ACD1E', status: 'pending', tracking_url: 'https://trackshipment.shipbubble.com/shipment/SB-871A0B2ACD1E' };
  for (const data of [[row], { results: [row] }]) {
    const urls = [];
    const fetch = async url => { urls.push(url); return ok(data); };
    const { shipments } = services({ fetch });
    const found = await shipments.getShipments({ key: KEY }, ['SB-871A0B2ACD1E', 'SB-871A0B2ACD1E', 'bad id']);
    assert.equal(found[0].orderId, 'SB-871A0B2ACD1E');
    assert.deepEqual(urls, ['https://api.shipbubble.com/v1/shipping/labels/list/SB-871A0B2ACD1E']);
  }
});

test('webhook signatures are HMAC-SHA512 of the raw body with the API key, hex or base64', () => {
  const { validShipbubbleSignature } = services().shipments;
  const body = Buffer.from('{"event":"shipment.status.changed"}');
  const digest = createHmac('sha512', KEY).update(body).digest();
  assert.equal(validShipbubbleSignature(KEY, body, digest.toString('hex')), true);
  assert.equal(validShipbubbleSignature(KEY, body, digest.toString('hex').toUpperCase()), true);
  assert.equal(validShipbubbleSignature(KEY, body, digest.toString('base64')), true);
  assert.equal(validShipbubbleSignature(KEY, Buffer.from(body + ' '), digest.toString('hex')), false);
  assert.equal(validShipbubbleSignature('other', body, digest.toString('hex')), false);
  for (const bad of [null, '', 'abc', digest.toString('hex').slice(2)]) assert.equal(validShipbubbleSignature(KEY, body, bad), false);
});

test('delivery only moves forward; late or repeated events are ignored', () => {
  const { advancesDelivery } = services().tracking;
  assert.equal(advancesDelivery('pending', 'picked_up'), true);
  assert.equal(advancesDelivery('in_transit', 'completed'), true);
  assert.equal(advancesDelivery('picked_up', 'confirmed'), false);
  assert.equal(advancesDelivery('in_transit', 'in_transit'), false);
  assert.equal(advancesDelivery('completed', 'cancelled'), false);
  assert.equal(advancesDelivery('in_transit', 'cancelled'), true);
  for (const unbooked of ['awaiting_seller', 'booking', 'needs_review', 'cancelled', undefined]) {
    assert.equal(advancesDelivery(unbooked, 'completed'), false);
  }
});

test('the seller books the exact courier the buyer paid for, once', async () => {
  const sb = shipbubble({ booking: () => ok({ order_id: 'SB-1', status: 'pending', tracking_url: 'https://t.example/SB-1', courier: { name: 'Bubble Express' }, payment: { shipping_fee: 4000 } }) });
  const base = services({ fetch: sb.fetch });
  const db = fakeDb(paidOrder(base.quote));
  const { dispatch } = services({ fetch: sb.fetch, db, escrow: fundedEscrow });
  assert.deepEqual(await dispatch.requestCourierPickup('tx-1', 'seller'), { status: 200 });
  assert.deepEqual(sb.calls.find(c => c.path === 'labels').body, { request_token: 'req-1', service_code: 'bubble', courier_id: 'bubble-id' });
  const details = db.state.row.delivery_details;
  assert.equal(details.delivery_status, 'pending');
  assert.equal(details.shipment_id, 'SB-1');
  assert.equal(details.charged_kobo, 400_000);
  assert.equal(details.review_reason, undefined);
  assert.equal(db.state.updates[0].delivery_details.delivery_status, 'booking');
  // A second request does not book again.
  assert.deepEqual(await dispatch.requestCourierPickup('tx-1', 'seller'), { status: 200 });
  assert.equal(sb.calls.filter(c => c.path === 'labels').length, 1);
});

test('only the seller of a paid, funded, waiting order can book', async () => {
  const sb = shipbubble({ booking: () => assert.fail('must not book') });
  const base = services({ fetch: sb.fetch });
  const cases = [
    [{ row: { status: 'pending' } }, fundedEscrow, 409],
    [{ row: { delivery_details: { option: 'face_to_face' } } }, fundedEscrow, 404],
    [{}, { ...fundedEscrow, status: 'PENDING' }, 409],
    [{}, { ...fundedEscrow, additionalFee: 0 }, 409],
  ];
  for (const [overrides, escrow, status] of cases) {
    const db = fakeDb(paidOrder(base.quote, overrides));
    const { dispatch } = services({ fetch: sb.fetch, db, escrow });
    assert.equal((await dispatch.requestCourierPickup('tx-1', 'seller')).status, status, JSON.stringify(overrides));
    assert.deepEqual(db.state.updates, [], 'no state change');
  }
  const db = fakeDb(paidOrder(base.quote));
  assert.equal((await services({ fetch: sb.fetch, db, escrow: fundedEscrow }).dispatch.requestCourierPickup('tx-1', 'someone-else')).status, 404);
});

test('a tampered or stale quote goes to support instead of booking', async () => {
  const sb = shipbubble({ booking: () => assert.fail('must not book') });
  const base = services({ fetch: sb.fetch });
  const tampered = fakeDb(paidOrder(base.quote, { row: { metadata: { payluk_fee_mode: 'native_commission_delivery_v1', delivery_fee_kobo: 100 } } }));
  assert.equal((await services({ fetch: sb.fetch, db: tampered, escrow: fundedEscrow }).dispatch.requestCourierPickup('tx-1', 'seller')).status, 409);
  assert.equal(tampered.state.row.delivery_details.review_reason, 'quote_invalid');
  const stale = fakeDb(paidOrder(base.quote, { quote: { expiresAt: Date.now() - 7 * 24 * 60 * 60_000 } }));
  assert.equal((await services({ fetch: sb.fetch, db: stale, escrow: fundedEscrow }).dispatch.requestCourierPickup('tx-1', 'seller')).status, 409);
  assert.equal(stale.state.row.delivery_details.review_reason, 'quote_expired');
});

test('a business order books from a quote for the exact cart version it was paid with', async () => {
  const booking = () => ok({ order_id: 'SB-9', status: 'pending', payment: { shipping_fee: 4000 } });
  const base = services();
  const order = quote => paidOrder(base.quote, { quote: { itemId: quote }, row: {
    item_id: 'order-1', item_type: 'business_order',
    metadata: { payluk_fee_mode: 'native_commission_delivery_v1', delivery_fee_kobo: 400_000, cart_id: 'cart-1', cart_version: 'v2' },
  } });
  assert.equal(base.cart.deliveryItemKey(order('x')), 'cart:cart-1:v2');
  assert.equal(base.cart.deliveryItemKey({ item_id: 'item', item_type: 'catalog_item' }), 'item');
  assert.equal(base.cart.deliveryItemKey({ item_id: 'o', item_type: 'business_order', metadata: {} }), 'order:o');

  for (const [itemId, status] of [['cart:cart-1:v1', 409], ['order-1', 409], ['cart:cart-1:v2', 200]]) {
    const sb = shipbubble({ booking });
    const db = fakeDb(order(itemId));
    const { dispatch } = services({ fetch: sb.fetch, db, escrow: fundedEscrow });
    assert.equal((await dispatch.requestCourierPickup('tx-1', 'seller')).status, status, itemId);
    assert.equal(sb.calls.filter(c => c.path === 'labels').length, status === 200 ? 1 : 0);
  }
});

test('a short wallet pauses booking without locking the order', async () => {
  const sb = shipbubble({ wallet: 3999, booking: () => assert.fail('must not book') });
  const base = services({ fetch: sb.fetch });
  const db = fakeDb(paidOrder(base.quote));
  assert.equal((await services({ fetch: sb.fetch, db, escrow: fundedEscrow }).dispatch.requestCourierPickup('tx-1', 'seller')).status, 503);
  assert.equal(db.state.row.delivery_details.delivery_status, 'awaiting_seller');
});

test('a refused or unconfirmed booking is held for support, never retried blindly', async () => {
  for (const [booking, reason] of [
    [() => new Response(JSON.stringify({ status: 'failed', message: 'Request token expired' }), { status: 400 }), 'booking_rejected'],
    [() => new Response('upstream', { status: 502 }), 'booking_uncertain'],
    [() => { throw new TypeError('network'); }, 'booking_uncertain'],
    [() => ok({ status: 'pending' }), 'booking_uncertain'],
  ]) {
    const sb = shipbubble({ booking });
    const base = services({ fetch: sb.fetch });
    const db = fakeDb(paidOrder(base.quote));
    const { dispatch } = services({ fetch: sb.fetch, db, escrow: fundedEscrow });
    assert.equal((await dispatch.requestCourierPickup('tx-1', 'seller')).status, 502);
    assert.equal(db.state.row.delivery_details.delivery_status, 'needs_review');
    assert.equal(db.state.row.delivery_details.review_reason, reason);
    assert.equal((await dispatch.requestCourierPickup('tx-1', 'seller')).status, 409);
    assert.equal(sb.calls.filter(c => c.path === 'labels').length, 1);
  }
});

test('a wallet charge above the quote is flagged for support', async () => {
  const sb = shipbubble({ booking: () => ok({ order_id: 'SB-2', status: 'pending', payment: { shipping_fee: 4500 } }) });
  const base = services({ fetch: sb.fetch });
  const db = fakeDb(paidOrder(base.quote));
  await services({ fetch: sb.fetch, db, escrow: fundedEscrow }).dispatch.requestCourierPickup('tx-1', 'seller');
  assert.equal(db.state.row.delivery_details.review_reason, 'charged_more_than_quote');
  assert.equal(db.state.row.delivery_details.shipment_id, 'SB-2');
});

test('the claim window starts only when the courier delivers; the buyer is told at pickup and delivery', async () => {
  const base = services();
  const db = fakeDb(paidOrder(base.quote, { row: { delivery_details: { option: 'shipbubble', shipment_id: 'SB-1', delivery_status: 'pending' } } }));
  const notes = [];
  const { tracking } = services({ db, notes });
  assert.equal(await tracking.syncShipment({ orderId: 'SB-1', status: 'picked_up', trackingUrl: 'https://t.example/1' }), 'updated');
  // Collection is progress only: the seller's claim window counts from shipped_at.
  assert.equal(db.state.row.status, 'paid');
  assert.equal(db.state.row.shipped_at, undefined);
  assert.equal(db.state.row.delivery_details.tracking_url, 'https://t.example/1');
  assert.equal(await tracking.syncShipment({ orderId: 'SB-1', status: 'picked_up', trackingUrl: null }), 'unchanged');
  assert.equal(await tracking.syncShipment({ orderId: 'SB-1', status: 'confirmed', trackingUrl: null }), 'unchanged');
  assert.equal(await tracking.syncShipment({ orderId: 'SB-1', status: 'completed', trackingUrl: null }), 'updated');
  // Delivery hands over to the buyer: shipped starts the 48-hour window, and escrow is still
  // released only by the buyer's confirmation or that window, never by the courier itself.
  assert.equal(db.state.row.status, 'shipped');
  assert.ok(db.state.row.shipped_at);
  assert.equal(db.state.row.delivery_details.delivery_status, 'completed');
  assert.deepEqual(notes.map(n => n.title), ['Order on its way', 'Order delivered']);
  assert.equal(await tracking.syncShipment({ orderId: 'SB-404', status: 'completed', trackingUrl: null }), 'not_found');
});

test('a courier cancellation is recorded for support and the buyer is told', async () => {
  const base = services();
  const db = fakeDb(paidOrder(base.quote, { row: { delivery_details: { option: 'shipbubble', shipment_id: 'SB-1', delivery_status: 'confirmed' } } }));
  const notes = [];
  assert.equal(await services({ db, notes }).tracking.syncShipment({ orderId: 'SB-1', status: 'cancelled', trackingUrl: null }), 'updated');
  assert.equal(db.state.row.status, 'paid');
  assert.equal(db.state.row.delivery_details.review_reason, 'courier_cancelled');
  assert.equal(notes[0].title, 'Delivery cancelled');
});

test('routes: signed webhook, seller-only pickup, buyer or seller refresh, no manual shipping', () => {
  const hook = read('src/app/api/webhooks/shipbubble/route.ts');
  assert.match(hook, /validShipbubbleSignature\(config\.key, body, request\.headers\.get\('x-ship-signature'\)\)/);
  assert.ok(hook.indexOf('validShipbubbleSignature(') < hook.indexOf('JSON.parse('));
  assert.match(hook, /body\.length > 64 \* 1024/);
  assert.doesNotMatch(hook, /^export (?!async function POST|const maxDuration)/m);
  const pickup = read('src/app/api/transactions/[id]/delivery/pickup/route.ts');
  assert.match(pickup, /requestCourierPickup\(id\.data, user\.id\)/);
  assert.match(pickup, /consume_rate_limit/);
  const refresh = read('src/app/api/transactions/[id]/delivery/route.ts');
  assert.match(refresh, /tx\.buyer_id !== user\.id && tx\.seller_id !== user\.id/);
  assert.match(refresh, /user\.id === tx\.buyer_id \? shipment\.deliveryPin : shipment\.pickupPin/);
  for (const file of ['src/lib/marketplace/shipbubble-dispatch.ts', 'src/lib/marketplace/shipbubble-tracking.ts']) {
    assert.doesNotMatch(read(file), /Pin|_pin/, file + ' must not store courier PINs');
  }
  const status = read('src/app/api/transactions/[id]/status/route.ts');
  assert.match(status, /if \(shipping && initial\.delivery_details\?\.option === 'shipbubble'\)/);
  for (const file of ['src/app/api/transactions/[id]/claim/route.ts', 'src/app/api/payluk/claim-funds/route.ts', 'src/app/api/cron/auto-release/route.ts']) {
    assert.match(read(file), /shipped_at/, file + ' counts the claim window from shipped_at');
  }
});

test('buyers and sellers never receive the sealed quote, support notes or provider references', () => {
  const view = {};
  new Function('exports', transpile('src/lib/marketplace/delivery-view.ts'))(view);
  const shown = view.publicDeliveryDetails({
    option: 'shipbubble', quote: 'sealed', quote_id: 'q', delivery_status: 'pending', courier_name: 'Bubble Express', fee_kobo: 93100,
    shipment_id: 'SB-1', tracking_url: 'https://trackshipment.shipbubble.com/shipment/SB-1', review_reason: 'x', review_note: 'y',
    shipment_id_unsaved: 'SB-2', charged_kobo: 93100, booked_at: '2026-12-08T18:29:26.000Z',
  });
  assert.deepEqual(Object.keys(shown).sort(), ['booked', 'booked_at', 'courier_name', 'delivery_status', 'fee_kobo', 'option', 'status_updated_at', 'tracking_url']);
  assert.equal(shown.booked, true);
  assert.equal(view.publicDeliveryDetails({ option: 'shipbubble', tracking_url: 'javascript:alert(1)' }).tracking_url, null);
  const meetup = { option: 'face_to_face' };
  assert.equal(view.publicDeliveryDetails(meetup), meetup);
  for (const route of ['src/app/api/transactions/[id]/route.ts', 'src/app/api/transactions/route.ts']) {
    assert.match(read(route), /publicDeliveryDetails\(/, route);
  }
});

test('the order page shows the courier card and hides manual hand-over for courier orders', () => {
  const page = read('src/app/(app)/transactions/[transactionId]/page.tsx');
  assert.match(page, /const canMarkSent = !courierDelivery && isSeller/);
  assert.match(page, /<CourierDeliveryCard/);
  const card = read('src/components/escrow/CourierDeliveryCard.tsx');
  assert.match(card, /const canRequestPickup = role === 'seller' && paid && status === 'awaiting_seller';/);
  assert.match(card, /\/api\/transactions\/\$\{transactionId\}\/delivery\/pickup/);
  assert.match(card, /rel="noopener noreferrer"/);
});

function supportModule(fetch, db) {
  const { quote, shipments, cart } = services({ fetch, db });
  return load('src/lib/marketplace/shipbubble-support.ts', {
    '@/lib/supabase/supabase-admin': { supabaseAdmin: db?.client },
    './package-sizes': sizes, './shipbubble-quote': quote, './shipbubble-shipments': shipments,
    './business-cart-delivery': cart,
  });
}

test('support sees why an order is held and only the actions that are safe for it', () => {
  const { supportActions, supportReason } = supportModule();
  const now = Date.parse('2026-12-08T18:00:00Z');
  const tx = (status, details) => ({ status, delivery_details: { option: 'shipbubble', ...details } });
  assert.deepEqual(supportActions(tx('paid', { delivery_status: 'needs_review', review_reason: 'booking_uncertain' }), now),
    { reason: 'booking_uncertain', attach: true, confirmNotBooked: true, rebook: false, clear: false });
  assert.deepEqual(supportActions(tx('paid', { delivery_status: 'needs_review', review_reason: 'confirmed_not_booked' }), now),
    { reason: 'confirmed_not_booked', attach: false, confirmNotBooked: false, rebook: true, clear: false });
  assert.equal(supportActions(tx('paid', { delivery_status: 'cancelled', review_reason: 'courier_cancelled' }), now).rebook, true);
  assert.equal(supportActions(tx('disputed', { delivery_status: 'cancelled', review_reason: 'courier_cancelled' }), now).rebook, false);
  assert.equal(supportActions(tx('paid', { delivery_status: 'pending', review_reason: 'charged_more_than_quote' }), now).clear, true);
  assert.equal(supportReason({ option: 'shipbubble', delivery_status: 'booking', booking_started_at: '2026-12-08T17:58:00Z' }, now), null);
  assert.equal(supportReason({ option: 'shipbubble', delivery_status: 'booking', booking_started_at: '2026-12-08T17:50:00Z' }, now), 'booking_stalled');
  assert.equal(supportReason({ option: 'shipbubble', delivery_status: 'in_transit' }, now), null);
  assert.equal(supportReason({ option: 'face_to_face', review_reason: 'x' }, now), null);
});

test('support attaches a shipment found on Ship Bubble, or confirms none exists', async () => {
  const base = services();
  const uncertain = { option: 'shipbubble', delivery_status: 'needs_review', review_reason: 'booking_uncertain', quote: 'sealed' };
  const fetch = async url => {
    assert.match(url, /labels\/list\/SB-9$/);
    return ok([{ order_id: 'SB-9', status: 'confirmed', tracking_url: 'https://trackshipment.shipbubble.com/shipment/SB-9', courier: { name: 'Bubble Express' } }]);
  };
  const db = fakeDb(paidOrder(base.quote, { row: { delivery_details: uncertain } }));
  const support = supportModule(fetch, db);
  const config = base.quote.shipbubbleQuoteConfig();
  assert.equal((await support.attachShipment(config, 'tx-1', '../etc', 'admin')).status, 400);
  assert.deepEqual(await support.attachShipment(config, 'tx-1', 'SB-9', 'admin'), { status: 200 });
  assert.equal(db.state.row.delivery_details.shipment_id, 'SB-9');
  assert.equal(db.state.row.delivery_details.delivery_status, 'confirmed');
  assert.equal(db.state.row.delivery_details.review_reason, null);
  assert.equal(db.state.row.delivery_details.support.by, 'admin');

  const db2 = fakeDb(paidOrder(base.quote, { row: { delivery_details: uncertain } }));
  const support2 = supportModule(undefined, db2);
  assert.deepEqual(await support2.confirmNotBooked('tx-1', 'admin'), { status: 200 });
  assert.equal(db2.state.row.delivery_details.review_reason, 'confirmed_not_booked');
  assert.equal((await support2.confirmNotBooked('tx-1', 'admin')).status, 409);
});

test('support rebooks only from a fresh quote for the same buyer and item; the buyer is not charged again', async () => {
  const booked = [];
  const fetch = async (url, options) => {
    booked.push(JSON.parse(options.body));
    return ok({ order_id: 'SB-NEW', status: 'pending', payment: { shipping_fee: 1200 } });
  };
  const base = services();
  const config = base.quote.shipbubbleQuoteConfig();
  const cancelled = { option: 'shipbubble', delivery_status: 'cancelled', review_reason: 'courier_cancelled', shipment_id: 'SB-OLD', quote: 'old', fee_kobo: 400_000 };
  const db = fakeDb(paidOrder(base.quote, { row: { delivery_details: cancelled } }));
  const support = supportModule(fetch, db);
  const fresh = (over = {}) => base.quote.sealDeliveryQuote(config, {
    buyerId: 'buyer', itemId: 'item', priceKobo: 10_000_000, feeKobo: 120_000, courierName: 'Richard Express',
    expiresAt: Date.now() + 60_000, provider: { requestToken: 'req-2', serviceCode: 'rich', courierId: 'rich-id' }, ...over,
  });
  assert.equal((await support.rebook(config, 'tx-1', fresh({ buyerId: 'someone' }), 'admin')).status, 409);
  assert.equal((await support.rebook(config, 'tx-1', fresh({ expiresAt: Date.now() - 1 }), 'admin')).status, 409);
  assert.equal(booked.length, 0);
  const result = await support.rebook(config, 'tx-1', fresh(), 'admin');
  assert.deepEqual(result, { status: 200, data: { shipmentId: 'SB-NEW' } });
  assert.deepEqual(booked, [{ request_token: 'req-2', service_code: 'rich', courier_id: 'rich-id' }]);
  const d = db.state.row.delivery_details;
  assert.equal(d.shipment_id, 'SB-NEW');
  assert.equal(d.previous_shipment_id, 'SB-OLD');
  assert.equal(d.charged_kobo, 120_000);
  assert.equal(d.fee_kobo, 400_000, 'the buyer\'s paid fee is unchanged');
  assert.equal(d.review_reason, null);
  assert.equal(db.state.row.metadata.delivery_fee_kobo, 400_000);
  assert.equal((await support.rebook(config, 'tx-1', fresh(), 'admin')).status, 409, 'not rebookable once booked');
});

test('a rebooking needs the sealed delivery address; old quotes without it ask support to contact the buyer', async () => {
  const base = services();
  const config = base.quote.shipbubbleQuoteConfig();
  const db = fakeDb(paidOrder(base.quote, { row: { delivery_details: undefined } }));
  db.state.row.delivery_details = { option: 'shipbubble', delivery_status: 'cancelled', review_reason: 'courier_cancelled',
    quote: base.quote.sealDeliveryQuote(config, { buyerId: 'buyer', itemId: 'item', priceKobo: 1, feeKobo: 1, courierName: 'x', expiresAt: 1, provider }) };
  const result = await supportModule(undefined, db).requote(config, 'tx-1');
  assert.equal(result.status, 409);
  assert.match(result.error, /address is not on record/);
  assert.match(read('src/lib/marketplace/delivery-quote-response.ts'), /expiresAt, provider, recipient: request.receiver,/);
});

test('admin delivery tools are admin-only, listed on the dashboard and counted', () => {
  for (const file of ['src/app/api/admin/deliveries/route.ts', 'src/app/api/admin/deliveries/[id]/route.ts']) {
    assert.match(read(file), /requireReportAdmin\(request\)/, file);
  }
  assert.match(read('src/lib/admin/admin-sections.ts'), /href: "\/admin\/deliveries"[^}]*countKey: "deliveries"/);
  assert.match(read('src/app/api/admin/overview/route.ts'), /count\("escrow_transactions"/);
  assert.match(read('src/app/(app)/admin/deliveries/page.tsx'), /The buyer is not charged again/);
});

test('cart checkout charges the sealed cart quote as a Payluk additional fee, and only for that cart', () => {
  const route = read('src/app/api/business-cart/checkout/route.ts');
  assert.match(route, /delivery\.itemId !== cartQuoteKey\(cartId, cart\.cart_version\)/);
  assert.match(route, /delivery\.buyerId !== user\.id/);
  assert.match(route, /if \(delivery && delivery\.expiresAt <= Date\.now\(\)\) return newQuote\(\);/);
  // The seller-visible order row never gets the sealed quote.
  assert.match(route, /p_delivery_details: publicDelivery/);
  assert.doesNotMatch(route.slice(route.indexOf('const publicDelivery'), route.indexOf('} : { option: \'face_to_face\' };')), /quote:/);
  assert.match(route, /escrow_transactions_shipbubble_quote_id/);
  assert.match(route, /if \(subtotalKobo !== delivery\.priceKobo\) \{[\s\S]*?abandon_checkout_reservation/);
  assert.match(route, /payluk_fee_mode: DELIVERY_FEE_MODE, delivery_fee_kobo: delivery\.feeKobo/);
  assert.match(route, /addAdditionalFee\(escrow\.paymentToken, delivery\.feeKobo \/ 100/);
  assert.match(route, /verifyEscrow\(escrow\.paymentToken[\s\S]*?paylukAmountsMatch/);
  assert.match(route, /delivery_fee: delivery\.feeKobo \/ 100, total_amount: totalAmount/);
  // A started checkout cannot switch delivery terms.
  assert.match(route, /different delivery choice/);
});

test('a low Ship Bubble wallet is logged as an error so it can alert someone', () => {
  const route = read('src/app/api/webhooks/shipbubble/route.ts');
  assert.match(route, /type === 'wallet\.threshold\.alert' \? console\.error : console\.warn/);
});
