const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("create menu slides in without a bouncy spring", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src/components/layout/CreateMenuOverlay.tsx"), "utf8");
  assert.doesNotMatch(src, /type:\s*"spring"/);
  assert.match(src, /type:\s*"tween"/);
});
