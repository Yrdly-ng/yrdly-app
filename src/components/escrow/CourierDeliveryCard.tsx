'use client';

import { useState } from 'react';
import { ExternalLink, Loader2, RefreshCw, Truck } from 'lucide-react';
import { supabase } from '@/lib/supabase/supabase';
import { formatKobo } from '@/lib/marketplace/delivery-total';
import type { CourierDeliveryView } from '@/lib/marketplace/delivery-view';

const LABELS: Record<string, { buyer: string; seller: string }> = {
  awaiting_seller: { buyer: 'Waiting for the seller to request pickup', seller: 'Ready for pickup. Request the courier when the parcel is packed.' },
  booking: { buyer: 'Booking the courier…', seller: 'Booking the courier…' },
  pending: { buyer: 'Courier booked, awaiting pickup', seller: 'Courier booked. Keep the parcel ready for collection.' },
  confirmed: { buyer: 'Courier confirmed, awaiting pickup', seller: 'Courier confirmed. Keep the parcel ready for collection.' },
  picked_up: { buyer: 'Collected by the courier', seller: 'Collected by the courier' },
  in_transit: { buyer: 'On the way to you', seller: 'On the way to the buyer' },
  completed: { buyer: 'Delivered. Check the item, then confirm receipt.', seller: 'Delivered to the buyer' },
  cancelled: { buyer: 'The courier cancelled. YRDLY support will arrange delivery.', seller: 'The courier cancelled. YRDLY support will arrange pickup.' },
  needs_review: { buyer: 'YRDLY support is arranging this delivery.', seller: 'YRDLY support is arranging this pickup.' },
};

async function post(path: string) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Sign in again to continue.');
  const response = await fetch(path, { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Something went wrong. Try again shortly.');
  return result as { pin?: string | null };
}

/** Courier delivery status for a Ship Bubble order, with the seller's pickup request. */
export function CourierDeliveryCard({ transactionId, delivery, role, paid, onChanged }: {
  transactionId: string;
  delivery: CourierDeliveryView;
  role: 'buyer' | 'seller';
  paid: boolean;
  onChanged: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState<'pickup' | 'refresh' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const status = delivery.delivery_status;
  const label = LABELS[status]?.[role] ?? 'Delivery in progress';
  const canRequestPickup = role === 'seller' && paid && status === 'awaiting_seller';
  const canRefresh = delivery.booked && !['cancelled', 'needs_review'].includes(status);

  async function run(kind: 'pickup' | 'refresh') {
    setBusy(kind);
    setError('');
    setMessage('');
    try {
      if (kind === 'pickup') {
        await post(`/api/transactions/${transactionId}/delivery/pickup`);
        setMessage('Courier booked. Keep the parcel ready; pickups requested after 6 pm are collected the next day.');
      } else {
        const { pin } = await post(`/api/transactions/${transactionId}/delivery`);
        if (pin) {
          setMessage(role === 'buyer'
            ? `Your delivery PIN is ${pin}. Give it to the courier only once you have the parcel.`
            : `Your pickup PIN is ${pin}. Give it to the courier at collection.`);
        }
      }
      await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again shortly.');
      await onChanged();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="courier-delivery" className="space-y-3 rounded-2xl border border-border p-4">
      <div className="flex items-start gap-3">
        <Truck className="mt-0.5 h-5 w-5 text-primary" aria-hidden />
        <div className="flex-1 space-y-1">
          <h3 id="courier-delivery" className="text-sm font-bold text-foreground">
            Courier delivery{delivery.courier_name ? ` · ${delivery.courier_name}` : ''}
          </h3>
          <p role="status" className="text-sm text-foreground">{label}</p>
          {delivery.fee_kobo !== null && (
            <p className="text-xs text-muted-foreground">Delivery paid: {formatKobo(delivery.fee_kobo)}</p>
          )}
        </div>
      </div>

      {delivery.tracking_url && (
        <a href={delivery.tracking_url} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary underline-offset-2 hover:underline">
          Track with the courier <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      )}

      {canRequestPickup && (
        <button type="button" onClick={() => run('pickup')} disabled={busy !== null}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:opacity-60">
          {busy === 'pickup' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Truck className="h-4 w-4" aria-hidden />}
          Request courier pickup
        </button>
      )}
      {canRequestPickup && (
        <p className="text-xs text-muted-foreground">
          Pack the item first. Pickups requested after 6 pm are collected the next day.
        </p>
      )}

      {canRefresh && (
        <button type="button" onClick={() => run('refresh')} disabled={busy !== null}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground disabled:opacity-50">
          {busy === 'refresh' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden />}
          Refresh tracking and PIN
        </button>
      )}

      {message && <p role="status" className="text-xs text-foreground">{message}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
