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
    assert.ok(source.includes(projection), path + ' must use the approved field projection');
    assert.doesNotMatch(source, /\.from\(['"]catalog_items['"]\)[\s\S]{0,100}\.select\(['"]\*['"]\)/, path + ' must not wildcard-select catalog rows');
    assert.doesNotMatch(source, /\.eq\(['"]moderation_status['"]/, path + ' must rely on database RLS instead of selecting moderation metadata');
  }
  const chat = readFileSync('src/app/(app)/businesses/[businessId]/catalog/[itemId]/chat/page.tsx', 'utf8');
  assert.doesNotMatch(chat, /\.eq\(['"]moderation_status['"]/, 'chat page must rely on database RLS');
});
