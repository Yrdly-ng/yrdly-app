"use client";

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { authenticatedFetch } from '@/lib/auth/authenticated-fetch';
import { formatKobo } from '@/lib/marketplace/delivery-total';

type Actions = { reason: string | null; attach: boolean; confirmNotBooked: boolean; rebook: boolean; clear: boolean };
type Delivery = {
  id: string; orderStatus: string; deliveryStatus: string | null; item: string; buyer: string; seller: string;
  courier: string | null; paidKobo: number | null; chargedKobo: number | null; shipmentId: string | null;
  note: string | null; updatedAt: string; actions: Actions;
};
type Option = { token: string; courierName: string; feeKobo: number; eta: string | null; cheapest: boolean; fastest: boolean; affordable: boolean };

const REASONS: Record<string, string> = {
  booking_uncertain: 'Booking outcome unknown: check Ship Bubble for a shipment first',
  booking_not_saved: 'Booked but not saved: attach the shipment id',
  booking_stalled: 'Booking stopped part-way: check Ship Bubble for a shipment first',
  booking_rejected: 'Ship Bubble refused the booking',
  confirmed_not_booked: 'No shipment exists: rebook a courier',
  quote_expired: 'Courier quote expired before pickup: rebook',
  quote_invalid: 'Stored quote did not match the order: check, then rebook',
  courier_cancelled: 'The courier cancelled: rebook',
  charged_more_than_quote: 'Wallet charged more than the buyer paid',
};

export default function AdminDeliveriesPage() {
  const [rows, setRows] = useState<Delivery[] | null>(null);
  const [walletKobo, setWalletKobo] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [options, setOptions] = useState<Record<string, Option[]>>({});
  const [shipmentIds, setShipmentIds] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setError('');
    try {
      const data = await authenticatedFetch<{ walletKobo: number | null; deliveries: Delivery[] }>('/api/admin/deliveries', null, 'GET');
      setRows(data.deliveries);
      setWalletKobo(data.walletKobo);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load deliveries.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(id: string, body: Record<string, string>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(id + body.action);
    setError('');
    try {
      const result = await authenticatedFetch<{ data?: { options?: Option[] } }>(`/api/admin/deliveries/${id}`, body);
      if (body.action === 'requote') setOptions(current => ({ ...current, [id]: result.data?.options ?? [] }));
      else await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The action failed.');
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto max-w-4xl space-y-4 p-4 pb-28 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Courier deliveries</h1>
          <p className="text-sm text-muted-foreground">
            Bookings held for a person, courier cancellations and fee flags. Shipping wallet:{' '}
            {walletKobo === null ? 'unavailable' : formatKobo(walletKobo)}
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-2 rounded-full border px-3 text-sm font-semibold">
          <RefreshCw className="h-4 w-4" aria-hidden /> Refresh
        </button>
      </header>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {rows === null && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {rows?.length === 0 && <p className="text-sm text-muted-foreground">Nothing needs a look.</p>}

      {rows?.map(row => (
        <section key={row.id} className="space-y-2 rounded-lg border p-4" aria-label={`Delivery for ${row.item}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Link href={`/transactions/${row.id}`} className="font-semibold underline-offset-2 hover:underline">{row.item}</Link>
            <span className="text-xs text-muted-foreground">Updated {new Date(row.updatedAt).toLocaleString()}</span>
          </div>
          <p className="text-sm font-medium">{REASONS[row.actions.reason ?? ''] ?? row.actions.reason}</p>
          <p className="text-xs text-muted-foreground">
            {row.buyer} bought from {row.seller} · order {row.orderStatus} · delivery {row.deliveryStatus}
            {row.courier && ` · ${row.courier}`}
            {row.paidKobo !== null && ` · buyer paid ${formatKobo(row.paidKobo)}`}
            {row.chargedKobo !== null && ` · wallet charged ${formatKobo(row.chargedKobo)}`}
            {row.shipmentId && ` · shipment ${row.shipmentId}`}
          </p>
          {row.note && <p className="text-xs text-muted-foreground">Ship Bubble said: {row.note}</p>}

          <div className="flex flex-wrap items-center gap-2">
            {row.actions.attach && (
              <form className="flex gap-2" onSubmit={event => { event.preventDefault(); void act(row.id, { action: 'attach', shipmentId: shipmentIds[row.id] ?? '' }); }}>
                <label className="sr-only" htmlFor={`ship-${row.id}`}>Ship Bubble order id</label>
                <input id={`ship-${row.id}`} placeholder="SB-…" value={shipmentIds[row.id] ?? row.shipmentId ?? ''}
                  onChange={event => setShipmentIds(current => ({ ...current, [row.id]: event.target.value }))}
                  className="h-8 w-40 rounded border bg-background px-2 text-sm" />
                <button type="submit" disabled={busy !== null} className="h-8 rounded border px-3 text-sm">Attach shipment</button>
              </form>
            )}
            {row.actions.confirmNotBooked && (
              <button type="button" disabled={busy !== null} className="h-8 rounded border px-3 text-sm"
                onClick={() => act(row.id, { action: 'confirm_not_booked' }, 'Confirm Ship Bubble has no shipment for this order? Booking another courier when one exists sends two couriers.')}>
                No shipment exists
              </button>
            )}
            {row.actions.rebook && (
              <button type="button" disabled={busy !== null} className="h-8 rounded border px-3 text-sm" onClick={() => act(row.id, { action: 'requote' })}>
                {busy === row.id + 'requote' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : 'Get courier options'}
              </button>
            )}
            {row.actions.clear && (
              <button type="button" disabled={busy !== null} className="h-8 rounded border px-3 text-sm" onClick={() => act(row.id, { action: 'clear' })}>
                Mark as checked
              </button>
            )}
          </div>

          {options[row.id] && (
            <ul className="space-y-1">
              {options[row.id].length === 0 && <li className="text-sm text-muted-foreground">No courier can collect this parcel now.</li>}
              {options[row.id].map(option => (
                <li key={option.token} className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-sm">
                  <span>
                    {option.courierName} · {formatKobo(option.feeKobo)}{option.eta && ` · ${option.eta}`}
                    {option.cheapest && ' · cheapest'}{option.fastest && ' · fastest'}
                    {!option.affordable && ' · wallet too low'}
                  </span>
                  <button type="button" disabled={busy !== null || !option.affordable} className="h-8 rounded bg-primary px-3 text-sm text-primary-foreground disabled:opacity-50"
                    onClick={() => act(row.id, { action: 'rebook', token: option.token },
                      `Book ${option.courierName} for ${formatKobo(option.feeKobo)} from the shipping wallet? The buyer is not charged again.`)}>
                    Book
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </main>
  );
}
