import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { encryptPayoutPayload } from '@/lib/daily-challenges/payout-encryption';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NETWORKS = new Set(['MTN','Airtel','Glo','9mobile']);

async function getWinnerForUser(winnerId: string, userId: string) {
  const { data: winner, error } = await supabaseAdmin.from('daily_challenge_winners')
    .select('id,user_id,challenge_id,reward_id,approval_status,delivery_status,delivered_at,recipient_confirmed_received_at')
    .eq('id', winnerId).eq('user_id', userId).maybeSingle();
  if (error) throw new Error('Could not load your winner record');
  if (!winner) return null;
  const { data: reward, error: rewardError } = await supabaseAdmin.from('daily_challenge_rewards')
    .select('reward_type,network,data_size_mb,value_kobo,terms').eq('id', winner.reward_id).maybeSingle();
  if (rewardError || !reward) throw new Error('Could not load your reward details');
  const { data: profile, error: profileError } = await supabaseAdmin.from('users')
    .select('name,phone,phone_verified,status,is_suspended,is_banned').eq('id', userId).maybeSingle();
  if (profileError || !profile) throw new Error('Could not verify your YRDLY account');
  const { data: claim, error: claimError } = await supabaseAdmin.from('daily_challenge_reward_claims')
    .select('reward_type,network,phone_confirmed_at,account_last4,bank_payload_erased_at,claimed_at,updated_at')
    .eq('winner_id', winnerId).maybeSingle();
  if (claimError) throw new Error('Could not load your reward claim');
  return { winner, reward, profile, claim };
}

