const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const migration = readFileSync(
  path.resolve('supabase/migrations/20260713105005_migrate_legacy_events.sql'),
  'utf8',
);

test('legacy event migration safely skips clean installs without public.posts', () => {
  assert.match(migration, /IF\\s+to_regclass\\('public\\.posts'\\)\\s+IS NOT NULL\\s+THEN/i);
  assert.match(migration, /IF\\s+to_regclass\\('public\\.posts'\\)[\\s\\S]*?SELECT\\s+\\*\\s+FROM\\s+public\\.posts/i);
  assert.match(migration, /END LOOP;\\s+END IF;\\s+END\\s+\\$\\$;/i);
});
