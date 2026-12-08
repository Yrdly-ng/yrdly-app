const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

function load(file) {
  const output = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', output)(mod, mod.exports, require);
  return mod.exports;
}

const card = readFileSync('src/components/posts/PostCard.tsx', 'utf8');
const header = card.slice(card.indexOf('const PostHeader = ('), card.indexOf('/* ── card content by type ── */'));

test('long names truncate on one line, left-aligned, with the badge beside them', () => {
  assert.match(header, /className="flex min-w-0 items-center gap-1 text-left"/);
  assert.match(header, /min-w-0 truncate font-yrdly-display font-bold/);
  assert.match(header, /<span className="flex-shrink-0">\s*<VerifiedBadge/);
  assert.doesNotMatch(header, /flex-wrap/);
});

test('time, place and edited share one line with separators only between items', () => {
  const meta = header.slice(header.indexOf('mt-0.5 flex min-w-0'));
  const time = meta.indexOf('timeAgo(');
  const firstDot = meta.indexOf('·');
  assert.ok(time > 0 && firstDot > time, 'the line starts with the time, not a separator');
  assert.match(meta, /<span className="truncate">\{postLocationLabel\}<\/span>/);
});

test('category and menu sit on the name line so the meta line gets the full width', () => {
  assert.match(card, /const PostHeaderActions = \(/);
  assert.match(header, /<div className="ml-auto flex-shrink-0">\{PostHeaderActions\}<\/div>/);
});

test('relative times use the right plural', () => {
  const { timeAgo } = load('src/lib/shared/utils.ts');
  const ago = (s) => timeAgo(new Date(Date.now() - s * 1000));
  assert.equal(ago(10), 'just now');
  assert.equal(ago(60), '1 minute ago');
  assert.equal(ago(3600), '1 hour ago');
  assert.equal(ago(86400 * 1.5), '1 day ago');
  assert.equal(ago(86400 * 3), '3 days ago');
  assert.equal(ago(31536000), '1 year ago');
  assert.equal(timeAgo(null), 'just now');
});
