const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = (file) => fs.readFileSync(file, "utf8");

test("Explore Discover preserves Nearby, Communities and My circle as the outer modes", () => {
  const explore = read("src/app/(app)/explore/page.tsx");
  assert.match(explore, /key: "nearby", label: "Nearby"/);
  assert.match(explore, /key: "communities", label: "Communities"/);
  assert.match(explore, /key: "circle", label: "My circle"/);
  assert.match(explore, /role="tablist"/);
  assert.match(explore, /aria-label="Discover modes"/);
  assert.match(explore, /selectDiscoverMode/);
  assert.ok(explore.includes('discoverMode === "communities"'));
  assert.ok(explore.includes('<CommunityHub showHeader={false} />'));
  assert.ok(explore.includes('<CommunityScreen mode={discoverMode} showCommunitiesMode={false} showModeToggle={false} />'));
  assert.ok(explore.includes('params.set("mode", mode)'));
});

test("the unified Community destination exposes People, Businesses, and Groups", () => {
  const hub = read("src/components/communities/CommunityHub.tsx");
  for (const expected of [
    'key: "people", label: "People"',
    'key: "businesses", label: "Businesses"',
    'key: "groups", label: "Groups"',
    "<PeopleDirectory />",
    "<BusinessesScreen",
    "<CommunityDirectory embedded communityType=\"interest\" />",
    'aria-label="Community sections"',
    'backTarget="/explore?tab=discover&mode=communities&section=businesses"',
  ]) {
    assert.ok(hub.includes(expected), `Community hub should include ${expected}`);
  }
});

test("web People directory uses the same privacy-safe paginated RPC and filters as mobile", () => {
  const people = read("src/components/communities/PeopleDirectory.tsx");
  for (const expected of [
    'supabase.rpc("search_discoverable_people"',
    'p_search: searchTerm',
    'p_filter: filter',
    'p_limit: PAGE_SIZE',
    'p_offset: nextPage * PAGE_SIZE',
    'type PeopleFilter = "all" | "mutuals" | "sellers"',
    'role="group" aria-label="People filters"',
    'searchTerm.length < 2',
    'replace(/^@/, "")',
    'label: "Mutuals"',
    'label: "Sellers"',
    'Load more',
    'router.push(`/profile/${person.id}`)',
  ]) {
    assert.ok(people.includes(expected), `People search should include ${expected}`);
  }
  assert.doesNotMatch(people, /from\(["']public_profiles["']\)/);
});

test("ownership successor trigger rejects suspended, banned and deletion-requested accounts", () => {
  const migration = read("supabase/migrations/20261202014000_community_owner_successor_account_guard.sql");
  const approvalTrigger = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION public.fn_community_owner_on_approval()"));
  assert.ok(
    approvalTrigger.indexOf("INSERT INTO public.community_memberships") < approvalTrigger.indexOf("UPDATE public.communities"),
    "creator membership must exist before the owner guard validates the owner_id update"
  );
  for (const expected of [
    "private.guard_community_owner_successor",
    "BEFORE UPDATE OF owner_id, type",
    "Interest communities must retain an active owner",
    "m.status = 'active'",
    "coalesce(u.status, 'active') = 'active'",
    "NOT coalesce(u.is_suspended, false)",
    "NOT coalesce(u.is_banned, false)",
    "NOT coalesce(u.delete_requested, false)",
    "REVOKE UPDATE ON TABLE public.communities FROM PUBLIC, anon, authenticated",
    "GRANT UPDATE (approval_status, reviewed_by, reviewed_at, rejection_reason)",
  ]) {
    assert.ok(migration.includes(expected), `Ownership guard should enforce ${expected}`);
  }
});

test("shared People search RPC enforces discovery, account-status and block privacy on the server", () => {
  const migration = read("supabase/migrations/20261201162550_community_people_search_v1.sql");
  for (const expected of [
    "u.discoverable is true",
    "u.is_banned",
    "u.is_suspended",
    "u.status, 'active'",
    "viewer.blocked_users",
    "public.user_blocks",
    "grant execute on function public.search_discoverable_people",
    "to authenticated",
    "from public, anon",
  ]) {
    assert.ok(migration.includes(expected), `People search migration should enforce ${expected}`);
  }
});

test("Nearby people stay in the Nearby outer mode, not duplicated inside Communities", () => {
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
