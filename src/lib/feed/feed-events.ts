import type { Post } from "@/types";

/** Columns of an events row that the home feed reads. */
export interface FeedEventRow {
  id: string;
  organizer_id: string;
  title?: string | null;
  description?: string | null;
  cover_image_url?: string | null;
  image_urls?: string[] | null;
  start_time?: string | null;
  end_time?: string | null;
  location_address?: string | null;
  location_online?: boolean | null;
  state?: string | null;
  lga?: string | null;
  ward?: string | null;
  created_at: string;
  organizer?: Post["user"] | null;
}

/** Events are shown in the feed as posts, in the same shape the mobile app uses. */
export function toFeedEvent(event: FeedEventRow): Post {
  const images = event.image_urls?.length
    ? event.image_urls
    : event.cover_image_url
      ? [event.cover_image_url]
      : [];
  return {
    id: event.id,
    user_id: event.organizer_id,
    author_name: event.organizer?.name || "Unknown",
    author_image: event.organizer?.avatar_url || "",
    text: event.description || "",
    description: event.description || "",
    image_urls: images,
    image_url: event.cover_image_url || undefined,
    timestamp: event.created_at,
    comment_count: 0,
    category: "Event",
    state: event.state,
    lga: event.lga,
    ward: event.ward,
    title: event.title || undefined,
    event_date: event.start_time || undefined,
    event_time: event.start_time || undefined,
    event_location: {
      address: event.location_address || (event.location_online ? "Online" : "TBA"),
    },
    liked_by: [],
    created_at: event.created_at,
    user: event.organizer || undefined,
  } as unknown as Post;
}

/** An event still worth showing: published events that have not ended. */
export function isUpcomingEvent(
  event: Pick<FeedEventRow, "start_time" | "end_time">,
  now = Date.now(),
): boolean {
  if (event.end_time) return new Date(event.end_time).getTime() >= now;
  if (event.start_time) return new Date(event.start_time).getTime() >= now - 86_400_000;
  return false;
}

export interface FeedPage {
  items: Post[];
  /** Oldest timestamp shown; the next page asks for anything older. */
  cursor: string | null;
  hasMore: boolean;
}

/**
 * Merge one page of posts and one page of events into a single newest-first page.
 *
 * Both lists are paged by time. If one list came back full, there may be older rows in it
 * that we have not seen yet, so nothing older than that list's oldest row can be shown:
 * an item from the other list could otherwise sit between the two and be skipped for good
 * when the cursor moves past it. Items below that line are left for the next page.
 */
export function mergeFeedPage(
  posts: Post[],
  events: Post[],
  pageSize: number,
  postsFetched = posts.length,
  eventsFetched = events.length,
): FeedPage {
  const time = (p: Post) => new Date(p.timestamp).getTime();
  const oldestOf = (list: Post[]) =>
    list.length ? list.reduce((oldest, p) => (time(p) < time(oldest) ? p : oldest)) : null;

  const postsFull = postsFetched >= pageSize;
  const eventsFull = eventsFetched >= pageSize;
  // The boundary is the newer of the full lists' oldest rows. Keep its original timestamp
  // text (not a re-formatted date) so the next query's "older than" is exact.
  const lines = [postsFull ? oldestOf(posts) : null, eventsFull ? oldestOf(events) : null].filter(
    (p): p is Post => p !== null,
  );
  const boundary = lines.length ? lines.reduce((a, b) => (time(a) >= time(b) ? a : b)) : null;
  const cutoff = boundary ? time(boundary) : null;

  const items = [...posts, ...events]
    .filter((p) => cutoff === null || time(p) >= cutoff)
    .sort((a, b) => time(b) - time(a));

  const hasMore = postsFull || eventsFull;
  const cursor = boundary ? boundary.timestamp : items.length ? items[items.length - 1].timestamp : null;
  return { items, cursor, hasMore };
}
