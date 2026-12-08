const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

const transpile = path => ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const outputText = transpile('src/lib/marketplace/shipbubble-quote.ts');
const sizes = {};
new Function('exports', 'process', transpile('src/lib/marketplace/package-sizes.ts'))(sizes, { env: {} });
const localRequire = name => name === './package-sizes' ? sizes : require(name);
const sandboxEnv = {
  SHIPBUBBLE_DELIVERY_ENABLED: 'true',
  SHIPBUBBLE_API_KEY: 'sb_sandbox_fixture',
  SHIPBUBBLE_PACKAGE_CATEGORY_ID: '2001',
};

function load(fetch = () => assert.fail('Unexpected provider call'), env = sandboxEnv) {
  const exports = {};
  new Function('exports', 'process', 'fetch', 'require', outputText)(exports, { env }, fetch, localRequire);
  return exports;
}

const sender = { name: 'Test Shop', email: 'shop@example.com', phone: '08020000000', address: 'Ikeja, Lagos, Nigeria' };
const recipient = { name: 'Test Buyer', email: 'buyer@example.com', phone: '08010000000', address: 'Victoria Island, Lagos, Nigeria' };
const item = { name: 'QA parcel', price: 2500, size: 'medium' };
const result = data => new Response(JSON.stringify({ status: 'success', data }));
const lagos = code => ({ address_code: code, country_code: 'NG', state: 'Lagos' });

function provider(couriers, addresses = {}) {
  const requests = [];
  const fetch = async (url, options) => {
    const path = url.split('/shipping/')[1];
    const body = JSON.parse(options.body);
    requests.push({ path, body });
    assert.equal(options.headers.Authorization, 'Bearer sb_sandbox_fixture');
    if (path === 'address/validate') {
      const found = addresses[body.address];
      return found instanceof Response ? found : result(found ?? lagos(body.address === sender.address ? 1001 : 3001));
    }
    return result({ request_token: 'token-1', couriers });
  };
  return { fetch, requests };
}

test('delivery is off unless enabled and always matches the key to the environment', () => {
  assert.ok(load().shipbubbleQuoteConfig());
  assert.deepEqual(load().shipbubbleQuoteConfig(), { key: 'sb_sandbox_fixture', categoryId: 2001 });
  const live = { ...sandboxEnv, SHIPBUBBLE_API_KEY: 'sb_prod_fixture', VERCEL_ENV: 'production' };
  assert.ok(load(undefined, live).shipbubbleQuoteConfig());
  for (const env of [
    { ...sandboxEnv, SHIPBUBBLE_DELIVERY_ENABLED: undefined },
    { ...sandboxEnv, SHIPBUBBLE_DELIVERY_ENABLED: 'false' },
    { ...sandboxEnv, VERCEL_ENV: 'production' },
    { ...sandboxEnv, SHIPBUBBLE_API_KEY: 'sb_prod_fixture', VERCEL_ENV: 'preview' },
    { ...sandboxEnv, SHIPBUBBLE_API_KEY: 'sb_prod_fixture' },
    { ...sandboxEnv, SHIPBUBBLE_API_KEY: '' },
    { ...sandboxEnv, SHIPBUBBLE_PACKAGE_CATEGORY_ID: '0' },
    { ...sandboxEnv, SHIPBUBBLE_PACKAGE_CATEGORY_ID: 'NaN' },
  ]) assert.equal(load(undefined, env).shipbubbleQuoteConfig(), null);
});

test('validates both Lagos addresses and prefers Kwik over cheaper pickup quotes', async () => {
  const { fetch, requests } = provider([
    { service_type: 'dropoff', service_code: 'kwik', currency: 'NGN', total: 200 },
    { service_type: 'pickup', service_code: 'other', courier_id: 'c-1', currency: 'NGN', total: 1000 },
    { service_type: 'pickup', service_code: 'kwik', courier_id: 'c-2', currency: 'NGN', rate_card_amount: '1520.35', total: 1800, delivery_eta: 'Same day' },
  ]);
  const service = load(fetch);
  const quote = await service.getShipbubblePickupQuote(service.shipbubbleQuoteConfig(), sender, recipient, item);
  assert.deepEqual(quote, {
    feeKobo: 180000, eta: 'Same day', kwik: true,
    provider: { requestToken: 'token-1', serviceCode: 'kwik', courierId: 'c-2' },
  });
  const validations = requests.filter(request => request.path === 'address/validate');
  assert.deepEqual(validations.map(request => request.body), [sender, recipient]);
  const rates = requests.find(request => request.path === 'fetch_rates').body;
  assert.equal(rates.sender_address_code, 1001);
  assert.equal(rates.reciever_address_code, 3001);
  assert.equal(rates.service_type, 'pickup');
  assert.equal(rates.category_id, 2001);
  assert.equal(rates.package_items[0].unit_weight, '5');
  assert.deepEqual(rates.package_dimension, { length: 45, width: 35, height: 25 });
});

test('quotes the box and top weight of the size the seller chose', async () => {
  for (const [size, weight] of [['small', '2'], ['large', '15'], ['extra_large', '30']]) {
    const { fetch, requests } = provider([{ service_type: 'pickup', service_code: 'a', courier_id: 'c', currency: 'NGN', total: 100 }]);
    const service = load(fetch);
    await service.getShipbubblePickupQuote(service.shipbubbleQuoteConfig(), sender, recipient, { ...item, size });
    const rates = requests.find(request => request.path === 'fetch_rates').body;
    assert.equal(rates.package_items[0].unit_weight, weight);
    assert.deepEqual(rates.package_dimension, sizes.PACKAGE_SIZES[size].dimension);
  }
});

