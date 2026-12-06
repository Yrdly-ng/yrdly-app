import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { decryptPayoutPayload, fingerprintPhone } from '@/lib/daily-challenges/payout-encryption';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const categories = new Set(['football','relationships','memes','campus','photography','neighbourhood','business','food','culture','general']);
const formats = new Set(['discussion','photo','video','caption','story','competition']);
const scopes = new Set(['national','state','lga','ward']);
const challengeIdActions = new Set(['publish','pause','close','reward','resume','archive','approve_reward','draw_winners']);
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
    supabaseAdmin.from('daily_challenge_rewards').select('id,challenge_id,reward_type,network,data_size_mb,value_kobo,winner_count,budget_kobo,budget_period,status,terms').in('challenge_id',ids),
    supabaseAdmin.from('daily_challenge_winners').select('id,challenge_id,reward_id,user_id,submission_post_id,selection_method,selected_at,approval_status,approved_by,approved_at,rejected_by,rejected_at,rejection_reason,delivery_status,delivery_reference,delivery_note,delivery_updated_by,delivery_updated_at,delivery_channel,delivery_amount_kobo,cash_transfer_confirmed_by,cash_transfer_confirmed_at,cash_recipient_details_confirmed_at,cash_recipient_details_confirmed_by,delivered_at,recipient_confirmed_received_at').in('challenge_id',ids).order('selected_at',{ascending:false}),
  ]) : [{data:[]},{data:[]}];
  const { data: monthlyBudgets, error: budgetError } = await supabaseAdmin.rpc('get_daily_challenge_monthly_reward_budgets');
  if (budgetError) return NextResponse.json({ error:'Could not load monthly reward budget commitments' }, { status:503 });
  const winnerIds = [...new Set((winners ?? []).map(w => w.id))];
  const { data: payoutClaims } = winnerIds.length
    ? await supabaseAdmin.from('daily_challenge_reward_claims').select('winner_id,reward_type,network,account_last4,claimed_at,bank_payload_erased_at').in('winner_id',winnerIds)
    : { data: [] };
  const payoutClaimsByWinner = new Map((payoutClaims ?? []).map(claim => [claim.winner_id, claim]));
  const winnerPostIds = [...new Set((winners ?? []).map(w => w.submission_post_id).filter(Boolean))];
  const { data: winnerPosts } = winnerPostIds.length
    ? await supabaseAdmin.from('posts').select('id,author_name,author_image').in('id', winnerPostIds)
    : { data: [] };
  const winnerPostsById = new Map((winnerPosts ?? []).map(post => [post.id, post]));
  const enrichedWinners = (winners ?? []).map(winner => ({
    ...winner,
    entry_author_name: winnerPostsById.get(winner.submission_post_id)?.author_name ?? 'YRDLY Member',
    entry_author_image: winnerPostsById.get(winner.submission_post_id)?.author_image ?? null,
    payout_claim: payoutClaimsByWinner.get(winner.id) ? {
      reward_type: payoutClaimsByWinner.get(winner.id)!.reward_type,
      network: payoutClaimsByWinner.get(winner.id)!.network,
      account_last4: payoutClaimsByWinner.get(winner.id)!.account_last4,
      claimed_at: payoutClaimsByWinner.get(winner.id)!.claimed_at,
      details_erased: !!payoutClaimsByWinner.get(winner.id)!.bank_payload_erased_at,
    } : null,
  }));
  return NextResponse.json({ challenges: data ?? [], rewards: rewards ?? [], winners: enrichedWinners, monthlyBudgets });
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

  if (body.action === 'set_monthly_budget') {
    if (typeof body.periodStart !== 'string' || !/^\d{4}-\d{2}-01$/.test(body.periodStart) ||
        !Number.isInteger(body.budgetKobo) || body.budgetKobo < 10000)
      return NextResponse.json({ error:'Choose a valid month and a budget of at least ₦100' }, { status:400 });
    const { data, error } = await supabaseAdmin.rpc('set_daily_challenge_monthly_budget', {
      p_period_start:body.periodStart,p_budget_kobo:body.budgetKobo,p_admin_id:auth.user.id,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '23514' ? 409 : 503;
      return NextResponse.json({ error:status===503?'Could not save monthly reward budget':error.message }, { status });
    }
    const budget = Array.isArray(data) ? data[0] : data;
    return NextResponse.json({ monthlyBudget:budget });
  }

  if (challengeIdActions.has(body.action) && !UUID.test(body.id ?? ''))
    return NextResponse.json({ error: 'Invalid challenge' }, { status: 400 });
  if (body.action === 'publish') {
    const { data, error } = await supabaseAdmin.rpc('publish_daily_challenge', {
      p_challenge_id: body.id,
      p_admin_id: auth.user.id,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '23514' ? 409 : 503;
      return NextResponse.json({ error: status === 503 ? 'Could not publish challenge' : error.message }, { status });
    }
    const published = Array.isArray(data) ? data[0] : data;
    if (!published) return NextResponse.json({ error: 'Challenge could not be published' }, { status: 503 });
    return NextResponse.json({ challenge: { id: published.challenge_id, status: published.status }, reward_status: published.reward_status });
  }
  if (body.action === 'pause' || body.action === 'close') {
    const status = body.action === 'pause' ? 'paused' : 'closed';
    const allowedFrom = body.action === 'pause' ? ['active','scheduled'] : ['active','scheduled','paused'];
    const { data, error } = await supabaseAdmin.from('daily_challenges').update({ status, updated_at: new Date().toISOString() })
      .eq('id', body.id).in('status',allowedFrom).select('id,status').maybeSingle();
    if (error) return NextResponse.json({ error: 'Could not update challenge' }, { status: 503 });
    if (!data) return NextResponse.json({ error: 'Challenge cannot be changed from its current state' }, { status: 409 });
    return NextResponse.json({ challenge: data });
  }
  if (body.action === 'reward') {
    const isCash = body.rewardType === 'cash';
    if (!['airtime','data','cash'].includes(body.rewardType) || (!isCash && !['MTN','Airtel','Glo','9mobile','any'].includes(body.network)) || (isCash && body.network != null) ||
        !Number.isInteger(body.winnerCount) || body.winnerCount < 1 || body.winnerCount > 100 ||
        !Number.isInteger(body.valueKobo) || body.valueKobo < 10000 ||
        !Number.isInteger(body.budgetKobo) || body.budgetKobo < 10000 ||
        typeof body.terms !== 'string' || body.terms.trim().length < 20 ||
        (body.rewardType === 'airtime' && (!Number.isInteger(body.valueKobo) || body.valueKobo < 10000)) ||
        (body.rewardType === 'data' && (!Number.isInteger(body.dataSizeMb) || body.dataSizeMb < 50)) ||
        (isCash && (!Number.isInteger(body.valueKobo) || body.valueKobo < 10000))) {
      return NextResponse.json({ error: 'Invalid YRDLY-funded reward details' }, { status: 400 });
    }
    const { data: challenge } = await supabaseAdmin.from('daily_challenges').select('id,status,ends_at').eq('id', body.id).maybeSingle();
    if (!challenge || !['draft','scheduled'].includes(challenge.status) || Date.parse(challenge.ends_at) <= Date.now())
      return NextResponse.json({ error: 'Rewards can only be configured before publication' }, { status: 409 });
    const { data: existingReward, error: existingRewardError } = await supabaseAdmin.from('daily_challenge_rewards')
      .select('status').eq('challenge_id',body.id).maybeSingle();
    if (existingRewardError) return NextResponse.json({ error:'Could not verify existing reward configuration' }, { status:503 });
    if (existingReward && existingReward.status !== 'draft')
      return NextResponse.json({ error:'An approved or committed reward cannot be edited. Create a new challenge for a revised giveaway.' }, { status:409 });
    const unitCost = body.valueKobo;
    if (unitCost * body.winnerCount > body.budgetKobo)
      return NextResponse.json({ error: 'Reward total exceeds the approved budget' }, { status: 400 });
    const { data, error } = await supabaseAdmin.from('daily_challenge_rewards').upsert({
      challenge_id: body.id, funding_source: 'yrdly', reward_type: body.rewardType, network: isCash ? null : body.network,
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
    const { data, error } = await supabaseAdmin.rpc('approve_daily_challenge_reward', {
      p_challenge_id:body.id,p_admin_id:auth.user.id,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '23514' ? 409 : 503;
      return NextResponse.json({ error:status===503?'Could not approve reward':error.message }, { status });
    }
    const reward = Array.isArray(data) ? data[0] : data;
    if (!reward) return NextResponse.json({ error:'No draft reward found' }, { status:404 });
    return NextResponse.json({ reward });
  }

  if (body.action === 'draw_winners') {
    const { data, error } = await supabaseAdmin.rpc('draw_daily_challenge_winners', {
      p_challenge_id: body.id,
      p_admin_id: auth.user.id,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '23514' ? 409 : 503;
      return NextResponse.json({ error: status === 503 ? 'Winner selection could not be completed' : error.message }, { status });
    }
    if (!data) return NextResponse.json({ error: 'Winner selection returned no result' }, { status: 503 });
    return NextResponse.json(data);
  }
  if (body.action === 'approve_winner' || body.action === 'reject_winner') {
    if (!UUID.test(body.winnerId ?? '')) return NextResponse.json({ error:'Invalid winner' }, { status:400 });
    const { data: current, error: currentError } = await supabaseAdmin.from('daily_challenge_winners')
      .select('id,challenge_id,approval_status,delivery_status').eq('id',body.winnerId).maybeSingle();
    if (currentError) return NextResponse.json({ error:'Could not load winner approval' }, { status:503 });
    if (!current) return NextResponse.json({ error:'Winner record not found' }, { status:404 });
    if (current.approval_status !== 'pending' || current.delivery_status !== 'pending')
      return NextResponse.json({ error:'This winner already has an approval or fulfilment decision' }, { status:409 });
    const now = new Date().toISOString();
    const approved = body.action === 'approve_winner';
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!approved && (!reason || reason.length > 500))
      return NextResponse.json({ error:'A rejection reason is required (maximum 500 characters)' }, { status:400 });
    const update = approved
      ? { approval_status:'approved',approved_by:auth.user.id,approved_at:now }
      : { approval_status:'rejected',rejected_by:auth.user.id,rejected_at:now,rejection_reason:reason };
    const { data, error } = await supabaseAdmin.from('daily_challenge_winners').update(update)
      .eq('id',body.winnerId).eq('approval_status','pending').select('id,challenge_id,approval_status,approved_by,approved_at,rejected_by,rejected_at,rejection_reason').maybeSingle();
    if (error) return NextResponse.json({ error:'Could not save winner decision' }, { status:503 });
    if (!data) return NextResponse.json({ error:'Winner decision changed concurrently; refresh and retry' }, { status:409 });
    return NextResponse.json({ winner:data });
  }

  if (body.action === 'get_recipient_contact') {
    if (!UUID.test(body.winnerId ?? '')) return NextResponse.json({ error:'Invalid winner' }, { status:400 });
    const { data: winner, error: winnerError } = await supabaseAdmin.from('daily_challenge_winners')
      .select('id,user_id,reward_id,delivery_status,approval_status').eq('id',body.winnerId).maybeSingle();
    if (winnerError) return NextResponse.json({ error:'Could not verify winner' }, { status:503 });
    if (!winner) return NextResponse.json({ error:'Winner record not found' }, { status:404 });
    if (winner.approval_status !== 'approved' || !['pending','verified'].includes(winner.delivery_status))
      return NextResponse.json({ error:'Approve the winner before accessing recipient details' }, { status:409 });
    const { data: reward } = await supabaseAdmin.from('daily_challenge_rewards')
      .select('reward_type').eq('id',winner.reward_id).maybeSingle();
    const { data: claim, error: claimError } = await supabaseAdmin.from('daily_challenge_reward_claims')
      .select('reward_type,network,phone_confirmed_at,phone_fingerprint,bank_payload_ciphertext').eq('winner_id',winner.id).maybeSingle();
    if (claimError) return NextResponse.json({ error:'Could not verify winner claim' }, { status:503 });
    if (!claim || !reward || claim.reward_type !== reward.reward_type ||
        (reward.reward_type !== 'cash' && (!claim.network || !claim.phone_confirmed_at)) ||
        (reward.reward_type === 'cash' && !claim.bank_payload_ciphertext))
      return NextResponse.json({ error:'The winner has not submitted the required reward details yet' }, { status:409 });
    const { data: recipient, error: recipientError } = await supabaseAdmin.from('users')
      .select('id,name,phone,phone_verified,status,is_suspended,is_banned').eq('id',winner.user_id).maybeSingle();
    if (recipientError) return NextResponse.json({ error:'Could not verify recipient account' }, { status:503 });
    if (!recipient || recipient.phone_verified !== true || !recipient.phone ||
        recipient.status !== 'active' || recipient.is_suspended === true || recipient.is_banned === true)
      return NextResponse.json({ error:'Recipient no longer meets verified-account requirements' }, { status:409 });
    if (reward.reward_type !== 'cash' && claim.phone_fingerprint !== fingerprintPhone(recipient.phone))
      return NextResponse.json({ error:'The winner changed their verified phone number after submitting this claim. Ask them to reconfirm their number on the claim page.' }, { status:409 });
    const { error: auditError } = await supabaseAdmin.from('daily_challenge_reward_contact_access_logs').insert({
      winner_id:winner.id,admin_id:auth.user.id,purpose:'reward_fulfilment',
    });
    if (auditError) return NextResponse.json({ error:'Recipient access could not be audited; details were not revealed' }, { status:503 });
    return NextResponse.json({ recipient:{name:recipient.name,phone:recipient.phone,phone_verified:true,network:claim.network,details_submitted:true} });
  }
  if (body.action === 'get_payout_details') {
    if (!UUID.test(body.winnerId ?? '')) return NextResponse.json({ error:'Invalid winner' }, { status:400 });
    const { data: winner, error: winnerError } = await supabaseAdmin.from('daily_challenge_winners')
      .select('id,user_id,challenge_id,reward_id,approval_status,delivery_status')
      .eq('id',body.winnerId).maybeSingle();
    if (winnerError) return NextResponse.json({ error:'Could not verify winner' }, { status:503 });
    if (!winner) return NextResponse.json({ error:'Winner record not found' }, { status:404 });
    if (winner.approval_status !== 'approved' || !['pending','verified'].includes(winner.delivery_status))
      return NextResponse.json({ error:'Only an approved, unpaid winner can have payout details accessed' }, { status:409 });
    const { data: reward } = await supabaseAdmin.from('daily_challenge_rewards')
      .select('reward_type').eq('id',winner.reward_id).maybeSingle();
    if (reward?.reward_type !== 'cash') return NextResponse.json({ error:'Bank details are only available for cash rewards' }, { status:409 });
    const { data: claim, error: claimError } = await supabaseAdmin.from('daily_challenge_reward_claims')
      .select('bank_payload_ciphertext,account_last4,bank_payload_erased_at')
      .eq('winner_id',winner.id).maybeSingle();
    if (claimError) return NextResponse.json({ error:'Could not load secure payout claim' }, { status:503 });
    if (!claim?.bank_payload_ciphertext || claim.bank_payload_erased_at)
      return NextResponse.json({ error:'The winner has not submitted bank details or the details have already been erased after payout' }, { status:409 });
    const { error: accessError } = await supabaseAdmin.from('daily_challenge_reward_claim_access_logs').insert({
      winner_id:winner.id,admin_id:auth.user.id,purpose:'cash_payout_review',
    });
    if (accessError) return NextResponse.json({ error:'Payout-detail access could not be audited; details were not revealed' }, { status:503 });
    const { error: auditError } = await supabaseAdmin.from('daily_challenge_reward_audit').insert({
      challenge_id:winner.challenge_id,winner_id:winner.id,actor_id:auth.user.id,
      action:'payout_details_accessed',reason:null,metadata:{purpose:'cash_payout_review'},
    });
    if (auditError) return NextResponse.json({ error:'Payout-detail access could not be audited; details were not revealed' }, { status:503 });
    try {
      const details = decryptPayoutPayload(claim.bank_payload_ciphertext);
      return NextResponse.json({ payout:{bankName:details.bankName,accountName:details.accountName,accountNumber:details.accountNumber,accountLast4:claim.account_last4} }, { headers:{'Cache-Control':'no-store, private'} });
    } catch {
      return NextResponse.json({ error:'Could not decrypt payout details. Contact the system administrator; do not ask the winner to resubmit yet.' }, { status:503 });
    }
  }

  if (body.action === 'reconcile_reward') {
    if (!UUID.test(body.id ?? '')) return NextResponse.json({ error:'Invalid challenge' }, { status:400 });
    const { data, error } = await supabaseAdmin.rpc('reconcile_daily_challenge_reward_fulfilment', {
      p_challenge_id: body.id,
    });
    if (error) return NextResponse.json({ error:'Could not reconcile reward status' }, { status:503 });
    return NextResponse.json({ reward_status: data });
  }
  if (body.action === 'update_delivery') {
    if (!UUID.test(body.winnerId ?? '') || !['verified','delivered','failed','cancelled'].includes(body.deliveryStatus) ||
        (body.deliveryStatus === 'delivered' && (typeof body.reference !== 'string' || !body.reference.trim() || body.reference.length > 120)) ||
        (['failed','cancelled'].includes(body.deliveryStatus) && (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 500)))
      return NextResponse.json({ error:'Invalid fulfilment update' }, { status:400 });
    const { data: current, error: currentError } = await supabaseAdmin.from('daily_challenge_winners')
      .select('id,challenge_id,reward_id,user_id,approval_status,delivery_status,delivery_reference').eq('id',body.winnerId).maybeSingle();
    if (currentError) return NextResponse.json({ error:'Could not load winner' }, { status:503 });
    if (!current) return NextResponse.json({ error:'Winner record not found' }, { status:404 });
    if (current.approval_status !== 'approved')
      return NextResponse.json({ error:'An administrator must approve this winner before fulfilment' }, { status:409 });
    const { data: reward, error: rewardError } = await supabaseAdmin.from('daily_challenge_rewards')
      .select('reward_type,value_kobo').eq('id',current.reward_id).maybeSingle();
    if (rewardError || !reward) return NextResponse.json({ error:'Could not verify reward details' }, { status:503 });
    if (['verified','delivered'].includes(body.deliveryStatus) && ['airtime','data'].includes(reward.reward_type)) {
      const { data: claim, error: claimError } = await supabaseAdmin.from('daily_challenge_reward_claims')
        .select('network,phone_confirmed_at,phone_fingerprint,reward_type').eq('winner_id',current.id).maybeSingle();
      const { data: recipient, error: recipientError } = await supabaseAdmin.from('users')
        .select('phone,phone_verified,status,is_suspended,is_banned').eq('id',current.user_id).maybeSingle();
      if (claimError || recipientError || !claim || claim.reward_type !== reward.reward_type || !claim.network || !claim.phone_confirmed_at ||
          !recipient || recipient.phone_verified !== true || !recipient.phone || recipient.status !== 'active' ||
          recipient.is_suspended === true || recipient.is_banned === true ||
          claim.phone_fingerprint !== fingerprintPhone(recipient.phone))
        return NextResponse.json({ error:'The winner must confirm their current verified phone number and network before fulfilment. Ask them to update the claim if their phone number changed.' }, { status:409 });
    }
    if (body.deliveryStatus === 'delivered' && reward.reward_type === 'cash')
      return NextResponse.json({ error:'Cash transfers must be submitted for independent confirmation' }, { status:409 });
    if ((body.deliveryStatus==='verified' && current.delivery_status!=='pending') ||
        (body.deliveryStatus==='delivered' && current.delivery_status!=='verified') ||
        (['failed','cancelled'].includes(body.deliveryStatus) && !['pending','verified','awaiting_confirmation'].includes(current.delivery_status)))
      return NextResponse.json({ error:'Invalid reward fulfilment transition' }, { status:409 });
    const now = new Date().toISOString();
    const channel = reward.reward_type === 'airtime' ? 'manual_airtime' : reward.reward_type === 'data' ? 'manual_data' : null;
    const update: Record<string,unknown> = {
      delivery_status:body.deliveryStatus,
      delivery_reference:body.deliveryStatus==='delivered'?body.reference.trim():(['failed','cancelled'].includes(body.deliveryStatus)&&current.delivery_status==='awaiting_confirmation'?current.delivery_reference:null),
      delivery_note:['failed','cancelled'].includes(body.deliveryStatus)?body.reason.trim():null,
      delivery_updated_by:auth.user.id,delivery_updated_at:now,
      delivered_at:body.deliveryStatus==='delivered'?now:null,
    };
    if (body.deliveryStatus === 'delivered') {
      update.delivery_channel = channel;
      update.delivery_amount_kobo = reward.value_kobo;
    }
    const { data: winner, error } = await supabaseAdmin.from('daily_challenge_winners').update(update)
      .eq('id',body.winnerId).eq('delivery_status',current.delivery_status).eq('approval_status','approved')
      .select('id,challenge_id,delivery_status,delivery_reference,delivery_note,delivery_channel,delivery_amount_kobo,delivered_at').maybeSingle();
    if (error) return error.code === '23505' ? NextResponse.json({ error:'This transaction reference has already been used' }, { status:409 }) : NextResponse.json({ error:'Could not update fulfilment status' }, { status:503 });
    if (!winner) return NextResponse.json({ error:'Reward fulfilment changed concurrently; refresh and retry' }, { status:409 });
    const { data: rewardStatus, error: reconcileError } = await supabaseAdmin.rpc('reconcile_daily_challenge_reward_fulfilment', {
      p_challenge_id: winner.challenge_id,
    });
    return NextResponse.json({ winner, reward_status: reconcileError ? 'reconciliation_required' : rewardStatus });
  }

  if (body.action === 'confirm_cash_recipient_details') {
    if (body.confirmed !== true) return NextResponse.json({ error:'Confirm that the beneficiary was independently verified in the corporate banking portal' }, { status:400 });
    if (!UUID.test(body.winnerId ?? '') || body.confirmed !== true)
      return NextResponse.json({ error:'Explicit beneficiary verification confirmation is required' }, { status:400 });
    const { data: current, error: currentError } = await supabaseAdmin.from('daily_challenge_winners')
      .select('id,reward_id,approval_status,delivery_status,cash_recipient_details_confirmed_at')
      .eq('id',body.winnerId).maybeSingle();
    if (currentError) return NextResponse.json({ error:'Could not load winner' }, { status:503 });
    if (!current || current.approval_status !== 'approved' || current.delivery_status !== 'pending' || current.cash_recipient_details_confirmed_at)
      return NextResponse.json({ error:'This winner is not ready for bank-detail verification' }, { status:409 });
    const { data: reward, error: rewardError } = await supabaseAdmin.from('daily_challenge_rewards')
      .select('reward_type').eq('id',current.reward_id).maybeSingle();
    if (rewardError || reward?.reward_type !== 'cash')
      return NextResponse.json({ error:'Bank-detail verification is only for cash rewards' }, { status:409 });
    const { data: payoutClaim, error: payoutClaimError } = await supabaseAdmin.from('daily_challenge_reward_claims')
      .select('bank_payload_ciphertext,bank_payload_erased_at').eq('winner_id',current.id).maybeSingle();
    if (payoutClaimError || !payoutClaim?.bank_payload_ciphertext || payoutClaim.bank_payload_erased_at)
      return NextResponse.json({ error:'The winner must submit valid bank details before beneficiary verification' }, { status:409 });
    const now = new Date().toISOString();
    const { data: winner, error } = await supabaseAdmin.from('daily_challenge_winners').update({
      cash_recipient_details_confirmed_at:now,
      cash_recipient_details_confirmed_by:auth.user.id,
      delivery_status:'verified',
      delivery_updated_by:auth.user.id,
      delivery_updated_at:now,
    }).eq('id',body.winnerId).eq('approval_status','approved').eq('delivery_status','pending')
      .is('cash_recipient_details_confirmed_at',null)
      .select('id,delivery_status,cash_recipient_details_confirmed_at,cash_recipient_details_confirmed_by').maybeSingle();
    if (error) return NextResponse.json({ error:'Could not confirm cash beneficiary verification' }, { status:503 });
    if (!winner) return NextResponse.json({ error:'Cash beneficiary verification changed concurrently; refresh the queue' }, { status:409 });
    return NextResponse.json({ winner });
  }

  if (body.action === 'submit_cash_transfer') {
    if (!UUID.test(body.winnerId ?? '') || typeof body.reference !== 'string' || !body.reference.trim() || body.reference.trim().length > 120)
      return NextResponse.json({ error:'A valid cash transfer reference is required' }, { status:400 });
    const { data: current, error: currentError } = await supabaseAdmin.from('daily_challenge_winners')
      .select('id,challenge_id,reward_id,approval_status,delivery_status,cash_recipient_details_confirmed_at').eq('id',body.winnerId).maybeSingle();
    if (currentError) return NextResponse.json({ error:'Could not load winner' }, { status:503 });
    if (!current) return NextResponse.json({ error:'Winner record not found' }, { status:404 });
    if (current.approval_status !== 'approved' || current.delivery_status !== 'verified' || !current.cash_recipient_details_confirmed_at)
      return NextResponse.json({ error:'Winner must be approved and bank details confirmed first' }, { status:409 });
    const { data: reward, error: rewardError } = await supabaseAdmin.from('daily_challenge_rewards')
      .select('reward_type,value_kobo').eq('id',current.reward_id).maybeSingle();
    if (rewardError || reward?.reward_type !== 'cash' || !reward.value_kobo)
      return NextResponse.json({ error:'This winner does not have a cash reward' }, { status:409 });
    const now = new Date().toISOString();
    const { data: winner, error } = await supabaseAdmin.from('daily_challenge_winners').update({
      delivery_status:'awaiting_confirmation',delivery_channel:'bank_transfer',
      delivery_amount_kobo:reward.value_kobo,delivery_reference:body.reference.trim(),
      delivery_updated_by:auth.user.id,delivery_updated_at:now,delivery_note:null,
    }).eq('id',body.winnerId).eq('delivery_status','verified').eq('approval_status','approved')
      .select('id,challenge_id,delivery_status,delivery_reference,delivery_amount_kobo,delivery_updated_by').maybeSingle();
    if (error) return error.code === '23505' ? NextResponse.json({ error:'This bank transfer reference has already been used' }, { status:409 }) : NextResponse.json({ error:'Could not record cash transfer' }, { status:503 });
    if (!winner) return NextResponse.json({ error:'Cash transfer was already updated; refresh the queue' }, { status:409 });
    return NextResponse.json({ winner });
  }

  if (body.action === 'confirm_cash_transfer') {
    if (!UUID.test(body.winnerId ?? '')) return NextResponse.json({ error:'Invalid winner' }, { status:400 });
    const { data: current, error: currentError } = await supabaseAdmin.from('daily_challenge_winners')
      .select('id,challenge_id,reward_id,approval_status,delivery_status,delivery_updated_by').eq('id',body.winnerId).maybeSingle();
    if (currentError) return NextResponse.json({ error:'Could not load cash transfer' }, { status:503 });
    if (!current || current.delivery_status !== 'awaiting_confirmation' || current.approval_status !== 'approved')
      return NextResponse.json({ error:'No cash transfer is awaiting confirmation' }, { status:409 });
    if (current.delivery_updated_by === auth.user.id)
      return NextResponse.json({ error:'A different administrator must confirm this transfer' }, { status:403 });
    const now = new Date().toISOString();
    const { data: winner, error } = await supabaseAdmin.from('daily_challenge_winners').update({
      delivery_status:'delivered',cash_transfer_confirmed_by:auth.user.id,
      cash_transfer_confirmed_at:now,delivered_at:now,
    }).eq('id',body.winnerId).eq('delivery_status','awaiting_confirmation')
      .neq('delivery_updated_by',auth.user.id).select('id,challenge_id,delivery_status,delivery_reference,cash_transfer_confirmed_by,cash_transfer_confirmed_at,delivered_at').maybeSingle();
    if (error) return NextResponse.json({ error:'Could not confirm cash transfer' }, { status:503 });
    if (!winner) return NextResponse.json({ error:'Transfer confirmation changed concurrently; refresh and retry' }, { status:409 });
    const { data: rewardStatus, error: reconcileError } = await supabaseAdmin.rpc('reconcile_daily_challenge_reward_fulfilment', {
      p_challenge_id:winner.challenge_id,
    });
    return NextResponse.json({ winner, reward_status:reconcileError?'reconciliation_required':rewardStatus });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
