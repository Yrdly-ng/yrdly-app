const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = (file) => fs.readFileSync(file, "utf8");
const migration = read("supabase/migrations/20261208211600_groups.sql");

test("groups have two privacy levels and two roles, nothing more", () => {
  assert.match(migration, /privacy in \('public', 'private'\)/);
  assert.match(migration, /status in \('active', 'pending'\)/);
  assert.doesNotMatch(migration, /moderator|invite_only|approval_status text/);
  assert.match(migration, /alter table public\.posts add column group_id uuid references public\.groups\(id\) on delete cascade/);
});

test("private group posts and comments are for members only", () => {
  assert.match(migration, /create policy posts_group_visibility on public\.posts as restrictive for select/);
  assert.match(migration, /create policy comments_group_visibility on public\.comments as restrictive for select/);
  assert.match(migration, /g\.privacy = 'public'\)\s+or private\.is_group_member\(p_group\)/);
  assert.match(migration, /raise exception 'Join the group to take part'/);
  assert.match(migration, /raise exception 'Join the group to post in it'/);
});

test("joining is instant for public groups and a request for private ones", () => {
  assert.match(migration, /case when v_privacy = 'public' or new\.user_id = v_owner then 'active' else 'pending' end/);
  assert.match(migration, /grant update \(status\) on public\.group_members to authenticated/);
  assert.match(migration, /using \(private\.is_group_owner\(group_id\)\)/);
  assert.match(migration, /'join_request'/);
  assert.match(migration, /'join_approved'/);
});

test("trusted-writer checks use session_user, which security definer does not change", () => {
  assert.match(migration, /session_user in \('postgres', 'supabase_admin'\) and auth\.uid\(\) is null/);
  assert.doesNotMatch(migration, /current_user in \('postgres'/);
});

test("the longest-standing member in good standing takes over when the owner leaves", () => {
  assert.match(migration, /order by m\.joined_at nulls last, m\.created_at limit 1/);
  assert.match(migration, /not coalesce\(u\.is_banned, false\)/);
  assert.match(migration, /delete from public\.groups where id = v_group/);
});

test("clubs move across with their IDs and the automatic ward and LGA communities go", () => {
  assert.match(migration, /where c\.type = 'interest' and c\.approval_status = 'approved'/);
  assert.match(migration, /drop trigger if exists tr_auto_join_ward_community on public\.users/);
  assert.match(migration, /delete from public\.communities where type in \('ward', 'lga'\)/);
});

test("groups are created instantly by verified people, with a content check and limits", () => {
  const api = read("src/app/api/groups/route.ts");
  assert.match(api, /phone_verified/);
  assert.match(api, /Verify your phone number to start a group\./);
  assert.match(api, /moderate-content/);
  assert.match(api, /MAX_NEW_PER_DAY = 3/);
  assert.match(api, /MAX_OWNED = 10/);
  assert.doesNotMatch(api, /approval_status|pending_review/);
  assert.match(api, /if \(!loaded\.isOwner && !loaded\.isAdmin\)/);
});

test("group posts go through the normal post pipeline", () => {
  const api = read("src/app/api/posts/route.ts");
  assert.match(api, /Join the group to post in it/);
  assert.match(api, /group_id: groupId, category: 'General', visibility: 'public'/);
  const composer = read("src/app/(app)/posts/create/page.tsx");
  assert.match(composer, /get\('group'\)/);
  assert.match(composer, /postPayload\.group_id = group\.id/);
});

test("the home feed shows neighbourhood posts plus posts from your own groups", () => {
  const feed = read("src/hooks/use-posts.tsx");
  assert.match(feed, /const area: string\[\] = \["group_id\.is\.null"\]/);
  assert.match(feed, /group_id\.in\.\(\$\{groupIds\.join\(","\)\}\)/);
  assert.match(feed, /group:groups\(id, name\)/);
  assert.match(feed, /if \(newPost\.group_id && !myGroupIdsRef\.current\.includes\(newPost\.group_id\)\) return;/);
  const card = read("src/components/posts/PostCard.tsx");
  assert.match(card, /in \{post\.group\.name\}/);
});

test("Explore has one Groups tab and old community links still land", () => {
  const explore = read("src/app/(app)/explore/page.tsx");
  assert.match(explore, /\{ key: "groups", label: "Groups", icon: Users \}/);
  assert.match(explore, /<GroupsDirectory \/>/);
  assert.doesNotMatch(explore, /CommunityHub|Communities/);
  assert.match(read("src/app/(app)/communities/[id]/page.tsx"), /redirect\(`\/groups\/\$\{/);
  assert.match(read("src/app/(app)/communities/[id]/posts/[postId]/page.tsx"), /redirect\(`\/posts\/\$\{/);
  assert.ok(!fs.existsSync("src/components/communities"));
  assert.ok(!fs.existsSync("src/lib/communities"));
  assert.ok(!fs.existsSync("src/app/api/communities"));
});

test("group notifications open the group", () => {
  const routing = read("src/lib/notifications/notification-routing.ts");
  assert.match(routing, /case "group_update": \{/);
  assert.match(routing, /return gid \? `\/groups\/\$\{gid\}` : "\/explore\?tab=groups";/);
});
