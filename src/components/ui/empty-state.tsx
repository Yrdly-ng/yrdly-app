import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/shared/utils";

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  body?: string;
  action?: { label: string; href?: string; onClick?: () => void };
  /** A quieter second option, e.g. "Learn how" next to the main action. */
  secondary?: { label: string; href?: string; onClick?: () => void };
  className?: string;
}

const actionClass =
  "inline-flex h-11 items-center justify-center rounded-full px-5 text-sm font-semibold transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

function EmptyAction({ action, primary }: { action: NonNullable<EmptyStateProps["action"]>; primary: boolean }) {
  const cls = cn(
    actionClass,
    primary
      ? "bg-[hsl(var(--primary))] text-white shadow-[0_8px_24px_-10px_hsl(var(--primary))]"
      : "text-[var(--yrdly-action)] hover:bg-[var(--yrdly-lime-tint)]",
  );
  return action.href ? (
    <Link href={action.href} className={cls}>
      {action.label}
    </Link>
  ) : (
    <button type="button" onClick={action.onClick} className={cls}>
      {action.label}
    </button>
  );
}

/**
 * One empty state for every list. The icon floats inside two slow rings with a
 * few drifting dots, so an empty screen still feels alive. It has one sentence
 * that says what would be here and at most one main action that fills it.
 */
export function EmptyState({ icon, title, body, action, secondary, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-14 text-center", className)}>
      {icon && (
        <div aria-hidden className="yrdly-empty-orbit relative mb-6 flex h-28 w-28 items-center justify-center">
          <span className="absolute inset-0 rounded-full border border-[var(--yrdly-action)] opacity-[0.12]" />
          <span className="absolute inset-[14px] rounded-full border border-[var(--yrdly-action)] opacity-[0.2]" />
          <span className="yrdly-empty-spin absolute inset-0">
            <span className="absolute left-1/2 top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--yrdly-action)] opacity-70" />
            <span className="absolute bottom-[18%] left-[4%] h-1.5 w-1.5 rounded-full bg-[var(--yrdly-action)] opacity-40" />
          </span>
          <span className="yrdly-empty-float relative flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)] shadow-[0_10px_30px_-12px_var(--yrdly-action)]">
            {icon}
          </span>
        </div>
      )}
      <h3 className="font-yrdly-display text-lg font-semibold text-foreground">{title}</h3>
      {body && <p className="mt-1.5 max-w-[34ch] text-sm leading-relaxed text-[var(--yrdly-label)]">{body}</p>}
      {(action || secondary) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {action && <EmptyAction action={action} primary />}
          {secondary && <EmptyAction action={secondary} primary={false} />}
        </div>
      )}
    </div>
  );
}