export async function GET(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Sign in to view this reward claim' }, { status: 401 });
  const winnerId = request.nextUrl.searchParams.get('winnerId') || '';
  if (!UUID.test(winnerId)) return NextResponse.json({ error: 'Invalid winner' }, { status: 400 });
  try {
    const record = await getWinnerForUser(winnerId, user.id);
    if (!record) return NextResponse.json({ error: 'Winner record not found' }, { status: 404 });
    if (record.winner.approval_status !== 'approved')
      return NextResponse.json({ error: 'This winner has not been approved yet' }, { status: 409 });
    return NextResponse.json({
      winner: {
        id: record.winner.id, approval_status: record.winner.approval_status,
        delivery_status: record.winner.delivery_status, delivered_at: record.winner.delivered_at,
        recipient_confirmed_received_at: record.winner.recipient_confirmed_received_at,
      },
      reward: record.reward,
      recipient: {
        name: record.profile.name,
        phone_masked: record.profile.phone_verified && record.profile.phone ? '••••••' + record.profile.phone.slice(-4) : null,
        phone_verified: record.profile.phone_verified === true,
        account_active: record.profile.status === 'active' && record.profile.is_suspended !== true && record.profile.is_banned !== true,
      },
      claim: record.claim ? {
        reward_type: record.claim.reward_type, network: record.claim.network,
        account_last4: record.claim.account_last4,
        details_erased: !!record.claim.bank_payload_erased_at,
        claimed_at: record.claim.claimed_at, updated_at: record.claim.updated_at,
        submitted: true,
      } : { submitted: false },
    }, { headers: { 'Cache-Control': 'no-store, private' } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not load your reward claim' }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Sign in to manage this reward claim' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== 'string' || !UUID.test(body.winnerId ?? ''))
    return NextResponse.json({ error: 'Invalid reward claim request' }, { status: 400 });

  let record;
  try {
    record = await getWinnerForUser(body.winnerId, user.id);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not load winner' }, { status: 503 });
  }
  if (!record) return NextResponse.json({ error: 'Winner record not found' }, { status: 404 });
  const { winner, reward, profile } = record;
  if (winner.approval_status !== 'approved')
    return NextResponse.json({ error: 'YRDLY must approve your winner status before you can claim this reward' }, { status: 409 });
  if (body.action === 'confirm_received') {
    if (winner.delivery_status !== 'delivered')
      return NextResponse.json({ error: 'YRDLY has not marked this reward as sent yet' }, { status: 409 });
    if (winner.recipient_confirmed_received_at)
      return NextResponse.json({ winner: { recipient_confirmed_received_at: winner.recipient_confirmed_received_at }, alreadyConfirmed: true });
    const now = new Date().toISOString();
    const { data, error: updateError } = await supabaseAdmin.from('daily_challenge_winners')
      .update({ recipient_confirmed_received_at: now })
      .eq('id', winner.id).eq('user_id', user.id).eq('delivery_status', 'delivered')
      .is('recipient_confirmed_received_at', null)
      .select('id,recipient_confirmed_received_at').maybeSingle();
    if (updateError) return NextResponse.json({ error: 'Could not record receipt confirmation' }, { status: 503 });
    if (!data) return NextResponse.json({ error: 'Receipt status changed. Refresh and try again.' }, { status: 409 });
    await supabaseAdmin.from('daily_challenge_reward_audit').insert({
      challenge_id: winner.challenge_id, winner_id: winner.id, actor_id: user.id,
      action: 'recipient_confirmed_received', reason: null, metadata: { source: 'winner_claim_page' },
    });
    return NextResponse.json({ winner: data });
  }

  if (body.action !== 'submit_claim')
    return NextResponse.json({ error: 'Unknown reward claim action' }, { status: 400 });
  if (!['pending','verified'].includes(winner.delivery_status))
    return NextResponse.json({ error: 'Reward details can only be submitted before fulfilment is completed' }, { status: 409 });
  if (profile.status !== 'active' || profile.is_suspended === true || profile.is_banned === true)
    return NextResponse.json({ error: 'Your account must be active and in good standing to claim a reward' }, { status: 409 });

  if (reward.reward_type === 'airtime' || reward.reward_type === 'data') {
    if (profile.phone_verified !== true || !profile.phone)
      return NextResponse.json({ error: 'You need a verified phone number on your YRDLY account before claiming this reward' }, { status: 409 });
    if (body.confirmPhone !== true || !NETWORKS.has(body.network))
      return NextResponse.json({ error: 'Confirm your verified phone number and choose your mobile network' }, { status: 400 });
    if (reward.network && reward.network !== 'any' && reward.network !== body.network)
      return NextResponse.json({ error: 'This giveaway is configured for ' + reward.network + '. Please choose that network.' }, { status: 400 });
    const now = new Date().toISOString();
    const { error: claimError } = await supabaseAdmin.from('daily_challenge_reward_claims').upsert({
      winner_id: winner.id, user_id: user.id, reward_type: reward.reward_type,
      network: body.network, phone_confirmed_at: now, bank_payload_ciphertext: null,
      account_last4: null, bank_payload_erased_at: null, updated_at: now,
    }, { onConflict: 'winner_id' });
    if (claimError) return NextResponse.json({ error: 'Could not save your reward details' }, { status: 503 });
    await supabaseAdmin.from('daily_challenge_reward_audit').insert({
      challenge_id: winner.challenge_id, winner_id: winner.id, actor_id: user.id,
      action: 'payout_claim_submitted', reason: null,
      metadata: { reward_type: reward.reward_type, network: body.network, phone_confirmed: true },
    });
    return NextResponse.json({ claim: { submitted: true, reward_type: reward.reward_type, network: body.network, phone_masked: '••••••' + profile.phone.slice(-4) } });
  }

  if (reward.reward_type === 'cash') {
    const bankName = typeof body.bankName === 'string' ? body.bankName.trim() : '';
    const accountName = typeof body.accountName === 'string' ? body.accountName.trim() : '';
    const accountNumber = typeof body.accountNumber === 'string' ? body.accountNumber.replace(/\s/g, '') : '';
    if (bankName.length < 2 || bankName.length > 100 || accountName.length < 2 || accountName.length > 120 || !/^\d{10}$/.test(accountNumber) || body.confirmAccuracy !== true)
      return NextResponse.json({ error: 'Enter your bank, account name and 10-digit account number, then confirm the details are correct' }, { status: 400 });
    let encrypted: string;
    try {
      encrypted = encryptPayoutPayload({ bankName, accountName, accountNumber });
    } catch {
      return NextResponse.json({ error: 'Secure payout collection is temporarily unavailable. Please contact YRDLY support.' }, { status: 503 });
    }
    const now = new Date().toISOString();
    const { error: claimError } = await supabaseAdmin.from('daily_challenge_reward_claims').upsert({
      winner_id: winner.id, user_id: user.id, reward_type: 'cash',
      network: null, phone_confirmed_at: null, bank_payload_ciphertext: encrypted,
      account_last4: accountNumber.slice(-4), bank_payload_erased_at: null, updated_at: now,
    }, { onConflict: 'winner_id' });
    if (claimError) return NextResponse.json({ error: 'Could not securely save your bank details' }, { status: 503 });
    await supabaseAdmin.from('daily_challenge_reward_audit').insert({
      challenge_id: winner.challenge_id, winner_id: winner.id, actor_id: user.id,
      action: 'payout_claim_submitted', reason: null,
      metadata: { reward_type: 'cash', account_last4: accountNumber.slice(-4) },
    });
    return NextResponse.json({ claim: { submitted: true, reward_type: 'cash', account_last4: accountNumber.slice(-4) } });
  }
  return NextResponse.json({ error: 'Unsupported reward type' }, { status: 409 });
}
