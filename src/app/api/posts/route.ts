import { invokeServerFunction } from '@/lib/notifications/server-functions';
import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { isMoneyAmount, isPaidPrice, MINIMUM_PRICE_MESSAGE } from '@/lib/marketplace/price-policy';
import { DAILY_PROMPTS_ENABLED, lagosPromptClock } from '@/lib/daily-prompts/daily-prompt-clock';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function save(request: NextRequest, editing: boolean) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const input = body?.post;
  if (!input || (input.text != null && (typeof input.text !== 'string' || input.text.length > 10000)) ||
      (input.title != null && (typeof input.title !== 'string' || input.title.length > 200)) ||
      (input.price != null && !isMoneyAmount(input.price)) ||
      (input.image_urls != null && (!Array.isArray(input.image_urls) || input.image_urls.length > 10 || input.image_urls.some((url: unknown) => typeof url !== 'string'))) ||
      (input.video_urls != null && (!Array.isArray(input.video_urls) || input.video_urls.length > 3 || input.video_urls.some((url: unknown) => typeof url !== 'string')))) {
    return NextResponse.json({ error: 'Invalid post details' }, { status: 400 });
  }
  const clientPostId = !editing ? input.id : undefined;
  if (clientPostId !== undefined && (typeof clientPostId !== 'string' || !UUID_PATTERN.test(clientPostId))) {
    return NextResponse.json({ error: 'Invalid post identifier' }, { status: 400 });
  }
  // Mobile retries reuse the draft's client-generated ID. Return the original
  // row before moderation or uploads can create side effects a second time.
  if (clientPostId) {
    const { data: existing, error: lookupError } = await supabaseAdmin.from('posts')
      .select('*').eq('id', clientPostId).maybeSingle();
    if (lookupError) return NextResponse.json({ error: 'Could not verify post status' }, { status: 503 });
    if (existing) {
      if (existing.user_id !== user.id) return NextResponse.json({ error: 'Post identifier unavailable' }, { status: 409 });
      if (input.daily_prompt_id != null && existing.daily_prompt_id !== input.daily_prompt_id)
        return NextResponse.json({ error: 'The saved post belongs to a different question' }, { status: 409 });
      if (input.daily_challenge_id != null && existing.daily_challenge_id !== input.daily_challenge_id)
        return NextResponse.json({ error: 'The saved post belongs to a different challenge' }, { status: 409 });
      return NextResponse.json({ data: existing, error: null });
    }
  }
  // Untrusted clients cannot link a post to an unpublished or expired question.
  let promptId: string | null = null;
  let challengeId: string | null = null;
  if (input.daily_prompt_id != null && input.daily_challenge_id != null)
    return NextResponse.json({ error: 'A post can answer only one prompt or challenge' }, { status: 400 });
  if (input.daily_prompt_id !== undefined && input.daily_prompt_id !== null) {
    if (editing || typeof input.daily_prompt_id !== 'string' ||
        !UUID_PATTERN.test(input.daily_prompt_id) || !DAILY_PROMPTS_ENABLED() ||
        input.category !== 'General' || input.visibility !== 'public') {
      return NextResponse.json({ error: 'Invalid daily question response' }, { status: 400 });
    }
    const { date, hour } = lagosPromptClock();
    if (hour < 7) return NextResponse.json({ error: 'Today’s question is not open yet' }, { status: 409 });
    const { data: approved, error: lookupError } = await supabaseAdmin.from('daily_prompts')
      .select('id').eq('id',input.daily_prompt_id).eq('status','approved')
      .eq('prompt_date',date).maybeSingle();
    if (lookupError) return NextResponse.json({ error: 'Could not verify question' }, { status: 503 });
    if (!approved) return NextResponse.json({ error: 'Today’s question has expired' }, { status: 409 });
    const { data: selectedActivity, error: scheduleError } = await supabaseAdmin.from('daily_engagement_schedule')
      .select('activity_type,prompt_id').eq('engagement_date',date).eq('status','scheduled').maybeSingle();
    if (scheduleError) return NextResponse.json({ error:'Could not verify today’s featured activity' },{status:503});
    if (selectedActivity?.activity_type !== 'prompt' || selectedActivity.prompt_id !== approved.id)
      return NextResponse.json({ error:'Today is scheduled for a Daily Challenge, not a Daily Prompt' },{status:409});
    promptId = approved.id;
  }
  if (input.daily_challenge_id !== undefined && input.daily_challenge_id !== null) {
    if (editing || typeof input.daily_challenge_id !== 'string' || !UUID_PATTERN.test(input.daily_challenge_id) ||
        input.category !== 'General' || input.visibility !== 'public') {
      return NextResponse.json({ error: 'Invalid challenge response' }, { status: 400 });
    }
    const { data: challenge, error: challengeError } = await supabaseAdmin.from('daily_challenges')
      .select('id,scope,state,lga,ward,starts_at,ends_at,status,format').eq('id', input.daily_challenge_id).eq('status','active').maybeSingle();
    if (challengeError) return NextResponse.json({ error: 'Could not verify challenge' }, { status: 503 });
    if (!challenge || Date.parse(challenge.starts_at) > Date.now() || Date.parse(challenge.ends_at) <= Date.now())
      return NextResponse.json({ error: 'This challenge is not accepting submissions' }, { status: 409 });
    const { date: engagementDate } = lagosPromptClock();
    const { data: selectedActivity, error: scheduleError } = await supabaseAdmin.from('daily_engagement_schedule')
      .select('activity_type,challenge_id').eq('engagement_date',engagementDate).eq('status','scheduled').maybeSingle();
    if (scheduleError) return NextResponse.json({ error:'Could not verify today’s featured activity' },{status:503});
    if (selectedActivity?.activity_type !== 'challenge' || selectedActivity.challenge_id !== challenge.id)
      return NextResponse.json({ error:'Today is not scheduled for this Daily Challenge' },{status:409});
    if (challenge.format === 'photo' && !((Array.isArray(input.image_urls) && input.image_urls.length > 0) || (typeof input.image_url === 'string' && input.image_url.trim())))
      return NextResponse.json({ error: 'This challenge requires a photo entry' }, { status: 400 });
    if (challenge.format === 'video' && !((Array.isArray(input.video_urls) && input.video_urls.length > 0) || (typeof input.video_url === 'string' && input.video_url.trim())))
      return NextResponse.json({ error: 'This challenge requires a video entry' }, { status: 400 });
    const { data: home } = await supabaseAdmin.from('users').select('home_state,home_lga,home_ward').eq('id', user.id).single();
    if (challenge.scope !== 'national' && home?.home_state !== challenge.state)
      return NextResponse.json({ error: 'This challenge is limited to another state' }, { status: 403 });
    if (['lga','ward'].includes(challenge.scope) && home?.home_lga !== challenge.lga)
      return NextResponse.json({ error: 'This challenge is limited to another local government area' }, { status: 403 });
    if (challenge.scope === 'ward' && home?.home_ward !== challenge.ward)
      return NextResponse.json({ error: 'This challenge is limited to another ward' }, { status: 403 });
    challengeId = challenge.id;
    const { data: priorEntry, error: priorEntryError } = await supabaseAdmin.from('daily_challenge_participations')
      .select('post_id').eq('challenge_id',challenge.id).eq('user_id',user.id).maybeSingle();
    if (priorEntryError) return NextResponse.json({ error:'Could not verify your challenge participation' },{status:503});
    if (priorEntry) return NextResponse.json({
      error:'You have already submitted an entry for this challenge. Your first entry is locked.',
      already_submitted:true,post_id:priorEntry.post_id??null,
    },{status:409});
  }
  // A group post is a general, public-to-the-group post by an active member.
  let groupId: string | null = null;
  if (input.group_id !== undefined && input.group_id !== null) {
    if (editing || typeof input.group_id !== 'string' || !UUID_PATTERN.test(input.group_id) ||
        promptId || challengeId || (input.category ?? 'General') !== 'General') {
      return NextResponse.json({ error: 'Invalid group post' }, { status: 400 });
    }
    const { data: membership, error: membershipError } = await supabaseAdmin.from('group_members')
      .select('status').eq('group_id', input.group_id).eq('user_id', user.id).maybeSingle();
    if (membershipError) return NextResponse.json({ error: 'Could not verify group membership' }, { status: 503 });
    if (membership?.status !== 'active') return NextResponse.json({ error: 'Join the group to post in it' }, { status: 403 });
    groupId = input.group_id;
  }
  let category = groupId ? 'General' : input.category;
  let price = input.price;
  if (editing) {
    const { data: existing } = await supabaseAdmin.from('posts').select('user_id,category,price').eq('id', body.id).maybeSingle();
    if (existing?.user_id !== user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    category = input.category ?? existing.category;
    price = input.price !== undefined ? input.price : Number(existing.price);
  }
  if (category === 'For Sale' && (!editing || input.price !== undefined || input.category !== undefined) && !isPaidPrice(price)) {
    return NextResponse.json({ error: MINIMUM_PRICE_MESSAGE }, { status: 400 });
  }
  const { data: profile, error: profileError } = await supabaseAdmin.from('users')
    .select('id,name,avatar_url,home_state,home_lga,home_ward,created_at,verified_seller,phone_verified').eq('id', user.id).single();
  if (profileError || !profile) return NextResponse.json({ error: 'Could not load profile' }, { status: 500 });
  const checks = await Promise.all([
    invokeServerFunction(supabaseAdmin, 'moderate-content', { type: 'text', content: `${input.title || ''}\n${input.text || ''}\n${input.description || ''}` }),
    ...(input.image_urls || []).map((url: string) => invokeServerFunction(supabaseAdmin, 'moderate-content', { type: 'image', content: url })),
  ]);
  const approved = checks.every(check => !check.error && check.data?.isSafe === true);
  const fields = Object.fromEntries(['title', 'text', 'description', 'category', 'sub_category', 'condition', 'price',
    'image_url', 'image_urls', 'video_urls', 'video_thumbnail_url', 'image_width', 'image_height', 'visibility',
    'state', 'lga', 'ward', 'lat', 'lng', 'location', 'event_date', 'event_time', 'event_link', 'event_location', 'negotiable']
    .filter(key => input[key] !== undefined).map(key => [key, input[key]]));
  const payload: Record<string, unknown> = { ...fields, user_id: user.id, author_name: profile.name, author_image: profile.avatar_url,
    moderation_status: approved ? 'approved' : 'pending', updated_at: new Date().toISOString(),
    ...(!editing ? { timestamp: new Date().toISOString(),
      state: promptId ? profile.home_state : (input.state ?? profile.home_state),
      lga: promptId ? profile.home_lga : (input.lga ?? profile.home_lga),
      ward: promptId ? profile.home_ward : (input.ward ?? profile.home_ward),
      ...(promptId ? { daily_prompt_id: promptId } : {}),
      ...(challengeId ? { daily_challenge_id: challengeId } : {}),
      ...(groupId ? { group_id: groupId, category: 'General', visibility: 'public' } : {}),
    } : { is_edited: true }) };
  const query = editing ? supabaseAdmin.from('posts').update(payload).eq('id', body.id).eq('user_id', user.id)
    : supabaseAdmin.from('posts').insert(clientPostId ? { ...payload, id: clientPostId } : payload);
  const { data, error: saveError } = await query.select().single();
  if (saveError) {
    // Two retries can race after both observe no row. The primary-key winner is
    // authoritative; reconcile the loser to that row instead of surfacing a
    // false failure or creating another post.
    if (!editing && clientPostId) {
      const { data: existing } = await supabaseAdmin.from('posts').select('*')
        .eq('id', clientPostId).eq('user_id', user.id).maybeSingle();
      if (existing) return NextResponse.json({ data: existing, error: null });
    }
    if (!editing && challengeId && saveError.code === '23505') {
      const { data: priorEntry } = await supabaseAdmin.from('daily_challenge_participations').select('post_id')
        .eq('challenge_id',challengeId).eq('user_id',user.id).maybeSingle();
      if (priorEntry) return NextResponse.json({
        error:'You have already submitted an entry for this challenge. Your first entry is locked.',
        already_submitted:true,post_id:priorEntry.post_id,
      },{status:409});
    }
    return NextResponse.json({ error: 'Could not save post' }, { status: 500 });
  }
  if (!approved) {
    const { error: queueError } = await supabaseAdmin.from('moderation_queue').insert({ content_id: data.id, table_name: 'posts',
      user_id: user.id, status: 'pending', reason: 'Server moderation requires review', text_content: input.text || input.title || '', image_urls: input.image_urls || [] });
    if (queueError) console.error('Post withheld; moderation queue needs reconciliation', { postId: data.id, code: queueError.code });
  }
  return NextResponse.json({ data: { ...data, user: profile }, error: null });
}

export async function POST(request: NextRequest) { return save(request, false); }
export async function PATCH(request: NextRequest) { return save(request, true); }

export async function GET(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const id = request.nextUrl.searchParams.get('id');
  if (!id || !UUID_PATTERN.test(id)) return NextResponse.json({ error: 'Invalid post identifier' }, { status: 400 });
  const { data, error: lookupError } = await supabaseAdmin.from('posts').select('*')
    .eq('id', id).eq('user_id', user.id).maybeSingle();
  if (lookupError) return NextResponse.json({ error: 'Could not verify post status' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'Post not found' }, { status: 404 });
  return NextResponse.json({ data, error: null });
}
