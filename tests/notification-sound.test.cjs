const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");

test("a new notification plays the bundled chime, which exists", () => {
  assert.ok(existsSync("public/sounds/yrdly.wav"));
  assert.match(readFileSync("src/components/notifications/NotificationsDropdown.tsx", "utf8"), /playNotificationSound\(\)/);
  assert.match(readFileSync("src/lib/notifications/sound.ts", "utf8"), /\/sounds\/yrdly\.wav/);
});

test("push payloads name the chime and its Android channel", () => {
  const fn = readFileSync("supabase/functions/send-push-notification/index.ts", "utf8");
  assert.match(fn, /sound: "yrdly\.wav"/);
  assert.match(fn, /channelId: "yrdly-alerts"/);
});
