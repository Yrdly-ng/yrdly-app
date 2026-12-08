const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

const src = readFileSync("src/components/CommentSection.tsx", "utf8");

test("composer buttons keep the keyboard up so the sheet does not move under the tap", () => {
  const send = src.slice(src.indexOf('type="submit"'), src.indexOf('type="submit"') + 200);
  assert.match(send, /onMouseDown=\{keepKeyboard\}/);
  assert.match(src, /key=\{emoji\} type="button" onMouseDown=\{keepKeyboard\}/);
});

test("the business slideshow is gone from the feed and the business directory", () => {
  for (const f of ["src/components/feed/HomeScreen.tsx", "src/components/businesses/BusinessesScreen.tsx"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /ParticipatingBusinessesShowcase/);
  }
});

test("the business cart is pinned above the phone tab bar, not buried under the catalog", () => {
  const detail = readFileSync("src/components/businesses/BusinessDetailScreen.tsx", "utf8");
  assert.match(detail, /BOTTOM_NAV_CLEARANCE/);
  assert.match(detail, /className="fixed inset-x-3 z-40/);
  assert.doesNotMatch(detail, /sticky bottom-4 z-20 mt-5/);
});

test("directory cards are compact rows on phones", () => {
  const screen = readFileSync("src/components/businesses/BusinessesScreen.tsx", "utf8");
  assert.match(screen, /flex-row overflow-hidden rounded-2xl sm:flex-col/);
});
