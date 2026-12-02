const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = (file) => fs.readFileSync(file, "utf8");

test("Explore Discover preserves Nearby, Communities and My circle as the outer modes", () => {
  const explore = read("src/app/(app)/explore/page.tsx");
  assert.match(explore, /import \\{ CommunityHub \\}/);
  assert.match(explore, /import \\{ CommunityScreen, type PeopleMode \\}/);
  assert.match(explore, /\\["nearby", "communities", "circle"\\]/);
  assert.match(explore, /mode === "communities"/);
  assert.match(explore, /<CommunityHub showHeader=\\{false\\} \\/>/);
  assert.match(explore, /<CommunityScreen mode=\\{discoverMode\\} showCommunitiesMode=\\{false\\} \\/>/);
  assert.match(explore, /params\\.set\\("mode", mode\\)/);
});

test("the unified Community destination exposes People, Businesses, and Groups", () => {
  const hub = read("src/components/communities/CommunityHub.tsx");
  for (const expected of [
    "key: \\"people\\", label: \\"People\\"",
    "key: \\"businesses\\", label: \\"Businesses\\"",
    "key: \\"groups\\", label: \\"Groups\\"",
    "<PeopleDirectory />",
    "<BusinessesScreen",
    "<CommunityDirectory embedded />",
    "aria-label=\\"Community sections\\"",
  ]) {
    assert.ok(hub.includes(expected), `Community hub should include ${expected}`);
  }
});
test("the unified hub exposes People, Businesses, and Groups as distinct sections", () => {
  const hub = read("src/components/communities/CommunityHub.tsx");
  for (const expected of [
    'key: "people", label: "People"',
    'key: "businesses", label: "Businesses"',
    'key: "groups", label: "Groups"',
    "<PeopleDirectory />",
    "<BusinessesScreen",
    "<CommunityDirectory embedded />",
    'aria-label="Community sections"',
  ]) {
    assert.ok(hub.includes(expected), `Community hub should include ${expected}`);
  }
});

test("people search uses public profile fields, excludes the current user and blocked accounts", () => {
  const people = read("src/components/communities/PeopleDirectory.tsx");
  for (const expected of [
    'aria-label="Search people"',
    '.from("public_profiles")',
    '.select("id, name, avatar_url, location")',
    '.neq("id", user.id)',
    '.ilike("name"',
    '.limit(30)',
    'profile?.blocked_users',
    'router.push(`/profile/${person.id}`)',
  ]) {
    assert.ok(people.includes(expected), `People search should include ${expected}`);
  }
});

test("People nearby remains available without duplicating the old Communities selector", () => {
  const hub = read("src/components/communities/CommunityHub.tsx");
  const screen = read("src/components/communities/CommunityScreen.tsx");
  assert.match(hub, /<CommunityScreen showCommunitiesMode=\{false\} \/>/);
  assert.match(screen, /showCommunitiesMode = true/);
  assert.match(screen, /\{showCommunitiesMode && \(/);
});

test("the standalone Community route reuses the same hub as Explore", () => {
  const page = read("src/app/(app)/community/page.tsx");
  assert.match(page, /import \{ CommunityHub \}/);
  assert.match(page, /<CommunityHub \/>/);
});
