const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = (file) => fs.readFileSync(file, "utf8");

test("My Connections separates incoming, sent and mutual follower relationships", () => {
  const screen = read("src/components/communities/CommunityScreen.tsx");
  assert.match(screen, /const \[pendingRequests, setPendingRequests\]/);
  assert.match(screen, /const \[sentRequests, setSentRequests\]/);
  assert.match(screen, /const friends = following\.data\.flatMap/);
  assert.match(screen, /const requests = followers\.data\.flatMap/);
  assert.match(screen, /const sent = following\.data\.flatMap/);
  assert.match(screen, /!incoming\.has\(row\.following_id\)/);
  assert.match(screen, /Sent Requests \(/);
  assert.match(screen, /handleCancelSentRequest/);
  assert.match(screen, /\.eq\("follower_id", currentUser\.id\)/);
  assert.match(screen, /\.eq\("following_id", targetId\)/);
});

test("Explore uses Discover and My Connections labels without changing route keys", () => {
  const explore = read("src/app/(app)/explore/page.tsx");
  assert.match(explore, /key: "nearby", label: "Discover"/);
  assert.match(explore, /key: "circle", label: "My Connections"/);
  assert.match(explore, /requestedMode === "circle"/);
  const directory = read("src/components/communities/PeopleDirectory.tsx");
  assert.match(directory, /useState<PeopleFilter>\("recommended"\)/);
  assert.match(directory, /supabase\.rpc\("recommended_people"/);
});
