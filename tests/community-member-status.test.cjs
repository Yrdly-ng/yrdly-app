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
  assert.match(directory, /Find groups/);
  assert.match(workspace, /This group is just getting started/);
  assert.match(directory, /visibleInvitations/);
  assert.match(directory, /visibleSubmissions/);
  assert.match(directory, /Quiet lately/);
  assert.match(directory, /last_activity_at/);
  assert.match(directory, /discoverSort/);
  assert.match(directory, /Newest/);
});
