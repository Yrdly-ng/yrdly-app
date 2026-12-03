const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = (file) => fs.readFileSync(file, "utf8");

test("My Area is a distinct filter in both web and mobile people search", () => {
  const web = read("src/components/communities/PeopleDirectory.tsx");
  const mobile = read("src/components/people/PeopleDirectory.tsx");
  for (const [surface, source] of [["web", web], ["mobile", mobile]]) {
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
  assert.equal((migration.match(/v_home_ward IS NOT NULL/g) || []).length, 2);
  assert.equal((migration.match(/v_home_lga IS NOT NULL/g) || []).length, 2);
  assert.equal((migration.match(/v_home_state IS NOT NULL/g) || []).length, 2);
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
  assert.doesNotMatch(migration, /RETURNS TABLE[\s\S]*?home_state text[\s\S]*?home_lga text[\s\S]*?home_ward text/i);
});