test('charges the higher of rate card and total so the wallet is never short', async () => {
  for (const [courier, kobo] of [
    [{ rate_card_amount: 931, total: 976 }, 97600],
    [{ rate_card_amount: '1500', total: 1200 }, 150000],
    [{ total: 800 }, 80000],
    [{ rate_card_amount: 700, total: '' }, 70000],
  ]) {
    const { fetch } = provider([{ service_type: 'pickup', service_code: 'a', courier_id: 'c', currency: 'NGN', ...courier }]);
    const service = load(fetch);
    const quote = await service.getShipbubblePickupQuote(service.shipbubbleQuoteConfig(), sender, recipient, item);
    assert.equal(quote.feeKobo, kobo);
  }
});

test('takes the cheapest pickup quote when Kwik is absent', async () => {
  const { fetch } = provider([
    { service_type: 'pickup', service_code: 'a', courier_id: 'c-1', currency: 'NGN', total: 3000 },
    { service_type: 'pickup', service_code: 'b', courier_id: 'c-2', currency: 'NGN', total: 2000 },
  ]);
  const service = load(fetch);
  const quote = await service.getShipbubblePickupQuote(service.shipbubbleQuoteConfig(), sender, recipient, item);
  assert.equal(quote.feeKobo, 200000);
  assert.equal(quote.kwik, false);
});

test('ignores quotes with unusable amounts, currencies or service types', async () => {
  const { fetch } = provider([
    { service_type: 'pickup', service_code: 'a', courier_id: 'c', currency: 'USD', total: 10 },
    { service_type: 'pickup', service_code: 'b', courier_id: 'c', currency: 'NGN', total: -5 },
    { service_type: 'pickup', service_code: 'c', courier_id: 'c', currency: 'NGN', total: '' },
    { service_type: 'pickup', service_code: 'd', courier_id: 'c', currency: 'NGN', total: 'abc' },
    { service_type: 'dropoff', service_code: 'e', courier_id: 'c', currency: 'NGN', total: 100 },
  ]);
  const service = load(fetch);
  assert.equal(await service.getShipbubblePickupQuote(service.shipbubbleQuoteConfig(), sender, recipient, item), null);
});

test('reports whose address failed so the buyer is not blamed for the seller', async () => {
  const rejected = () => new Response('{}', { status: 422 });
  const service = load(provider([], { [recipient.address]: rejected() }).fetch);
  await assert.rejects(service.getShipbubblePickupQuote(service.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'invalid_address' });

  const other = load(provider([], { [sender.address]: rejected() }).fetch);
  await assert.rejects(other.getShipbubblePickupQuote(other.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'seller_address' });
});

test('refuses addresses outside Lagos, Nigeria', async () => {
  const abuja = { address_code: 9, country_code: 'NG', state: 'FCT' };
  const buyerOutside = load(provider([], { [recipient.address]: abuja }).fetch);
  await assert.rejects(buyerOutside.getShipbubblePickupQuote(buyerOutside.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'invalid_address' });
  const sellerOutside = load(provider([], { [sender.address]: abuja }).fetch);
  await assert.rejects(sellerOutside.getShipbubblePickupQuote(sellerOutside.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'seller_address' });
});

test('treats provider failures as unavailable', async () => {
  const service = load(async () => new Response('{}', { status: 500 }));
  await assert.rejects(service.getShipbubblePickupQuote(service.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'unavailable' });
});

test('sealed quotes round-trip and reject tampering or a different key', () => {
  const service = load();
  const config = service.shipbubbleQuoteConfig();
  const quote = {
    buyerId: 'buyer', itemId: 'item', priceKobo: 10000000, feeKobo: 400000, expiresAt: 123456,
    provider: { requestToken: 'token-1', serviceCode: 'kwik', courierId: 'c-2' },
  };
  const token = service.sealDeliveryQuote(config, quote);
  assert.deepEqual(service.readDeliveryQuote(config, token), quote);
  assert.notEqual(service.sealDeliveryQuote(config, quote), token);

  const flipped = Buffer.from(token, 'base64url');
  flipped[flipped.length - 1] ^= 1;
  assert.equal(service.readDeliveryQuote(config, flipped.toString('base64url')), null);
  assert.equal(service.readDeliveryQuote(config, 'short'), null);
  assert.equal(service.readDeliveryQuote({ ...config, key: 'sb_sandbox_other' }, token), null);
});

test('the quote route is authenticated, rate limited and never trusts a client-supplied fee or seller', () => {
  const route = readFileSync('src/app/api/marketplace/delivery-quote/route.ts', 'utf8');
  assert.match(route, /shipbubbleQuoteConfig\(\)/);
  assert.match(route, /getAuthenticatedUser\(request\)/);
  assert.match(route, /consume_rate_limit/);
  assert.match(route, /business\.owner_id === user\.id/);
  assert.match(route, /if \(!isPackageSize\(item\.delivery_package_size\)\)/);
  assert.match(route, /size \}\);/);
  assert.doesNotMatch(route, /parsed\.data\.(fee|price|sender)/);
});
