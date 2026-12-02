-- Business shopping cart foundation.
-- Additive only: does not alter the existing single-item checkout or Payluk lifecycle.
-- Multi-item checkout must not be enabled until its reservation/payment RPCs are deployed.
BEGIN;

CREATE TABLE IF NOT EXISTS public.business_carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT business_carts_buyer_business_unique UNIQUE (buyer_id, business_id)
);

CREATE TABLE IF NOT EXISTS public.business_cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id uuid NOT NULL REFERENCES public.business_carts(id) ON DELETE CASCADE,
  catalog_item_id uuid NOT NULL REFERENCES public.catalog_items(id) ON DELETE CASCADE,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0 AND quantity <= 99),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT business_cart_items_cart_product_unique UNIQUE (cart_id, catalog_item_id)
);

CREATE INDEX IF NOT EXISTS idx_business_carts_buyer_updated
  ON public.business_carts (buyer_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_business_cart_items_cart
  ON public.business_cart_items (cart_id);

-- An order is a single buyer checkout from one business. Product snapshots keep
-- order history readable even if a seller later edits or removes a catalogue item.
CREATE TABLE IF NOT EXISTS public.business_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  buyer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  seller_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','paid','processing','shipped','delivered','completed','cancelled','disputed','reconciling')),
  currency text NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
  subtotal numeric(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  delivery_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  total_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  escrow_transaction_id uuid UNIQUE REFERENCES public.escrow_transactions(id) ON DELETE SET NULL,
  delivery_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.business_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.business_orders(id) ON DELETE CASCADE,
  catalog_item_id uuid REFERENCES public.catalog_items(id) ON DELETE SET NULL,
  product_title text NOT NULL,
  product_description text,
  product_image text,
  quantity integer NOT NULL CHECK (quantity > 0 AND quantity <= 99),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  line_total numeric(12,2) NOT NULL CHECK (line_total >= 0 AND line_total = quantity * unit_price),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_business_orders_buyer_created
  ON public.business_orders (buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_business_orders_seller_created
  ON public.business_orders (seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_business_orders_business_created
  ON public.business_orders (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_business_order_items_order
  ON public.business_order_items (order_id);

ALTER TABLE public.business_carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "buyers manage own business carts" ON public.business_carts;
CREATE POLICY "buyers manage own business carts" ON public.business_carts
  FOR ALL TO authenticated
  USING (buyer_id = (SELECT auth.uid()))
  WITH CHECK (buyer_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "buyers manage own business cart items" ON public.business_cart_items;
CREATE POLICY "buyers manage own business cart items" ON public.business_cart_items
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.business_carts c
    WHERE c.id = cart_id AND c.buyer_id = (SELECT auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.business_carts c
    WHERE c.id = cart_id AND c.buyer_id = (SELECT auth.uid())
  ) AND EXISTS (
    SELECT 1
    FROM public.catalog_items ci
    JOIN public.businesses b ON b.id = ci.business_id
    WHERE ci.id = catalog_item_id
      AND b.id = (SELECT business_id FROM public.business_carts WHERE id = cart_id)
      AND ci.moderation_status = 'approved'
      AND b.is_active = true
      AND b.moderation_status = 'approved'
      AND b.is_flagged = false
  ));

DROP POLICY IF EXISTS "buyers and sellers read business orders" ON public.business_orders;
CREATE POLICY "buyers and sellers read business orders" ON public.business_orders
  FOR SELECT TO authenticated
  USING (buyer_id = (SELECT auth.uid()) OR seller_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "buyers and sellers read business order items" ON public.business_order_items;
CREATE POLICY "buyers and sellers read business order items" ON public.business_order_items
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.business_orders o
    WHERE o.id = order_id
      AND (o.buyer_id = (SELECT auth.uid()) OR o.seller_id = (SELECT auth.uid()))
  ));

-- Explicit grants complement RLS; no anonymous cart or order access.
REVOKE ALL ON public.business_carts, public.business_cart_items,
  public.business_orders, public.business_order_items FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_carts,
  public.business_cart_items TO authenticated;
GRANT SELECT ON public.business_orders, public.business_order_items TO authenticated;
GRANT ALL ON public.business_carts, public.business_cart_items,
  public.business_orders, public.business_order_items TO service_role;

-- Order creation, pricing, inventory reservation, and order-item writes are
-- intentionally service-role-only. Client-supplied prices are never trusted.
REVOKE INSERT, UPDATE, DELETE ON public.business_orders FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.business_order_items FROM anon, authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
