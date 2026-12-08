const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

const read = path => readFileSync(path, 'utf8');
const transpile = path => ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

const state = {};
new Function('exports', transpile('src/lib/payments/payment-state.ts'))(state);

const sizes = {};
new Function('exports', 'process', transpile('src/lib/marketplace/package-sizes.ts'))(sizes, { env: {} });
const categories = {};
new Function('exports', transpile('src/lib/marketplace/shipbubble-categories.ts'))(categories);
const quoteSource = transpile('src/lib/marketplace/shipbubble-quote.ts');
function quoteModule(env) {
  const exports = {};
  const deps = { './package-sizes': sizes, './shipbubble-categories': categories };
  new Function('exports', 'process', 'fetch', 'require', quoteSource)(exports, { env }, () => assert.fail('no provider calls'), name => deps[name] ?? require(name));
  return exports;
}
const sandbox = { SHIPBUBBLE_DELIVERY_ENABLED: 'true', SHIPBUBBLE_API_KEY: 'sb_sandbox_fixture' };

const deliveryTx = (...args) => ({ amount: 100000, commission: 3000, metadata: { payluk_fee_mode: 'native_commission_delivery_v1', delivery_fee_kobo: args.length ? args[0] : 400000 } });

test('a delivery escrow matches only when the buyer pays exactly the quoted fee on top', () => {
  assert.equal(state.paylukAmountsMatch(deliveryTx(), { amount: 100000, whoPays: 'seller', additionalFee: 4000 }), true);
  assert.equal(state.paylukAmountsMatch(deliveryTx(152035), { amount: 100000, whoPays: 'seller', additionalFee: 1520.35 }), true);
  for (const escrow of [
    { amount: 100000, whoPays: 'seller', additionalFee: 3999.99 },
    { amount: 100000, whoPays: 'seller', additionalFee: 0 },
    { amount: 100000, whoPays: 'seller' },
    { amount: 100000, whoPays: 'buyer', additionalFee: 4000 },
    { amount: 104000, whoPays: 'seller', additionalFee: 4000 },
  ]) assert.equal(state.paylukAmountsMatch(deliveryTx(), escrow), false, JSON.stringify(escrow));
  for (const fee of [0, -1, 1.5, '400000', undefined]) {
    assert.equal(state.paylukAmountsMatch(deliveryTx(fee), { amount: 100000, whoPays: 'seller', additionalFee: 4000 }), false);
  }
});

test('ordinary orders still refuse any additional fee', () => {
  const tx = { amount: 100000, metadata: { payluk_fee_mode: 'native_commission_v1' } };
  assert.equal(state.paylukAmountsMatch(tx, { amount: 100000, whoPays: 'seller', additionalFee: 0 }), true);
  assert.equal(state.paylukAmountsMatch(tx, { amount: 100000, whoPays: 'seller', additionalFee: 4000 }), false);
});

test('delivery payment needs its own switch on top of delivery quotes', () => {
  assert.equal(quoteModule(sandbox).deliveryPaymentEnabled(quoteModule(sandbox).shipbubbleQuoteConfig()), false);
  const on = quoteModule({ ...sandbox, SHIPBUBBLE_DELIVERY_PAYMENT_ENABLED: 'true' });
  assert.equal(on.deliveryPaymentEnabled(on.shipbubbleQuoteConfig()), true);
  const quotesOff = quoteModule({ SHIPBUBBLE_DELIVERY_PAYMENT_ENABLED: 'true' });
  assert.equal(quotesOff.deliveryPaymentEnabled(quotesOff.shipbubbleQuoteConfig()), false);
});

test('a courier quote id is stable per courier and differs between couriers', () => {
  const { deliveryQuoteId } = quoteModule(sandbox);
  const quote = (courierId, serviceCode = 'svc') => ({ provider: { requestToken: 'req', serviceCode, courierId } });
  assert.equal(deliveryQuoteId(quote('a')), deliveryQuoteId(quote('a')));
  assert.notEqual(deliveryQuoteId(quote('a')), deliveryQuoteId(quote('b')));
  assert.notEqual(deliveryQuoteId(quote('a', 'x')), deliveryQuoteId(quote('a', 'y')));
  assert.match(deliveryQuoteId(quote('a')), /^[0-9a-f]{64}$/);
});

