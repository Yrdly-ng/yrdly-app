const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("safe back counts in-app navigations in memory, not browser history length", () => {
  const src = read("src/lib/navigation/safe-back.ts");
  assert.doesNotMatch(src, /history\.length/);
  assert.match(src, /if \(canGoBackInApp\(\)\) router\.back\(\);\s*else router\.replace\(fallback\)/);
  assert.match(read("src/components/layout/MainLayout.tsx"), /noteNavigation\(pathname\)/);
});

test("pages reached from shared links use the safe back handler", () => {
  const pages = [
    "src/components/posts/PostDetailView.tsx",
    "src/app/(app)/marketplace/[itemId]/MarketplaceItemPageClient.tsx",
    "src/app/(app)/events/[id]/EventPageClient.tsx",
    "src/app/(app)/profile/[userId]/page.tsx",
    "src/app/(app)/alerts/[alertId]/page.tsx",
    "src/components/groups/GroupScreen.tsx",
  ];
  for (const file of pages) {
    const src = read(file);
    assert.match(src, /useSafeBack\(/, file);
    assert.doesNotMatch(src, /history\.length/, file);
    assert.doesNotMatch(src, /onClick=\{\(\) => router\.back\(\)\}/, `${file} still calls router.back() directly`);
  }
});
