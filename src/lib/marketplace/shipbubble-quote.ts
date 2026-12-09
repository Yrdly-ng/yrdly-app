import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { combinedPackageSize, PACKAGE_SIZES, type PackageSize } from './package-sizes';
import { resolveCategoryId, type ShipbubbleCategory } from './shipbubble-categories';

const SHIPPING_URL = 'https://api.shipbubble.com/v1/shipping/';
const SANDBOX_KEY_PREFIX = 'sb_sandbox_';

/** Quotes stay valid for the buyer's checkout window. Ship Bubble's own token lasts 7 days. */
export const DELIVERY_QUOTE_TTL_MS = 15 * 60_000;
/** Couriers shown to the buyer: the cheapest few, always including Ship Bubble's fastest. */
export const MAX_COURIER_OPTIONS = 4;

/**
 * Delivery is off unless SHIPBUBBLE_DELIVERY_ENABLED=true. Production only accepts a
 * live key and every other environment only accepts a sandbox key, so a test key can
 * never quote real orders and a live key can never be used from a preview.
 */
export function shipbubbleQuoteConfig() {
  const key = process.env.SHIPBUBBLE_API_KEY;
  if (process.env.SHIPBUBBLE_DELIVERY_ENABLED !== 'true' || !key) return null;
  const sandboxKey = key.startsWith(SANDBOX_KEY_PREFIX);
  if ((process.env.VERCEL_ENV === 'production') === sandboxKey) return null;
  // Naira kept in the wallet beyond a quote, so bookings already promised can still be paid.
  const reserve = Number(process.env.SHIPBUBBLE_WALLET_RESERVE_NAIRA ?? 0);
  const walletReserveKobo = Number.isFinite(reserve) && reserve > 0 ? Math.round(reserve * 100) : 0;
  return { key, walletReserveKobo };
}

export type QuoteConfig = NonNullable<ReturnType<typeof shipbubbleQuoteConfig>>;

/**
 * Paying for delivery at checkout is a separate switch, off until Payluk confirms how the
 * buyer-paid delivery fee (an escrow additional fee) settles to YRDLY. Quotes can be shown
 * without it; with it off, a delivery quote is never charged.
 */
export function deliveryPaymentEnabled(config: QuoteConfig | null): config is QuoteConfig {
  return Boolean(config) && process.env.SHIPBUBBLE_DELIVERY_PAYMENT_ENABLED === 'true';
}

export type Party = { name: string; email: string; phone: string; address: string };
type PackageItem = { name: string; price: number; size: PackageSize; category?: string | null };
/** One line of a multi-item parcel, e.g. a business cart. */
export type ParcelLine = PackageItem & { quantity: number };
type Parcel = PackageItem | { lines: ParcelLine[] };

export type QuoteFailure = 'invalid_address' | 'seller_address' | 'too_heavy' | 'unavailable';

export class ShipbubbleQuoteError extends Error {
  constructor(public readonly reason: QuoteFailure) {
    super(reason);
  }
}

