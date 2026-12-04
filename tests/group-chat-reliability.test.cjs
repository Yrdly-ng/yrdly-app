const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const migration = fs.readFileSync('supabase/migrations/20261203150000_group_chat_reliability_fixes.sql', 'utf8');
const avatarMigration = fs.readFileSync('supabase/migrations/20261203160000_group_avatar_and_notification_type.sql', 'utf8');
const groupRoute = fs.readFileSync('src/app/api/notifications/group-message/route.ts', 'utf8');
const pushSender = fs.readFileSync('supabase/functions/send-push-notification/index.ts', 'utf8');
const notificationTypes = fs.readFileSync('src/lib/notifications/notification-service.ts', 'utf8');

test('group members can acknowledge messages only while active members', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.acknowledge_messages/);
  assert.match(migration, /c\.type IS DISTINCT FROM 'group'[\s\S]*?cm\.status = 'active'/);
  assert.match(migration, /actor <> m\.sender_id/);
  assert.match(migration, /notifications_type_check[\s\S]*?\{group_message\}/);
});

test('message inserts refresh the canonical group and direct conversation preview', () => {
  assert.match(migration, /last_message_id = NEW\.id/);
  assert.match(migration, /last_message_text = COALESCE/);
  assert.match(migration, /CREATE TRIGGER tr_on_message_inserted[\s\S]*?AFTER INSERT ON public\.messages/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.tr_on_message_inserted\(\) FROM PUBLIC, anon, authenticated/);
});

test('reply targets are constrained to the same conversation', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS reply_to_message_id uuid/);
  assert.match(migration, /target_conversation_id <> NEW\.conversation_id/);
});

test('group notification endpoint persists a distinct type and trusted group name', () => {
  assert.match(groupRoute, /type: 'group_message'/);
  assert.match(groupRoute, /groupName: title/);
  assert.match(groupRoute, /\.in\('type', \['message', 'group_message'\]\)/);
});

test('push formatting differentiates group messages from direct messages', () => {
  assert.match(notificationTypes, /\| 'group_message'/);
  assert.match(pushSender, /group_message: "messages"/);
  assert.match(pushSender, /const isGroupMessage = type === "group_message"/);
  assert.match(pushSender, /sent a message in \$\{typeof safeData\.groupName/);
  assert.match(pushSender, /sent you a message\./);
});


test('group avatars are stored in a bounded public bucket with admin-only writes', () => {
  assert.match(avatarMigration, /group-avatars/);
  assert.match(avatarMigration, /group_avatars_upload_admin/);
  assert.match(avatarMigration, /cm\.role IN \('owner', 'admin'\)/);
  assert.match(avatarMigration, /CREATE OR REPLACE FUNCTION public\.set_group_avatar/);
  assert.match(avatarMigration, /Only group owners and admins can change the group photo/);
});
