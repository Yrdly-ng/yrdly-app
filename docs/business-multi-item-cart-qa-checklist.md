# Business multi-item cart QA checklist

## Cart isolation
- [ ] Buyer A cannot read or modify Buyer B's cart.
- [ ] A cart is isolated by both buyer and business.
- [ ] Adding a product from another business cannot place it in the current cart.
- [ ] Unapproved, inactive, flagged, or out-of-stock catalogue products cannot be added.
- [ ] Quantity changes are bounded and cannot exceed available inventory.

## Checkout and inventory
- [ ] Server ignores all client-supplied prices and totals.
- [ ] All cart lines are validated against current catalogue records at checkout.
- [ ] All inventory quantities reserve atomically or none reserve.
- [ ] Two buyers racing for the final units cannot oversell.
- [ ] Duplicate checkout requests reuse the same order/payment attempt.
- [ ] A single business cart produces one parent order and one Payluk escrow.

## Payluk lifecycle
- [ ] Pending Payluk checkout resumes without creating a second escrow.
- [ ] Delayed funding is reconciled to the correct parent order.
- [ ] Late success after expiry is held for reconciliation; inventory is not silently re-sold.
- [ ] Amount mismatch never marks an order paid.
- [ ] Payment webhook and client verification are idempotent.
- [ ] Cancellation/refund/dispute handling preserves per-line item and parent-order audit history.

## History and seller operations
- [ ] Buyer transaction history shows one order with all line items.
- [ ] Seller order view shows all products and quantities in one order.
- [ ] Existing single-item Marketplace posts and catalog checkouts remain unchanged.
- [ ] Cart survives logout/login and app restart.
- [ ] Web and mobile show the same cart contents and totals.

## Release gates
- [ ] Apply migration in staging only.
- [ ] Run database/RLS tests and service-role authorization tests.
- [ ] Run web and mobile typecheck/lint/tests.
- [ ] Complete Payluk sandbox payment, delayed-funding, expiry, refund and dispute scenarios.
- [ ] Enable behind a feature flag only after all critical checks pass.
