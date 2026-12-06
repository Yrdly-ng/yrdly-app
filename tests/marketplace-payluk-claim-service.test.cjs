const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const crypto = require('node:crypto');

function loadTs(path, mockRequire = require) {
  const loaded = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'module', 'exports', compiled)(mockRequire, loaded, loaded.exports);
  return loaded.exports;
}

function fixture(initialEscrow, initialTx = {}) {
  const row = {
    id: 'tx-1', status: 'shipped', seller_id: 'seller-1', amount: 1200, commission: 36,
    metadata: { payluk_fee_mode: 'native_commission_v1' },
    payluk_tx_ref: 'PY-token', payluk_escrow_id: 'escrow-1',
    payluk_claim_started_at: null, payluk_claim_available_at: null,
    ...initialTx,
  };
  let escrow = { id: 'escrow-1', amount: 1200, whoPays: 'seller', additionalFee: 0,
    status: 'ONGOING', state: 'OPENED', paidAt: '2026-12-01T00:00:00.000Z',
    maxDelivery: 7, deliveryTimeline: 'days', updatedAt: '2026-12-01T00:00:00.000Z',
    ...initialEscrow };
  const calls = { claim: 0, acquire: 0, release: 0 };
  const db = {
    from(table) {
      assert.equal(table, 'escrow_transactions');
      let values = null, filters = [];
      const q = {
        update(v) { values = v; return q; },
        eq(k, v) { filters.push(r => r[k] === v); return q; },
        in(k, v) { filters.push(r => v.includes(r[k])); return q; },
        is(k, v) { filters.push(r => (r[k] ?? null) === v); return q; },
        select() { return q; },
        maybeSingle() {
          const match = filters.every(fn => fn(row));
          if (match && values) Object.assign(row, values);
          return Promise.resolve({ data: match && values ? { id: row.id } : null, error: null });
        },
        then(resolve, reject) { return q.maybeSingle().then(resolve, reject); },
      };
      return q;
    },
    async rpc(name) {
      if (name === 'acquire_payluk_customer_operation_lock') { calls.acquire++; return { data: true, error: null }; }
      if (name === 'release_payluk_customer_operation_lock') { calls.release++; return { data: true, error: null }; }
      throw new Error(name);
    },
  };
  const provider = {
    async verifyEscrow() { return { ...escrow }; },
    async claimFunds() { calls.claim++; escrow = { ...escrow, status: 'CLAIMED', state: 'OPENED', updatedAt: new Date().toISOString() }; },
  };
  const mockRequire = name => {
    if (name === 'server-only') return {};
    if (name === 'node:crypto') return crypto;
    if (name.includes('supabase-admin')) return { supabaseAdmin: db };
    if (name.endsWith('payluk-onboarding')) return { getPaylukCustomerId: async () => 'seller-customer' };
    if (name.endsWith('payluk-service')) return { PaylukService: provider };
    if (name.endsWith('payment-state')) return { paylukAmountsMatch: (tx, remote) => tx.payluk_escrow_id === remote.id && Number(tx.amount) === Number(remote.amount) };
    if (name.endsWith('payluk-claim-window')) return loadTs('src/lib/payments/payluk-claim-window.ts');
    throw new Error(`Unexpected dependency: ${name}`);
  };
  const service = loadTs('src/lib/payments/marketplace-payluk-claim.ts', mockRequire);
  return { row, calls, provider, service };
}

test('provider delivery window prevents early Payluk claim attempts', async () => {
  const f = fixture();
  const result = await f.service.requestMarketplacePaylukClaim(f.row, Date.parse('2026-12-08T23:59:59Z'));
  assert.equal(result.outcome, 'not_ready');
  assert.equal(f.calls.claim, 0);
  assert.equal(f.row.payluk_claim_started_at, null);
  assert.equal(f.row.payluk_claim_available_at, '2026-12-09T00:00:00.000Z');
});

