"use client";

import type { ComponentType } from "react";
import Link from "next/link";
import { Plus } from "@phosphor-icons/react";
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

export function BottomNav({ navItems, pathname, onCreateMenu, unreadMessages = 0 }: BottomNavProps) {
  const isActive = (item: BottomNavItem) =>
    pathname === item.href ||
    (item.href !== "/home" && pathname.startsWith(item.href)) ||
    item.matchPaths?.some((p) => pathname === p || pathname.startsWith(p + "/"));

  const renderItem = (item: BottomNavItem) => {
    const active = isActive(item);
    const { href, label, icon: Icon } = item;
    const isMessages = href === "/messages";

    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex min-h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-[11px] font-medium leading-tight transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
          active ? "text-[var(--yrdly-action)] font-semibold" : "text-[var(--c-text-muted)]"
        )}
      >
        <div className="relative">
          <Icon size={24} weight={active ? "fill" : "regular"} className="flex-shrink-0" />
          {isMessages && unreadMessages > 0 && (
            <span className="absolute -top-1 -right-2.5 min-w-[16px] h-[16px] px-1 flex items-center justify-center rounded-full bg-[var(--yrdly-action)] text-white text-[0.6rem] font-bold leading-none ring-2 ring-[var(--c-card)]">
              {unreadMessages > 9 ? "9+" : unreadMessages}
            </span>
          )}
        </div>
        <span className="max-w-full truncate text-center">{label}</span>
      </Link>
    );
  };

  // Center + FAB sits between the 2nd and 3rd tab (mobile pattern)
  const leftItems = navItems.slice(0, 2);
  const rightItems = navItems.slice(2);

  // Solid surface with a hairline: a translucent bar let page content show
  // through the labels. "Post" is an ordinary labelled tab, not a floating
  // button that covers content.
  return (
    <nav
      aria-label="Main navigation"
      className="fixed bottom-0 left-0 right-0 z-50 flex items-stretch justify-around border-t border-[var(--c-border)] bg-[var(--c-card)] pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {leftItems.map(renderItem)}

      {onCreateMenu && (
        <button
          type="button"
          onClick={onCreateMenu}
          aria-label="Post: create a post, listing, event or safety alert"
          className="flex min-h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-[11px] font-medium leading-tight text-[var(--c-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
        >
          <span className="flex h-7 w-9 items-center justify-center rounded-[9px] bg-[hsl(var(--primary))] text-white transition-transform active:scale-95">
            <Plus size={18} weight="bold" />
          </span>
          <span>Post</span>
        </button>
      )}

      {rightItems.map(renderItem)}
    </nav>
  );
}
