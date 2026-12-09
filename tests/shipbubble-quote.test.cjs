const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

const transpile = path => ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const sizes = {};
new Function('exports', 'process', transpile('src/lib/marketplace/package-sizes.ts'))(sizes, { env: {} });
const categories = {};
new Function('exports', transpile('src/lib/marketplace/shipbubble-categories.ts'))(categories);
const outputText = transpile('src/lib/marketplace/shipbubble-quote.ts');
const deps = { './package-sizes': sizes, './shipbubble-categories': categories };
const localRequire = name => deps[name] ?? require(name);

const sandboxEnv = { SHIPBUBBLE_DELIVERY_ENABLED: 'true', SHIPBUBBLE_API_KEY: 'sb_sandbox_fixture' };

function load(fetch = () => assert.fail('Unexpected provider call'), env = sandboxEnv) {
  const exports = {};
  new Function('exports', 'process', 'fetch', 'require', outputText)(exports, { env }, fetch, localRequire);
  return exports;
}

const sender = { name: 'Test Shop', email: 'shop@example.com', phone: '08020000000', address: 'Ikeja, Lagos, Nigeria' };
const recipient = { name: 'Test Buyer', email: 'buyer@example.com', phone: '08010000000', address: 'Victoria Island, Lagos, Nigeria' };
const item = { name: 'QA parcel', price: 2500, size: 'medium', category: 'Laptops' };
const result = data => new Response(JSON.stringify({ status: 'success', data }));
const lagos = code => ({ address_code: code, country_code: 'NG', state: 'Lagos' });
const accountCategories = [
  { category_id: 77179563, category: 'Electronics and gadgets' },
  { category_id: 20754594, category: 'Light weight items' },
  { category_id: 74794423, category: 'Fashion wears' },
];
const courier = (code, total, extra = {}) => ({ service_type: 'pickup', service_code: code, courier_id: code + '-id', courier_name: code.toUpperCase(), currency: 'NGN', total, ...extra });

function provider(couriers, { addresses = {}, rates = {}, categoryList = accountCategories } = {}) {
  const requests = [];
  const fetch = async (url, options) => {
    const path = url.split('/shipping/')[1];
    const body = options.body ? JSON.parse(options.body) : undefined;
    requests.push({ path, method: options.method, body });
    assert.equal(options.headers.Authorization, 'Bearer sb_sandbox_fixture');
    if (path === 'labels/categories') return result(categoryList);
    if (path === 'address/validate') {
      const found = addresses[body.address];
      return found instanceof Response ? found : result(found ?? lagos(body.address === sender.address ? 1001 : 3001));
    }
    return result({ request_token: 'token-1', couriers, ...rates });
  };
  return { fetch, requests };
}

const options = async (couriers, setup = {}, overrides = {}) => {
  const p = provider(couriers, setup);
  const service = load(p.fetch);
  return { result: await service.getShipbubblePickupOptions(service.shipbubbleQuoteConfig(), sender, recipient, { ...item, ...overrides }), requests: p.requests, service };
};

test('delivery is off unless enabled and always matches the key to the environment', () => {
  assert.deepEqual(load().shipbubbleQuoteConfig(), { key: 'sb_sandbox_fixture', walletReserveKobo: 0 });
  assert.equal(load(undefined, { ...sandboxEnv, SHIPBUBBLE_WALLET_RESERVE_NAIRA: '5000' }).shipbubbleQuoteConfig().walletReserveKobo, 500000);
  assert.ok(load(undefined, { ...sandboxEnv, SHIPBUBBLE_API_KEY: 'sb_prod_fixture', VERCEL_ENV: 'production' }).shipbubbleQuoteConfig());
  for (const env of [
    { ...sandboxEnv, SHIPBUBBLE_DELIVERY_ENABLED: undefined },
    { ...sandboxEnv, SHIPBUBBLE_DELIVERY_ENABLED: 'false' },
    { ...sandboxEnv, VERCEL_ENV: 'production' },
    { ...sandboxEnv, SHIPBUBBLE_API_KEY: 'sb_prod_fixture', VERCEL_ENV: 'preview' },
    { ...sandboxEnv, SHIPBUBBLE_API_KEY: 'sb_prod_fixture' },
    { ...sandboxEnv, SHIPBUBBLE_API_KEY: '' },
  ]) assert.equal(load(undefined, env).shipbubbleQuoteConfig(), null);
});

