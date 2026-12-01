import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const categories = new Set(['football','relationships','memes','campus','photography','neighbourhood','business','food','culture','general']);
const formats = new Set(['discussion','photo','video','poll','caption','story','competition']);
const scopes = new Set(['national','state','lga','ward']);
async function adminUser(request: Request) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return { user: null, status: 401 };
  const { data, error: profileError } = await supabaseAdmin.from('users').select('is_admin').eq('id', user.id).single();
  if (profileError || data?.is_admin !== true) return { user: null, status: 403 };
  return { user, status: 200 };
}
export async function GET(request: NextRequest) {
  const auth = await adminUser(request);
  if (!auth.user) return NextResponse.json({ error: 'Forbidden' }, { status: auth.status });
  const { data, error } = await supabaseAdmin.from('daily_challenges').select('*')
    .order('starts_at', { ascending: false }).limit(100);
  if (error) return NextResponse.json({ error: 'Could not load challenge queue' }, { status: 503 });
  return NextResponse.json({ challenges: data ?? [] });
}
export async function POST(request: NextRequest) {
  const auth = await adminUser(request);
  if (!auth.user) return NextResponse.json({ error: 'Forbidden' }, { status: auth.status });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== 'string') return NextResponse.json({ error: 'Invalid action' }, { status: 400 });

  if (body.action === 'create') {
    const start = Date.parse(body.startsAt);
    const end = Date.parse(body.endsAt);
    if (typeof body.title !== 'string' || body.title.trim().length < 8 || body.title.trim().length > 120 ||
        typeof body.prompt !== 'string' || body.prompt.trim().length < 12 || body.prompt.trim().length > 500 ||
        !categories.has(body.category) || !formats.has(body.format) || !scopes.has(body.scope) ||
        !Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
        (body.scope !== 'national' && typeof body.state !== 'string') ||
        (['lga','ward'].includes(body.scope) && typeof body.lga !== 'string') ||
        (body.scope === 'ward' && typeof body.ward !== 'string')) {
      return NextResponse.json({ error: 'Check the challenge details and geographic scope' }, { status: 400 });
    }
    const { data, error } = await supabaseAdmin.from('daily_challenges').insert({
      title: body.title.trim(), prompt: body.prompt.trim(), description: typeof body.description === 'string' ? body.description.slice(0,2000) : null,
      category: body.category, format: body.format, scope: body.scope,
      state: body.state || null, lga: body.lga || null, ward: body.ward || null,
      starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(),
      rules: typeof body.rules === 'string' ? body.rules.slice(0,3000) : null,
      status: 'draft', created_by: auth.user.id,
    }).select('id,title,status').single();
    if (error) return NextResponse.json({ error: 'Could not create challenge draft' }, { status: 503 });
    return NextResponse.json({ challenge: data }, { status: 201 });
  }

  if (!UUID.test(body.id ?? '')) return NextResponse.json({ error: 'Invalid challenge' }, { status: 400 });
  if (body.action === 'publish') {
    const { data: challenge, error: lookupError } = await supabaseAdmin.from('daily_challenges')
      .select('id,starts_at,ends_at,status').eq('id', body.id).single();
    if (lookupError || !challenge) return NextResponse.json({ error: 'Challenge not found' }, { status: 404 });
    if (!['draft','scheduled'].includes(challenge.status) || Date.parse(challenge.ends_at) <= Date.now())
      return NextResponse.json({ error: 'Only a future challenge can be published' }, { status: 409 });
    const now = Date.now();
    const nextStatus = Date.parse(challenge.starts_at) <= now ? 'active' : 'scheduled';
    const { data: reward } = await supabaseAdmin.from('daily_challenge_rewards').select('id,status')
      .eq('challenge_id', body.id).maybeSingle();
    if (reward && reward.status !== 'approved')
      return NextResponse.json({ error: 'Approve the YRDLY-funded reward before publishing this giveaway' }, { status: 409 });
    const { data, error } = await supabaseAdmin.from('daily_challenges').update({
      status: nextStatus, approved_by: auth.user.id, approved_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq('id', body.id).in('status',['draft','scheduled']).select('id,status').single();
    if (error || !data) return NextResponse.json({ error: 'Could not publish challenge' }, { status: 503 });
    return NextResponse.json({ challenge: data });
  }
  if (body.action === 'pause' || body.action === 'close') {
    const status = body.action === 'pause' ? 'paused' : 'closed';
    const { data, error } = await supabaseAdmin.from('daily_challenges').update({ status, updated_at: new Date().toISOString() })
      .eq('id', body.id).in('status',['active','scheduled']).select('id,status').maybeSingle();
    if (error) return NextResponse.json({ error: 'Could not update challenge' }, { status: 503 });
    if (!data) return NextResponse.json({ error: 'Challenge cannot be changed from its current state' }, { status: 409 });
    return NextResponse.json({ challenge: data });
  }
  if (body.action === 'reward') {
    if (!['airtime','data'].includes(body.rewardType) || !['MTN','Airtel','Glo','9mobile','any'].includes(body.network) ||
        !Number.isInteger(body.winnerCount) || body.winnerCount < 1 || body.winnerCount > 100 ||
        !Number.isInteger(body.valueKobo) || body.valueKobo < 10000 ||
        !Number.isInteger(body.budgetKobo) || body.budgetKobo < 10000 ||
        typeof body.terms !== 'string' || body.terms.trim().length < 20 ||
        (body.rewardType === 'airtime' && (!Number.isInteger(body.valueKobo) || body.valueKobo < 10000)) ||
        (body.rewardType === 'data' && (!Number.isInteger(body.dataSizeMb) || body.dataSizeMb < 50))) {
      return NextResponse.json({ error: 'Invalid YRDLY-funded reward details' }, { status: 400 });
    }
    const { data: challenge } = await supabaseAdmin.from('daily_challenges').select('id,status,ends_at').eq('id', body.id).maybeSingle();
    if (!challenge || !['draft','scheduled'].includes(challenge.status) || Date.parse(challenge.ends_at) <= Date.now())
      return NextResponse.json({ error: 'Rewards can only be configured before publication' }, { status: 409 });
    const unitCost = body.valueKobo;
    if (unitCost * body.winnerCount > body.budgetKobo)
      return NextResponse.json({ error: 'Reward total exceeds the approved budget' }, { status: 400 });
    const { data, error } = await supabaseAdmin.from('daily_challenge_rewards').upsert({
      challenge_id: body.id, funding_source: 'yrdly', reward_type: body.rewardType, network: body.network,
      data_size_mb: body.rewardType === 'data' ? body.dataSizeMb : null,
      value_kobo: unitCost, winner_count: body.winnerCount, budget_kobo: body.budgetKobo,
      terms: body.terms.trim(), status: 'draft',
    }, { onConflict: 'challenge_id' }).select('id,challenge_id,reward_type,network,data_size_mb,value_kobo,winner_count,budget_kobo,status').single();
    if (error) return NextResponse.json({ error: 'Could not save reward' }, { status: 503 });
    return NextResponse.json({ reward: data }, { status: 201 });
  }

  if (body.action === 'approve_reward') {
    const { data: challenge } = await supabaseAdmin.from('daily_challenges').select('id,status').eq('id',body.id).maybeSingle();
    if (!challenge || !['draft','scheduled'].includes(challenge.status))
      return NextResponse.json({ error: 'Reward approval is only available before publication' }, { status: 409 });
    const { data, error } = await supabaseAdmin.from('daily_challenge_rewards').update({
      status:'approved',approved_by:auth.user.id,approved_at:new Date().toISOString(),
    }).eq('challenge_id',body.id).eq('status','draft').select('id,status,budget_kobo,winner_count,value_kobo').maybeSingle();
    if (error) return NextResponse.json({ error:'Could not approve reward' }, { status:503 });
    if (!data) return NextResponse.json({ error:'No draft reward found' }, { status:404 });
    return NextResponse.json({ reward:data });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
