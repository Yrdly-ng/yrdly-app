const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const PAGE_ROOTS = [
  "src/components/profile/ProfileScreen.tsx",
  "src/components/notifications/NotificationsScreen.tsx",
  "src/components/settings/SettingsScreen.tsx",
  "src/components/alerts/AlertsScreen.tsx",
  "src/components/people/PeopleScreen.tsx",
  "src/app/(app)/settings/guidelines/page.tsx",
  "src/app/(app)/settings/location/page.tsx",
  "src/app/(app)/settings/blocked/page.tsx",
  "src/app/(app)/settings/payouts/page.tsx",
  "src/app/(app)/settings/privacy/page.tsx",
  "src/app/(app)/settings/invite/page.tsx",
];

test("page roots do not paint a different-coloured panel over the app shell", () => {
  for (const file of PAGE_ROOTS) {
    const src = read(file);
    assert.doesNotMatch(
      src,
      /min-h-(\[100dvh\]|screen)[^"`]*bg-\[var\(--yrdly-dark\)\]|bg-\[var\(--yrdly-dark\)\][^"`]*min-h-(\[100dvh\]|screen)/,
      `${file} paints --yrdly-dark on its page root`
    );
  }
});

test("sticky page headers bleed to the screen edges on phones", () => {
  const headers = [
    "src/app/(app)/transactions/page.tsx",
    "src/app/(app)/transactions/[transactionId]/page.tsx",
    "src/app/(app)/profile/purchases/page.tsx",
    "src/app/(app)/profile/sold-items/page.tsx",
    "src/app/(app)/my-tickets/page.tsx",
    "src/components/layout/AppHeader.tsx",
  ];
  for (const file of headers) {
    const lines = read(file).split("\n").filter((l) => l.includes("sticky top-[calc(4rem"));
    assert.ok(lines.length > 0, file);
    for (const l of lines) assert.match(l, /-mx-4 md:-mx-6 lg:mx-0/, `${file} header is inset`);
  }
});
