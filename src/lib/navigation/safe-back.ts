"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";

/**
 * Back buttons on pages people reach from a shared link.
 *
 * A browser-history-length check is true for someone who arrived from WhatsApp, a sign-in page
 * or any other site, so `router.back()` sent them out of the app (to Google sign-in, in the
 * report that led to this). In-app navigation is counted in memory instead: it resets on every
 * full page load, so a page opened from outside starts at zero and goes to the home feed.
 */
let lastPath: string | null = null;
let inAppNavigations = 0;

/** Called by the app shell on every pathname change. */
export function noteNavigation(path: string): void {
  if (lastPath !== null && lastPath !== path) inAppNavigations += 1;
  lastPath = path;
}

export function canGoBackInApp(): boolean {
  return inAppNavigations > 0;
}

/** Test hook. */
export function resetNavigationTracking(): void {
  lastPath = null;
  inAppNavigations = 0;
}

/** Returns a handler that goes back inside the app, or to `fallback` when there is nothing to go back to. */
export function useSafeBack(fallback = "/home"): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (canGoBackInApp()) router.back();
    else router.replace(fallback);
  }, [router, fallback]);
}