async function call<T>(key: string, path: string, data?: object, addressFailure?: QuoteFailure): Promise<T> {
  const response = await fetch(SHIPPING_URL + path, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + key, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (addressFailure && (response.status === 400 || response.status === 422)) throw new ShipbubbleQuoteError(addressFailure);
  if (!response.ok) throw new ShipbubbleQuoteError('unavailable');
  const envelope = await response.json();
  if (envelope.status !== 'success' || !envelope.data) throw new ShipbubbleQuoteError('unavailable');
  return envelope.data as T;
}

/** Returns Shipbubble's address code for a Lagos address, or throws `failure`. */
async function validateLagosAddress(config: QuoteConfig, party: Party, failure: QuoteFailure) {
  const verified = await call<{ address_code: number; country_code?: string; state?: string }>(
    config.key, 'address/validate', party, failure,
  );
  if (!Number.isSafeInteger(verified.address_code) || verified.address_code <= 0 ||
    verified.country_code !== 'NG' || verified.state?.toLowerCase() !== 'lagos') {
    throw new ShipbubbleQuoteError(failure);
  }
  return verified.address_code;
}

let categoryCache: { key: string; at: number; list: ShipbubbleCategory[] } | null = null;

/** The account's package categories, cached for an hour per key. */
export async function getShipbubbleCategories(config: QuoteConfig): Promise<ShipbubbleCategory[]> {
  if (categoryCache && categoryCache.key === config.key && Date.now() - categoryCache.at < 3_600_000) {
    return categoryCache.list;
  }
  const list = await call<ShipbubbleCategory[]>(config.key, 'labels/categories');
  if (!Array.isArray(list)) throw new ShipbubbleQuoteError('unavailable');
  categoryCache = { key: config.key, at: Date.now(), list };
  return list;
}

/** Shipping wallet balance in kobo. */
export async function getShipbubbleWalletKobo(config: QuoteConfig): Promise<number> {
  const wallet = await call<{ balance?: unknown; currency?: unknown }>(config.key, 'wallet/balance');
  const balance = Number(wallet.balance);
  if (wallet.currency !== 'NGN' || !Number.isFinite(balance)) throw new ShipbubbleQuoteError('unavailable');
  return Math.floor(balance * 100);
}

export type CourierOption = {
  feeKobo: number;
  courierName: string;
  eta: string | null;
  pickupEta: string | null;
  cheapest: boolean;
  fastest: boolean;
  provider: { requestToken: string; serviceCode: string; courierId: string };
};

type RawCourier = Record<string, unknown>;
const text = (value: unknown, max = 140) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
const sameCourier = (a: RawCourier | undefined, b: RawCourier) =>
  Boolean(a && a.courier_id === b.courier_id && a.service_code === b.service_code);

/** The wallet is debited `total`; the higher of it and the rate card is charged so the wallet is never short. */
function feeKobo(courier: RawCourier): number | null {
  const amounts = [courier.rate_card_amount, courier.total].flatMap(value =>
    (typeof value === 'number' || typeof value === 'string') && String(value).trim() !== '' &&
    Number.isFinite(Number(value)) ? [Number(value)] : []);
  if (!amounts.length) return null;
  // Payluk's additionalFee takes whole naira only, so round up; the buyer never pays less than the wallet is debited.
  const amount = Math.ceil(Math.round(Math.max(...amounts) * 100) / 100);
  return amount > 0 && amount <= Number.MAX_SAFE_INTEGER / 100 ? amount * 100 : null;
}

/** Bookable pickup couriers for the parcel, cheapest first, at most MAX_COURIER_OPTIONS. */
export async function getShipbubblePickupOptions(
  config: QuoteConfig, sender: Party, recipient: Party, item: Parcel,
): Promise<CourierOption[]> {
  const lines: ParcelLine[] = 'lines' in item ? item.lines : [{ ...item, quantity: 1 }];
  const size = combinedPackageSize(lines);
  if (!size) throw new ShipbubbleQuoteError('too_heavy');
  // The heaviest line decides the category, which decides which couriers may carry it.
  const main = lines.reduce((a, b) => PACKAGE_SIZES[b.size].weightKg * b.quantity > PACKAGE_SIZES[a.size].weightKg * a.quantity ? b : a);

  const [senderAddressCode, receiverAddressCode, categories] = await Promise.all([
    validateLagosAddress(config, sender, 'seller_address'),
    validateLagosAddress(config, recipient, 'invalid_address'),
    getShipbubbleCategories(config),
  ]);
  const categoryId = resolveCategoryId(categories, main.category);
  if (!categoryId) throw new ShipbubbleQuoteError('unavailable');

  const pickupDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format();
  const parcel = PACKAGE_SIZES[size];
  const rates = await call<{
    couriers?: RawCourier[]; request_token?: unknown; cheapest_courier?: RawCourier; fastest_courier?: RawCourier;
  }>(config.key, 'fetch_rates', {
    sender_address_code: senderAddressCode,
    reciever_address_code: receiverAddressCode,
    pickup_date: pickupDate,
    category_id: categoryId,
    service_type: 'pickup',
    package_items: lines.map(line => ({
      name: line.name.slice(0, 100), description: 'YRDLY parcel', unit_weight: String(PACKAGE_SIZES[line.size].weightKg),
      unit_amount: String(line.price), quantity: String(line.quantity),
    })),
    package_dimension: parcel.dimension,
  });
  const requestToken = typeof rates.request_token === 'string' && rates.request_token ? rates.request_token : null;
  if (!requestToken) return [];

  const options = (rates.couriers ?? []).flatMap((courier): CourierOption[] => {
    const fee = feeKobo(courier);
    if (courier.service_type !== 'pickup' || courier.currency !== 'NGN' || fee === null ||
      typeof courier.service_code !== 'string' || !courier.service_code ||
      typeof courier.courier_id !== 'string' || !courier.courier_id) return [];
    return [{
      feeKobo: fee,
      courierName: text(courier.courier_name, 80) ?? 'Courier',
      eta: text(courier.delivery_eta),
      pickupEta: text(courier.pickup_eta),
      cheapest: sameCourier(rates.cheapest_courier, courier),
      fastest: sameCourier(rates.fastest_courier, courier),
      provider: { requestToken, serviceCode: courier.service_code, courierId: courier.courier_id },
    }];
  }).sort((a, b) => a.feeKobo - b.feeKobo);

  const shown = options.slice(0, MAX_COURIER_OPTIONS);
  const fastest = options.find(option => option.fastest);
  if (fastest && !shown.includes(fastest)) shown[shown.length - 1] = fastest;
  return shown;
}

export type DeliveryQuote = {
  buyerId: string;
  itemId: string;
  priceKobo: number;
  feeKobo: number;
  courierName: string;
  expiresAt: number;
  provider: { requestToken: string; serviceCode: string; courierId: string };
  /** Sealed with the quote so support can requote a cancelled or expired booking. Server-only. */
  recipient?: Party;
};

/** One courier quote can fund only one escrow order (enforced by a unique index). */
export function deliveryQuoteId(quote: DeliveryQuote): string {
  const { requestToken, serviceCode, courierId } = quote.provider;
  return createHash('sha256').update([requestToken, serviceCode, courierId].join('\n')).digest('hex');
}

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
