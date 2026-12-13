"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  CalendarDays,
  Flag,
  Gavel,
  LayoutDashboard,
  Megaphone,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
  Ticket,
  type LucideIcon,
} from "lucide-react";
import { authenticatedFetch } from "@/lib/auth/authenticated-fetch";
import {
  ADMIN_SECTIONS,
  activeAdminSection,
  type AdminCounts,
} from "@/lib/admin/admin-sections";

export const ADMIN_ICONS: Record<string, LucideIcon> = {
  overview: LayoutDashboard,
  reports: Flag,
  disputes: Scale,
  deliveries: Truck,
  appeals: Gavel,
  safety: ShieldAlert,
  requests: Trash2,
  daily: CalendarDays,
  campaigns: Megaphone,
  giveaway: Ticket,
};

interface AdminCountsState {
  counts: AdminCounts;
  loading: boolean;
  failed: boolean;
  refresh: () => void;
}

const AdminCountsContext = createContext<AdminCountsState>({
  counts: {},
  loading: true,
  failed: false,
  refresh: () => {},
});

export const useAdminCounts = () => useContext(AdminCountsContext);

function CountBadge({ value, active }: { value: number | null | undefined; active: boolean }) {
  if (!value) return null;
  return (
    <span
      className="ml-auto min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] font-bold leading-none tabular-nums"
      style={{
        background: active ? "rgba(255,255,255,0.22)" : "var(--yrdly-action)",
        color: active ? "inherit" : "#fff",
      }}
    >
      {value > 99 ? "99+" : value}
    </span>
  );
}

/**
 * The single home for every staff tool: one header, one set of tabs (a side rail on
 * desktop, a swipeable strip on phones) and live counts of what is waiting.
 */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/admin";
  const active = activeAdminSection(pathname);
  const [counts, setCounts] = useState<AdminCounts>({});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(() => {
    setLoading(true);
    authenticatedFetch<{ counts: AdminCounts }>("/api/admin/overview", null, "GET")
      .then((data) => {
        setCounts(data.counts || {});
        setFailed(false);
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  // Recount whenever staff move between tabs, so a cleared queue drops its badge.
  useEffect(() => {
    refresh();
  }, [refresh, pathname]);

  const tab = (section: (typeof ADMIN_SECTIONS)[number], layout: "rail" | "strip") => {
    const Icon = ADMIN_ICONS[section.key] ?? LayoutDashboard;
    const isActive = section.key === active.key;
    const value = section.countKey ? counts[section.countKey] : undefined;
    return (
      <Link
        key={section.key}
        href={section.href}
        aria-current={isActive ? "page" : undefined}
        className={
          layout === "rail"
            ? `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors ${
                isActive ? "text-white" : "text-[var(--yrdly-label)] hover:bg-[var(--yrdly-surface)] hover:text-foreground"
              }`
            : `flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors ${
                isActive ? "border-transparent text-white" : "border-[var(--c-border)] text-[var(--yrdly-label)]"
              }`
        }
        style={isActive ? { background: "var(--yrdly-action)" } : undefined}
      >
        <Icon className={layout === "rail" ? "h-[18px] w-[18px] shrink-0" : "h-4 w-4 shrink-0"} />
        <span className="truncate">{section.label}</span>
        <CountBadge value={value} active={isActive} />
      </Link>
    );
  };

  const groups: { title: string; keys: string[] }[] = [
    { title: "Queues", keys: ADMIN_SECTIONS.filter((s) => s.group === "queues").map((s) => s.key) },
    { title: "Content", keys: ADMIN_SECTIONS.filter((s) => s.group === "content").map((s) => s.key) },
    { title: "Growth", keys: ADMIN_SECTIONS.filter((s) => s.group === "growth").map((s) => s.key) },
  ];

  return (
    <AdminCountsContext.Provider value={{ counts, loading, failed, refresh }}>
      <div className="mx-auto w-full max-w-7xl lg:grid lg:grid-cols-[236px_minmax(0,1fr)] lg:gap-6 lg:px-6 lg:pt-6">
        <aside className="hidden lg:block">
          <div className="sticky top-6 space-y-5">
            <div className="flex items-center gap-2.5 px-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ background: "var(--yrdly-action)" }}>
                <ShieldCheck className="h-[18px] w-[18px] text-white" />
              </span>
              <div>
                <p className="font-yrdly-display text-base font-bold leading-tight">Admin</p>
                <p className="text-[11px] text-[var(--yrdly-muted)]">Staff only · every action is logged</p>
              </div>
            </div>
            <nav aria-label="Admin sections" className="space-y-4">
              {groups.map((g) => (
                <div key={g.title} className="space-y-1">
                  <p className="px-3 text-[11px] font-bold uppercase tracking-wider text-[var(--yrdly-muted)]">{g.title}</p>
                  {ADMIN_SECTIONS.filter((s) => g.keys.includes(s.key)).map((s) => tab(s, "rail"))}
                </div>
              ))}
            </nav>
          </div>
        </aside>

        <div className="min-w-0">
          <div
            className="sticky top-0 z-20 border-b px-4 pb-3 pt-3 backdrop-blur-md lg:hidden"
            style={{ background: "color-mix(in srgb, var(--c-bg, #000) 86%, transparent)", borderColor: "var(--c-border)" }}
          >
            <div className="mb-3 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5" style={{ color: "var(--yrdly-action)" }} />
              <p className="font-yrdly-display text-lg font-bold">Admin</p>
              <span className="text-sm text-[var(--yrdly-muted)]">· {active.label}</span>
            </div>
            <nav aria-label="Admin sections" className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4">
              {ADMIN_SECTIONS.map((s) => tab(s, "strip"))}
            </nav>
          </div>
          {children}
        </div>
      </div>
    </AdminCountsContext.Provider>
  );
}
