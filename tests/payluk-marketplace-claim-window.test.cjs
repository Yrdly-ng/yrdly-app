const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const source = fs.readFileSync('src/lib/payments/payluk-claim-window.ts', 'utf8');
const loadedModule = { exports: {} };
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function('require', 'module', 'exports', compiled)(require, loadedModule, loadedModule.exports);
const { paylukClaimAvailableAt, isPaylukEscrowReleased, isPaylukClaimPending } = loadedModule.exports;

test('Payluk claim waits for funded delivery days plus the 24-hour dispute grace', () => {
  const availableAt = paylukClaimAvailableAt({
    paidAt: '2026-12-01T00:00:00.000Z',
    maxDelivery: 7,
    deliveryTimeline: 'days',
  });
  assert.equal(new Date(availableAt).toISOString(), '2026-12-09T00:00:00.000Z');
});

test('Payluk claim window accepts epoch seconds and rejects malformed provider windows', () => {
  assert.equal(
    paylukClaimAvailableAt({ paidAt: 1796083200, maxDelivery: 2, deliveryTimeline: 'days' }),
    1796083200 * 1000 + 3 * 86_400_000,
  );
  assert.equal(paylukClaimAvailableAt({ paidAt: null, maxDelivery: 2, deliveryTimeline: 'days' }), null);
  assert.equal(paylukClaimAvailableAt({ paidAt: '2026-12-01', maxDelivery: 0, deliveryTimeline: 'days' }), null);
});

test('CLAIMED + OPENED is pending, never released', () => {
  assert.equal(isPaylukClaimPending({ status: 'CLAIMED', state: 'OPENED' }), true);
  assert.equal(isPaylukEscrowReleased({ status: 'CLAIMED', state: 'OPENED' }), false);
});

test('only a closed terminal Payluk escrow is considered released', () => {
  assert.equal(isPaylukEscrowReleased({ status: 'CLAIMED', state: 'CLOSED' }), true);
  assert.equal(isPaylukEscrowReleased({ status: 'COMPLETED', state: 'CLOSED' }), true);
  assert.equal(isPaylukEscrowReleased({ status: 'ONGOING', state: 'OPENED' }), false);
  assert.equal(isPaylukEscrowReleased({ status: 'COMPLETED', state: 'OPENED' }), false);
});

test('marketplace cron and seller routes share the one-time claim state machine', () => {
  const cron = fs.readFileSync('src/app/api/cron/auto-release/route.ts', 'utf8');
  const sellerClaim = fs.readFileSync('src/app/api/transactions/[id]/claim/route.ts', 'utf8');
  const paylukClaim = fs.readFileSync('src/app/api/payluk/claim-funds/route.ts', 'utf8');
  const service = fs.readFileSync('src/lib/payments/marketplace-payluk-claim.ts', 'utf8');
  assert.match(cron, /requestMarketplacePaylukClaim/);
  assert.match(sellerClaim, /requestMarketplacePaylukClaim/);
  assert.match(paylukClaim, /requestMarketplacePaylukClaim/);
  assert.match(service, /payluk_claim_started_at/);
  assert.match(service, /isPaylukEscrowReleased\(escrow\)/);
  assert.match(service, /PaylukService\.claimFunds/);
  assert.match(service, /acquire_payluk_customer_operation_lock/);
  assert.match(sellerClaim, /pending: true/);
  assert.match(paylukClaim, /pending: true/);
});
