const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

function load(file) {
  const output = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', output)(mod, mod.exports);
  return mod.exports;
}

const t = load('src/lib/comments/comment-thread.ts');
const c = (id, extra = {}) => ({
  id,
  userId: 'someone',
  authorName: 'Neighbour',
  authorImage: '',
  text: `comment ${id}`,
  timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, Number(id.replace(/\D/g, '')))).toISOString(),
  parentId: null,
  likeCount: 0,
  isLikedByMe: false,
  ...extra,
});

test('your fresh comments sit on top; the rest and all replies read oldest first', () => {
  const { roots, replies } = t.buildCommentTree(
    [c('c1'), c('c4'), c('c2'), c('r3', { parentId: 'c1' }), c('r2', { parentId: 'c1' })],
    ['c4']
  );
  assert.deepEqual(roots.map((x) => x.id), ['c4', 'c1', 'c2']);
  assert.deepEqual(replies.c1.map((x) => x.id), ['r2', 'r3']);
});

test('compact ages read like Instagram', () => {
  const now = Date.UTC(2026, 5, 1);
  const ago = (ms) => t.compactAge(new Date(now - ms).toISOString(), now);
  assert.equal(ago(1000), 'now');
  assert.equal(ago(45_000), '45s');
  assert.equal(ago(5 * 60_000), '5m');
  assert.equal(ago(3 * 3_600_000), '3h');
  assert.equal(ago(2 * 86_400_000), '2d');
  assert.equal(ago(21 * 86_400_000), '3w');
  assert.equal(ago(400 * 86_400_000), '1y');
});

test('answering a reply stays in the root thread', () => {
  assert.equal(t.threadRootId({ id: 'r1', parentId: 'c1' }), 'c1');
  assert.equal(t.threadRootId({ id: 'c1', parentId: null }), 'c1');
});

test('the realtime echo of our own posting comment is ignored, others are not', () => {
  const list = [c('temp-1', { userId: 'me', text: 'Fresh boy', status: 'pending' })];
  assert.equal(t.isEchoOfPending(list, { user_id: 'me', text: 'Fresh boy', parent_id: null }, 'me'), true);
  assert.equal(t.isEchoOfPending(list, { user_id: 'you', text: 'Fresh boy', parent_id: null }, 'me'), false);
  assert.equal(t.isEchoOfPending(list, { user_id: 'me', text: 'Fresh boy', parent_id: 'c1' }, 'me'), false);
});

test('the comment section posts optimistically and leaves like counts to the database', () => {
  const source = readFileSync('src/components/CommentSection.tsx', 'utf8');
  assert.match(source, /status: 'pending'/);
  assert.match(source, /Posting…/);
  assert.match(source, /status: 'failed'/);
  assert.match(source, /QUICK_REACTIONS/);
  assert.doesNotMatch(source, /update\(\{ like_count/);
  assert.doesNotMatch(source, /bookmarkedComments/);
});

test('comment authors open their profile from their name or avatar, once the comment is saved', () => {
  const section = readFileSync('src/components/CommentSection.tsx', 'utf8');
  assert.match(section, /href=\{`\/profile\/\$\{userId\}`\}/);
  assert.match(section, /const profileId = comment\.status \? null : comment\.userId;/);
  assert.match(section, /<ProfileLink userId=\{profileId\} label=\{comment\.authorName\} className="font-semibold/);
  assert.match(section, /<ProfileLink userId=\{author\.id\} label=\{author\.name\}/);
});

test('share buttons use the YRDLY share icon, not lucide Share2', () => {
  const { execSync } = require('node:child_process');
  const left = execSync('grep -rlw Share2 src --include=*.tsx || true', { encoding: 'utf8' }).trim().split('\n').filter(f => f && !f.endsWith('icons/ShareIcon.tsx'));
  assert.deepEqual(left, []);
});
