"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { authenticatedFetch } from '@/lib/auth/authenticated-fetch';
import { ArrowLeft, ShieldCheck, Trophy } from 'lucide-react';

type ClaimData = {
  winner: { id: string; approval_status: string; delivery_status: string; delivered_at: string | null; recipient_confirmed_received_at: string | null };
  reward: { reward_type: 'airtime' | 'data' | 'cash'; network: string | null; data_size_mb: number | null; value_kobo: number; terms: string };
  recipient: { name: string; phone: string | null; phone_masked: string | null; phone_verified: boolean; account_active: boolean };
  claim: { submitted: boolean; reward_type?: string; network?: string | null; account_last4?: string | null; details_erased?: boolean };
};

const networks = ['MTN', 'Airtel', 'Glo', '9mobile'];

export default function DailyChallengeWinnerClaimPage() {
  const params = useParams<{ winnerId: string }>();
  const [data, setData] = useState<ClaimData | null>(null);
  const [network, setNetwork] = useState('MTN');
  const [confirmPhone, setConfirmPhone] = useState(false);
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [confirmAccuracy, setConfirmAccuracy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    const result = await authenticatedFetch<ClaimData>('/api/daily-challenges/winner-claim?winnerId=' + encodeURIComponent(params.winnerId), null, 'GET');
    setData(result);
    if (result.claim.network) setNetwork(result.claim.network);
    else if (result.reward.network && result.reward.network !== 'any') setNetwork(result.reward.network);
  }, [params.winnerId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void refresh().catch(e => { if (active) setError(e instanceof Error ? e.message : 'Could not load this winner claim'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  const submit = async () => {
    if (!data || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      if (data.reward.reward_type === 'cash') {
        await authenticatedFetch('/api/daily-challenges/winner-claim', {
          action: 'submit_claim', winnerId: data.winner.id, bankName, accountName, accountNumber, confirmAccuracy,
        });
        setEditing(false);
      setMessage('Your bank details have been submitted securely. YRDLY will verify the beneficiary before making the transfer.');
        setAccountNumber('');
      } else {
        await authenticatedFetch('/api/daily-challenges/winner-claim', {
          action: 'submit_claim', winnerId: data.winner.id, network, confirmPhone,
        });
        setEditing(false);
      setMessage('Your verified phone number and network have been confirmed. YRDLY can now prepare your reward.');
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not submit your reward details');
    } finally { setBusy(false); }
  };

  const confirmReceived = async () => {
    if (!data || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await authenticatedFetch('/api/daily-challenges/winner-claim', { action: 'confirm_received', winnerId: data.winner.id });
      await refresh();
      setMessage('Thank you. Your receipt confirmation has been recorded.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm receipt');
    } finally { setBusy(false); }
  };

  if (loading) return <main className="mx-auto max-w-xl p-5">Loading your reward claim…</main>;
  if (error && !data) return <main className="mx-auto max-w-xl p-5 space-y-4"><Link href="/challenges" className="inline-flex min-h-11 items-center gap-2 text-sm"><ArrowLeft className="h-4 w-4"/> Challenges</Link><p role="alert" className="text-sm text-red-500">{error}</p></main>;
  if (!data) return null;

  const isCash = data.reward.reward_type === 'cash';
  const needsClaim = !data.claim.submitted || editing;
  const canSubmit = ['pending', 'verified'].includes(data.winner.delivery_status);
  const delivered = data.winner.delivery_status === 'delivered';

  return <main className="mx-auto max-w-xl p-4 sm:p-7 pb-28 space-y-5">
    <Link href={'/challenges'} className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4"/> Daily Challenges</Link>
    <header className="rounded-3xl border bg-card p-5 space-y-3">
      <div className="flex items-center gap-2 text-primary"><Trophy className="h-5 w-5"/><span className="text-xs font-bold uppercase tracking-wide">YRDLY Giveaway Winner</span></div>
      <h1 className="text-2xl font-bold font-yrdly-display">Claim your reward</h1>
      <p className="text-sm text-muted-foreground">Congratulations, {data.recipient.name}. Your winner status has been approved. Confirm the details below so YRDLY can deliver your prize.</p>
      <div className="rounded-2xl bg-muted/40 p-3 space-y-1">
        <p className="text-sm font-semibold capitalize">{data.reward.reward_type === 'cash' ? 'Cash reward' : data.reward.reward_type === 'data' ? (data.reward.data_size_mb || 0) + ' MB data' : 'Airtime'} · {isCash ? '₦' + (data.reward.value_kobo / 100).toLocaleString('en-NG') : '₦' + (data.reward.value_kobo / 100).toLocaleString('en-NG') + ' value'}</p>
        {data.reward.network && data.reward.network !== 'any' && <p className="text-xs text-muted-foreground">Configured network: {data.reward.network}</p>}
        {data.reward.terms && <p className="text-xs text-muted-foreground">{data.reward.terms}</p>}
      </div>
    </header>

    {delivered && <section className="rounded-2xl border border-emerald-500/30 p-4 space-y-3">
      <div><h2 className="font-semibold">YRDLY has marked your reward as sent</h2><p className="mt-1 text-sm text-muted-foreground">Please check the phone number or bank account you confirmed with us.</p></div>
      {data.winner.recipient_confirmed_received_at
        ? <p className="text-sm font-semibold text-emerald-600">You confirmed receipt on {new Date(data.winner.recipient_confirmed_received_at).toLocaleString('en-NG')}</p>
        : <button disabled={busy} onClick={() => void confirmReceived()} className="min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground">{busy ? 'Saving…' : 'I have received my reward'}</button>}
    </section>}

    {needsClaim && canSubmit && <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-4">
      <div><h2 className="font-semibold">{isCash ? 'Bank account for payout' : 'Confirm your airtime/data details'}</h2><p className="mt-1 text-sm text-muted-foreground">{isCash ? 'Enter the account where YRDLY should send your cash prize. Your details are encrypted before being saved and only revealed to authorised administrators through an audited action.' : 'We use the phone number already verified on your YRDLY account. Confirm it and select the SIM network that receives the reward.'}</p></div>
      {!isCash ? <>
        <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Verified YRDLY phone number</p><p className="mt-1 font-mono font-semibold">{data.recipient.phone || 'No verified phone number'}</p></div>
        {!data.recipient.phone_verified && <p className="text-sm text-red-500">Verify a phone number in your YRDLY account before claiming this reward.</p>}
        <label className="block space-y-1 text-sm">Mobile network<select value={network} onChange={e => setNetwork(e.target.value)} disabled={!!data.reward.network && data.reward.network !== 'any'} className="w-full rounded-xl border bg-background p-3">{networks.map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmPhone} onChange={e => setConfirmPhone(e.target.checked)} className="mt-1"/>I confirm that the verified phone number shown above is the number I want YRDLY to credit.</label>
        <button disabled={busy || !data.recipient.phone_verified || !data.recipient.account_active || !confirmPhone || !networks.includes(network)} onClick={() => void submit()} className="min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-40">{busy ? 'Submitting…' : 'Confirm reward details'}</button>
      </> : <>
        <label className="block space-y-1 text-sm">Bank name<input value={bankName} onChange={e => setBankName(e.target.value)} maxLength={100} autoComplete="off" placeholder="e.g. Access Bank" className="w-full rounded-xl border bg-background p-3"/></label>
        <label className="block space-y-1 text-sm">Account name<input value={accountName} onChange={e => setAccountName(e.target.value)} maxLength={120} autoComplete="name" placeholder="Name registered with the bank" className="w-full rounded-xl border bg-background p-3"/></label>
        <label className="block space-y-1 text-sm">10-digit account number<input value={accountNumber} onChange={e => setAccountNumber(e.target.value.replace(/\D/g, '').slice(0,10))} inputMode="numeric" autoComplete="off" maxLength={10} placeholder="0123456789" className="w-full rounded-xl border bg-background p-3 font-mono"/></label>
        <p className="text-xs text-muted-foreground">YRDLY will verify the beneficiary name before sending the transfer. We will not ask for your PIN, password, OTP, card number or internet banking login.</p>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmAccuracy} onChange={e => setConfirmAccuracy(e.target.checked)} className="mt-1"/>I confirm these are my correct bank details and authorise YRDLY to use them only to pay this giveaway prize.</label>
        <button disabled={busy || !data.recipient.account_active || bankName.trim().length < 2 || accountName.trim().length < 2 || !/^\d{10}$/.test(accountNumber) || !confirmAccuracy} onClick={() => void submit()} className="min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-40">{busy ? 'Encrypting and submitting…' : 'Submit bank details securely'}</button>
      </>}
    </section>}

    {data.claim.submitted && <section className="rounded-2xl border bg-card p-4 space-y-2">
      <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-emerald-600"/><h2 className="font-semibold">Your details are submitted</h2></div>
      {data.claim.network && <p className="text-sm">Network: <strong>{data.claim.network}</strong></p>}
      {data.claim.account_last4 && <p className="text-sm">Bank account ending in <strong>{data.claim.account_last4}</strong></p>}
      {data.claim.details_erased && <p className="text-sm text-muted-foreground">Your full bank details were erased after YRDLY confirmed the transfer.</p>}
      <p className="text-sm text-muted-foreground">{delivered ? 'Your reward is marked as sent. Confirm receipt above.' : 'YRDLY will verify your details and process the reward. You will receive an in-app update when its status changes.'}</p>
      {canSubmit && !delivered && <button onClick={() => setEditing(true)} className="min-h-9 text-sm font-semibold text-primary">Update my details</button>}
    </section>}

    {!canSubmit && !delivered && <section className="rounded-2xl border p-4"><p className="font-semibold capitalize">Reward status: {data.winner.delivery_status.replaceAll('_',' ')}</p><p className="mt-1 text-sm text-muted-foreground">YRDLY is reviewing this reward. If you need help, contact support from the app.</p></section>}
    {error && <p role="alert" className="rounded-xl border border-red-500/30 p-3 text-sm text-red-500">{error}</p>}
    {message && <p role="status" className="rounded-xl border border-emerald-500/30 p-3 text-sm text-emerald-600">{message}</p>}
    <p className="text-xs text-muted-foreground">Keep your bank details private. YRDLY will never ask for your banking PIN, password or OTP. Your account details are used only to fulfil this reward.</p>
  </main>;
}