test('lists bookable pickup couriers cheapest first, marking Ship Bubble\'s cheapest and fastest', async () => {
  const { result: list, requests } = await options([
    courier('slow', 1000, { delivery_eta: '1 - 4 working days', pickup_eta: 'Within 37 hrs' }),
    courier('quick', 1800, { delivery_eta: 'Same day' }),
    courier('drop', 200, { service_type: 'dropoff' }),
  ], { rates: { cheapest_courier: courier('slow', 1000), fastest_courier: courier('quick', 1800) } });
  assert.deepEqual(list, [
    { feeKobo: 100000, courierName: 'SLOW', eta: '1 - 4 working days', pickupEta: 'Within 37 hrs', cheapest: true, fastest: false,
      provider: { requestToken: 'token-1', serviceCode: 'slow', courierId: 'slow-id' } },
    { feeKobo: 180000, courierName: 'QUICK', eta: 'Same day', pickupEta: null, cheapest: false, fastest: true,
      provider: { requestToken: 'token-1', serviceCode: 'quick', courierId: 'quick-id' } },
  ]);
  const validations = requests.filter(request => request.path === 'address/validate');
  assert.deepEqual(validations.map(request => request.body), [sender, recipient]);
  const rates = requests.find(request => request.path === 'fetch_rates').body;
  assert.equal(rates.sender_address_code, 1001);
  assert.equal(rates.reciever_address_code, 3001);
  assert.equal(rates.service_type, 'pickup');
  assert.equal(rates.category_id, 77179563);
  assert.equal(rates.package_items[0].unit_weight, '5');
  assert.deepEqual(rates.package_dimension, { length: 45, width: 35, height: 25 });
});

test('shows at most four couriers and never drops Ship Bubble\'s fastest', async () => {
  const many = ['a', 'b', 'c', 'd', 'e', 'f'].map((code, i) => courier(code, 1000 + i * 100));
  const { result: list } = await options(many, { rates: { fastest_courier: many[5] } });
  assert.deepEqual(list.map(o => o.provider.serviceCode), ['a', 'b', 'c', 'f']);
  assert.equal(list[3].fastest, true);
});

test('quotes the box and top weight of the size the seller chose', async () => {
  for (const [size, weight] of [['small', '2'], ['large', '15'], ['extra_large', '30']]) {
    const { requests } = await options([courier('a', 100)], {}, { size });
    const rates = requests.find(request => request.path === 'fetch_rates').body;
    assert.equal(rates.package_items[0].unit_weight, weight);
    assert.deepEqual(rates.package_dimension, sizes.PACKAGE_SIZES[size].dimension);
  }
});

test('charges the higher of rate card and total so the wallet is never short', async () => {
  for (const [amounts, kobo] of [
    [{ rate_card_amount: 931, total: 976 }, 97600],
    [{ rate_card_amount: '1500', total: 1200 }, 150000],
    [{ total: 800 }, 80000],
    [{ rate_card_amount: 700, total: '' }, 70000],
    [{ total: 2345.5 }, 234600],
    [{ rate_card_amount: 1000.01, total: 900 }, 100100],
  ]) {
    const { result: list } = await options([{ ...courier('a', undefined), ...amounts }]);
    assert.equal(list[0].feeKobo, kobo);
  }
});

test('ignores couriers with unusable amounts, currencies, types or identifiers', async () => {
  const { result: list } = await options([
    courier('a', 10, { currency: 'USD' }),
    courier('b', -5), courier('c', ''), courier('d', 'abc'), courier('z', 0),
    courier('e', 100, { service_type: 'dropoff' }),
    courier('f', 100, { courier_id: '' }),
    { ...courier('g', 100), service_code: undefined },
  ]);
  assert.deepEqual(list, []);
});

test('returns no options without a request token', async () => {
  const p = provider([courier('a', 100)]);
  p.fetch = (orig => async (url, o) => url.endsWith('fetch_rates') ? result({ couriers: [courier('a', 100)] }) : orig(url, o))(p.fetch);
  const service = load(p.fetch);
  assert.deepEqual(await service.getShipbubblePickupOptions(service.shipbubbleQuoteConfig(), sender, recipient, item), []);
});

