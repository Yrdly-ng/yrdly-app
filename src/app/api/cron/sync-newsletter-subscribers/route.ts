import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NEWSLETTER_SEGMENT_ID = 'b8c21cc2-d2e4-49a2-a89c-85e30a47ef08';
const RESEND_API_BASE = 'https://api.resend.com';

type ConsentRow = {
  user_id: string;
  email: string;
  resend_sync_attempts: number;
};

async function resendRequest(path: string, init: RequestInit = {}) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_NOT_CONFIGURED');

  return fetch(`${RESEND_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'User-Agent': 'YRDLY-Newsletter-Sync/1.0',
      ...init.headers,
    },
    cache: 'no-store',
  });
}

async function addOrPreserveContact(email: string): Promise<'synced' | 'suppressed'> {
  const encodedEmail = encodeURIComponent(email);
  const existing = await resendRequest(`/contacts/${encodedEmail}`);

  if (existing.status === 404) {
    const created = await resendRequest('/contacts', {
      method: 'POST',
      body: JSON.stringify({
        email,
        unsubscribed: false,
        segments: [{ id: NEWSLETTER_SEGMENT_ID }],
      }),
    });

    if (created.ok) return 'synced';

    // A concurrent signup may have created the contact after our lookup.
    if (created.status !== 409) throw new Error(`RESEND_CREATE_${created.status}`);
    const racedContact = await resendRequest(`/contacts/${encodedEmail}`);
    if (!racedContact.ok) throw new Error(`RESEND_LOOKUP_${racedContact.status}`);
    const contact = await racedContact.json() as { unsubscribed?: boolean };
    if (contact.unsubscribed) return 'suppressed';
    const segmentResult = await resendRequest(`/contacts/${encodedEmail}/segments/${NEWSLETTER_SEGMENT_ID}`, { method: 'POST' });
    if (!segmentResult.ok && segmentResult.status !== 409) throw new Error(`RESEND_SEGMENT_${segmentResult.status}`);
    return 'synced';
  }

  if (!existing.ok) throw new Error(`RESEND_LOOKUP_${existing.status}`);
  const contact = await existing.json() as { unsubscribed?: boolean };

  // Never reset a Resend global unsubscribe. It remains authoritative even if
  // another YRDLY account later signs up with the same email address.
  if (contact.unsubscribed) return 'suppressed';

  const segmentResult = await resendRequest(`/contacts/${encodedEmail}/segments/${NEWSLETTER_SEGMENT_ID}`, {
    method: 'POST',
  });
  if (!segmentResult.ok && segmentResult.status !== 409) {
    throw new Error(`RESEND_SEGMENT_${segmentResult.status}`);
  }
  return 'synced';
}

async function handler(request: NextRequest) {
  const secret = process.env.YRDLY_NEWSLETTER_SYNC_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data, error } = await supabaseAdmin
    .from('email_marketing_consents')
    .select('user_id, email, resend_sync_attempts')
    .eq('status', 'subscribed')
    .in('resend_sync_status', ['pending', 'failed'])
    .lte('resend_sync_next_attempt_at', new Date().toISOString())
    .lt('resend_sync_attempts', 12)
    .order('created_at', { ascending: true })
    .limit(50);

  if (error) {
    console.error('[newsletter-sync] queue read failed');
    return NextResponse.json({ error: 'Queue read failed' }, { status: 500 });
  }

  let synced = 0;
  let suppressed = 0;
  let failed = 0;

  for (const row of (data || []) as ConsentRow[]) {
    try {
      const outcome = await addOrPreserveContact(row.email);
      const now = new Date().toISOString();
      const update = outcome === 'suppressed'
        ? {
            status: 'unsubscribed',
            revoked_at: now,
            resend_sync_status: 'suppressed',
            resend_sync_error_code: null,
          }
        : {
            resend_sync_status: 'synced',
            resend_synced_at: now,
            resend_sync_error_code: null,
          };
      const { error: updateError } = await supabaseAdmin
        .from('email_marketing_consents')
        .update(update)
        .eq('user_id', row.user_id);
      if (updateError) throw new Error('CONSENT_UPDATE_FAILED');
      if (outcome === 'suppressed') suppressed++;
      else synced++;
    } catch (syncError) {
      failed++;
      const attempts = row.resend_sync_attempts + 1;
      const retryMinutes = Math.min(360, 2 ** Math.min(attempts, 8));
      await supabaseAdmin
        .from('email_marketing_consents')
        .update({
          resend_sync_status: 'failed',
          resend_sync_attempts: attempts,
          resend_sync_next_attempt_at: new Date(Date.now() + retryMinutes * 60_000).toISOString(),
          resend_sync_error_code: syncError instanceof Error
            ? syncError.message.replace(/[^A-Z0-9_]/gi, '').slice(0, 48)
            : 'UNKNOWN',
        })
        .eq('user_id', row.user_id);
    }
  }

  return NextResponse.json({
    processed: (data || []).length,
    synced,
    suppressed,
    failed,
  });
}

export { handler as GET, handler as POST };
