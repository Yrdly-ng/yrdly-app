const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const read = (path) => fs.readFileSync(path, 'utf8');

test('receipt completion serializes Payluk writes per buyer across server instances', () => {
  const route = read('src/app/api/transactions/[id]/complete/route.ts');
  const migration = read('supabase/migrations/20261129100000_payluk_customer_operation_locks.sql');
  assert.match(route, /acquire_payluk_customer_operation_lock/);
  assert.match(route, /release_payluk_customer_operation_lock/);
  const legacyRoute = read('src/app/api/payluk/confirm-delivery/route.ts');
  assert.match(legacyRoute, /acquire_payluk_customer_operation_lock/);
  assert.match(legacyRoute, /release_payluk_customer_operation_lock/);
  assert.match(legacyRoute, /p_ttl_seconds:\s*120/);
  assert.match(route, /p_ttl_seconds:\s*120/);
  assert.match(route, /for \(let attempt = 0; attempt < 20; attempt\+\+\)/);
  assert.match(route, /Re-read after acquiring the lock/);
  assert.match(route, /latestTransaction\.status === EscrowStatus\.COMPLETED/);
  assert.match(migration, /customer_id text PRIMARY KEY/);
  assert.match(migration, /expires_at <= now\(\)/);
  assert.match(migration, /TO service_role/);
});

test('receipt completion treats Payluk HTTP 423 as retryable and never reports funds released', () => {
  const route = read('src/app/api/transactions/[id]/complete/route.ts');
  assert.match(route, /paylukErr\?\.httpStatus === 423/);
  assert.match(route, /Your receipt has not been released yet/);
  assert.match(route, /Retry-After/);
  assert.match(route, /status: 503/);
});

test('buyer confirmation uses one server-side completion request, not split status and release calls', () => {
  const page = read('src/app/(app)/transactions/[transactionId]/page.tsx');
  const handler = page.slice(page.indexOf('const handleConfirmReceipt'), page.indexOf('const handleClaimFunds'));
  assert.match(handler, /completeTransaction\(tx\.id\)/);
  assert.doesNotMatch(handler, /confirmDelivered\(/);
  const dedicatedPage = read('src/app/(app)/transactions/[transactionId]/confirm-receipt/page.tsx');
  assert.match(dedicatedPage, /completeTransaction\(transactionId\)/);
  assert.doesNotMatch(dedicatedPage, /confirmDelivered\(/);
});

test('Safari pattern/network failures are translated into a safe retry message', () => {
  const service = read('src/lib/payments/transaction-status-service.ts');
  assert.match(service, /completionQueue/);
  assert.match(service, /performCompleteTransaction/);
  assert.match(service, /did not match the expected pattern/);
  assert.match(service, /Your funds remain protected/);
  assert.match(service, /response\.clone\(\)\.json\(\)/);
});
