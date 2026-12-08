const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const read = (f) => readFileSync(f, 'utf8');

test('double-tapping a post photo likes it with a heart burst, a single tap still opens it', () => {
  const card = read('src/components/posts/PostCard.tsx');
  assert.equal((card.match(/onImageClick=\{handleMediaTap\}/g) || []).length, 2);
  assert.match(card, /if \(!isLiked\) void handleLike\(\);/);
  assert.match(card, /handleImageClick\(index\);\n    \}, 260\);/);
  assert.match(card, /animate-heart-burst/);
  const css = read('src/app/globals.css');
  assert.match(css, /@keyframes heartBurst/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n  \.animate-heart-burst/);
});

test('empty lists use the one animated empty state with a next step', () => {
  for (const file of [
    'src/app/(app)/bookmarks/page.tsx',
    'src/app/(app)/my-tickets/page.tsx',
    'src/app/(app)/my-events/page.tsx',
    'src/components/messages/MessagesScreen.tsx',
  ]) {
    const src = read(file);
    assert.match(src, /<EmptyState[\s\S]*?action=\{\{ label:/, file);
  }
  assert.doesNotMatch(read('src/app/(app)/my-tickets/page.tsx'), /font-jersey25/);
  const empty = read('src/components/ui/empty-state.tsx');
  assert.match(empty, /yrdly-empty-spin/);
  assert.match(read('src/app/globals.css'), /\.yrdly-empty-spin, \.yrdly-empty-float \{ animation: none; \}/);
});
