const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const ts = require('typescript');

function load(file) {
  const output = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', output)(mod, mod.exports, require);
  return mod.exports;
}

const sections = load('src/lib/admin/admin-sections.ts');

test('every admin route lights up exactly one dashboard tab', () => {
  const tab = (p) => sections.activeAdminSection(p).key;
  assert.equal(tab('/admin'), 'overview');
  assert.equal(tab('/admin/'), 'overview');
  assert.equal(tab('/admin/moderation'), 'reports');
  assert.equal(tab('/admin/disputes/abc'), 'disputes');
  assert.equal(tab('/admin/create-alert'), 'safety');
  assert.equal(tab('/admin/daily-challenges/payouts'), 'daily');
  assert.equal(tab('/admin/daily-engagement'), 'daily');
  assert.equal(tab('/admin/campaigns/small-businesses'), 'campaigns');
  assert.equal(tab('/admin/giveaways/avengers-doomsday'), 'giveaway');
  assert.equal(tab('/admin/community-review'), 'overview');
});

test('every admin page sits under a dashboard tab', () => {
  for (const s of sections.ADMIN_SECTIONS) {
    const file = `src/app/(app)${s.href}/page.tsx`;
    assert.ok(existsSync(file), `${s.label} points at a missing page: ${file}`);
  }
});

test('pending totals only add counts we actually have', () => {
  assert.equal(sections.pendingTotal({ reports: 3, disputes: null, appeals: 0, safetyAlerts: 2 }), 5);
  assert.equal(sections.pendingTotal({}), 0);
});

test('old scattered admin entry points now lead into the dashboard', () => {
  for (const [file, target] of [
    ['src/app/(app)/settings/safety/page.tsx', '/admin/safety'],
    ['src/app/(app)/settings/disputes/page.tsx', '/admin/disputes'],
    ['src/app/(app)/settings/moderation/page.tsx', '/admin/moderation'],
  ]) assert.match(readFileSync(file, 'utf8'), new RegExp(`redirect\\("${target}"\\)`));
  const menu = readFileSync('src/components/settings/settings-menu.ts', 'utf8');
  assert.equal((menu.match(/href: "\/admin/g) || []).length, 1);
  assert.doesNotMatch(menu, /Admin Tools/);
  const dropdown = readFileSync('src/components/profile/ProfileDropdown.tsx', 'utf8');
  assert.doesNotMatch(dropdown, /Campaign review/);
  assert.equal((dropdown.match(/navigate\("\/admin/g) || []).length, 1);
});

test('the overview counts are admin-only and never blank the whole dashboard', () => {
  const route = readFileSync('src/app/api/admin/overview/route.ts', 'utf8');
  assert.match(route, /requireReportAdmin\(request\)/);
  assert.match(route, /head: true/);
  assert.match(route, /return error \? null/);
  const layout = readFileSync('src/app/(app)/admin/layout.tsx', 'utf8');
  assert.match(layout, /<AdminRouteGuard>\s*<AdminShell>/);
});
