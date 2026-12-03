const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const service = fs.readFileSync(path.join(root, 'src/lib/communities/community-service.ts'), 'utf8');
const management = fs.readFileSync(path.join(root, 'src/components/communities/CommunityManagement.tsx'), 'utf8');
const hub = fs.readFileSync(path.join(root, 'src/components/communities/CommunityHub.tsx'), 'utf8');
const directory = fs.readFileSync(path.join(root, 'src/components/communities/CommunityDirectory.tsx'), 'utf8');
const workspace = fs.readFileSync(path.join(root, 'src/components/communities/CommunityWorkspace.tsx'), 'utf8');
const membershipAdapter = fs.readFileSync(path.join(root, 'supabase/migrations/20261202074451_community_trigger_authenticated_role_only.sql'), 'utf8');

test('web community member queries default to active memberships and expose banned members separately', () => {
  assert.match(service, /members\(id: string, query = "", page = 0, status: "active" \| "banned" = "active"\)/);
  assert.match(service, /\.eq\("status", status\)/);
  assert.match(management, /tab === "banned".*CommunityService\.members\(community\.id, query, 0, "banned"\)/s);
  assert.match(management, /title: "Banned members"/);
  assert.match(management, /community\.owner_id \? "Recover ownership" : "Assign owner"/);
  assert.match(management, /\["members", "banned"\]\.includes\(tab\)/);
  assert.match(service, /sort\?: "popular" \| "active" \| "newest"/);
  assert.match(service, /last_activity_at/);
  assert.match(service, /community:communities\(id,name,description,avatar_url,type\)/);
  assert.match(service, /if \(opts\.type\) \{\s*q = q\.eq\("type", opts\.type\);/s);
  assert.match(directory, /value === "active"/);
  assert.match(hub, /CommunityDirectory embedded communityType="interest"/);
  assert.match(directory, /communityType/);
  assert.match(directory, /Discover Clubs/);
  assert.match(workspace, /This club is just getting started/);
  assert.match(directory, /visibleInvitations/);
  assert.match(directory, /visibleSubmissions/);
  assert.match(directory, /Quiet lately/);
  assert.match(directory, /last_activity_at/);
  assert.match(directory, /discoverSort/);
  assert.match(directory, /Newest/);
});

const people = fs.readFileSync(path.join(root, 'src/components/communities/PeopleDirectory.tsx'), 'utf8');

test('web people discovery uses the shared privacy-safe server RPC', () => {
  assert.match(people, /supabase\.rpc\("search_discoverable_people"/);
  assert.match(people, /p_search: searchTerm/);
  assert.match(people, /p_filter: filter/);
  assert.match(people, /p_limit: PAGE_SIZE/);
  assert.match(people, /p_offset: nextPage \* PAGE_SIZE/);
  assert.match(people, /type PeopleFilter = "recommended" \| "all" \| "neighbors" \| "mutuals"/);
  assert.doesNotMatch(people, /\.from\("public_profiles"\)/);
  assert.doesNotMatch(people, /profile\?\.blocked_users/);
});


test('legacy membership adapter bypasses privileged RPC writes and routes PostgREST authenticated-role requests safely', () => {
  assert.ok(membershipAdapter.includes('LANGUAGE plpgsql\nSECURITY INVOKER'));
  assert.ok(membershipAdapter.includes("current_user <> 'authenticated'"));
  assert.ok(membershipAdapter.includes("auth.role() IS DISTINCT FROM 'authenticated'"));
  assert.ok(!membershipAdapter.includes('pg_trigger_depth'));
});
