// Whether YRDLY is in maintenance, as decided by the one switch in the database
// (private.app_access_control.enabled). While it is off, PostgREST rejects every
// Data API request with HTTP 503 and code PT503, so a call to the no-op
// app_status_ping RPC answers the question. Edge-safe: no Node APIs, no imports.

export const MAINTENANCE_CODE = 'PT503';
const CACHE_MS = 15_000;
const TIMEOUT_MS = 1_500;

let cached: { maintenance: boolean; at: number } | null = null;

export function resetAppStatusCache() {
  cached = null;
}

/** True only when the database confirms maintenance. Network trouble fails open. */
export async function isDatabaseInMaintenance(now = Date.now()): Promise<boolean> {
  if (cached && now - cached.at < CACHE_MS) return cached.maintenance;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return false;
  let maintenance = false;
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/app_status_ping`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: '{}',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 503) {
      const body = await res.json().catch(() => null) as { code?: string } | null;
      maintenance = body?.code === MAINTENANCE_CODE;
    }
  } catch {
    // An outage or slow network must never lock people out of the site.
    maintenance = false;
  }
  cached = { maintenance, at: now };
  return maintenance;
}

/** The manual MAINTENANCE_MODE env override, or the database switch. */
export async function isMaintenanceActive(): Promise<boolean> {
  if (process.env.MAINTENANCE_MODE === 'true') return true;
  return isDatabaseInMaintenance();
}