test('maps the item category to the account\'s own category list, falling back to light weight items', async () => {
  for (const [category, id] of [['Laptops', 77179563], ['Clothing', 74794423], ['Books', 20754594], [null, 20754594], ['Furniture', 20754594]]) {
    const { requests } = await options([courier('a', 100)], {}, { category });
    assert.equal(requests.find(r => r.path === 'fetch_rates').body.category_id, id, String(category));
  }
});

test('refuses to quote when the account offers no usable category', async () => {
  const p = provider([courier('a', 100)], { categoryList: [{ category_id: 1, category: 'Hot food' }] });
  const service = load(p.fetch);
  await assert.rejects(service.getShipbubblePickupOptions(service.shipbubbleQuoteConfig(), sender, recipient, { ...item, category: 'Books' }), { reason: 'unavailable' });
});

test('reports whose address failed so the buyer is not blamed for the seller', async () => {
  for (const status of [400, 422]) {
    const rejected = () => new Response('{}', { status });
    const service = load(provider([], { addresses: { [recipient.address]: rejected() } }).fetch);
    await assert.rejects(service.getShipbubblePickupOptions(service.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'invalid_address' });
    const other = load(provider([], { addresses: { [sender.address]: rejected() } }).fetch);
    await assert.rejects(other.getShipbubblePickupOptions(other.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'seller_address' });
  }
});

test('refuses addresses outside Lagos, Nigeria', async () => {
  const abuja = { address_code: 9, country_code: 'NG', state: 'FCT' };
  const buyerOutside = load(provider([], { addresses: { [recipient.address]: abuja } }).fetch);
  await assert.rejects(buyerOutside.getShipbubblePickupOptions(buyerOutside.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'invalid_address' });
  const sellerOutside = load(provider([], { addresses: { [sender.address]: abuja } }).fetch);
  await assert.rejects(sellerOutside.getShipbubblePickupOptions(sellerOutside.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'seller_address' });
});

test('treats provider failures as unavailable', async () => {
  const service = load(async () => new Response('{}', { status: 500 }));
  await assert.rejects(service.getShipbubblePickupOptions(service.shipbubbleQuoteConfig(), sender, recipient, item), { reason: 'unavailable' });
});

test('reads the wallet balance in kobo and rejects unusable balances', async () => {
  for (const [wallet, expected] of [[{ balance: 80124.2, currency: 'NGN' }, 8012420], [{ balance: '500', currency: 'NGN' }, 50000]]) {
    const service = load(async (url, o) => { assert.equal(o.method, 'GET'); assert.match(url, /wallet\/balance$/); return result(wallet); });
    assert.equal(await service.getShipbubbleWalletKobo(service.shipbubbleQuoteConfig()), expected);
  }
  for (const wallet of [{ balance: 'x', currency: 'NGN' }, { balance: 5, currency: 'USD' }]) {
    const service = load(async () => result(wallet));
    await assert.rejects(service.getShipbubbleWalletKobo(service.shipbubbleQuoteConfig()), { reason: 'unavailable' });
  }
});

