const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = (file) => fs.readFileSync(file, "utf8");

test("My Area is a distinct filter in both web and mobile people search", () => {
  const web = read("src/components/communities/PeopleDirectory.tsx");
  // The native screen lives in the sibling yrdly-mobile checkout; check it when present.
  const mobilePath = require("node:path").resolve(__dirname, "../../yrdly-mobile/src/components/people/PeopleDirectory.tsx");
  const surfaces = [["web", web]];
  if (fs.existsSync(mobilePath)) surfaces.push(["mobile", read(mobilePath)]);
  for (const [surface, source] of surfaces) {
    assert.match(source, /recommended/);
    assert.match(source, /neighbors/);
    assert.match(source, /My Area/);
    assert.match(source, /Mutual Connections/);
    assert.match(source, /All People/);
    assert.doesNotMatch(source, /label: ["']Sellers["']/);
  }
});

test("My Area is enforced by both server RPCs using home ward, LGA and state", () => {
  const migration = read("supabase/migrations/20261203090000_implement_people_my_area_filter.sql");
  assert.match(migration, /CREATE OR REPLACE FUNCTION private\.query_nearby_people/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION private\.search_discoverable_people/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.recommended_people/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.recommended_people/);
  assert.equal((migration.match(/p_filter = 'neighbors'/g) || []).length, 2);
  // Twice in the two filtering RPCs, once more in recommended_people's area score.
  assert.equal((migration.match(/v_home_ward IS NOT NULL/g) || []).length, 3);
  assert.equal((migration.match(/v_home_lga IS NOT NULL/g) || []).length, 3);
  assert.equal((migration.match(/v_home_state IS NOT NULL/g) || []).length, 3);
  const recommended = migration.slice(migration.indexOf("FUNCTION public.recommended_people"));
  assert.match(recommended, /WHEN v_home_ward IS NOT NULL[\s\S]*?THEN 5/);
  assert.match(migration, /public\.user_blocks/);
  assert.match(migration, /candidate_follow/);
  assert.match(migration, /candidate_back/);
  assert.match(migration, /u\.discoverable IS TRUE/);
  assert.match(migration, /u\.nearby_enabled IS TRUE/);
});

test("Nearby remains radius-limited and does not expose home location fields", () => {
  const migration = read("supabase/migrations/20261203090000_implement_people_my_area_filter.sql");
  assert.match(migration, /extensions\.st_dwithin\(np\.location, v_origin, p_radius_meters\)/i);
  assert.match(migration, /distance_band text/i);
  assert.doesNotMatch(migration, /RETURNS TABLE\s*\([^)]*home_(?:state|lga|ward)/i);
});
