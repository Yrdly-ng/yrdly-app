const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = (file) => fs.readFileSync(file, "utf8");

test("web Community hub uses Clubs as the canonical section and keeps legacy group links working", () => {
  const hub = read("src/components/communities/CommunityHub.tsx");
  assert.match(hub, /key: "clubs", label: "Clubs"/);
  assert.match(hub, /requestedSection === "groups" \? "clubs"/);
  assert.match(hub, /requestedSection === "clubs"/);
  assert.match(hub, /section === "clubs"/);
});

test("web interest directory is presented as Clubs with discovery sort filters", () => {
  const directory = read("src/components/communities/CommunityDirectory.tsx");
  assert.match(directory, /directoryTitle = communityType === "interest" \? "Clubs"/);
  assert.match(directory, /"My Clubs"/);
  assert.match(directory, /"Discover Clubs"/);
  assert.match(directory, /"Popular"/);
  assert.match(directory, /"Active"/);
  assert.match(directory, /"Newest"/);
  assert.match(directory, /tab === "discover"/);
  assert.match(directory, /Create .*club/);
  assert.match(directory, /No matching clubs/);
});

test("web Club submissions retain moderator approval and interest type", () => {
  const service = read("src/lib/communities/community-service.ts");
  assert.match(service, /type: "interest"/);
  assert.match(service, /approval_status: "pending"/);
  assert.match(service, /This Club is already awaiting approval/);
  const policy = read("supabase/migrations/20261202004645_community_policy_consolidation.sql");
  assert.match(policy, /CREATE POLICY communities_insert_authenticated/);
  assert.match(policy, /type = 'interest'/);
  assert.match(policy, /approval_status = 'pending'/);
  assert.match(policy, /u.phone_verified = true/);
  const review = read("src/components/communities/CommunityReviewQueue.tsx");
  assert.match(review, /\.eq\("type", "interest"\)/);
  assert.match(review, /Club submissions/);
  assert.match(service, /static async submitCommunity/);
});

test("web Club workspace and management use Club-specific labels", () => {
  const workspace = read("src/components/communities/CommunityWorkspace.tsx");
  const management = read("src/components/communities/CommunityManagement.tsx");
  assert.match(workspace, /communityLabel = community\?\.type === "interest" \? "club"/);
  assert.match(workspace, /communityTitle = community\?\.type === "interest" \? "Club"/);
  assert.match(workspace, /\{communityTitle\} rules/);
  assert.match(management, /communityLabel = community\.type === "interest" \? "club"/);
  assert.match(management, /communityTitle = community\.type === "interest" \? "Club"/);
  assert.match(management, /\$\{communityTitle\} settings/);
});
