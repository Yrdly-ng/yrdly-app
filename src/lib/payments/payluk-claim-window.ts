export interface PaylukClaimWindowEvidence {
  paidAt: unknown;
  maxDelivery: unknown;
  deliveryTimeline: unknown;
}

/** Payluk's seller claim opens after the funded delivery window plus 24 hours. */
export function paylukClaimAvailableAt(escrow: PaylukClaimWindowEvidence): number | null {
  const raw = escrow.paidAt;
  const numeric = typeof raw === 'number' || (typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw))
    ? Number(raw)
    : null;
  const paidAt = numeric === null
    ? (typeof raw === 'string' ? Date.parse(raw) : Number.NaN)
    : numeric < 1e12 ? numeric * 1000 : numeric;
  const units: Record<string, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };
  const unit = typeof escrow.deliveryTimeline === 'string' ? units[escrow.deliveryTimeline] : undefined;
  const count = Number(escrow.maxDelivery);
  if (!Number.isFinite(paidAt) || paidAt <= 0 || !unit || !Number.isInteger(count) || count < 1 || count > 365) return null;
  const availableAt = paidAt + count * unit + 86_400_000;
  return Number.isFinite(new Date(availableAt).getTime()) ? availableAt : null;
}

/** Payluk has released funds only after the escrow is closed in a terminal success state. */
export function isPaylukEscrowReleased(escrow: { status?: unknown; state?: unknown }): boolean {
  return escrow.state === 'CLOSED' && ['COMPLETED', 'CLAIMED'].includes(String(escrow.status || '').toUpperCase());
}

/** CLAIMED + OPENED means the buyer's 24-hour dispute window is still open. */
export function isPaylukClaimPending(escrow: { status?: unknown; state?: unknown }): boolean {
  return String(escrow.status || '').toUpperCase() === 'CLAIMED' && escrow.state === 'OPENED';
}
