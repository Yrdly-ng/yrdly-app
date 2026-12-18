"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authenticatedFetch } from "@/lib/auth/authenticated-fetch";
import { Button } from "@/components/ui/button";

type Earnings = {
  enabled?: boolean;
  provider?: "payluk";
  withdrawalsEnabled?: boolean;
  disabledReason?: string | null;
  eligibleAt?: string | null;
  financialHold?: boolean;
  payoutAccount?: { accountName: string; bankName: string; lastFour: string } | null;
  domain: "test" | "live";
  totals: { grossKobo: number; commissionKobo: number; providerFeeKobo: number; heldKobo: number; availableKobo: number; withdrawnKobo: number };
  withdrawals: Array<{ id: string; reference?: string; status: string; amount_kobo?: number; requested_at?: string }>;
};

const MINIMUM_WITHDRAWAL_KOBO = 100000;
const money = (kobo: number) => `₦${(kobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusLabel: Record<string, string> = {
  reserved: "Queued",
  submitting: "Processing",
  pending: "Sent to bank",
  success: "Paid",
  review: "Under review by support",
};

/** Organiser ticket earnings. Withdrawals always need an explicit, exact confirmation. */
export function EventTicketEarnings({ eventId }: { eventId: string }) {
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const mounted = useRef(false);
  const loadSequence = useRef(0);
  const currentQuote = useRef<Earnings | null>(null);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    currentQuote.current = null;
    try {
      const data = await authenticatedFetch<Earnings>(`/api/events/${eventId}/earnings?refresh=true`, undefined, "GET");
      if (!mounted.current || sequence !== loadSequence.current) return;
      if (data.enabled !== false && data.provider !== "payluk") throw new Error("Unexpected ticket payment provider.");
      currentQuote.current = data;
      setEarnings(data);
      setError("");
    } catch {
      if (mounted.current && sequence === loadSequence.current) {
        setEarnings(null);
        setError("Ticket earnings could not be loaded. Refresh before withdrawing.");
      }
    }
  }, [eventId]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, [load]);

  const canWithdraw = !!earnings && !error && earnings.enabled !== false &&
    ["test", "live"].includes(earnings.domain) && earnings.withdrawalsEnabled === true && !!earnings.payoutAccount &&
    earnings.totals.availableKobo >= MINIMUM_WITHDRAWAL_KOBO;

  const withdraw = async () => {
    if (!mounted.current || !earnings || currentQuote.current !== earnings || !canWithdraw || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await authenticatedFetch(`/api/events/${eventId}/earnings/withdraw`, {
        provider: "payluk", expectedAmountKobo: earnings.totals.availableKobo, confirm: true,
      });
      setMessage(earnings.domain === "test"
        ? "Sandbox withdrawal requested. No real money is sent."
        : "Withdrawal requested. It is processed automatically; check its status below.");
      await load();
    } catch (failure) {
      await load();
      setError(failure instanceof Error ? failure.message : "The withdrawal outcome is not confirmed yet. Refresh before trying again.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  if (earnings?.enabled === false) return null;
  if (!earnings) {
    return error ? (
      <div className="rounded-3xl border border-border bg-card p-5 space-y-3">
        <p role="status" className="text-sm">{error}</p>
        <Button variant="outline" onClick={() => void load()}>Refresh earnings</Button>
      </div>
    ) : <p role="status" className="text-sm text-muted-foreground">Loading ticket earnings…</p>;
  }

  const { totals } = earnings;
  if (totals.grossKobo === 0 && earnings.withdrawals.length === 0) return null;
  const eligibleAt = earnings.eligibleAt ? new Date(earnings.eligibleAt) : null;
  const matured = !!eligibleAt && eligibleAt.getTime() <= Date.now();

  return (
    <section className="rounded-3xl border border-border bg-card p-5 sm:p-6 space-y-5" aria-label="Ticket earnings">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Ticket earnings</h2>
          <p className="text-sm text-muted-foreground">{earnings.domain === "test" ? "Sandbox · no real money" : "Paid ticket sales"}</p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void load()}>Refresh</Button>
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {([
          ["Available", totals.availableKobo],
          ["On hold", totals.heldKobo],
          ["Withdrawn", totals.withdrawnKobo],
          ["Ticket sales", totals.grossKobo],
          ["YRDLY commission", totals.commissionKobo],
          ["Payment fees", totals.providerFeeKobo],
        ] as const).map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-semibold mt-1">{money(Number(value))}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">
        Ticket money is held until 24 hours after your event ends, then refund and dispute checks run before it becomes available.
        {eligibleAt && !matured ? ` Available from ${eligibleAt.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })}.` : ""}
        {earnings.financialHold ? " A refund or dispute on this event is pausing withdrawals until it is resolved." : ""}
      </p>
      {!earnings.payoutAccount && (
        <p role="status" className="text-sm">
          Add a verified payout account to withdraw.{" "}
          <Link href="/settings/payout-settings" className="underline font-medium">Payout settings</Link>
        </p>
      )}
      {earnings.payoutAccount && earnings.disabledReason && <p role="status" className="text-sm text-muted-foreground">{earnings.disabledReason}</p>}
      {earnings.payoutAccount && matured && totals.availableKobo > 0 && totals.availableKobo < MINIMUM_WITHDRAWAL_KOBO && (
        <p role="status" className="text-sm text-muted-foreground">The minimum withdrawal is ₦1,000.</p>
      )}
      {canWithdraw && earnings.payoutAccount && (
        <div className="rounded-xl bg-muted p-4 space-y-3">
          <h3 className="font-semibold">Withdraw to your verified account</h3>
          <p>{earnings.payoutAccount.accountName}</p>
          <p className="text-sm">{earnings.payoutAccount.bankName} · ending {earnings.payoutAccount.lastFour}</p>
          <p>Amount: {money(totals.availableKobo)}</p>
          <p className="text-sm text-muted-foreground">{earnings.domain === "test" ? "No real money will be sent. " : ""}Bank transfer fees may reduce the amount credited.</p>
          <Button disabled={busy} onClick={() => void withdraw()}>
            {busy ? "Requesting…" : earnings.domain === "test" ? "Confirm sandbox withdrawal" : "Confirm withdrawal"}
          </Button>
        </div>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {earnings.withdrawals.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-semibold">Withdrawal history</h3>
          {earnings.withdrawals.map(item => (
            <div key={item.id} className="flex justify-between gap-3 border-t border-border py-3 text-sm">
              <span>{money(Number(item.amount_kobo ?? 0))}</span>
              <span>{statusLabel[item.status] || item.status.replace(/_/g, " ")}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
