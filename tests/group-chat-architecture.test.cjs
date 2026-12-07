const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const migration = read("supabase/migrations/20261203100000_group_chat_foundation.sql");

test("group membership is the source of truth for group reads and writes", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.conversation_members/);
  assert.match(migration, /INSERT INTO public\.conversation_members \([\s\S]*?FROM public\.conversations c[\s\S]*?WHERE c\.type = 'group'[\s\S]*?ON CONFLICT \(conversation_id, user_id\) DO NOTHING/);
  assert.match(migration, /SET invite_code = NULL, is_invite_link_active = false[\s\S]*?WHERE type = 'group'/);
  assert.match(migration, /CREATE POLICY group_conversations_active_member_guard[\s\S]*?AS RESTRICTIVE[\s\S]*?is_group_chat_member\(id\)/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.is_group_chat_conversation[\s\S]*?SECURITY DEFINER/);
  assert.match(migration, /CREATE POLICY group_messages_active_member_guard[\s\S]*?AS RESTRICTIVE[\s\S]*?NOT public\.is_group_chat_conversation\(conversation_id\)[\s\S]*?OR public\.is_group_chat_member\(conversation_id\)/);
  assert.match(migration, /CREATE POLICY conversation_members_select_active[\s\S]*?is_group_chat_member\(conversation_id\)/);
  assert.match(migration, /SELECT count\(\*\)::integer INTO v_active_count[\s\S]*?FROM public\.conversation_members[\s\S]*?status = 'active'/);
});

test("clients cannot create system messages or directly mutate protected message metadata", () => {
  assert.match(migration, /COALESCE\(message_type, 'user'\) = 'user'[\s\S]*?system_event IS NULL/);
  assert.match(migration, /REVOKE UPDATE ON public\.messages FROM authenticated/);
  assert.match(migration, /REVOKE UPDATE \([\s\S]*?deleted_for_everyone_by[\s\S]*?\) ON public\.messages FROM authenticated/);
  assert.match(migration, /GRANT UPDATE \(read_by, is_read\)/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.edit_message\(uuid, text\) TO authenticated/);
  assert.match(migration, /System messages are immutable/);
  assert.match(migration, /System messages are server-generated/);
  assert.match(migration, /NEW\.created_at := now\(\)/);
  assert.match(migration, /NEW\.timestamp := now\(\)/);
  assert.match(migration, /NEW\.deleted_by := '\{\}'::text\[\]/);
  assert.match(migration, /NEW\.deleted_for_everyone_at := NULL/);
  assert.match(migration, /deleted_for_everyone_at/);
});

test("message deletion is enforced on the server", () => {
  assert.match(migration, /interval '15 minutes'/);
  assert.match(migration, /interval '30 minutes'/);
  assert.match(migration, /System messages cannot be deleted/);
  assert.match(migration, /public\.is_group_chat_member\(v_message\.conversation_id\)/);
  assert.match(migration, /IF COALESCE\(v_message\.created_at, v_message\.timestamp\) IS NULL/);
  assert.match(migration, /LEAST\(COALESCE\(v_message\.created_at, v_message\.timestamp\), COALESCE\(v_message\.timestamp, v_message\.created_at\), now\(\)\)/);
  assert.match(migration, /Only an active account can become group owner/);
  assert.match(migration, /Only active accounts can become group admins/);
});

test("group invite tokens are hashed, bounded, expiring and revocable", () => {
  assert.match(migration, /extensions\.gen_random_bytes\(32\)/);
  assert.match(migration, /extensions\.digest\(v_token, 'sha256'\)/);
  assert.match(migration, /p_expires_at > now\(\) \+ interval '30 days'/);
  assert.match(migration, /p_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 100/);
  assert.match(migration, /p_max_uses integer\s*\)/);
  assert.match(migration, /v_creator_active/);
  assert.match(migration, /This group invite is no longer authorized/);
  assert.match(migration, /v_invite\.max_uses IS NULL/);
  assert.match(migration, /added_by = EXCLUDED\.added_by/);
  assert.match(migration, /revoked_at IS NOT NULL/);
  assert.match(migration, /revoked_at = now\(\)[\s\S]*?created_by = v_user_id/);
});

test("blocked users cannot be added together during creation or later member additions", () => {
  const pairwiseBlockChecks = migration.match(/Blocked users cannot be added to the same group/g) || [];
  assert.equal(pairwiseBlockChecks.length, 2);
});

