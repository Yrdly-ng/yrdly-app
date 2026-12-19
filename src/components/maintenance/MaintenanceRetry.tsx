'use client';

import { useEffect, useState } from 'react';

const RETRY_SECONDS = 30;

/** Reloads the page every 30 seconds; the middleware lets it through once YRDLY is back. */
export function MaintenanceRetry() {
  const [left, setLeft] = useState(RETRY_SECONDS);

  useEffect(() => {
    const timer = setInterval(() => {
      setLeft((s) => {
        if (s <= 1) {
          window.location.reload();
          return RETRY_SECONDS;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="inline-flex h-12 items-center justify-center rounded-full bg-[#237A45] px-8 text-base font-semibold text-white shadow-sm transition hover:bg-[#1c6338] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#82DB7E] focus-visible:ring-offset-2"
      >
        Try again
      </button>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        Checking again in {left}s
      </p>
    </div>
  );
}
