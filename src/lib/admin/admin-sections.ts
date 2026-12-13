// One list of admin areas, shared by the dashboard tabs, the overview and its tests.

export type AdminCountKey =
  | "reports"
  | "disputes"
  | "appeals"
  | "safetyAlerts"
  | "deletionRequests"
  | "deliveries";

export type AdminCounts = Partial<Record<AdminCountKey, number | null>>;

export type AdminGroup = "queues" | "content" | "growth";

export interface AdminSection {
  key: string;
  label: string;
  href: string;
  /** Path prefixes that light this tab up. */
  match: string[];
  group: AdminGroup;
  countKey?: AdminCountKey;
  description: string;
}

export const ADMIN_SECTIONS: AdminSection[] = [
  { key: "overview", label: "Overview", href: "/admin", match: [], group: "queues", description: "Everything waiting on staff, at a glance." },
  { key: "reports", label: "Reports", href: "/admin/moderation", match: ["/admin/moderation"], group: "queues", countKey: "reports", description: "Reported posts, comments and accounts." },
  { key: "disputes", label: "Disputes", href: "/admin/disputes", match: ["/admin/disputes"], group: "queues", countKey: "disputes", description: "Buyer and seller claims on Payluk escrow orders." },
  { key: "deliveries", label: "Deliveries", href: "/admin/deliveries", match: ["/admin/deliveries"], group: "queues", countKey: "deliveries", description: "Courier bookings held for support, cancellations and fee flags." },
  { key: "appeals", label: "Appeals", href: "/admin/appeals", match: ["/admin/appeals"], group: "queues", countKey: "appeals", description: "Booking strike appeals from customers and businesses." },
  { key: "safety", label: "Safety alerts", href: "/admin/safety", match: ["/admin/safety", "/admin/create-alert"], group: "queues", countKey: "safetyAlerts", description: "Approve neighbour safety alerts or publish your own." },
  { key: "requests", label: "Deletions", href: "/admin/requests", match: ["/admin/requests"], group: "queues", countKey: "deletionRequests", description: "Account erasure requests and their checks." },
  { key: "daily", label: "Daily content", href: "/admin/daily-prompts", match: ["/admin/daily-prompts", "/admin/daily-engagement", "/admin/daily-challenges"], group: "content", description: "Questions, challenges, the calendar and giveaway payouts." },
  { key: "campaigns", label: "Campaigns", href: "/admin/campaigns/small-businesses", match: ["/admin/campaigns"], group: "growth", description: "Small business campaign entries and prizes." },
  { key: "giveaway", label: "Giveaway", href: "/admin/giveaways/avengers-doomsday", match: ["/admin/giveaways"], group: "growth", description: "Verify Avengers giveaway entries and record cinema ticket fulfilment." },
];

export function activeAdminSection(pathname: string): AdminSection {
  const path = pathname.replace(/\/+$/, "") || "/";
  return (
    ADMIN_SECTIONS.find((s) => s.match.some((p) => path === p || path.startsWith(p + "/"))) ??
    ADMIN_SECTIONS[0]
  );
}

/** Total of the queues we could count; unknown counts are left out rather than guessed. */
export function pendingTotal(counts: AdminCounts): number {
  return Object.values(counts).reduce<number>((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
}
