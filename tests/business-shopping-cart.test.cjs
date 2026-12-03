const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

test('business cart schema is isolated per buyer and business with immutable order lines', () => {
  const sql = read('supabase/migrations/20261202190000_business_shopping_cart_foundation.sql');
  assert.match(sql, /UNIQUE \(buyer_id, business_id\)/);
  assert.match(sql, /UNIQUE \(cart_id, catalog_item_id\)/);
  assert.match(sql, /product_title text NOT NULL/);
  assert.match(sql, /line_total = quantity \* unit_price/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
});

test('multi-item reservation locks and reserves all products before creating one escrow', () => {
  const sql = read('supabase/migrations/20261202193000_business_multi_item_checkout.sql');
  assert.match(sql, /create_business_order_reservation/);
  assert.match(sql, /cart_version/);
  assert.match(sql, /FOR UPDATE OF ci/);
  assert.match(sql, /reserve_catalog_stock\(v_item.id, v_quantity\)/);
  assert.match(sql, /item_type, metadata/);
  assert.match(sql, /'business_order'/);
  assert.match(sql, /business_order_id/);
  assert.match(sql, /DELETE FROM public.business_cart_items/);
});

test('payment, abandonment and expiry update business orders without changing single-item checkout contract', () => {
  const sql = read('supabase/migrations/20261202193000_business_multi_item_checkout.sql');
  assert.match(sql, /IF tx.item_type = 'business_order' THEN/);
  assert.match(sql, /business_order_inventory_not_reserved/);
  assert.match(sql, /release_catalog_stock\(line.catalog_item_id, line.quantity\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public.expire_stale_checkout_reservations/);
  assert.match(sql, /CREATE TRIGGER sync_business_order_escrow_status/);
  assert.match(sql, /NEW\\.status::text IN/);
  assert.match(sql, /THEN NEW\\.status::text/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public.apply_escrow_refund/);
  assert.match(sql, /business_order_refund_inventory_state_unknown/);
  const legacy = read('supabase/migrations/20261009120400_checkout_reliability_d.sql');
  assert.match(legacy, /create_checkout_reservation/);
  assert.match(legacy, /'post','catalog_item'/);
});

test('server checkout derives reservation from authenticated cart and verifies Payluk fee', () => {
  const route = read('src/app/api/business-cart/checkout/route.ts');
  assert.match(route, /getAuthenticatedUser/);
  assert.match(route, /create_business_order_reservation/);
  assert.match(route, /PaylukService\.createEscrow/);
  assert.match(route, /providerFee < commission/);
  assert.match(route, /p_commission_rate/);
  assert.match(route, /status: 'reconciling'/);
});

test('cart and order APIs enforce authenticated ownership', () => {
  const cart = read('src/app/api/business-cart/route.ts');
  const orders = read('src/app/api/business-orders/route.ts');
  assert.match(cart, /getAuthenticatedUser/);
  assert.match(cart, /business\.owner_id === user\.id/);
  assert.match(orders, /business\.owner_id !== user\.id/);
  assert.match(orders, /business_order_items/);
});

test('web exposes add-to-cart, cart checkout and seller order views', () => {
  const web = read('src/components/businesses/BusinessDetailScreen.tsx');
  const hook = read('src/hooks/use-business-cart.ts');
  const orders = read('src/components/businesses/BusinessOrdersPanel.tsx');
  assert.match(web, /Add to Cart/);
  assert.match(web, /api\/business-cart\/checkout/);
  assert.match(hook, /action: "add"/);
  assert.match(orders, /Mark sent \/ handed over/);
});

test('Payluk webhook and recovery paths recognize business parent orders', () => {
  const webhook = read('src/app/api/webhooks/payluk/route.ts');
  const recovery = read('src/app/api/cron/reconcile-payluk-payments/route.ts');
  assert.match(webhook, /'post', 'catalog_item', 'business_order'/);
  assert.match(webhook, /products from/);
  assert.match(recovery, /'post', 'catalog_item', 'business_order'/);
  assert.match(recovery, /business_order_items/);
});

test('checkout resumes the same Payluk escrow instead of creating duplicate orders', () => {
  const route = read('src/app/api/business-cart/checkout/route.ts');
  assert.match(route, /cart_version/);
  assert.match(route, /PaylukService\.verifyEscrow/);
  assert.match(route, /resumed: true/);
  assert.match(route, /alreadyPaid: true/);
  assert.match(route, /activeOrder/);
  assert.match(route, /unpaid order from this business/);
  assert.match(route, /expire_stale_checkout_reservations/);
});
