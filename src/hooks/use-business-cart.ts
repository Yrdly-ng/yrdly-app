"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";

type CartItem = {
  id: string;
  quantity: number;
  catalog_item_id: string;
  catalog_items: {
    id: string; title: string; price: number; images: string[] | null;
    in_stock: boolean; quantity: number | null; inventory_count: number | null;
  } | null;
};

export function useBusinessCart(businessId: string) {
  const { user } = useAuth();
  const [cartId, setCartId] = useState<string | null>(null);
  const [items, setItems] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);

  const load = useCallback(async () => {
    if (!user || !businessId) { setItems([]); setCartId(null); return; }
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch(`/api/business-cart?businessId=${encodeURIComponent(businessId)}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      if (!response.ok) throw new Error("Could not load cart");
      const data = await response.json();
      setCartId(data.cart?.id ?? null);
      setItems((data.items ?? []).filter((item: CartItem) => item.catalog_items));
    } catch (error) {
      console.error("[BusinessCart] load failed", error);
    } finally { setLoading(false); }
  }, [businessId, user?.id]);

  useEffect(() => { void load(); }, [load]);

  const add = useCallback(async (itemId: string) => {
    if (!user) throw new Error("Sign in to add products to your cart.");
    setBusyItemId(itemId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch("/api/business-cart", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
        body: JSON.stringify({ businessId, itemId, action: "add", quantity: 1 }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not add product");
      setCartId(result.cart?.id ?? cartId);
      setItems(result.items ?? []);
      return result;
    } finally { setBusyItemId(null); }
  }, [businessId, cartId, user?.id]);

  const changeQuantity = useCallback(async (itemId: string, quantity: number) => {
    const { data: { session } } = await supabase.auth.getSession();
    const response = await fetch("/api/business-cart", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
      body: JSON.stringify({ businessId, itemId, action: "set", quantity }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not update quantity");
    setItems(result.items ?? []);
  }, [businessId]);

  const remove = useCallback(async (itemId: string) => {
    const { data: { session } } = await supabase.auth.getSession();
    const response = await fetch("/api/business-cart", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
      body: JSON.stringify({ businessId, itemId, action: "remove" }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not remove product");
    setItems(result.items ?? []);
  }, [businessId]);

  const subtotal = useMemo(() => items.reduce((sum, item) => sum + Number(item.catalog_items?.price ?? 0) * item.quantity, 0), [items]);
  const count = useMemo(() => items.reduce((sum, item) => sum + item.quantity, 0), [items]);
  return { cartId, items, loading, busyItemId, checkingOut, setCheckingOut, subtotal, count, add, changeQuantity, remove, reload: load };
}
