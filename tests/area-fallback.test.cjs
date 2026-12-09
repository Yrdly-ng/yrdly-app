const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
function load(file, imports = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("module", "exports", "require", code)(module, module.exports, (n) => {
    assert.ok(Object.hasOwn(imports, n), `Unexpected import ${n}`);
    return imports[n];
  });
  return module.exports;
}
const fb = load("src/lib/location/area-fallback.ts", {
  "@/data/lgas.json": { default: JSON.parse(fs.readFileSync("src/data/lgas.json", "utf8")) },
  "@/data/states.json": { default: JSON.parse(fs.readFileSync("src/data/states.json", "utf8")) },
});

test("area only keeps state and lga, never coordinates", () => {
  const loc = fb.buildAreaLocation("", "Abia", "Aba North");
  assert.deepEqual(loc, { address: "Aba North, Abia", state: "Abia", lga: "Aba North" });
  assert.equal("lat" in loc, false);
  assert.equal("lng" in loc, false);
});

test("typed address is preserved alongside the area", () => {
  assert.equal(fb.buildAreaLocation(" 12 Market Rd ", "Abia", "Aba North").address, "12 Market Rd");
});

test("an LGA from another state is dropped", () => {
  const loc = fb.buildAreaLocation("", "Abia", "Bwari");
  assert.equal(loc.lga, undefined);
  assert.equal(loc.state, "Abia");
});

test("LocationInput fallback offers State and LGA without coordinates", () => {
  const src = fs.readFileSync("src/components/location/LocationInput.tsx", "utf8");
  assert.match(src, /aria-label="State"/);
  assert.match(src, /aria-label="Local government area"/);
  assert.match(src, /buildAreaLocation/);
});
