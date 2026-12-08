const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");

const source = ts.transpileModule(readFileSync("src/lib/feed/feed-events.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
const loaded = { exports: {} };
new Function("require", "module", "exports", source)(() => ({}), loaded, loaded.exports);
const { toFeedEvent, mergeFeedPage, isUpcomingEvent } = loaded.exports;

const at = (minutes) => new Date(Date.UTC(2026, 11, 8, 12, 0) - minutes * 60_000).toISOString();
const item = (id, minutes, category = "General") => ({ id, timestamp: at(minutes), category });

test("an event becomes a feed post that opens the event page", () => {
  const post = toFeedEvent({
    id: "e1", organizer_id: "u1", title: "Block party", description: "Music",
    cover_image_url: "cover.jpg", start_time: "2026-12-20T16:00:00Z", location_address: "Ward Hall",
    created_at: at(5), organizer: { id: "u1", name: "Ada", avatar_url: "a.jpg" },
  });
  assert.equal(post.category, "Event");
  assert.equal(post.id, "e1");
  assert.equal(post.author_name, "Ada");
  assert.deepEqual(post.image_urls, ["cover.jpg"]);
  assert.equal(post.event_date, "2026-12-20T16:00:00Z");
  assert.equal(post.event_location.address, "Ward Hall");
  assert.equal(post.timestamp, at(5));
  assert.equal(toFeedEvent({ id: "e2", organizer_id: "u", location_online: true, created_at: at(1) }).event_location.address, "Online");
});

test("events stay upcoming until they end, or a day after they start when they have no end", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  assert.equal(isUpcomingEvent({ start_time: "2026-12-01T10:00:00Z", end_time: "2026-12-09T10:00:00Z" }, now), true);
  assert.equal(isUpcomingEvent({ start_time: "2026-12-01T10:00:00Z", end_time: "2026-12-07T10:00:00Z" }, now), false);
  assert.equal(isUpcomingEvent({ start_time: "2026-12-08T00:00:00Z" }, now), true);
  assert.equal(isUpcomingEvent({ start_time: "2026-12-06T00:00:00Z" }, now), false);
});

test("a short page merges newest first and has nothing more to load", () => {
  const page = mergeFeedPage([item("p1", 10), item("p2", 30)], [item("e1", 20, "Event")], 10);
  assert.deepEqual(page.items.map((p) => p.id), ["p1", "e1", "p2"]);
  assert.equal(page.hasMore, false);
});

test("events newer than where a full page of posts ends are shown; older ones wait", () => {
  const posts = [item("p1", 10), item("p2", 20), item("p3", 30)];
  const events = [item("e1", 15, "Event"), item("e2", 25, "Event")];
  const page = mergeFeedPage(posts, events, 3);
  // Posts are full and end at 30 minutes ago, so nothing older than that can be shown yet.
  assert.deepEqual(page.items.map((p) => p.id), ["p1", "e1", "p2", "e2", "p3"]);
  assert.equal(page.cursor, at(30));
  assert.equal(page.hasMore, true);
  // When events are the full list, posts older than the events' last row wait for the next page.
  const second = mergeFeedPage([item("p1", 10), item("p2", 40)], [item("e1", 15, "Event"), item("e2", 20, "Event")], 2);
  assert.deepEqual(second.items.map((p) => p.id), ["p1", "e1", "e2"]);
  assert.equal(second.cursor, at(20));
});

test("paging through a mixed feed shows every item once, in order", () => {
  // Posts and events interleave unevenly, so each page's boundary falls in a different place.
  const posts = Array.from({ length: 23 }, (_, i) => item(`p${i}`, i * 7 + 1));
  const events = Array.from({ length: 11 }, (_, i) => item(`e${i}`, i * 19 + 3, "Event"));
  const size = 5;
  const seen = [];
  let cursor = null;
  for (let guard = 0; guard < 50; guard++) {
    const older = (list) => list.filter((p) => cursor === null || Date.parse(p.timestamp) < Date.parse(cursor));
    const pagePosts = older(posts).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, size);
    const pageEvents = older(events).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, size);
    const page = mergeFeedPage(pagePosts, pageEvents, size);
    seen.push(...page.items.map((p) => p.id));
    if (!page.hasMore) break;
    cursor = page.cursor;
  }
  const expected = [...posts, ...events].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).map((p) => p.id);
  assert.deepEqual(seen, expected);
});
