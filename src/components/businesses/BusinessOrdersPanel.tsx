"use client";

import { useCallback, useEffect, useState } from "react";
import { PackageCheck, Truck } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase/supabase";
import { useToast } from "@/hooks/use-toast";

type Order = {
  id: string; status: string; subtotal: number; total_amount: number;
  buyer_name?: string; delivery_details?: { option?: string };
  escrow_transaction_id: string | null; created_at: string;
  business_order_items: Array<{ id: string; product_title: string; quantity: number; line_total: number }>;
};

export function BusinessOrdersPanel({ businessId }: { businessId: string }) {
  const { toast } = useToast();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch(`/api/business-orders?businessId=${encodeURIComponent(businessId)}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load orders");
      setOrders(result.orders || []);
    } catch (error: any) {
      toast({ title: "Orders unavailable", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { setLoading(false); }
  }, [businessId, toast]);

  useEffect(() => { void load(); }, [load]);

  const markShipped = async (order: Order) => {
    if (!order.escrow_transaction_id || busyId) return;
    setBusyId(order.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch(`/api/transactions/${order.escrow_transaction_id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
        body: JSON.stringify({ action: "shipped" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update order");
      toast({ title: "Order updated", description: "Marked as sent / handed over." });
      await load();
    } catch (error: any) {
      toast({ title: "Could not update order", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { setBusyId(null); }
  };

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-4">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="flex items-center gap-2 font-semibold"><PackageCheck className="h-5 w-5" /> Business orders</h3>
        <Button variant="ghost" size="sm" onClick={() => void load()}>Refresh</Button>
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading orders…</p> :
        orders.length === 0 ? <p className="text-sm text-muted-foreground">No multi-item orders yet.</p> :
        <div className="space-y-3">
          {orders.map((order) => (
            <div key={order.id} className="rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">Order #{order.id.slice(0, 8).toUpperCase()}</p>
                  <p className="text-xs text-muted-foreground">{new Date(order.created_at).toLocaleString()} · {order.status}</p>
                  <p className="text-xs text-muted-foreground">Buyer: {order.buyer_name || "YRDLY buyer"} · {order.delivery_details?.option === "face_to_face" ? "In-person handover" : order.delivery_details?.option === "shipbubble" ? "Courier delivery" : "Handover to arrange"}</p>
                </div>
                <p className="font-semibold">₦{Number(order.total_amount).toLocaleString()}</p>
              </div>
              <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                {order.business_order_items?.map((line) => <li key={line.id}>{line.product_title} × {line.quantity}</li>)}
              </ul>
              {order.status === "paid" && order.delivery_details?.option === "shipbubble" && order.escrow_transaction_id && (
                // Courier orders become "sent" when the courier delivers; the seller books pickup on the order page.
                <Button asChild size="sm" className="mt-3">
                  <Link href={`/transactions/${order.escrow_transaction_id}`}><Truck className="mr-2 h-4 w-4" /> Arrange courier pickup</Link>
                </Button>
              )}
              {order.status === "paid" && order.delivery_details?.option !== "shipbubble" && (
                <Button size="sm" className="mt-3" disabled={busyId === order.id} onClick={() => void markShipped(order)}>
                  <Truck className="mr-2 h-4 w-4" /> {busyId === order.id ? "Updating…" : "Mark sent / handed over"}
                </Button>
              )}
            </div>
          ))}
        </div>
      }
    </section>
  );
}
