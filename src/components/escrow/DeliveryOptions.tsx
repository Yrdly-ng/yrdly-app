'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase/supabase';
import { formatKobo } from '@/lib/marketplace/delivery-total';

export type BuyerDeliveryQuote = {
  feeKobo: number;
  courierName: string;
  eta: string | null;
  pickupEta: string | null;
  cheapest: boolean;
  fastest: boolean;
  token: string;
  expiresAt: number;
};
type QuoteResponse = { expiresAt: number; options: Omit<BuyerDeliveryQuote, 'expiresAt'>[] };
export type Fulfilment = { method: 'meetup' | 'delivery'; quote: BuyerDeliveryQuote | null };

const PHONE = /^(?:\+234|0)[789][01]\d{8}$/;
const field = 'mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground';

/**
 * Lets the buyer choose meet-up or YRDLY delivery and, for delivery, get a live Lagos quote:
 * for one catalog item (itemId) or a whole business cart sent as one parcel (cartId).
 */
export function DeliveryOptions({ itemId, cartId, resetKey, disabled, onChange }: {
  itemId?: string;
  cartId?: string;
  /** Changes when the cart's contents change, so a quote for the old cart is dropped. */
  resetKey?: string;
  disabled?: boolean;
  onChange: (value: Fulfilment) => void;
}) {
  const target = itemId ?? cartId ?? '';
  const [method, setMethod] = useState<Fulfilment['method']>('meetup');
  const [couriers, setCouriers] = useState<BuyerDeliveryQuote[]>([]);
  const [quote, setQuote] = useState<BuyerDeliveryQuote | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', address: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => { onChange({ method, quote }); }, [method, quote, onChange]);

  // The cart changed: its old quote no longer matches what checkout will charge.
  const [quotedFor, setQuotedFor] = useState(resetKey);
  if (quotedFor !== resetKey) {
    setQuotedFor(resetKey);
    setQuote(null);
    setCouriers([]);
  }

  // A quote is only good for a few minutes, so never let an old one stay payable.
  useEffect(() => {
    if (!quote) return;
    const timer = setTimeout(() => {
      setQuote(null);
      setCouriers([]);
      setError('Your delivery quote expired. Get a new one.');
    }, Math.max(0, quote.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [quote]);

  const edit = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setForm(current => ({ ...current, [key]: event.target.value }));
    setQuote(null);
    setCouriers([]);
    setError('');
  };

  async function requestQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    if (!PHONE.test(form.phone.trim())) {
      setError('Enter a valid Nigerian mobile number.');
      return;
    }
    setQuote(null);
    setCouriers([]);
    setError('');
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Sign in to get a delivery quote.');
      const recipient = { name: form.name, phone: form.phone, address: form.address };
      const response = await fetch(cartId ? '/api/business-cart/delivery-quote' : '/api/marketplace/delivery-quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
        body: JSON.stringify(cartId ? { cartId, ...recipient } : { itemId, ...recipient }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Delivery quotes are temporarily unavailable.');
      const { expiresAt, options } = result as QuoteResponse;
      const list = (Array.isArray(options) ? options : []).map(option => ({ ...option, expiresAt }));
      if (!list.length) throw new Error('No courier can collect from this seller to your address.');
      setCouriers(list);
      setQuote(list[0]); // cheapest first
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Delivery quotes are temporarily unavailable.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="mb-2 text-sm font-semibold text-foreground">How will you receive {cartId ? 'your order' : 'the item'}?</legend>
      {([
        ['meetup', 'Meet in person', 'Agree a safe public meeting point with the seller.'],
        ['delivery', 'YRDLY delivery (Lagos)', 'A courier collects from the seller and brings it to you.'],
      ] as const).map(([value, title, hint]) => (
        <label key={value} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border px-3 py-2.5 text-sm">
          <input type="radio" name={`fulfilment-${target}`} className="mt-1" checked={method === value}
            onChange={() => { setMethod(value); setError(''); }} />
          <span>
            <span className="block font-medium text-foreground">{title}</span>
            <span className="block text-xs text-muted-foreground">{hint}</span>
          </span>
        </label>
      ))}

      {method === 'delivery' && (
        <form onSubmit={requestQuote} className="space-y-3 rounded-2xl border border-border/60 p-4">
          <p className="text-xs text-muted-foreground">
            We share these details with our delivery partner to get a quote and deliver your order.
          </p>
          <label className="block text-xs text-foreground">
            Recipient name
            <input value={form.name} onChange={edit('name')} required minLength={3} maxLength={100} autoComplete="name" className={field} />
          </label>
          <label className="block text-xs text-foreground">
            Recipient phone
            <input value={form.phone} onChange={edit('phone')} required type="tel" inputMode="tel" maxLength={14} autoComplete="tel" className={field} />
          </label>
          <label className="block text-xs text-foreground">
            Lagos delivery address
            <input value={form.address} onChange={edit('address')} required minLength={12} maxLength={300} autoComplete="street-address" className={field} />
          </label>
          <button type="submit" disabled={loading}
            className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground disabled:opacity-50">
            {loading ? 'Getting quotes…' : couriers.length ? 'Refresh quotes' : 'Get delivery quotes'}
          </button>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          {couriers.length > 0 && (
            <div role="radiogroup" aria-label="Choose a courier" className="space-y-2">
              {couriers.map(option => (
                <label key={option.token} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border px-3 py-2.5 text-sm">
                  <input type="radio" name={`courier-${target}`} className="mt-1" checked={quote?.token === option.token}
                    onChange={() => setQuote(option)} />
                  <span className="flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{option.courierName}</span>
                      <span className="font-semibold text-foreground">{formatKobo(option.feeKobo)}</span>
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {[option.eta && 'Delivery ' + option.eta.toLowerCase(), option.cheapest && 'Cheapest', option.fastest && 'Fastest']
                        .filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </form>
      )}
    </fieldset>
  );
}
