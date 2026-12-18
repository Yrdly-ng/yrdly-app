const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

const read = path => readFileSync(path, 'utf8');
const transpile = path => ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function sizes(env = {}) {
  const exports = {};
  new Function('exports', 'process', transpile('src/lib/marketplace/package-sizes.ts'))(exports, { env });
  return exports;
}
const migration = read('supabase/migrations/20261208170000_catalog_delivery_package_size.sql');

test('the database accepts exactly the sizes the apps offer, and NULL', () => {
  const allowed = migration.match(/CHECK \(delivery_package_size IN \(([^)]*)\)\)/)[1].match(/'([a-z_]+)'/g).map(v => v.slice(1, -1));
  assert.deepEqual(allowed, sizes().PACKAGE_SIZE_KEYS);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS delivery_package_size text\n/);
  assert.doesNotMatch(migration, /NOT NULL|DEFAULT/);
});

test('sellers may read and write only the new column; no broader grants', () => {
  assert.match(migration, /GRANT SELECT \(delivery_package_size\) ON TABLE public\.catalog_items TO anon, authenticated;/);
  assert.match(migration, /GRANT INSERT \(delivery_package_size\) ON TABLE public\.catalog_items TO authenticated;/);
  assert.match(migration, /GRANT UPDATE \(delivery_package_size\) ON TABLE public\.catalog_items TO authenticated;/);
  assert.equal(migration.match(/GRANT/g).length, 3);
  assert.doesNotMatch(migration, /POLICY|REVOKE|DROP/);
});

test('every size has a positive weight and box, and sizes grow', () => {
  const { PACKAGE_SIZES, PACKAGE_SIZE_KEYS, isPackageSize } = sizes();
  let last = 0;
  for (const key of PACKAGE_SIZE_KEYS) {
    const { weightKg, dimension } = PACKAGE_SIZES[key];
    assert.ok(weightKg > last);
    last = weightKg;
    for (const side of Object.values(dimension)) assert.ok(Number.isInteger(side) && side > 0);
    assert.equal(isPackageSize(key), true);
  }
  for (const bad of ['', 'tiny', 'toString', null, undefined, 3]) assert.equal(isPackageSize(bad), false);
});

test('browsers read the column only when delivery is on, so catalog pages work before the migration', () => {
  assert.doesNotMatch(sizes().CATALOG_ITEM_COLUMNS, /delivery_package_size/);
  assert.match(sizes({ NEXT_PUBLIC_SHIPBUBBLE_DELIVERY_ENABLED: 'true' }).CATALOG_ITEM_COLUMNS, /, delivery_package_size$/);
  for (const path of ['src/lib/catalog/catalog-service.ts', 'src/components/businesses/BusinessDetailScreen.tsx', 'src/app/(app)/businesses/[businessId]/catalog/[itemId]/page.tsx']) {
    assert.doesNotMatch(read(path), /delivery_package_size, |in_stock, quantity, inventory_count, created_at, updated_at['"]/, path);
  }
});

function service() {
  const writes = [];
  const supabase = { auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from(table) {
      const q = { select() { return q; }, eq() { return q; },
        insert(payload) { writes.push(payload); return q; }, update(payload) { writes.push(payload); return q; },
        single: async () => ({ data: table === 'businesses' ? { owner_id: 'owner' } : { id: 'item' }, error: null }),
        then(resolve, reject) { return Promise.resolve({ data: { id: 'item' }, error: null }).then(resolve, reject); } };
      return q;
    } };
  const module = { exports: {} };
  const deps = { '../supabase/supabase': { supabase }, '../media/storage-service': {}, '@/lib/marketplace/package-sizes': sizes() };
  new Function('require', 'module', 'exports', 'process', transpile('src/lib/catalog/catalog-service.ts'))(n => deps[n] ?? {}, module, module.exports, { env: {} });
  return { CatalogService: module.exports.CatalogService, writes };
}

test('catalog saves send the size only when the editor provides it', async () => {
  const h = service();
  const base = { title: 'Item', description: 'Description', price: 1200, quantity: 1 };
  await h.CatalogService.createCatalogItem('biz', base);
  assert.equal('delivery_package_size' in h.writes[0], false);
  await h.CatalogService.createCatalogItem('biz', { ...base, delivery_package_size: 'large' });
  assert.equal(h.writes[1].delivery_package_size, 'large');
  await h.CatalogService.updateCatalogItem('item', 'biz', { delivery_package_size: null });
  assert.equal(h.writes[2].delivery_package_size, null);
  await h.CatalogService.updateCatalogItem('item', 'biz', { title: 'Renamed' });
  assert.equal('delivery_package_size' in h.writes[3], false);
});

test('the editor offers and sends a size only when delivery is on', () => {
  const dialog = read('src/components/catalog/CreateCatalogItemDialog.tsx');
  assert.match(dialog, /packageSizeField: deliveryEnabledClient \? <PackageSizeField form=\{form\} \/> : null/);
  assert.match(dialog, /const delivery = deliveryEnabledClient\s*\n\s*\? \{ delivery_package_size: isPackageSize\(values\.delivery_package_size\) \? values\.delivery_package_size : null \}\s*\n\s*: \{\};/);
  assert.equal(dialog.match(/\.\.\.delivery,/g).length, 2);
  const field = read('src/components/catalog/PackageSizeField.tsx');
  assert.match(field, /Item weight \(optional\)/);
  assert.match(field, /<option value="">No weight: I&apos;ll arrange delivery myself<\/option>/);
});

test('buyers are offered delivery only for items with a package size', () => {
  const buy = read('src/components/escrow/BuyButton.tsx');
  assert.match(buy, /itemType === 'catalog_item' && Boolean\(deliveryPackageSize\)/);
  assert.match(buy, /Seller arranges delivery/, 'items without a weight tell the buyer the seller handles delivery');
  assert.match(read('src/components/catalog/CatalogItemScreen.tsx'), /deliveryPackageSize=\{item\.delivery_package_size\}/);
});
