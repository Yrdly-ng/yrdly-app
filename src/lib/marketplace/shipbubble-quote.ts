import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { PACKAGE_SIZES, type PackageSize } from './package-sizes';

const SHIPPING_URL = 'https://api.shipbubble.com/v1/shipping/';
const SANDBOX_KEY_PREFIX = 'sb_sandbox_';

/** Quotes stay valid for the buyer's checkout window. */
export const DELIVERY_QUOTE_TTL_MS = 15 * 60_000;

/**
 * Delivery is off unless SHIPBUBBLE_DELIVERY_ENABLED=true. Production only accepts a
 * live key and every other environment only accepts a sandbox key, so a test key can
 * never quote real orders and a live key can never be used from a preview.
 */
export function shipbubbleQuoteConfig() {
  const key = process.env.SHIPBUBBLE_API_KEY;
  const categoryId = Number(process.env.SHIPBUBBLE_PACKAGE_CATEGORY_ID);
  if (process.env.SHIPBUBBLE_DELIVERY_ENABLED !== 'true' || !key ||
    !Number.isSafeInteger(categoryId) || categoryId <= 0) return null;
  const sandboxKey = key.startsWith(SANDBOX_KEY_PREFIX);
  if ((process.env.VERCEL_ENV === 'production') === sandboxKey) return null;
  return { key, categoryId };
}

export type QuoteConfig = NonNullable<ReturnType<typeof shipbubbleQuoteConfig>>;
export type Party = { name: string; email: string; phone: string; address: string };
type PackageItem = { name: string; price: number; size: PackageSize };

export type QuoteFailure = 'invalid_address' | 'seller_address' | 'unavailable';

export class ShipbubbleQuoteError extends Error {
  constructor(public readonly reason: QuoteFailure) {
    super(reason);
  }
}

async function post<T>(key: string, path: string, data: object, addressFailure?: QuoteFailure): Promise<T> {
  const response = await fetch(SHIPPING_URL + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (addressFailure && response.status === 422) throw new ShipbubbleQuoteError(addressFailure);
  if (!response.ok) throw new ShipbubbleQuoteError('unavailable');
  const envelope = await response.json();
  if (envelope.status !== 'success' || !envelope.data) throw new ShipbubbleQuoteError('unavailable');
  return envelope.data as T;
}

/** Returns Shipbubble's address code for a Lagos address, or throws `failure`. */
async function validateLagosAddress(config: QuoteConfig, party: Party, failure: QuoteFailure) {
  const verified = await post<{ address_code: number; country_code?: string; state?: string }>(
    config.key, 'address/validate', party, failure,
  );
  if (!Number.isSafeInteger(verified.address_code) || verified.address_code <= 0 ||
    verified.country_code !== 'NG' || verified.state?.toLowerCase() !== 'lagos') {
    throw new ShipbubbleQuoteError(failure);
  }
  return verified.address_code;
}

type PickupQuote = Record<string, unknown>;

export async function getShipbubblePickupQuote(config: QuoteConfig, sender: Party, recipient: Party, item: PackageItem) {
  const [senderAddressCode, receiverAddressCode] = await Promise.all([
    validateLagosAddress(config, sender, 'seller_address'),
    validateLagosAddress(config, recipient, 'invalid_address'),
  ]);

  const pickupDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format();
  const parcel = PACKAGE_SIZES[item.size];
  const rates = await post<{ couriers?: PickupQuote[]; request_token?: string }>(config.key, 'fetch_rates', {
    sender_address_code: senderAddressCode,
    reciever_address_code: receiverAddressCode,
    pickup_date: pickupDate,
    category_id: config.categoryId,
    service_type: 'pickup',
    package_items: [{ name: item.name, description: 'YRDLY parcel', unit_weight: String(parcel.weightKg), unit_amount: String(item.price), quantity: '1' }],
    package_dimension: parcel.dimension,
  });

  const quotes = (rates.couriers ?? []).flatMap(quote => {
    // Charge the higher of the rate card and the total, so the buyer never pays less than our wallet.
    const amounts = [quote.rate_card_amount, quote.total].flatMap(value =>
      (typeof value === 'number' || typeof value === 'string') && String(value).trim() !== '' &&
      Number.isFinite(Number(value)) ? [Number(value)] : []);
    const amount = amounts.length ? Math.max(...amounts) : NaN;
    if (quote.service_type !== 'pickup' || quote.currency !== 'NGN' ||
      !Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER / 100) return [];
    return [{
      feeKobo: Math.round(Number(amount) * 100),
      eta: typeof quote.delivery_eta === 'string' ? quote.delivery_eta.slice(0, 140) : null,
      kwik: quote.service_code === 'kwik',
      provider: typeof rates.request_token === 'string' && typeof quote.service_code === 'string' &&
        typeof quote.courier_id === 'string' && quote.courier_id ?
        { requestToken: rates.request_token, serviceCode: quote.service_code, courierId: quote.courier_id } : undefined,
    }];
  });
  return quotes.sort((a, b) => Number(b.kwik) - Number(a.kwik) || a.feeKobo - b.feeKobo)[0] ?? null;
}

export type DeliveryQuote = {
  buyerId: string;
  itemId: string;
  priceKobo: number;
  feeKobo: number;
  expiresAt: number;
  provider: { requestToken: string; serviceCode: string; courierId: string };
};

function tokenKey(key: string) {
  return createHash('sha256').update('yrdly-shipbubble-checkout:' + key).digest();
}

/** Seals a quote so checkout can trust its fee and courier without a database row. */
export function sealDeliveryQuote(config: QuoteConfig, quote: DeliveryQuote): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tokenKey(config.key), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(quote)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

/** Returns the quote for a token this server sealed, or null if it was altered. */
export function readDeliveryQuote(config: QuoteConfig, token: string): DeliveryQuote | null {
  if (!/^[A-Za-z0-9_-]{40,4000}$/.test(token)) return null;
  try {
    const raw = Buffer.from(token, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', tokenKey(config.key), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as DeliveryQuote;
  } catch {
    return null;
  }
}
