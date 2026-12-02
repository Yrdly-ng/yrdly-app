import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVENTS = new Set([
  'challenge_viewed', 'challenge_shared', 'challenge_submission_started',
  'challenge_submission_created', 'challenge_liked', 'challenge_commented',
  'challenge_notification_opened',
]);

export async function POST(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || !UUID.test(body.challengeId || '') || !EVENTS.has(body.eventType) ||
      (body.postId != null && !UUID.test(body.postId)) ||
      (body.source != null && !['home','community','challenge_detail','share_sheet','post_composer'].includes(body.source))) {
    return NextResponse.json({ error: 'Invalid challenge event' }, { status: 400 });
  }

  const { data: challenge } = await supabaseAdmin.from('daily_challenges')
    .select('id,status,scope,state,lga,ward')
    .eq('id', body.challengeId)
    .in('status', ['active','scheduled','closed','archived'])
    .maybeSingle();
  if (!challenge) return NextResponse.json({ error: 'Challenge not found' }, { status: 404 });

  // Event writes must obey the same geographic visibility rules as challenge reads.
  if (challenge.scope !== 'national') {
    const { data: home, error: homeError } = await supabaseAdmin.from('users')
      .select('home_state,home_lga,home_ward').eq('id', user.id).maybeSingle();
    const inScope = !homeError && !!home?.home_state && challenge.state === home.home_state &&
      (challenge.scope === 'state' ||
        (challenge.scope === 'lga' && challenge.lga === home.home_lga) ||
        (challenge.scope === 'ward' && challenge.lga === home.home_lga && challenge.ward === home.home_ward));
    if (!inScope) return NextResponse.json({ error: 'Challenge not found' }, { status: 404 });
  }

  if (body.postId) {
    const { data: post } = await supabaseAdmin.from('posts').select('id,user_id,daily_challenge_id')
      .eq('id', body.postId).eq('user_id', user.id).eq('daily_challenge_id', body.challengeId).maybeSingle();
    if (!post) return NextResponse.json({ error: 'Entry does not belong to this account and challenge' }, { status: 403 });
  }

  const since = new Date(Date.now() - 60_000).toISOString();
  const { count, error: rateError } = await supabaseAdmin.from('daily_challenge_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id).eq('challenge_id', body.challengeId).gte('created_at', since);
  if (rateError) return NextResponse.json({ error: 'Event could not be recorded' }, { status: 503 });
  if ((count ?? 0) >= 60) return NextResponse.json({ error: 'Too many challenge events' }, { status: 429 });

  const metadata = {
    ...(body.source ? { source: body.source } : {}),
    ...(typeof body.format === 'string' && ['discussion','photo','video','caption','story','competition'].includes(body.format)
      ? { format: body.format } : {}),
  };
  const { error: insertError } = await supabaseAdmin.from('daily_challenge_events').insert({
    challenge_id: body.challengeId, user_id: user.id, post_id: body.postId || null,
    event_type: body.eventType, metadata,
  });
  if (insertError) return NextResponse.json({ error: 'Event could not be recorded' }, { status: 503 });
  return NextResponse.json({ ok: true }, { status: 202 });
}
