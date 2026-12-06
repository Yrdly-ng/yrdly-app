const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

test('group_message is already allowed and retries are deduplicated per recipient/message', async () => {
  const db = new PGlite();
  try {
    const existingAllowlistMigration = fs.readFileSync(
      'supabase/migrations/20261203150000_group_chat_reliability_fixes.sql',
      'utf8',
    );
    assert.match(existingAllowlistMigration, /existing_expression[\s\S]*?\{group_message\}/);

    await db.exec(`
      CREATE TABLE public.notifications (
        id bigserial PRIMARY KEY,
        user_id uuid NOT NULL,
        type text NOT NULL CHECK (type IN ('message', 'group_message', 'group_mention')),
        data jsonb NOT NULL DEFAULT '{}'::jsonb
      );
    `);
    await db.exec(fs.readFileSync(
      'supabase/migrations/20261206210315_fix_group_message_notification_type.sql',
      'utf8',
    ));

    const recipient = '11111111-1111-4111-8111-111111111111';
    const otherRecipient = '22222222-2222-4222-8222-222222222222';
    const messageId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    await db.query(
      'INSERT INTO public.notifications (user_id, type, data) VALUES ($1, $2, $3)',
      [recipient, 'group_message', { messageId }],
    );
    await db.query(
      'INSERT INTO public.notifications (user_id, type, data) VALUES ($1, $2, $3)',
      [otherRecipient, 'group_message', { messageId }],
    );
    await assert.rejects(
      db.query(
        'INSERT INTO public.notifications (user_id, type, data) VALUES ($1, $2, $3)',
        [recipient, 'group_message', { messageId }],
      ),
      /notifications_group_chat_message_delivery_unique/,
    );
    await db.query(
      'INSERT INTO public.notifications (user_id, type, data) VALUES ($1, $2, $3)',
      [recipient, 'group_mention', { messageId }],
    );
  } finally {
    await db.close();
  }
});
