'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/supabase';
import { handoffDestination, parseHandoffHash } from '@/lib/auth/handoff';

/**
 * Landing point for people who signed in on yrdly.ng. The marketing site passes the session
 * in the URL fragment so they continue here without a second login.
 */
export default function AuthHandoffPage() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const tokens = parseHandoffHash(window.location.hash);
    const next = handoffDestination(new URLSearchParams(window.location.search).get('next'));
    // Remove the tokens from the address bar and history straight away.
    window.history.replaceState(null, '', window.location.pathname + window.location.search);

    if (!tokens) {
      router.replace(next);
      return;
    }
    void supabase.auth
      .setSession({ access_token: tokens.accessToken, refresh_token: tokens.refreshToken })
      .then(({ error }) => {
        if (error) setFailed(true);
        else router.replace(next);
      })
      .catch(() => setFailed(true));
  }, [router]);

  if (failed) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6 text-center">
        <div>
          <h1 className="text-lg font-semibold">We couldn&apos;t finish signing you in</h1>
          <a className="mt-3 inline-block underline" href="/login">Log in again</a>
        </div>
      </main>
    );
  }
  return (
    <main className="flex min-h-screen items-center justify-center p-6 text-center" aria-busy="true">
      <p>Signing you in…</p>
    </main>
  );
}
