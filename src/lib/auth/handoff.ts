import { safeRelativePath } from './auth-navigation';

export interface HandoffTokens {
  accessToken: string;
  refreshToken: string;
}

/** Reads the session tokens the marketing site puts in the URL fragment. */
export function parseHandoffHash(hash: string): HandoffTokens | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  return accessToken && refreshToken ? { accessToken, refreshToken } : null;
}

export function handoffDestination(next: string | null): string {
  return safeRelativePath(next, '/home');
}
