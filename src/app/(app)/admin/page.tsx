"use client";

import Link from "next/link";
import { ArrowUpRight, CheckCircle2, Plus, RefreshCw } from "lucide-react";
import { ADMIN_ICONS, useAdminCounts } from "@/components/admin/AdminShell";
import { ADMIN_SECTIONS, pendingTotal } from "@/lib/admin/admin-sections";

const queues = ADMIN_SECTIONS.filter((s) => s.countKey);
const tools = ADMIN_SECTIONS.filter((s) => s.group !== "queues");

const shortcuts = [
  { label: "Publish a safety alert", href: "/admin/create-alert", create: true },
  { label: "Schedule a daily activity", href: "/admin/daily-engagement", create: true },
  { label: "Challenge performance", href: "/admin/daily-challenges/analytics", create: false },
  { label: "Winner payouts", href: "/admin/daily-challenges/payouts", create: false },
];

export default function AdminOverviewPage() {
  const { counts, loading, failed, refresh } = useAdminCounts();
  const total = pendingTotal(counts);
  const sorted = [...queues].sort(
    (a, b) => (counts[b.countKey!] ?? -1) - (counts[a.countKey!] ?? -1),
  );

  return (
    <main className="space-y-6 p-4 pb-28 sm:p-6 lg:px-0">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-yrdly-display text-2xl font-bold sm:text-3xl">
            {loading && !Object.keys(counts).length
              ? "Checking the queues…"
              : failed && !Object.keys(counts).length
                ? "Admin dashboard"
                : total === 0
                ? "All clear"
                : `${total} ${total === 1 ? "item needs" : "items need"} a look`}
          </h1>
          <p className="mt-1 text-sm text-[var(--yrdly-label)]">
            {failed
              ? "Live counts could not load. Open a queue to see its items."
              : "Busiest queues first. Counts refresh each time you switch tab."}
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          className="inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold"
          style={{ borderColor: "var(--c-border)" }}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </header>

      <section aria-label="Queues" className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {sorted.map((s) => {
          const Icon = ADMIN_ICONS[s.key];
          const n = counts[s.countKey!];
          const busy = typeof n === "number" && n > 0;
          return (
            <Link
              key={s.key}
              href={s.href}
              className="group relative flex min-h-36 flex-col justify-between overflow-hidden rounded-2xl border p-4 transition-colors"
              style={{
                borderColor: busy ? "color-mix(in srgb, var(--yrdly-action) 45%, transparent)" : "var(--c-border)",
                background: busy
                  ? "linear-gradient(160deg, color-mix(in srgb, var(--yrdly-action) 14%, transparent), transparent 70%)"
                  : "var(--yrdly-surface)",
              }}
            >
              <div className="flex items-center justify-between">
                <Icon className="h-5 w-5" style={{ color: busy ? "var(--yrdly-action)" : "var(--yrdly-muted)" }} />
                <ArrowUpRight className="h-4 w-4 text-[var(--yrdly-muted)] transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
              </div>
              <div>
                {loading && n === undefined ? (
                  <div className="mb-1 h-8 w-10 animate-pulse rounded-md bg-[var(--yrdly-surface)]" />
                ) : n === null || n === undefined ? (
                  <p className="flex h-9 items-center text-sm font-semibold text-[var(--yrdly-muted)]">Open queue</p>
                ) : n === 0 ? (
                  <p className="flex h-9 items-center gap-1.5 text-sm font-semibold text-[var(--yrdly-muted)]">
                    <CheckCircle2 className="h-4 w-4" /> Clear
                  </p>
                ) : (
                  <p className="font-yrdly-display text-3xl font-bold tabular-nums">{n}</p>
                )}
                <p className="text-sm font-semibold">{s.label}</p>
                <p className="mt-0.5 line-clamp-2 text-xs text-[var(--yrdly-label)]">{s.description}</p>
              </div>
            </Link>
          );
        })}
      </section>

      <section className="grid gap-3 md:grid-cols-2">
        {tools.map((s) => {
          const Icon = ADMIN_ICONS[s.key];
          return (
            <Link
              key={s.key}
              href={s.href}
              className="flex items-center gap-3 rounded-2xl border p-4"
              style={{ borderColor: "var(--c-border)", background: "var(--yrdly-surface)" }}
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl" style={{ background: "color-mix(in srgb, var(--yrdly-action) 14%, transparent)" }}>
                <Icon className="h-5 w-5" style={{ color: "var(--yrdly-action)" }} />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold">{s.label}</span>
                <span className="block text-xs text-[var(--yrdly-label)]">{s.description}</span>
              </span>
              <ArrowUpRight className="ml-auto h-4 w-4 shrink-0 text-[var(--yrdly-muted)]" />
            </Link>
          );
        })}
      </section>

      <section aria-label="Shortcuts" className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--yrdly-muted)]">Shortcuts</h2>
        <div className="flex flex-wrap gap-2">
          {shortcuts.map((s) => (
            <Link key={s.href} href={s.href} className="inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold" style={{ borderColor: "var(--c-border)" }}>
              {s.create ? <Plus className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />} {s.label}
            </Link>
          ))}
        </div>
      </section>

      <p className="rounded-2xl border p-4 text-xs leading-5 text-[var(--yrdly-label)]" style={{ borderColor: "var(--c-border)" }}>
        <span className="font-semibold text-foreground">Reward safeguards. </span>
        Giveaway rewards are YRDLY-funded. Winners need approval before fulfilment, recipient contact
        access is audited, and a cash transfer must be confirmed by a different administrator from
        the one who recorded it.
      </p>
    </main>
  );
}
