-- Sellers choose a package size so courier quotes match the real parcel.
-- NULL means the item is not offered for YRDLY delivery.
-- Apply before turning on SHIPBUBBLE_DELIVERY_ENABLED / NEXT_PUBLIC_SHIPBUBBLE_DELIVERY_ENABLED /
-- EXPO_PUBLIC_SHIPBUBBLE_DELIVERY_ENABLED: the apps only read and write this column when delivery is on.

ALTER TABLE public.catalog_items
  ADD COLUMN IF NOT EXISTS delivery_package_size text
    CONSTRAINT catalog_items_delivery_package_size_check
    CHECK (delivery_package_size IN ('small', 'medium', 'large', 'extra_large'));

COMMENT ON COLUMN public.catalog_items.delivery_package_size IS
  'Seller-declared parcel size for courier quotes; NULL means not offered for delivery.';

-- Catalog access is granted per column (20261129213923); extend it to the new column only.
GRANT SELECT (delivery_package_size) ON TABLE public.catalog_items TO anon, authenticated;
GRANT INSERT (delivery_package_size) ON TABLE public.catalog_items TO authenticated;
GRANT UPDATE (delivery_package_size) ON TABLE public.catalog_items TO authenticated;
