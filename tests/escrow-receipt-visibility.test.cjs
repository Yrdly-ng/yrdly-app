const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('buyer can confirm a genuinely received in-person order even when seller skipped handover marking', () => {
  const page = fs.readFileSync('src/app/(app)/transactions/[transactionId]/page.tsx', 'utf8');
  assert.match(page, /const canConfirmReceipt = isBuyer && \['paid', 'shipped', 'delivered'\]\.includes\(statusStr\);/);
  assert.match(page, /window\.confirm\('Confirm receipt and release funds\? Only continue if you have physically received the item\./);
  assert.match(page, /Already received the item in person\? You can confirm here even if the seller has not marked it as handed over\./);
});

test('seller retains a separate handover action that starts the 48-hour buyer window', () => {
  const page = fs.readFileSync('src/app/(app)/transactions/[transactionId]/page.tsx', 'utf8');
  // Courier orders are handed over by the courier instead (see delivery-dispatch tests).
  assert.match(page, /const canMarkSent = !courierDelivery && isSeller && isPaidState/);
  assert.match(page, /I(?:'|&apos;)ve Handed Over \/ Dispatched the Item/);
  assert.match(page, /starts the 48-hour buyer confirmation window/);
});

test('server-side receipt completion remains buyer-only and accepts the paid in-person path', () => {
  const route = fs.readFileSync('src/app/api/transactions/[id]/complete/route.ts', 'utf8');
  assert.match(route, /Only the buyer can complete this transaction/);
  assert.match(route, /const confirmableStatuses = \[EscrowStatus\.PAID, EscrowStatus\.SHIPPED, EscrowStatus\.DELIVERED\]/);
});
