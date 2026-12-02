# Business multi-item cart implementation plan

## Scope
This change introduces multi-item shopping for products inside one YRDLY business catalogue. Marketplace posts, giveaways, service bookings, and event tickets remain on their existing checkout flows.

## Data model
The additive migration `20261202190000_business_shopping_cart_foundation.sql` adds:
- `business_carts`: one persistent cart per buyer and business.
- `business_cart_items`: selected catalogue products and quantities.
- `business_orders`: one parent order for a single business checkout.
- `business_order_items`: immutable product/price snapshots for order history.

Cart reads/writes are scoped to the authenticated buyer. Orders are readable only by their buyer and seller. Order creation and pricing writes are service-role-only.

## Checkout contract (required before enabling checkout)
1. The server authenticates the buyer and derives the seller from the business record.
2. The server loads cart lines and current catalogue records; client prices are ignored.
3. The server validates business ownership, moderation/availability, quantity and inventory for every line.
4. A single database RPC reserves every requested quantity and creates the parent order, line snapshots, and one escrow reservation atomically. If any line cannot be reserved, nothing is reserved.
5. One Payluk escrow covers the server-calculated order subtotal and applicable fees. Its transaction metadata points to the parent order.
6. Payment verification/webhooks update the parent order once, idempotently. The order's products are not marked as individually sold; stock quantities are decremented by the reserved quantities.
7. Expiry, late provider success, disputes, cancellation and refunds must operate on the whole order and preserve the existing reconciliation locks.
8. Transaction history and seller order management read the parent order and its line items.

## Important compatibility constraint
Do not enable a cart checkout by creating one legacy `escrow_transactions` row per product. That would charge separately and would reintroduce the exact multi-checkout friction this feature is meant to remove. Do not change the existing single-item checkout until the new order-level RPC and Payluk lifecycle are deployed together.

## Rollout
- Apply the additive migration in staging first.
- Implement and test the order-level reservation/payment RPCs and web API.
- Add web and mobile cart surfaces against the shared cart tables.
- Integrate seller order management and buyer transaction history.
- Run concurrent stock reservation, duplicate initialization, delayed Payluk funding, expiry, refund, dispute and regression tests.
- Enable behind a feature flag only after staging payment tests pass.
