"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";

type Entry = {
  id: string; user_id: string; qualifying_post_id: string; likes_at_completion: number;
  referrals_at_completion: number; completed_at: string; verification_status: string;
  ticket_status: string; cinema: string | null; ticket_reference: string | null;
  position: number | null; waitlisted: boolean;
  profile: { name: string; username: string } | null; preferred_cinema: string | null;
  referrals: { id: string; name: string; username: string; status: string; created_at: string; phone_verified: boolean; is_flagged: boolean }[];
  qualifying_post: { title: string | null; text: string | null; visibility: string | null; moderation_status: string | null } | null;
};
type AdminData = { campaign: { enabled: boolean; push_enabled: boolean; starts_at: string; ends_at: string | null }; entries: Entry[] };

export function AvengersGiveawayAdminScreen() {
  const { user } = useAuth();
  const [data, setData] = useState<AdminData | null>(null);
  const [reason, setReason] = useState("");
  const [cinemas, setCinemas] = useState<Record<string,string>>({});
  const [references, setReferences] = useState<Record<string,string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const token = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session || data.session.user.id !== user?.id) throw new Error("Please sign in again.");
    return data.session.access_token;
  }, [user?.id]);

  const load = useCallback(async () => {
    if (!user?.id) return;
    const access = await token();
    const response = await fetch("/api/admin/giveaways/avengers-doomsday", { cache: "no-store", headers: { Authorization: `Bearer ${access}` } });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || "Could not load giveaway administration.");
    setData(payload);
    setCinemas(Object.fromEntries((payload.entries || []).map((entry: Entry) => [entry.user_id, entry.preferred_cinema || ""])));
  }, [token,user?.id]);

  useEffect(() => { void load().catch(e => setMessage(e.message)); }, [load]);

  const post = async (url: string, body: unknown) => {
    const access = await token();
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${access}` }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || "The action failed.");
    return payload;
  };

  const updateSettings = async () => {
    if (!data || reason.trim().length < 3) { setMessage("Enter an audit reason first."); return; }
    setBusy(true); setMessage("");
    try {
      await post("/api/admin/giveaways/avengers-doomsday/settings", {
        enabled: data.campaign.enabled, pushEnabled: data.campaign.push_enabled, reason,
      });
      setMessage("Campaign settings saved and audited."); await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save settings."); }
    finally { setBusy(false); }
  };

  const action = async (entry: Entry, actionName: "approve" | "reject" | "issue_ticket") => {
    if (reason.trim().length < 3) { setMessage("Enter an audit reason first."); return; }
    setBusy(true); setMessage("");
    try {
      const result = await post("/api/admin/giveaways/avengers-doomsday", {
        action: actionName, userId: entry.user_id, reason,
        cinema: cinemas[entry.user_id], ticketReference: references[entry.user_id],
      });
      setMessage(result?.notificationWarning || "Winner record updated."); await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not update winner."); }
    finally { setBusy(false); }
  };

  const sendPush = async () => {
    setBusy(true); setMessage("");
    try {
      let cursor: string | null = null, total = 0, sent = 0, skipped = 0, failed = 0;
      do {
        const result = await post("/api/admin/giveaways/avengers-doomsday/push", { afterUserId: cursor });
        total += result.processed; sent += result.sent; skipped += result.skipped; failed += result.failed;
        cursor = result.nextCursor;
      } while (cursor);
      setMessage(`Announcement batch finished: ${sent} queued, ${skipped} skipped, ${failed} failed (${total} checked).`);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Announcement failed."); }
    finally { setBusy(false); }
  };

  if (!user?.id) return <main className="mx-auto max-w-4xl p-6">Sign in as an administrator.</main>;

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 text-foreground sm:px-6">
      <header><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">YRDLY Admin</p><h1 className="mt-2 text-3xl font-bold">Avengers: Doomsday Giveaway</h1><p className="mt-2 text-sm text-muted-foreground">Review eligibility, control the launch and record ticket fulfilment.</p></header>
      {data && <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
        <h2 className="text-xl font-bold">Campaign controls</h2>
        <p className="text-sm text-muted-foreground">{data.campaign.enabled ? `Campaign activated: ${new Date(data.campaign.starts_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos" })}.` : "Campaign is closed. It will only go live when an administrator activates it here."} Activation records the actual launch time; there is no automatic midnight launch.</p>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={data.campaign.enabled} onChange={e => setData({ ...data, campaign: { ...data.campaign, enabled: e.target.checked, push_enabled: e.target.checked ? data.campaign.push_enabled : false } })} /> Enable giveaway entries</label>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={data.campaign.push_enabled} disabled={!data.campaign.enabled} onChange={e => setData({ ...data, campaign: { ...data.campaign, push_enabled: e.target.checked } })} /> Enable giveaway announcement push</label>
        <button disabled={busy} onClick={() => void updateSettings()} className="min-h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{data.campaign.enabled ? "Save campaign settings" : "Activate giveaway"}</button>
        <button disabled={busy || !data.campaign.enabled || !data.campaign.push_enabled} onClick={() => void sendPush()} className="ml-2 min-h-11 rounded-xl border border-border px-5 text-sm font-semibold disabled:opacity-50">Send announcement in batches</button>
      </section>}
      <section className="space-y-3 rounded-2xl border border-border bg-card p-5">
        <h2 className="text-xl font-bold">Admin audit reason</h2>
        <textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={1000} rows={2} placeholder="Reason for this settings or winner action…" className="w-full rounded-xl border border-border bg-background p-3 text-sm" />
      </section>
      {message && <p role="status" className="rounded-xl border border-border p-3 text-sm">{message}</p>}
      <section className="space-y-4">
        <h2 className="text-2xl font-bold">Completion records</h2>
        {data?.entries.length ? data.entries.map(entry => <article key={entry.id} className="space-y-3 rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{entry.profile?.name || entry.user_id}</h3><p className="text-xs text-muted-foreground">@{entry.profile?.username || "unknown"} · {new Date(entry.completed_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos" })}</p></div><span className="rounded-full border border-border px-3 py-1 text-xs">{entry.verification_status} · {entry.ticket_status}</span></div>
          <div className="rounded-xl border border-border p-3 text-sm">
            <p className="font-semibold">Qualifying post · {entry.qualifying_post?.title || "Untitled post"}</p>
            <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{(entry.qualifying_post?.text || "Post content unavailable.").slice(0, 400)}</p>
            <p className="mt-2 text-xs text-muted-foreground">Visibility: {entry.qualifying_post?.visibility || "unknown"} · Moderation: {entry.qualifying_post?.moderation_status || "unavailable"} · ID: {entry.qualifying_post_id}</p>
          </div>
          <p className="text-sm font-semibold">{entry.position ? `Completion position #${entry.position}${entry.waitlisted ? " · Waitlisted" : ""}` : entry.verification_status === "rejected" ? "Rejected entry" : "Not currently eligible"}</p>
          <p className="text-sm text-muted-foreground">{entry.likes_at_completion} genuine likes at completion · {entry.referrals_at_completion} referrals at completion</p>
          <div className="space-y-2 rounded-xl bg-muted/40 p-3">
            <p className="text-sm font-semibold">Referral verification · {entry.referrals.length}/10 active referrals</p>
            <ul className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
              {entry.referrals.map(referral => <li key={referral.id}>@{referral.username} · {new Date(referral.created_at).toLocaleDateString("en-NG")} · {referral.phone_verified ? "Phone verified" : "Phone not verified"}</li>)}
            </ul>
          </div>
          {entry.verification_status === "pending" && <div className="flex flex-wrap gap-2"><button disabled={busy} onClick={() => void action(entry,"approve")} className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">Approve</button><button disabled={busy} onClick={() => void action(entry,"reject")} className="min-h-10 rounded-lg border border-border px-4 text-sm font-semibold">Reject</button></div>}
          {entry.verification_status === "approved" && entry.ticket_status === "unfulfilled" && <div className="grid gap-2 sm:grid-cols-2"><input value={cinemas[entry.user_id] || ""} onChange={e => setCinemas(v => ({ ...v,[entry.user_id]:e.target.value }))} placeholder={entry.preferred_cinema || "Selected cinema"} className="min-h-10 rounded-lg border border-border bg-background px-3 text-sm" /><input value={references[entry.user_id] || ""} onChange={e => setReferences(v => ({ ...v,[entry.user_id]:e.target.value }))} placeholder="Ticket reference" className="min-h-10 rounded-lg border border-border bg-background px-3 text-sm" /><button disabled={busy} onClick={() => void action(entry,"issue_ticket")} className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground sm:col-span-2">Record one ticket issued</button></div>}
          {entry.ticket_status === "issued" && <p className="text-sm">Ticket issued for {entry.cinema} · Ref: {entry.ticket_reference}</p>}
        </article>) : <p className="rounded-xl border border-border p-5 text-sm text-muted-foreground">No completion records yet.</p>}
      </section>
    </main>
  );
}
