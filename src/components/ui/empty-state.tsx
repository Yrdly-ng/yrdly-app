import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/shared/utils";

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  body?: string;
  action?: { label: string; href?: string; onClick?: () => void };
  className?: string;
}

/**
 * One empty state for every list: a quiet icon, one sentence that says what
 * would be here, and at most one action that fills it.
 */
export function EmptyState({ icon, title, body, action, className }: EmptyStateProps) {
  const actionClass =
    "mt-5 inline-flex h-11 items-center justify-center rounded-full bg-[hsl(var(--primary))] px-5 text-sm font-semibold text-white transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

  return (
    <div className={cn("flex flex-col items-center px-6 py-14 text-center", className)}>
      {icon && (
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]">
          {icon}
        </div>
      )}
      <h3 className="font-yrdly-display text-lg font-semibold text-foreground">{title}</h3>
      {body && <p className="mt-1.5 max-w-[34ch] text-sm leading-relaxed text-[var(--yrdly-label)]">{body}</p>}
      {action &&
        (action.href ? (
          <Link href={action.href} className={actionClass}>
            {action.label}
          </Link>
        ) : (
          <button type="button" onClick={action.onClick} className={actionClass}>
            {action.label}
          </button>
        ))}
    </div>
  );
}
