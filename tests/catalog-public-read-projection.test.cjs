const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const projection = 'id, business_id, title, description, price, images, category, in_stock, quantity, inventory_count, created_at, updated_at';
const paths = [
  'src/components/businesses/BusinessDetailScreen.tsx',
  'src/lib/catalog/catalog-service.ts',
  'src/app/(app)/businesses/[businessId]/catalog/[itemId]/page.tsx',
];

test('catalog browser reads use an explicit safe projection', () => {
  for (const path of paths) {
    const source = readFileSync(path, 'utf8');
    // Either the literal projection or the shared constant built from it (see below).
    assert.ok(source.includes(projection) || source.includes('.select(CATALOG_ITEM_COLUMNS)'), path + ' must use the approved field projection');
    assert.doesNotMatch(source, /\.from\(['"]catalog_items['"]\)[\s\S]{0,100}\.select\(['"]\*['"]\)/, path + ' must not wildcard-select catalog rows');
    assert.doesNotMatch(source, /\.eq\(['"]moderation_status['"]/, path + ' must rely on database RLS instead of selecting moderation metadata');
  }
  // The shared constant is the approved projection, plus only the delivery package size when delivery is on.
  const columns = readFileSync('src/lib/marketplace/package-sizes.ts', 'utf8');
  assert.ok(columns.includes(`'${projection}' as const`), 'CATALOG_ITEM_COLUMNS must start from the approved projection');
  assert.match(columns, /\? `\$\{BASE_CATALOG_COLUMNS\}, delivery_package_size`\s*\n\s*: BASE_CATALOG_COLUMNS\)/);
  assert.doesNotMatch(columns, /moderation_status|transaction_id|'\*'/);
  const chat = readFileSync('src/app/(app)/businesses/[businessId]/catalog/[itemId]/chat/page.tsx', 'utf8');
  assert.doesNotMatch(chat, /\.eq\(['"]moderation_status['"]/, 'chat page must rely on database RLS');
});
