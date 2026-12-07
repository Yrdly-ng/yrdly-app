"use client";

import type { MouseEventHandler, ComponentType } from "react";
import { Button } from "@/components/ui/button";
import { Bell, MagnifyingGlass } from "@phosphor-icons/react";
import Link from "next/link";

import { LocationChip } from "@/components/location/LocationChip";

interface TopbarNavItem {
  href: string;
  label: string;
  icon: ComponentType<{ size?: number; weight?: "fill" | "regular"; className?: string }>;
  matchPaths?: string[];
}

interface TopbarProps {
  unreadMessages?: number;
  unreadNotifications: number;
  onSearch?: MouseEventHandler<HTMLButtonElement>;
  onNotifications: MouseEventHandler<HTMLButtonElement>;
  onProfile: MouseEventHandler<HTMLButtonElement>;
  onCreate?: () => void;
  profile?: {
    avatar_url?: string;
    name?: string;
  } | null;
  title?: string;
  navItems?: TopbarNavItem[];
  pathname?: string;
}

export function Topbar({
  unreadNotifications,
  onNotifications,
  onSearch,
}: TopbarProps) {
  // Phone and tablet only: the desktop sidebar carries navigation, search and
  // notifications. Profile has its own tab, so no avatar here, and the location
  // control is the one place to change scope (no second map-pin button).
  return (
    <header className="fixed top-0 left-0 right-0 z-50 flex h-14 items-center border-b border-[var(--c-border)] bg-[var(--c-card)] px-4 pt-[env(safe-area-inset-top)] md:px-6 lg:hidden">
      <div className="flex w-full min-w-0 items-center gap-3">
        <Link href="/home" className="flex shrink-0 items-center" aria-label="YRDLY home">
          <span className="font-wordmark text-[1.375rem] tracking-tight text-[var(--yrdly-action)]">YRDLY</span>
        </Link>

        <div className="min-w-0 flex-1">
          <div className="max-w-full sm:max-w-[260px]">
            <LocationChip />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onSearch && (
            <Button
              aria-label="Search"
              variant="ghost"
              size="icon"
              className="h-10 w-10 rounded-full text-[var(--c-text)] hover:bg-[var(--surface-container)]"
              onClick={onSearch}
            >
              <MagnifyingGlass weight="bold" className="h-5 w-5" />
            </Button>
          )}
          <Button
            aria-label={unreadNotifications > 0 ? `Notifications, ${unreadNotifications} unread` : "Notifications"}
            variant="ghost"
            size="icon"
            className="relative h-10 w-10 rounded-full text-[var(--c-text)] hover:bg-[var(--surface-container)]"
            onClick={onNotifications}
          >
            <Bell weight="bold" className="h-5 w-5" />
            {unreadNotifications > 0 && (
              <span className="absolute right-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-[var(--c-card)] bg-[#C4161C] px-1 text-[0.65rem] font-bold leading-none text-white">
                {unreadNotifications > 9 ? "9+" : unreadNotifications}
              </span>
            )}
          </Button>
        </div>
      </div>
    </header>
  );
}
