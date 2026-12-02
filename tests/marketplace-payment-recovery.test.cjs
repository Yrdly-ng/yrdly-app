const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function routeFixture({ funded = true, amountMatches = true, status = 'pending', userId = 'seller' } = {}) {
  const tx = {
    buyer_id: 'buyer', seller_id: 'seller', status, amount: 1200, commission: 36,
    metadata: { payluk_fee_mode: 'native_commission_v1' }, payment_provider: 'payluk',
    payluk_tx_ref: 'token-1', payluk_escrow_id: 'escrow-1',
  };
  const calls = { verify: 0, apply: 0, shippedNotice: 0 };
  const admin = {
    from(table) {
      let mode = 'select', payload = null;
      const q = {
        select() { if (!payload) mode = 'select'; return q; },
        update(value) { mode = 'update'; payload = value; return q; },
        eq() { return q; },
        maybeSingle: async () => {
          if (table === 'users') return { data: { name: 'Seller' }, error: null };
          return { data: mode === 'update' ? (Object.assign(tx, payload), { id: 'tx-1' }) : { ...tx }, error: null };
        },
        single: async () => ({ data: { name: 'Seller' }, error: null }),
      };
      return q;
    },
  };
  const code = ts.transpileModule(
    fs.readFileSync('src/app/api/transactions/[id]/status/route.ts', 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText;
  const module = { exports: {} };
  const response = { json: (body, init = {}) => ({ body, status: init.status || 200 }) };
  const dependencies = {
    'next/server': { NextResponse: response },
    '@/lib/supabase/supabase-server': { getAuthenticatedUser: async () => ({ data: { user: { id: userId } }, error: null }) },
    '@/lib/notifications/server-notification-service': { NotificationService: {
      createItemShippedNotification: async () => { calls.shippedNotice++; },
      createDeliveryConfirmedNotification: async () => {},
    } },
    '@/lib/supabase/supabase-admin': { supabaseAdmin: admin },
    '@/lib/payments/payluk-service': { PaylukService: { verifyEscrow: async token => {
      calls.verify++; assert.equal(token, 'token-1');
      return { id: 'escrow-1', paymentToken: 'token-1', status: funded ? 'ONGOING' : 'PENDING',
        state: funded ? 'OPENED' : 'AWAITING_PAYMENT', environment: 'live', amount: 1200, whoPays: 'seller', additionalFee: 0 };
    } } },
    '@/lib/payments/escrow-payment': { applyEscrowPayment: async () => { calls.apply++; tx.status = 'paid'; return true; } },
    '@/lib/payments/payment-state': { paylukAmountsMatch: () => amountMatches },
  };
  vm.runInNewContext(code, { module, exports: module.exports, require: name => {
    if (!dependencies[name]) throw new Error('Unexpected dependency: ' + name);
    return dependencies[name];
  }, console, Date });
  return { handler: module.exports.POST, tx, calls };
}

test('seller shipping action reconciles a funded Payluk escrow before marking shipped', async () => {
  const h = routeFixture();
  const result = await h.handler({ json: async () => ({ action: 'shipped' }) }, { params: Promise.resolve({ id: 'tx-1' }) });
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(h.calls.verify, 1);
  assert.equal(h.calls.apply, 1);
  assert.equal(h.tx.status, 'shipped');
  assert.equal(h.calls.shippedNotice, 1);
});

test('unfunded escrow cannot be marked shipped', async () => {
  const h = routeFixture({ funded: false });
  const result = await h.handler({ json: async () => ({ action: 'shipped' }) }, { params: Promise.resolve({ id: 'tx-1' }) });
  assert.equal(result.status, 409);
  assert.equal(h.calls.apply, 0);
  assert.equal(h.tx.status, 'pending');
  assert.equal(h.calls.shippedNotice, 0);
});

test('provider amount mismatch cannot be marked shipped', async () => {
  const h = routeFixture({ amountMatches: false });
  const result = await h.handler({ json: async () => ({ action: 'shipped' }) }, { params: Promise.resolve({ id: 'tx-1' }) });
  assert.equal(result.status, 409);
  assert.equal(h.calls.apply, 0);
  assert.equal(h.tx.status, 'pending');
});

test('already-paid order ships without an unnecessary provider verification', async () => {
  const h = routeFixture({ status: 'paid' });
  const result = await h.handler({ json: async () => ({ action: 'shipped' }) }, { params: Promise.resolve({ id: 'tx-1' }) });
  assert.equal(result.status, 200);
  assert.equal(h.calls.verify, 0);
  assert.equal(h.calls.apply, 0);
  assert.equal(h.tx.status, 'shipped');
});

test('each resumed checkout uses a fresh Payluk payment-attempt reference', () => {
  const source = fs.readFileSync('src/components/escrow/BuyButton.tsx', 'utf8');
  assert.match(source, /reference:\s*`yrdly-\$\{data\.transactionId\}-\$\{crypto\.randomUUID\(\)\}`/);
  assert.match(source, /txRef: data\.transactionId/);
});

test('delayed withdrawal reconciliation is scheduled on the existing daily cron', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  assert.ok(config.crons.some(cron => cron.path === '/api/cron/expire-checkout-reservations'));
  const route = fs.readFileSync('src/app/api/cron/expire-checkout-reservations/route.ts', 'utf8');
  assert.match(route, /process\.env\.CRON_SECRET/);
  assert.match(route, /process\.env\.PAYOUT_RECOVERY_CRON_SECRET/);
});

test('payment recovery RPCs serialize reservation expiry and prevent duplicate payment application', async () => {
  // Assert against the checked-in migration sources, not only a mocked route.
  const migrations = fs.readdirSync('supabase/migrations')
    .map(name => fs.readFileSync('supabase/migrations/' + name, 'utf8')).join('\n');
  assert.match(migrations, /expire_checkout_reservation[\s\S]*FOR UPDATE/i);
  assert.match(migrations, /apply_escrow_payment[\s\S]*FOR UPDATE/i);
  assert.match(migrations, /claim_delayed_withdrawal_check[\s\S]*SKIP LOCKED/i);
  assert.match(migrations, /transaction_reference\s*=\s*p_reference/i);
  assert.match(migrations, /status\s+IN\s*\('pending',\s*'creating_escrow',\s*'reconciling'\)/i);
});

test('scheduled recovery verifies provider commission semantics and funded escrow state', () => {
  const route = fs.readFileSync('src/app/api/cron/reconcile-payluk-payments/route.ts', 'utf8');
  assert.match(route, /paylukAmountsMatch\(tx, escrow\)/);
  assert.match(route, /escrow\.environment !== 'live'/);
  assert.match(route, /escrow\.paymentToken !== tx\.payluk_tx_ref/);
  assert.match(route, /status\)\.toUpperCase\(\) !== 'ONGOING'/);
  assert.match(route, /state\)\.toUpperCase\(\) !== 'OPENED'/);
});