test('initialise charges only a sealed, current quote for this buyer, item and price', () => {
  const route = read('src/app/api/payment/initialize/route.ts');
  assert.match(route, /typeof deliveryQuoteToken !== 'string' \|\| itemType !== 'catalog_item'/);
  assert.match(route, /deliveryPaymentEnabled\(config\)\s*\n\s*\? readDeliveryQuote\(config, deliveryToken\) : null;/);
  assert.match(route, /delivery\.buyerId !== buyerId \|\| delivery\.itemId !== itemId \|\|/);
  assert.match(route, /delivery\.priceKobo !== Math\.round\(authorizedPrice \* 100\)/);
  assert.match(route, /\(!existingTxToResume && delivery\.expiresAt <= Date\.now\(\)\)/);
  assert.match(route, /\(Math\.round\(authorizedPrice \* 100\) \+ delivery\.feeKobo\) \/ 100/);
  assert.match(route, /createEscrow\(sellerPaylukId, \{\s*amount: authorizedPrice,/);
  assert.match(route, /addAdditionalFee\(paylukPaymentToken,delivery\.feeKobo \/ 100,setupDeadline\)/);
  assert.match(route, /payluk_fee_mode: DELIVERY_FEE_MODE, delivery_fee_kobo: delivery\.feeKobo/);
});

test('a saved checkout keeps its delivery terms; a different choice replaces only an unpaid reservation', () => {
  const route = read('src/app/api/payment/initialize/route.ts');
  assert.match(route, /resumeTransactionId === existing\.id \|\| \(existingDelivery/);
  assert.match(route, /if \(existing\.payluk_escrow_id\) \{\s*\n\s*return NextResponse\.json\(\{ error: 'Finish or wait out/);
  assert.match(route, /rpc\('abandon_checkout_reservation', \{ p_transaction_id: existing\.id \}\)/);
  const verify = route.indexOf("existing.metadata?.payluk_fee_mode === DELIVERY_FEE_MODE &&");
  assert.ok(verify > 0 && verify < route.indexOf("if (['ONGOING','COMPLETED','CLAIMED'].includes(status))"));
  assert.match(read('src/lib/payments/checkout-reservation-expiry.ts'), /RESERVATION_SELECT = '[^']*amount,commission,[^']*delivery_details/);
});

test('wallet payment never covers a delivery order', () => {
  assert.match(read('src/app/api/payment/pay-with-wallet/route.ts'), /tx\.metadata\?\.payluk_fee_mode !== 'native_commission_v1'/);
  const button = read('src/components/escrow/BuyButton.tsx');
  assert.match(button, /if \(paymentBlocked \|\| \(method === 'wallet' && deliverySelected\)\) return;/);
  assert.match(button, /disabled=\{loading \|\| paymentBlocked \|\| deliverySelected\}/);
});

test('the web checkout sends the chosen courier only when delivery payment is open', () => {
  const button = read('src/components/escrow/BuyButton.tsx');
  assert.match(button, /NEXT_PUBLIC_SHIPBUBBLE_DELIVERY_PAYMENT_ENABLED === 'true'/);
  assert.match(button, /const paymentBlocked = deliverySelected && \(!deliveryPaymentOpen \|\| !fulfilment\.quote\);/);
  assert.match(button, /deliverySelected && fulfilment\.quote \? \{ deliveryQuoteToken: fulfilment\.quote\.token \} : \{\}/);
});

test('one courier quote funds one live order and one shipment belongs to one order', () => {
  const sql = read('supabase/migrations/20261208180000_shipbubble_delivery_guards.sql');
  assert.match(sql, /unique index if not exists escrow_transactions_shipbubble_quote_id[\s\S]*status <> 'cancelled'/);
  assert.match(sql, /unique index if not exists escrow_transactions_shipbubble_shipment_id/);
  assert.match(read('src/app/api/payment/initialize/route.ts'), /includes\('escrow_transactions_shipbubble_quote_id'\)/);
});