test('sealed quotes round-trip and reject tampering or a different key', () => {
  const service = load();
  const config = service.shipbubbleQuoteConfig();
  const quote = {
    buyerId: 'buyer', itemId: 'item', priceKobo: 10000000, feeKobo: 400000, courierName: 'Bubble Express', expiresAt: 123456,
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

test('every YRDLY item category maps to a known Ship Bubble name or the fallback', () => {
  const source = readFileSync('src/lib/businesses/catalog-categories.ts', 'utf8');
  const names = [...source.matchAll(/^\s+"([^"]+)",$/gm)].map(m => m[1]);
  assert.ok(names.length > 50);
  for (const name of names) {
    const candidates = categories.shipbubbleCategoryCandidates(name);
    assert.equal(candidates.at(-1), categories.FALLBACK_CATEGORY, name);
  }
  assert.deepEqual(categories.shipbubbleCategoryCandidates('Laptops').slice(0, 1), ['electronics and gadgets']);
});

test('the quote route is authenticated, rate limited, wallet-checked and never trusts a client-supplied fee or seller', () => {
  const route = readFileSync('src/app/api/marketplace/delivery-quote/route.ts', 'utf8');
  assert.match(route, /shipbubbleQuoteConfig\(\)/);
  assert.match(route, /getAuthenticatedUser\(request\)/);
  assert.match(route, /consume_rate_limit/);
  assert.match(route, /business\.owner_id === user\.id/);
  assert.match(route, /if \(!isPackageSize\(item\.delivery_package_size\)\)/);
  assert.match(route, /deliveryQuoteResponse\(config, \{\s*buyerId: user\.id, itemId, priceKobo: Math\.round\(Number\(item\.price\) \* 100\)/);
  assert.doesNotMatch(route, /parsed\.data\.(fee|price|sender|courier)/);
  const response = readFileSync('src/lib/marketplace/delivery-quote-response.ts', 'utf8');
  assert.match(response, /option\.feeKobo \+ config\.walletReserveKobo <= walletKobo/);
  assert.match(response, /token: sealDeliveryQuote\(config, \{/);
});

test('a cart ships as one parcel: the smallest box that holds the largest item and the total weight', () => {
  const size = sizes.combinedPackageSize;
  assert.equal(size([{ size: 'small', quantity: 1 }]), 'small');
  assert.equal(size([{ size: 'small', quantity: 2 }]), 'medium', '4 kg needs the 5 kg box');
  assert.equal(size([{ size: 'large', quantity: 1 }, { size: 'small', quantity: 1 }]), 'extra_large', '17 kg needs the 30 kg box');
  assert.equal(size([{ size: 'medium', quantity: 3 }]), 'large');
  assert.equal(size([{ size: 'large', quantity: 2 }]), 'extra_large');
  assert.equal(size([{ size: 'extra_large', quantity: 2 }]), null, 'over 30 kg is not one parcel');
  for (const bad of [[], [{ size: 'huge', quantity: 1 }], [{ size: 'small', quantity: 0 }], [{ size: 'small', quantity: 1.5 }]]) {
    assert.equal(size(bad), null);
  }
});

test('cart quotes list every line with its quantity, in the combined box, under the heaviest line\'s category', async () => {
  const p = provider([courier('a', 100)]);
  const service = load(p.fetch);
  await service.getShipbubblePickupOptions(service.shipbubbleQuoteConfig(), sender, recipient, { lines: [
    { name: 'Phone case', price: 2000, size: 'small', category: 'Fashion', quantity: 2 },
    { name: 'Laptop', price: 450000, size: 'medium', category: 'Laptops', quantity: 1 },
  ] });
  const rates = p.requests.find(request => request.path === 'fetch_rates').body;
  assert.deepEqual(rates.package_items.map(line => [line.name, line.unit_weight, line.unit_amount, line.quantity]),
    [['Phone case', '2', '2000', '2'], ['Laptop', '5', '450000', '1']]);
  assert.deepEqual(rates.package_dimension, sizes.PACKAGE_SIZES.large.dimension, '9 kg needs the 15 kg box');
  assert.equal(rates.category_id, accountCategories.find(c => /electronics/i.test(c.category)).category_id);

  const heavy = load(provider([courier('a', 100)]).fetch);
  await assert.rejects(heavy.getShipbubblePickupOptions(heavy.shipbubbleQuoteConfig(), sender, recipient,
    { lines: [{ name: 'Fridge', price: 1, size: 'extra_large', category: null, quantity: 2 }] }), { reason: 'too_heavy' });
});

test('the cart quote route quotes the whole cart from the database, bound to the cart version', () => {
  const route = readFileSync('src/app/api/business-cart/delivery-quote/route.ts', 'utf8');
  assert.match(route, /getAuthenticatedUser\(request\)/);
  assert.match(route, /consume_rate_limit/);
  assert.match(route, /loadCartParcel\(cartId, user\.id\)/);
  assert.match(route, /itemId: cartQuoteKey\(cartId, parcel\.cartVersion\), priceKobo: parcel\.subtotalKobo/);
  assert.doesNotMatch(route, /parsed\.data\.(fee|price|sender|courier|lines)/);
  const cart = readFileSync('src/lib/marketplace/business-cart-delivery.ts', 'utf8');
  assert.match(cart, /\.eq\('id', cartId\)\.eq\('buyer_id', buyerId\)/);
  assert.match(cart, /business\.owner_id === buyerId/);
});
