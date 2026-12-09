import lgasByState from '@/data/lgas.json';
import states from '@/data/states.json';

export interface AreaSelection {
  address: string;
  state?: string;
  lga?: string;
}

export function getStateOptions(): string[] {
  return states as string[];
}

export function getLgaOptions(state?: string): string[] {
  if (!state) return [];
  return (lgasByState as Record<string, string[]>)[state] ?? [];
}

/**
 * Builds the saved location when only the administrative area is known.
 * It never carries coordinates: a State or LGA is not a precise point.
 */
export function buildAreaLocation(address: string, state?: string, lga?: string): AreaSelection {
  const validState = state && getStateOptions().includes(state) ? state : undefined;
  const validLga = validState && lga && getLgaOptions(validState).includes(lga) ? lga : undefined;
  const trimmed = address.trim();
  return {
    address: trimmed || [validLga, validState].filter(Boolean).join(', '),
    ...(validState ? { state: validState } : {}),
    ...(validLga ? { lga: validLga } : {}),
  };
}
