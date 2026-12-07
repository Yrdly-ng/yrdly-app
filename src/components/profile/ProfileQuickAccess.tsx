"use client";

import React from "react";
import Link from "next/link";
import { CalendarCheck, CalendarDays, ChevronRight, Receipt, Store, Tag, Ticket } from "lucide-react";

interface ProfileQuickAccessProps {
  onOpenStore?: () => void;
  hasBusiness?: boolean;
}

type ActivityItem = {
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  onClick?: () => void;
};

/**
 * "Your activity": one calm list instead of a row of rainbow circles. Every
 * row says what it holds, so nothing depends on recognising an icon colour.
 */
export function ProfileQuickAccess({ onOpenStore, hasBusiness }: ProfileQuickAccessProps) {
  const items: ActivityItem[] = [
    { label: "Your listings", hint: "Things you're selling or giving away", icon: Tag, href: "/my-listings" },
    { label: "Tickets", hint: "Events you're going to", icon: Ticket, href: "/my-tickets" },
    { label: "Hosting", hint: "Events you organise", icon: CalendarDays, href: "/my-events" },
    { label: "Bookings", hint: "Appointments with local businesses", icon: CalendarCheck, href: "/bookings" },
    { label: "Orders & payments", hint: "Purchases, sales and payouts", icon: Receipt, href: "/transactions" },
    {
      label: hasBusiness ? "Your business" : "Add your business",
      hint: hasBusiness ? "Profile, catalogue and bookings" : "Get found by neighbours",
      icon: Store,
      onClick: onOpenStore,
    },
  ];

  const row = (item: ActivityItem) => {
    const Icon = item.icon;
    return (
      <>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]">
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-foreground">{item.label}</span>
          <span className="block truncate text-[13px] text-[var(--yrdly-label)]">{item.hint}</span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-[var(--yrdly-label)]" />
      </>
    );
  };
  const rowClass =
    "flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-[var(--surface-container)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary";

  return (
    <section className="my-4" aria-labelledby="your-activity">
      <h3 id="your-activity" className="mb-2 px-1 font-yrdly-display text-base font-semibold text-foreground">
        Your activity
      </h3>
      <ul className="divide-y divide-[var(--c-border)] overflow-hidden rounded-2xl border border-[var(--c-border)] bg-card">
        {items.map((item) => (
          <li key={item.label}>
            {item.href ? (
              <Link href={item.href} className={rowClass}>
                {row(item)}
              </Link>
            ) : (
              <button type="button" onClick={item.onClick} className={rowClass}>
                {row(item)}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
