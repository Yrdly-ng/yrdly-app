/**
 * Only Payluk checkout pages may be opened from here. Anything else would let a
 * crafted yrdly.ng link bounce people to a look-alike page under the
 * "Secured payment" banner.
 */
export function safePaylukLink(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const isPayluk = host === "payluk.ng" || host.endsWith(".payluk.ng");
    return url.protocol === "https:" && isPayluk && !url.username && !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
