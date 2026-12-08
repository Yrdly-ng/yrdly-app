const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

const read = path => readFileSync(path, 'utf8');
const { outputText } = ts.transpileModule(read('src/lib/marketplace/delivery-total.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const totals = {};
new Function('exports', outputText)(totals);

test('adds the delivery fee to the item price without float drift', () => {
  assert.equal(totals.totalWithDelivery(100000, 400000), 104000);
  assert.equal(totals.totalWithDelivery(100000), 100000);
  assert.equal(totals.totalWithDelivery(0.1 + 0.2, 1), 0.31);
  assert.equal(totals.totalWithDelivery(2500, 152035), 4020.35);
});

test('ignores a fee that is not a positive whole number of kobo', () => {
  for (const fee of [-1, 0, 1.5, NaN, Infinity, undefined]) assert.equal(totals.totalWithDelivery(2500, fee), 2500);
});

test('formats kobo as naira', () => {
  assert.equal(totals.formatKobo(400000), '₦4,000');
  assert.equal(totals.formatKobo(152035), '₦1,520.35');
});

test('delivery is offered only when enabled, for catalog items, to a signed-in buyer who is not the seller', () => {
  const buy = read('src/components/escrow/BuyButton.tsx');
  assert.match(buy, /NEXT_PUBLIC_SHIPBUBBLE_DELIVERY_ENABLED === 'true'/);
  assert.match(buy, /itemType === 'catalog_item'/);
  assert.match(buy, /user\?\.id !== sellerId/);
  assert.match(buy, /!pendingTransactionId/);
});

test('buyers cannot pay for delivery until delivery payment is switched on and a courier is chosen', () => {
  const buy = read('src/components/escrow/BuyButton.tsx');
  assert.match(buy, /const paymentBlocked = deliverySelected && \(!deliveryPaymentOpen \|\| !fulfilment\.quote\);/);
  assert.match(buy, /if \(paymentBlocked \|\| \(method === 'wallet' && deliverySelected\)\) return;/);
  assert.match(buy, /onClick=\{\(\) => handleBuy\('checkout'\)\}\s*\n\s*disabled=\{loading \|\| paymentBlocked\}/);
  // The chosen courier's sealed token is the only delivery detail sent to payment initialisation.
  const initialise = buy.slice(buy.indexOf('/api/payment/initialize'), buy.indexOf('/api/payment/initialize') + 800);
  assert.deepEqual(initialise.match(/delivery\w*|fulfilment\.\w+/gi), ['deliverySelected', 'fulfilment.quote', 'deliveryQuoteToken', 'fulfilment.quote']);
});

test('the delivery form refreshes expired or edited quotes and sends only what the buyer typed', () => {
  const options = read('src/components/escrow/DeliveryOptions.tsx');
  assert.match(options, /quote\.expiresAt - Date\.now\(\)/);
  assert.match(options, /setQuote\(null\);\s*\n\s*setCouriers\(\[\]\);\s*\n\s*setError\(''\);\s*\n\s*\};/);
  assert.match(options, /const recipient = \{ name: form\.name, phone: form\.phone, address: form\.address \};/);
  assert.match(options, /body: JSON\.stringify\(cartId \? \{ cartId, \.\.\.recipient \} : \{ itemId, \.\.\.recipient \}\)/);
  assert.doesNotMatch(options, /feeKobo\s*[:=]\s*\d/);
});

test('the business cart offers delivery, drops a quote when the cart changes, and pays with the sealed quote', () => {
  const options = read('src/components/escrow/DeliveryOptions.tsx');
  assert.match(options, /cartId \? '\/api\/business-cart\/delivery-quote' : '\/api\/marketplace\/delivery-quote'/);
  assert.match(options, /if \(quotedFor !== resetKey\) \{\s*setQuotedFor\(resetKey\);\s*setQuote\(null\);\s*setCouriers\(\[\]\);/);
  const screen = read('src/components/businesses/BusinessDetailScreen.tsx');
  assert.match(screen, /<DeliveryOptions cartId=\{businessCart\.cartId\} resetKey=\{cartContents\}/);
  assert.match(screen, /const cartPaymentBlocked = cartDelivery && \(!deliveryPaymentOpen \|\| !cartFulfilment\.quote\);/);
  assert.match(screen, /disabled=\{businessCart\.checkingOut \|\| !businessCart\.cartId \|\| cartPaymentBlocked\}/);
  assert.match(screen, /\.\.\.\(deliveryQuoteToken \? \{ deliveryQuoteToken \} : \{\}\)/);
  assert.doesNotMatch(screen, /feeKobo\s*[:=]\s*\d/);
});

test('the buyer picks one of the quoted couriers, cheapest selected first', () => {
  const options = read('src/components/escrow/DeliveryOptions.tsx');
  assert.match(options, /const \{ expiresAt, options \} = result as QuoteResponse;/);
  assert.match(options, /setCouriers\(list\);\s*\n\s*setQuote\(list\[0\]\);/);
  assert.match(options, /role="radiogroup"[\s\S]*onChange=\{\(\) => setQuote\(option\)\}/);
  assert.match(options, /option\.cheapest && 'Cheapest'/);
  assert.match(options, /option\.fastest && 'Fastest'/);
  assert.doesNotMatch(options, /kwik/i);
});

test('the seller books a courier for a cart order on the order page instead of marking it sent', () => {
  const panel = read('src/components/businesses/BusinessOrdersPanel.tsx');
  assert.match(panel, /order\.status === "paid" && order\.delivery_details\?\.option !== "shipbubble" && \(/);
  assert.match(panel, /href=\{`\/transactions\/\$\{order\.escrow_transaction_id\}`\}/);
});
