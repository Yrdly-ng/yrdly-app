import { NextRequest, NextResponse } from 'next/server';
import { randomInt, randomUUID } from 'node:crypto';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const categories = new Set(['football','relationships','memes','campus','photography','neighbourhood','business','food','culture','general']);
const formats = new Set(['discussion','photo','video','caption','story','competition']);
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
  const ids = (data ?? []).map(item => item.id);
  const [{ data: rewards }, { data: winners }] = ids.length ? await Promise.all([
    supabaseAdmin.from('daily_challenge_rewards').select('id,challenge_id,reward_type,network,data_size_mb,value_kobo,winner_count,budget_kobo,status,terms').in('challenge_id',ids),
    supabaseAdmin.from('daily_challenge_winners').select('id,challenge_id,user_id,submission_post_id,selection_method,selected_at,delivery_status,delivery_reference,delivery_note,delivery_updated_by,delivery_updated_at,delivered_at').in('challenge_id',ids).order('selected_at',{ascending:false}),
  ]) : [{data:[]},{data:[]}];
  return NextResponse.json({ challenges: data ?? [], rewards: rewards ?? [], winners: winners ?? [] });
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
    if (reward) {
      const { error: lockError } = await supabaseAdmin.from('daily_challenge_rewards')
        .update({ status: 'locked' }).eq('id', reward.id).eq('status', 'approved');
      if (lockError) console.error('Challenge published; reward budget lock needs reconciliation', { challengeId: body.id, code: lockError.code });
    }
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


  if (body.action === 'resume') {
    const { data: challenge } = await supabaseAdmin.from('daily_challenges').select('id,status,starts_at,ends_at').eq('id',body.id).maybeSingle();
    if (!challenge || challenge.status !== 'paused' || Date.parse(challenge.ends_at) <= Date.now())
      return NextResponse.json({ error:'Only an unexpired paused challenge can be resumed' }, { status:409 });
    const nextStatus=Date.parse(challenge.starts_at)<=Date.now()?'active':'scheduled';
    const {data,error}=await supabaseAdmin.from('daily_challenges').update({status:nextStatus,updated_at:new Date().toISOString()})
      .eq('id',body.id).eq('status','paused').select('id,status').maybeSingle();
    if(error)return NextResponse.json({error:'Could not resume challenge'},{status:503});
    if(!data)return NextResponse.json({error:'Challenge changed concurrently'},{status:409});
    return NextResponse.json({challenge:data});
  }
  if (body.action === 'archive') {
    const {data,error}=await supabaseAdmin.from('daily_challenges').update({status:'archived',updated_at:new Date().toISOString()})
      .eq('id',body.id).eq('status','closed').select('id,status').maybeSingle();
    if(error)return NextResponse.json({error:'Could not archive challenge'},{status:503});
    if(!data)return NextResponse.json({error:'Only closed challenges can be archived'},{status:409});
    return NextResponse.json({challenge:data});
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

  if (body.action === 'draw_winners') {
    const { data: challenge } = await supabaseAdmin.from('daily_challenges').select('id,status,ends_at').eq('id',body.id).maybeSingle();
    if (!challenge || Date.parse(challenge.ends_at) > Date.now() || !['active','closed'].includes(challenge.status))
      return NextResponse.json({ error:'The challenge must have ended before selecting winners' }, { status:409 });
    if (challenge.status === 'active') {
      await supabaseAdmin.from('daily_challenges').update({status:'closed',updated_at:new Date().toISOString()}).eq('id',body.id).eq('status','active');
    }
    const { data: reward } = await supabaseAdmin.from('daily_challenge_rewards')
      .select('id,winner_count,budget_kobo,value_kobo,status').eq('challenge_id',body.id).maybeSingle();
    if (!reward || !['approved','locked'].includes(reward.status))
      return NextResponse.json({ error:'An approved YRDLY-funded reward is required' }, { status:409 });
    const { data: existing } = await supabaseAdmin.from('daily_challenge_winners').select('id').eq('challenge_id',body.id).limit(1);
    if (existing?.length) return NextResponse.json({ error:'Winners have already been selected for this challenge' }, { status:409 });
    const { data: entries, error: entriesError } = await supabaseAdmin.from('posts')
      .select('id,user_id').eq('daily_challenge_id',body.id).eq('moderation_status','approved').eq('visibility','public');
    if (entriesError) return NextResponse.json({ error:'Could not load eligible entries' }, { status:503 });
    const userIds = Array.from(new Set((entries ?? []).map(row=>row.user_id)));
    if (!userIds.length) return NextResponse.json({ error:'There are no eligible entries' }, { status:409 });
    const { data: verifiedUsers, error: usersError } = await supabaseAdmin.from('users')
      .select('id,phone_verified,is_suspended,is_banned,status').in('id',userIds);
    if (usersError) return NextResponse.json({ error:'Could not verify eligible accounts' }, { status:503 });
    const eligible = new Set((verifiedUsers ?? []).filter(user=>user.phone_verified === true && !user.is_suspended && !user.is_banned && !['suspended','banned'].includes(user.status)).map(user=>user.id));
    const eligibleEntries = (entries ?? []).filter(row=>eligible.has(row.user_id));
    if (!eligibleEntries.length) return NextResponse.json({ error:'No entries meet the verified-account eligibility requirement' }, { status:409 });
    for (let i=eligibleEntries.length-1;i>0;i--) {
      const j=randomInt(i+1);[eligibleEntries[i],eligibleEntries[j]]=[eligibleEntries[j],eligibleEntries[i]];
    }
    const chosen=eligibleEntries.slice(0,Math.min(reward.winner_count,eligibleEntries.length));
    const batch=randomUUID();
    const rows=chosen.map(row=>({challenge_id:body.id,reward_id:reward.id,user_id:row.user_id,submission_post_id:row.id,
      selection_method:'random_draw',selection_batch:batch,eligible_entry_count:eligibleEntries.length,selected_by:auth.user!.id}));
    const { data: saved, error: saveError } = await supabaseAdmin.from('daily_challenge_winners')
      .insert(rows).select('id,user_id,submission_post_id,delivery_status,selected_at');
    if (saveError) return NextResponse.json({ error:'Winner selection could not be committed. Check whether another admin already selected winners.' }, { status:409 });
    return NextResponse.json({ selection_batch:batch,eligible_entry_count:eligibleEntries.length,winners:saved });
  }
  if (body.action === 'update_delivery') {
    if (!UUID.test(body.winnerId ?? '') || !['verified','delivered','failed','cancelled'].includes(body.deliveryStatus) ||
        (body.deliveryStatus === 'delivered' && (typeof body.reference !== 'string' || !body.reference.trim() || body.reference.length > 120)) ||
        (['failed','cancelled'].includes(body.deliveryStatus) && (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 500)))
      return NextResponse.json({ error:'Invalid fulfilment update' }, { status:400 });
    const { data: current } = await supabaseAdmin.from('daily_challenge_winners')
      .select('id,challenge_id,delivery_status').eq('id',body.winnerId).maybeSingle();
    if (!current) return NextResponse.json({ error:'Winner record not found' }, { status:404 });
    if ((body.deliveryStatus==='verified' && current.delivery_status!=='pending') ||
        (body.deliveryStatus==='delivered' && current.delivery_status!=='verified') ||
        (['failed','cancelled'].includes(body.deliveryStatus) && !['pending','verified'].includes(current.delivery_status)))
      return NextResponse.json({ error:'Invalid reward fulfilment transition' }, { status:409 });
    const { data: winner, error } = await supabaseAdmin.from('daily_challenge_winners').update({
      delivery_status:body.deliveryStatus,
      delivery_reference:body.deliveryStatus==='delivered'?body.reference.trim():null,
      delivery_note:['failed','cancelled'].includes(body.deliveryStatus)?body.reason.trim():null,
      delivery_updated_by:auth.user.id,delivery_updated_at:new Date().toISOString(),
      delivered_at:body.deliveryStatus==='delivered'?new Date().toISOString():null,
    }).eq('id',body.winnerId).eq('delivery_status',current.delivery_status)
      .select('id,challenge_id,delivery_status,delivery_reference,delivery_note,delivered_at').maybeSingle();
    if (error) return NextResponse.json({ error:'Could not update fulfilment status' }, { status:503 });
    if (!winner) return NextResponse.json({ error:'Reward fulfilment changed concurrently; refresh and retry' }, { status:409 });
    const { data: pending } = await supabaseAdmin.from('daily_challenge_winners').select('id')
      .eq('challenge_id',winner.challenge_id).neq('delivery_status','delivered').limit(1);
    if (!pending?.length) await supabaseAdmin.from('daily_challenge_rewards').update({status:'fulfilled'}).eq('challenge_id',winner.challenge_id);
    return NextResponse.json({ winner });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
