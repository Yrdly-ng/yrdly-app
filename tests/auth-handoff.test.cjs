const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");

const load = (file, deps = {}) => {
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const m = { exports: {} };
  new Function("require", "module", "exports", source)((n) => deps[n] || {}, m, m.exports);
  return m.exports;
};
const nav = load("src/lib/auth/auth-navigation.ts");
const { parseHandoffHash, handoffDestination } = load("src/lib/auth/handoff.ts", { "./auth-navigation": nav });

test("reads both tokens from the fragment", () => {
  assert.deepEqual(parseHandoffHash("#access_token=a.b.c&refresh_token=r1"), { accessToken: "a.b.c", refreshToken: "r1" });
});

test("a missing token means no handoff", () => {
  assert.equal(parseHandoffHash("#access_token=a"), null);
  assert.equal(parseHandoffHash(""), null);
});

test("destination stays inside the app", () => {
  assert.equal(handoffDestination("/onboarding/profile"), "/onboarding/profile");
  assert.equal(handoffDestination("//evil.com"), "/home");
  assert.equal(handoffDestination("https://evil.com"), "/home");
  assert.equal(handoffDestination(null), "/home");
});

test("the handoff page clears the tokens from the address bar before using them", () => {
  const page = readFileSync("src/app/auth/handoff/page.tsx", "utf8");
  assert.ok(page.indexOf("replaceState") < page.indexOf("setSession"));
});
