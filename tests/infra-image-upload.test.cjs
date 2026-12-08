const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');

const read = (path) => readFileSync(path, 'utf8');

test('image optimization remains bypassed while Vercel returns payment-required', () => {
  const config = read('next.config.mjs');
  assert.match(config, /unoptimized:\s*true/);
  assert.match(config, /hostname:\s*supabaseStorageHost/);
});

test('image uploads use the bounded resize/re-encode helper', () => {
  const storage = read('src/lib/media/storage-service.ts');
  assert.match(storage, /maxEdge\s*\/\s*Math\.max\(image\.width,\s*image\.height\)/);
  assert.match(storage, /bucket === "user-avatars" \? 640 : 2048/);
  // Photos saved as PNG become JPEG, but keep their path so callers' URLs still work.
  assert.match(storage, /file\.type === "image\/png" && blob\.size > PNG_PHOTO_BYTES/);
  assert.match(storage, /await this\.convertHeicToJpeg\(file\),\s*bucket,/);
  assert.match(storage, /1\.5\s*\*\s*1024\s*\*\s*1024/);
  assert.match(storage, /image\/webp/);
  assert.match(storage, /blob\.size\s*>=\s*file\.size/);
  assert.match(storage, /uploadPath/);
  assert.match(storage, /\.jpg/);
});

test('web post, marketplace, event and catalog uploads use StorageService', () => {
  for (const path of [
    'src/app/(app)/posts/create/page.tsx',
    'src/app/(app)/marketplace/create/page.tsx',
    'src/app/(app)/marketplace/edit/[itemId]/page.tsx',
    'src/app/(app)/events/create/page.tsx',
    'src/lib/catalog/catalog-service.ts',
  ]) {
    const source = read(path);
    assert.match(source, /StorageService\.uploadFile/, path);
    assert.doesNotMatch(source, /\.from\(['"](?:post-images|catalog-items)['"]\)\s*\.upload\(/, path);
  }
});

test('hot foreign-key migration includes the reviewed index targets', () => {
  const migration = read('supabase/migrations/20261201132003_add_fk_indexes_for_hot_tables.sql');
  for (const index of [
    'idx_communities_created_by',
    'idx_campaign_sale_evidence_participation_id',
    'idx_posts_daily_prompt_id',
    'idx_followers_following_id',
    'idx_catalog_items_transaction_id',
    'idx_conversations_last_message_sender_id',
    'idx_conversations_created_by',
    'idx_payment_reconciliation_flags_transaction_id',
    'idx_community_comments_community_id',
    'idx_community_comments_author_id',
    'idx_post_bookmarks_post_id',
    'idx_community_jobs_community_id',
    'idx_ticket_checkout_reservations_buyer_id',
    'idx_ticket_checkout_reservations_tier_id',
    'idx_community_join_requests_user_id',
    'idx_community_join_requests_reviewed_by',
  ]) {
    assert.match(migration, new RegExp('CREATE INDEX IF NOT EXISTS ' + index));
  }
});

test('payout account lookup migration has the reviewed index', () => {
  const migration = read('supabase/migrations/20261201132335_add_payout_requests_account_index.sql');
  assert.match(migration, /CREATE INDEX IF NOT EXISTS idx_payout_requests_account_id/);
});
