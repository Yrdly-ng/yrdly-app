"use client";

import type { ComponentType } from "react";
import Link from "next/link";
import { PencilSimple } from "@phosphor-icons/react";
import { cn } from "@/lib/shared/utils";

interface BottomNavItem {
  href: string;
  label: string;
  icon: ComponentType<{ size?: number; weight?: "fill" | "regular"; className?: string }>;
  matchPaths?: string[];
}

interface BottomNavProps {
  navItems: BottomNavItem[];
  pathname: string;
  onCreateMenu?: () => void;
  unreadMessages?: number;
}

/**
 * Space a page must leave at its bottom so its last item ends above the floating bar:
 * the gap under the bar (at least 12px, or the home indicator), the bar's 64px, and 16px.
 */
export const BOTTOM_NAV_CLEARANCE = "calc(max(env(safe-area-inset-bottom), 12px) + 80px)";

/**
 * Phone layout only: a floating pill with Home, Explore, Messages and Profile, and a
 * separate round Post button, which is the main thing we want neighbours to do. The pill
 * is solid (no backdrop blur), so labels stay readable over photos and scrolling stays
 * cheap on low-end phones.
 */
export function BottomNav({ navItems, pathname, onCreateMenu, unreadMessages = 0 }: BottomNavProps) {
  const isActive = (item: BottomNavItem) =>
    pathname === item.href ||
    (item.href !== "/home" && pathname.startsWith(item.href)) ||
    item.matchPaths?.some((p) => pathname === p || pathname.startsWith(p + "/"));

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex items-center gap-2.5 px-3.5 pb-[max(env(safe-area-inset-bottom),12px)] lg:hidden">
      <nav
        aria-label="Main navigation"
        className="pointer-events-auto flex h-16 min-w-0 flex-1 items-stretch rounded-full border border-[var(--c-border)] bg-[var(--c-card)] px-1.5 shadow-[0_6px_24px_rgba(0,0,0,0.14)]"
      >
        {navItems.map((item) => {
          const active = isActive(item);
          const { href, label, icon: Icon } = item;
          const badge = href === "/messages" && unreadMessages > 0 ? (unreadMessages > 99 ? "99+" : String(unreadMessages)) : null;

          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              aria-label={badge ? `${label}, ${badge} unread` : undefined}
              className={cn(
                "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-[3px] rounded-full px-0.5 text-[11px] leading-tight transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
                active ? "font-semibold text-[var(--yrdly-action)]" : "font-medium text-[var(--c-text-muted)]"
              )}
            >
              <span className="relative">
                <Icon size={24} weight={active ? "fill" : "regular"} className="flex-shrink-0" />
                {badge && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-2.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--yrdly-action)] px-1 text-[0.6rem] font-bold leading-none text-white ring-2 ring-[var(--c-card)] dark:text-[#062B12]"
                  >
                    {badge}
                  </span>
                )}
              </span>
              <span className="max-w-full truncate text-center">{label}</span>
            </Link>
          );
        })}
      </nav>

      {onCreateMenu && (
        // Dark mode uses the light green, so the label is dark: white on it is too faint.
        <button
          type="button"
          onClick={onCreateMenu}
          aria-label="Post: create a post, listing, event or safety alert"
          className="pointer-events-auto flex h-16 w-16 flex-shrink-0 flex-col items-center justify-center gap-0.5 rounded-full bg-[var(--yrdly-action)] text-[11px] font-semibold text-white shadow-[0_6px_20px_rgba(0,0,0,0.22)] transition-transform duration-150 active:scale-[0.92] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--yrdly-action)] dark:text-[#062B12] motion-reduce:transition-none"
        >
          <PencilSimple size={22} weight="bold" aria-hidden="true" />
          <span>Post</span>
        </button>
      )}
    </div>
  );
}
