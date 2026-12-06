const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

test('group message notifications are allowed and deduplicated per recipient/message', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE public.notifications (
        id bigserial PRIMARY KEY,
        user_id uuid NOT NULL,
        type text NOT NULL,
        data jsonb NOT NULL DEFAULT '{}'::jsonb,
        CONSTRAINT notifications_type_check CHECK (type IN ('message', 'ticket_purchase', 'event_team_invite'))
      );
    `);

    await db.exec(fs.readFileSync(
      'supabase/migrations/20261206214000_fix_group_message_notification_type.sql',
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
    await assert.rejects(
      db.query(
        'INSERT INTO public.notifications (user_id, type, data) VALUES ($1, $2, $3)',
        [recipient, 'not_a_real_notification', { messageId }],
      ),
      /notifications_type_check/,
    );
  } finally {
    await db.close();
  }
});
