"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { authenticatedFetch } from '@/lib/auth/authenticated-fetch';
import { ArrowLeft, Eye, EyeOff, ShieldCheck } from 'lucide-react';

type Reward = { id: string; challenge_id: string; reward_type: 'airtime' | 'data' | 'cash'; network: string | null; value_kobo: number; data_size_mb?: number; status: string };
type ClaimMeta = { reward_type: string; network: string | null; account_last4: string | null; claimed_at: string; details_erased: boolean };
type Winner = {
  id: string; challenge_id: string; reward_id: string; user_id: string; entry_author_name?: string;
  approval_status: string; delivery_status: string; delivery_reference?: string | null;
  recipient_confirmed_received_at?: string | null; payout_claim: ClaimMeta | null;
};
type Contact = { name: string; phone: string; phone_verified: boolean; network: string | null };
type Payout = { bankName: string; accountName: string; accountNumber: string; accountLast4: string };

export default function DailyChallengePayoutsPage() {
  const [winners, setWinners] = useState<Winner[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [contacts, setContacts] = useState<Record<string, Contact>>({});
  const [payouts, setPayouts] = useState<Record<string, Payout>>({});
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    const data = await authenticatedFetch<{ winners: Winner[]; rewards: Reward[] }>('/api/daily-challenges/admin', null, 'GET');
    setWinners(data.winners || []);
    setRewards(data.rewards || []);
  }, []);

  useEffect(() => { void refresh().catch(e => setError(e instanceof Error ? e.message : 'Could not load payout queue')); }, [refresh]);

  const revealContact = async (winnerId: string) => {
    setBusyId(winnerId); setError(''); setMessage('');
    try {
      const result = await authenticatedFetch<{ recipient: Contact }>('/api/daily-challenges/admin', { action: 'get_recipient_contact', winnerId });
      setContacts(prev => ({ ...prev, [winnerId]: result.recipient }));
      setMessage('Verified phone details revealed. Keep them private and use them only for this reward.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not reveal verified phone details'); }
    finally { setBusyId(''); }
  };

  const revealPayout = async (winnerId: string) => {
    setBusyId(winnerId); setError(''); setMessage('');
    try {
      const result = await authenticatedFetch<{ payout: Payout }>('/api/daily-challenges/admin', { action: 'get_payout_details', winnerId });
      setPayouts(prev => ({ ...prev, [winnerId]: result.payout }));
      setMessage('Bank details revealed and access recorded in the audit log.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not reveal bank details'); }
    finally { setBusyId(''); }
  };

  const hide = (winnerId: string) => {
    setContacts(prev => { const next = { ...prev }; delete next[winnerId]; return next; });
    setPayouts(prev => { const next = { ...prev }; delete next[winnerId]; return next; });
  };

  const rows = winners.filter(w => w.approval_status === 'approved');
  return <main className="mx-auto max-w-4xl p-4 sm:p-8 pb-28 space-y-5">
    <Link href="/admin/daily-challenges" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4"/> Daily Challenges admin</Link>
    <header className="space-y-2"><h1 className="text-2xl font-bold font-yrdly-display">Winner claims & payout details</h1><p className="text-sm text-muted-foreground">Private finance/admin workspace. Phone and bank details are only revealed after winner approval, and every reveal is audited. Never copy these details into notes, chat or spreadsheets.</p></header>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{[
      ['Approved winners', rows.length],
      ['Claims submitted', rows.filter(w => !!w.payout_claim).length],
      ['Awaiting delivery', rows.filter(w => ['pending','verified','awaiting_confirmation'].includes(w.delivery_status)).length],
      ['Receipt confirmed', rows.filter(w => !!w.recipient_confirmed_received_at).length],
    ].map(([label,value]) => <div key={label} className="rounded-2xl border bg-card p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold tabular-nums">{value}</p></div>)}</div>
    {error && <p role="alert" className="rounded-xl border border-red-500/30 p-3 text-sm text-red-500">{error}</p>}
    {message && <p role="status" className="rounded-xl border border-emerald-500/30 p-3 text-sm text-emerald-600">{message}</p>}
    {rows.length === 0 ? <div className="rounded-2xl border p-5 text-sm text-muted-foreground">There are no approved winners in the current challenge queue.</div> : rows.map(w => {
      const reward = rewards.find(r => r.id === w.reward_id);
      const cash = reward?.reward_type === 'cash';
      const contact = contacts[w.id];
      const payout = payouts[w.id];
      return <article key={w.id} className="rounded-2xl border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">{w.entry_author_name || 'YRDLY Member'}</h2><p className="text-xs text-muted-foreground">Winner ID {w.id.slice(0,8)}… · Challenge {w.challenge_id.slice(0,8)}…</p></div><span className="rounded-full border px-2 py-1 text-xs capitalize">{w.delivery_status.replaceAll('_',' ')}</span></div>
        <div className="grid grid-cols-2 gap-2 text-sm"><p>Prize: <strong className="capitalize">{reward?.reward_type || 'Unknown'}</strong></p><p>Value: <strong>₦{((reward?.value_kobo || 0)/100).toLocaleString('en-NG')}</strong></p></div>
        {!w.payout_claim ? <p className="rounded-xl bg-muted/40 p-3 text-sm text-muted-foreground">Waiting for the winner to submit their {cash ? 'bank account' : 'verified phone confirmation and network'}.</p> : <div className="rounded-xl bg-muted/40 p-3 space-y-1 text-sm">
          <div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-emerald-600"/><strong>Winner claim received</strong></div>
          {w.payout_claim.network && <p>Network: <strong>{w.payout_claim.network}</strong></p>}
          {w.payout_claim.account_last4 && <p>Bank account ending: <strong>{w.payout_claim.account_last4}</strong></p>}
          {w.payout_claim.details_erased && <p className="text-xs text-muted-foreground">Full bank details erased after transfer confirmation.</p>}
          <p className="text-xs text-muted-foreground">Submitted {new Date(w.payout_claim.claimed_at).toLocaleString('en-NG')}</p>
        </div>}
        {w.payout_claim && ['pending','verified'].includes(w.delivery_status) && <div className="flex flex-wrap gap-2">
          {!contact && <button disabled={busyId===w.id} onClick={() => void revealContact(w.id)} className="min-h-10 rounded-full border px-4 text-sm font-semibold">{busyId===w.id?'Loading…':'Reveal verified phone'}</button>}
          {cash && w.payout_claim.account_last4 && !w.payout_claim.details_erased && !payout && <button disabled={busyId===w.id} onClick={() => void revealPayout(w.id)} className="min-h-10 rounded-full border border-primary px-4 text-sm font-semibold">{busyId===w.id?'Loading…':'Reveal bank account'}</button>}
          {(contact || payout) && <button onClick={() => hide(w.id)} className="min-h-10 inline-flex items-center gap-2 rounded-full border px-4 text-sm"><EyeOff className="h-4 w-4"/>Hide details</button>}
        </div>}
        {contact && <div className="rounded-xl border p-3 text-sm space-y-1"><p className="font-semibold">{contact.name}</p><p className="font-mono">{contact.phone}</p>{contact.network && <p>Confirmed network: <strong>{contact.network}</strong></p>}<p className="text-xs text-muted-foreground">Verified YRDLY phone. Contact only for reward fulfilment.</p></div>}
        {payout && <div className="rounded-xl border border-primary/30 p-3 text-sm space-y-2"><div className="flex items-center gap-2"><Eye className="h-4 w-4"/><strong>Bank payout details</strong></div><p>Bank: <strong>{payout.bankName}</strong></p><p>Account name: <strong>{payout.accountName}</strong></p><p>Account number: <span className="font-mono font-bold">{payout.accountNumber}</span></p><p className="text-xs text-muted-foreground">Access was logged. Verify the beneficiary name in the corporate banking portal before sending. These details are automatically erased after the second administrator confirms the transfer.</p></div>}
        {w.recipient_confirmed_received_at && <p className="text-sm text-emerald-600">Winner confirmed receipt: {new Date(w.recipient_confirmed_received_at).toLocaleString('en-NG')}</p>}
        {w.delivery_reference && <p className="text-xs text-muted-foreground">Transaction reference: {w.delivery_reference}</p>}
        <Link href="/admin/daily-challenges" className="inline-flex min-h-9 items-center text-sm font-semibold text-primary">Open fulfilment controls →</Link>
      </article>;
    })}
  </main>;
}