test('one-time claim checkpoint prevents duplicate provider claims while dispute hold is open', async () => {
  const f = fixture();
  const now = Date.parse('2026-12-10T00:00:00Z');
  const first = await f.service.requestMarketplacePaylukClaim(f.row, now);
  assert.equal(first.outcome, 'pending');
  assert.equal(f.calls.claim, 1);
  assert.ok(f.row.payluk_claim_started_at);
  const second = await f.service.requestMarketplacePaylukClaim(f.row, now + 60_000);
  assert.equal(second.outcome, 'pending');
  assert.equal(f.calls.claim, 1);
  assert.equal(f.calls.acquire, 1);
  assert.equal(f.calls.release, 1);
});

test('already closed provider escrow is the only successful release state', async () => {
  const f = fixture({ status: 'CLAIMED', state: 'CLOSED' });
  const result = await f.service.requestMarketplacePaylukClaim(f.row, Date.parse('2026-12-10T00:00:00Z'));
  assert.equal(result.outcome, 'released');
  assert.equal(f.calls.claim, 0);
});

test('provider amount or escrow identity mismatch requires review', async () => {
  const f = fixture({ amount: 999 });
  const result = await f.service.requestMarketplacePaylukClaim(f.row, Date.parse('2026-12-10T00:00:00Z'));
  assert.equal(result.outcome, 'review');
  assert.equal(f.calls.claim, 0);
});

test('missing Payluk reference is escalated for review instead of silently skipped', async () => {
  const f = fixture();
  f.row.payluk_tx_ref = null;
  const result = await f.service.requestMarketplacePaylukClaim(f.row, Date.parse('2026-12-10T00:00:00Z'));
  assert.equal(result.outcome, 'review');
  assert.equal(f.calls.claim, 0);
});

test('provider claim already in dispute hold is checkpointed without another claim call', async () => {
  const f = fixture({ status: 'CLAIMED', state: 'OPENED', updatedAt: '2026-12-10T00:00:00.000Z' });
  const result = await f.service.requestMarketplacePaylukClaim(f.row, Date.parse('2026-12-10T00:00:00Z'));
  assert.equal(result.outcome, 'pending');
  assert.equal(f.calls.claim, 0);
  assert.equal(f.row.payluk_claim_started_at, '2026-12-10T00:00:00.000Z');
});


test('concurrent seller and cron claim attempts cannot call Payluk twice', async () => {
  const f = fixture();
  const now = Date.parse('2026-12-10T00:00:00Z');
  const results = await Promise.all([
    f.service.requestMarketplacePaylukClaim(f.row, now),
    f.service.requestMarketplacePaylukClaim(f.row, now),
  ]);
  assert.equal(results.filter(result => result.outcome === 'pending').length, 2);
  assert.equal(f.calls.claim, 1);
  assert.equal(f.row.payluk_claim_started_at, new Date(now).toISOString());
});


test('an unresolved Payluk dispute beyond 24 hours is escalated without repeating the claim', async () => {
  const startedAt = '2026-12-10T00:00:00.000Z';
  const f = fixture(
    { status: 'CLAIMED', state: 'OPENED' },
    { payluk_claim_started_at: startedAt },
  );
  const result = await f.service.requestMarketplacePaylukClaim(
    f.row,
    Date.parse('2026-12-11T00:00:01.000Z'),
  );
  assert.equal(result.outcome, 'review');
  assert.equal(f.calls.claim, 0);
});


test('provider claim rejection with escrow still open is escalated for review', async () => {
  const f = fixture();
  const now = Date.parse('2026-12-10T00:00:00Z');
  f.provider.claimFunds = async () => {
    f.calls.claim++;
    throw new Error('Escrow cannot be claimed yet');
  };
  const result = await f.service.requestMarketplacePaylukClaim(f.row, now);
  assert.equal(result.outcome, 'review');
  assert.match(result.reason, /rejected the claim/i);
  assert.equal(f.calls.claim, 1);
  assert.equal(f.row.payluk_claim_started_at, new Date(now).toISOString());
  assert.equal(f.calls.release, 1);
});
