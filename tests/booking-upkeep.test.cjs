const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require('typescript');

function load(file, mocks = {}) {
  const filename = path.resolve(file);
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  const localRequire = id => {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id === 'next/server') return { NextRequest: Request, NextResponse: { json: (body, init) => Response.json(body, init) } };
    return require(id);
  };
  vm.runInNewContext(output, { module, exports: module.exports, require: localRequire, console, Response, Request, Intl, Date,
    Promise, process: { env: { ...mocks.env } } }, { filename });
  return module.exports;
}

const read = file => fs.readFileSync(path.resolve(file), 'utf8');

/** A Supabase stand-in: select queries return `rows`, conditional updates claim once per booking. */
function admin(rows) {
  const claimed = new Set();
  const updates = [];
  const from = () => {
    const state = { update: null, id: null };
    const query = {};
    for (const method of ['select', 'in', 'gt', 'lte', 'order', 'limit']) query[method] = () => query;
    query.eq = (column, value) => { if (column === 'id') state.id = value; return query; };
    query.update = values => { state.update = values; return query; };
    query.maybeSingle = async () => {
      if (!state.update) return { data: null };
      const key = state.id + JSON.stringify(state.update);
      if (claimed.has(key)) return { data: null };
      claimed.add(key); updates.push({ id: state.id, ...state.update });
      return { data: { id: state.id } };
    };
    query.then = (resolve, reject) => Promise.resolve({ data: rows(state) }).then(resolve, reject);
    return query;
  };
  return { client: { from }, updates };
}

function route({ rows = () => [], env = { BOOKING_JOBS_SECRET: 'jobs-secret' } } = {}) {
  const sent = [];
  const db = admin(rows);
  const mod = load('src/app/api/cron/booking-reminders/route.ts', {
    env,
    '@/lib/supabase/supabase-admin': { supabaseAdmin: db.client },
    '@/lib/notifications/server-notification-service': {
      NotificationService: { createNotification: async n => { sent.push(n); return 'n' + sent.length; } },
    },
    '@/lib/telemetry/sentry': { captureWebError() {} },
  });
  const call = (token = 'jobs-secret') => mod.POST(new Request('https://app.yrdly.ng/api/cron/booking-reminders', {
    method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {},
  }));
  return { call, sent, updates: db.updates };
}

const booking = (id, hoursAway) => ({
  id, customer_id: 'customer', appointment_time: new Date(Date.now() + hoursAway * 3_600_000).toISOString(),
  service: { name: 'Haircut' }, business: { name: 'Ade Cuts', owner_id: 'owner' },
});

test('booking upkeep refuses calls without the job secret', async () => {
  const { call, sent } = route();
  assert.equal((await call('wrong')).status, 401);
  assert.equal((await call(null)).status, 401);
  assert.equal((await route({ env: {} }).call('')).status, 401, 'an unset secret never matches');
  assert.equal(sent.length, 0);
});

test('unanswered requests past their time are closed and both sides are told once', async () => {
  let selects = 0;
  const { call, sent, updates } = route({ rows: () => (selects++ === 0 ? [booking('late', -1)] : []) });
  const response = await call();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, expired: 1, reminders2h: 0, reminders24h: 0 });
  assert.equal(updates[0].status, 'cancelled');
  assert.deepEqual(sent.map(n => [n.userId, n.type, n.title, n.relatedType]), [
    ['customer', 'booking_cancelled', 'Booking request expired', 'booking'],
    ['owner', 'booking_cancelled', 'Booking request expired', 'booking'],
  ]);
  assert.match(sent[0].message, /Ade Cuts didn't confirm Haircut/);
});

test('reminders go to both parties and a booking is only claimed once', async () => {
  let selects = 0;
  const rows = () => { selects += 1; return selects === 2 ? [booking('soon', 1)] : selects === 3 ? [booking('tomorrow', 20)] : []; };
  const first = route({ rows });
  const body = await (await first.call()).json();
  assert.deepEqual(body, { success: true, expired: 0, reminders2h: 2, reminders24h: 2 });
  assert.deepEqual(first.sent.map(n => n.title), ['Appointment in 2 hours', 'Appointment in 2 hours', 'Appointment tomorrow', 'Appointment tomorrow']);
  assert.ok(first.sent.every(n => n.type === 'booking_confirmed' && n.relatedId && n.relatedType === 'booking'));
  assert.deepEqual(first.updates, [
    { id: 'soon', reminder_2h_sent: true, reminder_24h_sent: true },
    { id: 'tomorrow', reminder_24h_sent: true },
  ]);
});

test('booking upkeep is scheduled every 15 minutes with its own vault secret', () => {
  const sql = read('supabase/migrations/20261218121000_schedule_booking_reminders.sql');
  assert.match(sql, /cron\.schedule\(\s*'booking-reminders',\s*'\*\/15 \* \* \* \*'/);
  assert.match(sql, /https:\/\/app\.yrdly\.ng\/api\/cron\/booking-reminders/);
  assert.match(sql, /WHERE name = 'yrdly_booking_jobs_secret'/);
  assert.doesNotMatch(sql, /Bearer [0-9a-f]{16,}/, 'no secret value in the migration');
});

test('booking notifications name the change and a new request is not announced twice', () => {
  const actor = read('src/app/api/notifications/actor/route.ts');
  assert.doesNotMatch(actor, /'Booking Updated'/);
  for (const title of ['New booking request', 'Booking confirmed', 'Booking cancelled', 'Missed appointment']) {
    assert.match(actor, new RegExp(`title: '${title}'`));
  }
  assert.match(actor, /eq\('type', 'booking_requested'\)\.eq\('related_id', body\.relatedId\)/);
});

test('bookings run as pay-the-business-directly while online booking payments are off', () => {
  const sql = read('supabase/migrations/20261218120000_booking_pay_direct_while_online_payments_off.sql');
  // Starts on: applying the migration must not change how live bookings are paid.
  assert.match(sql, /online_payments_enabled boolean NOT NULL DEFAULT true/);
  assert.match(sql, /VALUES \(true, true\)/);
  assert.match(sql, /IF NOT private\.booking_online_payments_enabled\(\) THEN RETURN NEW; END IF;\n\s*IF OLD\.quote_id IS NULL/);
  assert.match(sql, /IF NEW\.status = 'confirmed'\n\s*AND private\.booking_online_payments_enabled\(\)/);
  assert.match(sql, /REVOKE ALL ON TABLE private\.booking_payment_settings FROM PUBLIC, anon, authenticated/);
  const checkout = read('src/app/api/bookings/checkout/route.ts');
  assert.match(checkout, /error: 'PAY_BUSINESS_DIRECTLY'/);
  assert.ok(checkout.indexOf("'PAY_BUSINESS_DIRECTLY'") > checkout.indexOf("booking.payment_flow === 'staged_50_50'"),
    'staged bookings keep their own checkout');
});