test("web group invite links resolve after authentication and join through the secure RPC", () => {
  const page = read("src/app/group-invite/[token]/page.tsx");
  assert.match(page, /join_group_chat_invite/);
  assert.match(page, /\/login\?next=/);
  assert.match(page, /router\.replace\(\`\/messages\//);
  // Opening the link must not join by itself: the RPC only runs from the Join button.
  assert.match(page, /onClick=\{join\}/);
  assert.doesNotMatch(page, /useEffect\(\(\) => \{[^}]*join_group_chat_invite/);
});

test("group message notifications verify the sender and respect per-conversation mute", () => {
  const route = read("src/app/api/notifications/group-message/route.ts");
  assert.match(route, /message\?\.sender_id === user\.id/);
  assert.match(route, /message\?\.message_type === 'user'/);
  assert.match(route, /senderMembership\?\.status === 'active'/);
  assert.match(route, /muted_until/);
  assert.match(route, /contains\('data', \{ messageId: message\.id \}\)/);
  assert.match(route, /conversation_members/);
});

test("web message surfaces expose group creation and management", () => {
  const list = read("src/components/messages/MessagesScreen.tsx");
  const chat = read("src/components/messages/ConversationScreen.tsx");
  assert.match(list, /CreateGroupChatDialog/);
  assert.match(list, /type === "group"/);
  assert.match(chat, /GroupChatDetailsDialog/);
  assert.match(chat, /delete_message_for_everyone/);
});

test("group event notifications are authorized by the persisted audit record", () => {
  const migration = read("supabase/migrations/20261203130000_group_notifications.sql");
  const route = read("src/app/api/notifications/group-event/route.ts");
  assert.match(route, /\.eq\("actor_id", user\.id\)/);
  assert.match(route, /audit\.actor_id !== user\.id/);
  assert.match(route, /MAX_EVENT_AGE_MS/);
  assert.match(route, /contains\("data", \{ auditId: audit\.id \}\)/);
  assert.match(route, /member_role_changed/);
  assert.match(route, /ownership_transferred/);
  assert.match(route, /member_removed/);
  assert.match(route, /\.select\("user_id,added_by,muted_until"\)/);
  assert.match(route, /muted_until/);
});

test("group message mentions notify only active, unmuted group members", () => {
  const route = read("src/app/api/notifications/group-message/route.ts");
  assert.ok(route.includes("matchAll(/(?:^|[^a-zA-Z0-9_.-])@"));
  assert.match(route, /\.from\('public_profiles'\)/);
  assert.match(route, /\.select\('id,username'\)/);
  assert.doesNotMatch(route, /\.from\('users'\)\s*\.select\('id,username'\)/);
  assert.match(route, /\.eq\('status', 'active'\)/);
  assert.match(route, /muted_until/);
  assert.match(route, /type: 'group_mention'/);
  assert.match(route, /\.eq\('type', 'group_mention'\)/);
});

test("group notification types route to the correct conversation on web", () => {
  const routing = read("src/lib/notifications/notification-routing.ts");
  const service = read("src/lib/notifications/notification-service.ts");
  const push = read("supabase/functions/send-push-notification/index.ts");
  assert.match(service, /'group_update'/);
  assert.match(service, /'group_mention'/);
  assert.match(routing, /case "group_update"/);
  assert.match(routing, /case "group_mention"/);
  assert.match(push, /group_update: "messages"/);
  assert.match(push, /group_mention: "messages"/);
});

test("web notifications include a Messages filter for group events", () => {
  const screen = read("src/components/notifications/NotificationsScreen.tsx");
  assert.match(screen, /"Messages"/);
  assert.match(screen, /"group_invite"/);
  assert.match(screen, /"group_update"/);
  assert.match(screen, /"group_mention"/);
});

test("group notification retries are protected by database uniqueness", () => {
  const migration = read("supabase/migrations/20261203130000_group_notifications.sql");
  const groupEvent = read("src/app/api/notifications/group-event/route.ts");
  const groupMessage = read("src/app/api/notifications/group-message/route.ts");
  assert.match(migration, /notifications_group_message_delivery_unique/);
  assert.match(migration, /notifications_group_event_delivery_unique/);
  assert.match(groupEvent, /code\?: string/);
  assert.match(groupMessage, /code\?: string/);
  assert.match(groupEvent, /group_invite/);
});

test("message edits are author-only and the 15-minute limit is enforced by the database", () => {
  const migration = read("supabase/migrations/20261203100000_group_chat_foundation.sql");
  const webChat = read("src/components/messages/ConversationScreen.tsx");
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.edit_message/);
  assert.match(migration, /v_created_at < now\(\) - interval '15 minutes'/);
  assert.match(migration, /GRANT UPDATE \(read_by, is_read\)/);
  assert.match(webChat, /rpc\("edit_message"/);
  assert.doesNotMatch(webChat, /from\("messages"\)[\s\S]{0,100}\.update\(\{ text:/);
});

test("removed members cannot bypass removal with an older invite link", () => {
  const start = migration.indexOf("CREATE OR REPLACE FUNCTION public.join_group_chat_invite");
  const end = migration.indexOf("CREATE OR REPLACE FUNCTION public.revoke_group_chat_invite", start);
  const join = migration.slice(start, end);
  assert.match(join, /status = 'removed'[\s\S]*?You were removed from this group/);
  assert.match(join, /status = 'active'[\s\S]*?RETURN v_conversation\.id/);
});

test("group event notification requests are bound to the exact persisted action", () => {
  const route = read("src/app/api/notifications/group-event/route.ts");
  const triggers = read("src/lib/notifications/notification-triggers.ts");
  assert.match(route, /allowedActions\.has\(body\.action\)/);
  assert.match(route, /\.eq\("action", body\.action\)/);
  assert.match(triggers, /onGroupEvent\(conversationId: string, action: string\)/);
  assert.match(triggers, /createGroupEventNotifications\(conversationId, action\)/);
  assert.match(read("src/components/messages/GroupChatDetailsDialog.tsx"), /'member_left'/);
  assert.match(read("src/components/messages/CreateGroupChatDialog.tsx"), /'group_created'/);
});

test("group notification types resolve to authorized conversation targets", () => {
  const routing = read("src/lib/notifications/notification-routing.ts");
  const worker = read("public/notification-routing.js");
  for (const type of ["group_invite", "group_update", "group_mention"]) {
    assert.ok(routing.includes(type), "web routing must include " + type);
    assert.ok(worker.includes(type), "service worker routing must include " + type);
  }
  assert.match(routing, /table: "conversations"/);
  assert.match(worker, /table: "conversations"/);
});

test("web group chat offers username autocomplete and sender identity", () => {
  const chat = read("src/components/messages/ConversationScreen.tsx");
  assert.match(chat, /mentionMatch = newMessage\.match/);
  assert.match(chat, /Mention a group member/);
  assert.match(chat, /member\.username/);
  assert.match(chat, /<AvatarImage src=\{sender\?\.avatar_url\}/);
  assert.match(chat, /conversation\.type === "group" && !isOwn && sender\?\.name/);
});

test("web group settings expose hide and leave actions separately", () => {
  const details = read("src/components/messages/GroupChatDetailsDialog.tsx");
  assert.match(details, /hide_group_conversation/);
  assert.match(details, /leave_group_conversation/);
  assert.match(details, /Hide group chat/);
  assert.match(details, /Leave group/);
  assert.match(details, /Only hidden from your inbox/);
});

test("group mention notification failures are retried and surfaced to callers", () => {
  const triggers = read("src/lib/notifications/notification-triggers.ts");
  const chat = read("src/components/messages/ConversationScreen.tsx");
  assert.match(triggers, /attempt < 2/);
  assert.match(triggers, /throw lastError/);
  assert.match(chat, /Group notification delivery failed/);
});

test("group push delivery honors the Messages notification preference", () => {
  const worker = read("supabase/functions/process-push-notification-outbox/index.ts");
  assert.match(worker, /group_message: "messages"/);
  assert.match(worker, /group_mention: "messages"/);
  assert.match(worker, /group_invite: "messages"/);
  assert.match(worker, /group_update: "messages"/);
});

test("web clears group mention and message notifications when the chat opens", () => {
  const chat = read("src/components/messages/ConversationScreen.tsx");
  assert.match(chat, /\["group_message", "group_mention", "group_invite"\]/);
});


test('group chat RLS policies cache auth.uid() through scalar subqueries', () => {
  const migration = fs.readFileSync(
    path.resolve('supabase/migrations/20261206211623_optimize_group_chat_rls_auth_uid.sql'),
    'utf8',
  );
  assert.match(migration, /created_by = \(SELECT auth\.uid\(\)\)/);
  assert.match(migration, /sender_id = \(SELECT auth\.uid\(\)\)/);
  assert.match(migration, /cm\.user_id = \(SELECT auth\.uid\(\)\)/);
});
