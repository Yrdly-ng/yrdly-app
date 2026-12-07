const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");
const loaded = { exports: {} };
const source = ts.transpileModule(
  readFileSync("src/lib/payments/safe-payluk-link.ts", "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
new Function("exports", source)(loaded.exports);
const { safePaylukLink } = loaded.exports;

test("payment redirect only opens Payluk https pages", () => {
  assert.equal(safePaylukLink("https://checkout.payluk.ng/pay/abc"), "https://checkout.payluk.ng/pay/abc");
  assert.equal(safePaylukLink("https://payluk.ng/x"), "https://payluk.ng/x");
  for (const bad of [
    null, "", "not a url", "javascript:alert(1)", "http://checkout.payluk.ng/pay",
    "https://evil.example/pay", "https://payluk.ng.evil.example/pay",
    "https://evilpayluk.ng/pay", "https://user:pw@checkout.payluk.ng/pay",
  ]) {
    assert.equal(safePaylukLink(bad), null, String(bad));
  }
});

test("payment redirect page uses the allowlist, not a prefix check", () => {
  const page = readFileSync("src/app/(app)/payment/redirect/page.tsx", "utf8");
  assert.match(page, /safePaylukLink\(/);
  assert.doesNotMatch(page, /startsWith\(['"]https:\/\/['"]\)/);
});
