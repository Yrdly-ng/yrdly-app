const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (relativePath) =>
  fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8");

const businessDetail = read("src/components/businesses/BusinessDetailScreen.tsx");
const buyButton = read("src/components/escrow/BuyButton.tsx");
const paymentVerify = read("src/app/api/payment/verify/route.ts");

test("business-cart Payluk callback always asks the server to verify", () => {
  assert.match(
    businessDetail,
    /callback:\s*async\s*\(\)\s*=>\s*\{\s*await verifyBusinessOrder\(\);/s,
  );
  assert.match(businessDetail, /onClose:\s*async\s*\(\)\s*=>\s*\{[\s\S]*?await verifyBusinessOrder\(\)/);
  assert.doesNotMatch(
    businessDetail,
    /if\s*\(!\[[^\]]*(?:success|paid|completed)[^\]]*\]\.includes\(status\)\)\s*return/,
  );
});

test("business-cart checkout stays locked until the Payluk widget closes", () => {
  assert.match(businessDetail, /checkoutWidgetOpened = true/);
  assert.match(businessDetail, /if \(!checkoutWidgetOpened\) businessCart\.setCheckingOut\(false\)/);
  assert.match(businessDetail, /onClose:[\s\S]*?businessCart\.setCheckingOut\(false\)/);
});

test("marketplace Payluk callback verifies even when status is absent", () => {
  // The callback may or may not take the SDK payload; either way it must verify server-side.
  const callbackStart = buyButton.search(/callback: async \([^)]*\) => \{/);
  const callbackEnd = buyButton.indexOf("onClose: async () => {", callbackStart);
  assert.notEqual(callbackStart, -1, "BuyButton callback must exist");
  assert.notEqual(callbackEnd, -1, "BuyButton onClose must exist after callback");
  const callback = buyButton.slice(callbackStart, callbackEnd);
  assert.match(callback, /fetch\(['"]\/api\/payment\/verify['"]/);
  assert.doesNotMatch(callback, /statusLower|eventLower|msgLower|isSuccess/);
});

test("marketplace checkout stays locked until the Payluk widget closes", () => {
  assert.match(buyButton, /checkoutWidgetOpened = true/);
  assert.match(buyButton, /if \(!checkoutWidgetOpened\) setLoading\(false\)/);
  assert.match(buyButton, /onClose:[\s\S]*?setLoading\(false\)/);
});

test("server verification, not the browser callback, confirms Payluk settlement", () => {
  assert.match(paymentVerify, /PaylukService\.verifyEscrow/);
  assert.match(paymentVerify, /paylukAmountsMatch/);
  assert.match(paymentVerify, /applyEscrowPayment/);
});
