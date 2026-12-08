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
