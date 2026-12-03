const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = (file) => fs.readFileSync(file, "utf8");

test("Explore Discover preserves Nearby, Communities and My circle as the outer modes", () => {
  const explore = read("src/app/(app)/explore/page.tsx");
  assert.match(explore, /key: "nearby", label: "Discover"/);
  assert.match(explore, /key: "communities", label: "Communities"/);
  assert.match(explore, /key: "circle", label: "My Connections"/);
  assert.match(explore, /role="tablist"/);
  assert.match(explore, /aria-label="Discover modes"/);
  assert.match(explore, /selectDiscoverMode/);
  assert.ok(explore.includes('discoverMode === "communities"'));
  assert.ok(explore.includes('<CommunityHub showHeader={false} />'));
  assert.ok(explore.includes('<CommunityScreen mode={discoverMode} showCommunitiesMode={false} showModeToggle={false} />'));
  assert.ok(explore.includes('params.set("mode", mode)'));
});

test("the unified Community destination exposes People, Businesses, and Clubs", () => {
  const hub = read("src/components/communities/CommunityHub.tsx");
  for (const expected of [
    'key: "people", label: "People"',
    'key: "businesses", label: "Businesses"',
    'key: "clubs", label: "Clubs"',
    "<PeopleDirectory />",
    "<BusinessesScreen",
    "<CommunityDirectory embedded communityType=\"interest\" />",
    'aria-label="Community sections"',
    'usePathname, useRouter, useSearchParams',
    'params.set("section", nextSection)',
    'router.replace',
  ]) {
    assert.ok(hub.includes(expected), `Community hub should include ${expected}`);
  }
});

test("people search uses the shared privacy-safe server RPC and supports the same filters as mobile", () => {
  const people = read("src/components/communities/PeopleDirectory.tsx");
  for (const expected of [
    'aria-label="Search people"',
    'supabase.rpc("search_discoverable_people"',
    'p_search: searchTerm',
    'p_filter: filter',
    'p_limit: PAGE_SIZE',
    'p_offset: nextPage * PAGE_SIZE',
    'type PeopleFilter = "recommended" | "all" | "neighbors" | "mutuals"',
    'router.push(`/profile/${person.id}`)',
  ]) {
    assert.ok(people.includes(expected), `People search should include ${expected}`);
  }
  assert.doesNotMatch(people, /\.from\("public_profiles"\)/);
});

test("Nearby people remain in the Nearby outer mode and are not duplicated in Communities", () => {
  const hub = read("src/components/communities/CommunityHub.tsx");
  const explore = read("src/app/(app)/explore/page.tsx");
  assert.doesNotMatch(hub, /CommunityScreen/);
  assert.match(explore, /<CommunityScreen mode=\{discoverMode\} showCommunitiesMode=\{false\} showModeToggle=\{false\} \/>/);
});

test("the standalone Community route reuses the same hub as Explore", () => {
  const page = read("src/app/(app)/community/page.tsx");
  assert.match(page, /import \{ CommunityHub \}/);
  assert.match(page, /<CommunityHub \/>/);
});

test("business category navigation preserves the active Communities destination", () => {
  const hub = read("src/components/communities/CommunityHub.tsx");
  assert.match(hub, /const businessBackTarget = showHeader[\s\S]*?\/community\?section=businesses/);
  assert.match(hub, /\/explore\?tab=discover&mode=communities&section=businesses/);
  assert.match(hub, /<BusinessesScreen backTarget=\{businessBackTarget\} \/>/);
});

test("privacy-safe people search migration excludes undiscoverable and blocked accounts", () => {
  const migration = read("supabase/migrations/20261201162550_community_people_search_v1.sql");
  assert.match(migration, /u\.discoverable is true/);
  assert.match(migration, /u\.is_banned/);
  assert.match(migration, /u\.is_suspended/);
  assert.match(migration, /public\.user_blocks/);
  assert.match(migration, /grant execute on function public\.search_discoverable_people/);
});

test("production owner-successor guard migration is tracked at its applied version", () => {
  const migration = read("supabase/migrations/20261202041814_community_owner_successor_account_guard.sql");
  assert.match(migration, /guard_community_owner_successor/);
  assert.match(migration, /REVOKE ALL ON FUNCTION/i);
  assert.match(migration, /GRANT UPDATE \(approval_status, reviewed_by, reviewed_at, rejection_reason\)/i);
});
