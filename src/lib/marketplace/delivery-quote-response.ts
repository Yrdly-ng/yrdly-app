import { NextResponse } from 'next/server';
import {
  DELIVERY_QUOTE_TTL_MS,
  getShipbubblePickupOptions,
  getShipbubbleWalletKobo,
  sealDeliveryQuote,
  ShipbubbleQuoteError,
  type Party,
  type QuoteConfig,
} from './shipbubble-quote';

type QuoteRequest = {
  buyerId: string;
  /** What the quote pays for: a catalog item id, or a cart key from cartQuoteKey(). */
  itemId: string;
  priceKobo: number;
  sender: Party;
  receiver: Party;
  parcel: Parameters<typeof getShipbubblePickupOptions>[3];
};

/** Courier options the shipping wallet can pay for now, each as a sealed quote for checkout. */
export async function deliveryQuoteResponse(config: QuoteConfig, request: QuoteRequest) {
  try {
    const [options, walletKobo] = await Promise.all([
      getShipbubblePickupOptions(config, request.sender, request.receiver, request.parcel),
      getShipbubbleWalletKobo(config),
    ]);
    if (!options.length) {
      return NextResponse.json({ error: 'No courier can collect from this seller to your address.' }, { status: 422 });
    }
    // Keep the configured reserve in the wallet.
    const affordable = options.filter(option => option.feeKobo + config.walletReserveKobo <= walletKobo);
    if (!affordable.length) {
      return NextResponse.json({ error: 'Delivery is temporarily unavailable.' }, { status: 503 });
    }
    const expiresAt = Date.now() + DELIVERY_QUOTE_TTL_MS;
    return NextResponse.json({
      expiresAt,
      options: affordable.map(({ provider, ...option }) => ({
        ...option,
        token: sealDeliveryQuote(config, {
          buyerId: request.buyerId, itemId: request.itemId, priceKobo: request.priceKobo, feeKobo: option.feeKobo,
          courierName: option.courierName, expiresAt, provider, recipient: request.receiver,
        }),
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof ShipbubbleQuoteError && error.reason === 'invalid_address') {
      return NextResponse.json({ error: 'Enter a verifiable Lagos delivery address.' }, { status: 422 });
    }
    if (error instanceof ShipbubbleQuoteError && error.reason === 'seller_address') {
      return NextResponse.json({ error: 'This seller cannot offer delivery yet.' }, { status: 422 });
    }
    if (error instanceof ShipbubbleQuoteError && error.reason === 'too_heavy') {
      return NextResponse.json({ error: 'This order is too large for one courier parcel. Split it into smaller orders.' }, { status: 422 });
    }
    return NextResponse.json({ error: 'Delivery quotes are temporarily unavailable.' }, { status: 503 });
  }
}
