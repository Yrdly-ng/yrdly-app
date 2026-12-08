import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { requireReportAdmin } from "@/lib/moderation/report-review-server";
import { reportTables } from "@/lib/moderation/report-case";
import type { AdminCounts } from "@/lib/admin/admin-sections";

export const dynamic = "force-dynamic";

type Filter = (q: any) => any;

/** Head-only count. A table we cannot read reports null, so one broken queue never blanks the rest. */
async function count(table: string, filter: Filter): Promise<number | null> {
  try {
    const { count: n, error } = await filter(
      supabaseAdmin.from(table).select("id", { count: "exact", head: true }),
    );
    return error ? null : n ?? 0;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const auth = await requireReportAdmin(request);
  if (auth.response) return auth.response;

  const reportCounts = await Promise.all(
    Object.values(reportTables).map((t) => count(t, (q) => q.eq("status", "open"))),
  );
  const stalledBefore = new Date(Date.now() - 5 * 60_000).toISOString();
  const [disputes, appeals, safetyAlerts, clubs, deletionRequests, deliveries] = await Promise.all([
    count("disputes", (q) => q.in("status", ["open", "under_review"])),
    count("strike_appeals", (q) => q.eq("status", "pending")),
    count("safety_alerts", (q) => q.eq("status", "pending")),
    count("communities", (q) => q.eq("approval_status", "pending").eq("type", "interest")),
    count("account_deletion_audit", (q) => q.in("status", ["pending", "blocked", "processing", "failed"])),
    count("escrow_transactions", (q) => q.eq("delivery_details->>option", "shipbubble")
      .or(`delivery_details->>review_reason.not.is.null,and(delivery_details->>delivery_status.eq.booking,delivery_details->>booking_started_at.lt.${stalledBefore})`)),
  ]);

  const counts: AdminCounts = {
    reports: reportCounts.every((n) => n === null)
      ? null
      : reportCounts.reduce<number>((s, n) => s + (n ?? 0), 0),
    disputes,
    appeals,
    safetyAlerts,
    clubs,
    deletionRequests,
    deliveries,
  };
  return NextResponse.json({ counts }, { headers: { "Cache-Control": "private, no-store" } });
}
