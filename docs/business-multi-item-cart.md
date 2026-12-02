# Business multi-item cart implementation

## Scope
This change introduces multi-item shopping for products inside one YRDLY business catalogue. Marketplace posts, giveaways, service bookings, and event tickets remain on their existing checkout flows.

## Data model
The additive migration `20261202190000_business_shopping_cart_foundation.sql` adds:
- `business_carts`: one persistent cart per buyer and business.
- `business_cart_items`: selected catalogue products and quantities.
- `business_orders`: one parent order for a single business checkout.
- `business_order_items`: immutable product/price snapshots for order history.

Cart reads/writes are scoped to the authenticated buyer. Orders are readable only by their buyer and seller. Order creation and pricing writes are service-role-only.

## Implemented checkout contract
1. The server authenticates the buyer and derives the seller from the business record.
2. The server loads cart lines and current catalogue records; client prices are ignored.
3. The server validates business ownership, moderation/availability, quantity and inventory for every line.
4. A single database RPC reserves every requested quantity and creates the parent order, line snapshots, and one escrow reservation atomically. If any line cannot be reserved, nothing is reserved.
5. One Payluk escrow covers the server-calculated order subtotal and applicable fees. Its transaction metadata points to the parent order.
6. Payment verification/webhooks update the parent order once, idempotently. The order's products are not marked as individually sold; stock quantities are decremented by the reserved quantities.
7. Expiry, late provider success, disputes, cancellation and refunds must operate on the whole order and preserve the existing reconciliation locks.
8. Transaction history and seller order management read the parent order and its line items.

## Current product constraints
- A cart belongs to one buyer and one business. Products from different businesses check out separately.
- The initial checkout uses face-to-face handover metadata and does not calculate a delivery fee. Delivery selection/quotes remain a separate follow-up.
- A single Payluk escrow covers the full order subtotal; seller commission follows the existing native Payluk commission contract.
- Buyer transaction detail and seller order views display the immutable line snapshots.

## Important compatibility constraint
Do not enable a cart checkout by creating one legacy `escrow_transactions` row per product. That would charge separately and would reintroduce the exact multi-checkout friction this feature is meant to remove. Do not change the existing single-item checkout until the new order-level RPC and Payluk lifecycle are deployed together.

## Rollout
- Apply the additive migrations in a staging database first; they have not been applied to production.
- Run database/RLS tests and concurrent stock reservation tests.
- Run web and mobile typecheck/lint/regression suites.
- Complete Payluk sandbox payment, duplicate initialization, delayed funding, expiry, refund and dispute scenarios.
- Keep the feature unavailable in production until staging validation is complete.
