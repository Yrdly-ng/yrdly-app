"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";

type Winner = {
  position: number;
  user_id: string;
  name: string;
  completed_at: string;
  verification_status: "pending" | "approved" | "rejected";
  ticket_status: "unfulfilled" | "issued" | "cancelled";
  cinema: string | null;
};
type GiveawayState = {
  enabled: boolean;
  starts_at: string;
  ends_at: string | null;
  likes_required: number;
  referrals_required: number;
  max_winners: number;
  likes_progress: number;
  referrals_progress: number;
  preferred_cinema: string | null;
  completed: boolean;
  own_position: number | null;
  own_completion: { verification_status: string; verification_reason?: string | null; ticket_status: string; cinema?: string | null; ticket_reference?: string | null } | null;
  winners: Winner[];
  winners_count: number;
  remaining: number;
};

export function AvengersGiveawayScreen() {
  const { user } = useAuth();
  const search = useSearchParams();
  const [state, setState] = useState<GiveawayState | null>(null);
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [shareMessage, setShareMessage] = useState("");
  const [preferredCinema, setPreferredCinema] = useState("");

  const request = useCallback(async (method: "GET" | "POST" = "GET") => {
    if (!user?.id) return;
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const response = await fetch("/api/giveaways/avengers-doomsday", {
      method, cache: "no-store", credentials: "same-origin",
      headers: { Authorization: `Bearer ${data.session.access_token}` },
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || "Giveaway is temporarily unavailable.");
    if (method === "GET") { setState(payload as GiveawayState); setPreferredCinema(payload.preferred_cinema || ""); }
    return payload;
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    void request().catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [request, user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    void supabase.from("users").select("username").eq("id", user.id).maybeSingle()
      .then(({ data }) => { if (active) setUsername(data?.username || ""); });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    const ref = search.get("ref");
    if (!user?.id || !ref) return;
    let active = true;
    void supabase.auth.getSession().then(async ({ data }) => {
      if (!active || !data.session) return;
      const response = await fetch("/api/giveaways/avengers-doomsday/referral", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ username: ref }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok && active) {
        const reason = String(payload?.error || "");
        const expected = /Only newly registered accounts|Invalid referral code|already has a referral attribution/i.test(reason);
        if (!expected) setError(reason || "We could not verify this referral.");
      }
      if (active) void request().catch(() => undefined);
    });
    return () => { active = false; };
  }, [request, search, user?.id]);

  const sync = async () => {
    setBusy(true); setError("");
    try {
      await request("POST");
      await request("GET");
    } catch (e) { setError(e instanceof Error ? e.message : "Please try again."); }
    finally { setBusy(false); }
  };

  const saveCinema = async () => {
    const cinema = preferredCinema.trim();
    if (cinema.length < 2 || cinema.length > 120) { setError("Enter a valid cinema name."); return; }
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in again to continue.");
      const response = await fetch("/api/giveaways/avengers-doomsday/cinema", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ cinema }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Could not save cinema preference.");
      setShareMessage("Your preferred cinema has been saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save cinema preference."); }
  };

  const share = async () => {
    if (!username) { setShareMessage("Your username is not available yet."); return; }
    const url = `https://yrdly.ng/giveaway/avengers-doomsday?ref=${encodeURIComponent(username)}`;
    try {
      if (navigator.share) await navigator.share({ title: "YRDLY Avengers: Doomsday Giveaway", text: "Join YRDLY through my invite and help me qualify for an Avengers: Doomsday cinema ticket.", url });
      else { await navigator.clipboard.writeText(url); setShareMessage("Your giveaway referral link has been copied."); }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setShareMessage(url);
    }
  };

  const progress = (value: number, target: number) => Math.min(100, Math.round((value / target) * 100));
  const date = (value: string) => new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(value));

  return (
    <main className="mx-auto max-w-4xl space-y-7 px-4 py-8 pb-24 text-foreground sm:px-6">
      <section className="overflow-hidden rounded-3xl bg-[#151515] text-white">
        <div className="bg-gradient-to-br from-[#6f1d1b] via-[#252525] to-black p-7 sm:p-10">
          <p className="text-xs font-bold uppercase tracking-[.2em] text-red-200">YRDLY presents</p>
          <h1 className="mt-4 max-w-2xl font-yrdly-display text-4xl font-extrabold leading-tight sm:text-6xl">Avengers: Doomsday</h1>
          <p className="mt-4 max-w-xl text-base leading-7 text-white/80">Publish a new eligible public post during the giveaway and get 20 genuine likes and refer 10 genuinely new people to YRDLY. The first five people to complete both requirements each win one cinema ticket.</p>
          <p className="mt-5 inline-flex rounded-full border border-white/30 px-4 py-2 text-sm font-semibold">Starts Monday, 14 December · 12:00 AM WAT</p>
        </div>
        <div className="grid gap-4 p-6 sm:grid-cols-3 sm:p-8">
          <div><p className="text-3xl font-bold">20</p><p className="mt-1 text-sm text-white/70">genuine likes on one eligible public post</p></div>
          <div><p className="text-3xl font-bold">10</p><p className="mt-1 text-sm text-white/70">new users who successfully register through your referral</p></div>
          <div><p className="text-3xl font-bold">5</p><p className="mt-1 text-sm text-white/70">first eligible winners · one ticket each</p></div>
        </div>
      </section>

      {!user?.id ? (
        <section className="rounded-2xl border border-border bg-card p-6">
          <h2 className="text-xl font-bold">Sign in to participate</h2>
          <p className="mt-2 text-sm text-muted-foreground">Existing and newly registered YRDLY users can take part. Sign in or create an account to track progress.</p>
          <Link href={`/login?next=${encodeURIComponent(`/giveaway/avengers-doomsday${search.get("ref") ? `?ref=${encodeURIComponent(search.get("ref")!)}` : ""}`)}`} className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 font-semibold text-primary-foreground">Sign in or create account</Link>
        </section>
      ) : (
        <section className="space-y-5 rounded-2xl border border-border bg-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-xl font-bold">Your giveaway progress</h2><p className="mt-1 text-sm text-muted-foreground">Progress updates from verified YRDLY activity.</p></div>
            <button onClick={() => void sync()} disabled={busy || !state?.enabled} className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Checking…" : "Refresh progress"}</button>
          </div>
          {state && <>
            <div className="space-y-2">
              <div className="flex justify-between text-sm"><span>Likes on your eligible post</span><strong>{state.likes_progress}/{state.likes_required}</strong></div>
              <div className="h-3 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${progress(state.likes_progress,state.likes_required)}%` }} /></div>
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-sm"><span>Successful new-user referrals</span><strong>{state.referrals_progress}/{state.referrals_required}</strong></div>
              <div className="h-3 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${progress(state.referrals_progress,state.referrals_required)}%` }} /></div>
            </div>
            <div className="space-y-2">
              <label htmlFor="giveaway-cinema" className="text-sm font-medium">Preferred cinema</label>
              <div className="flex flex-wrap gap-2">
                <input id="giveaway-cinema" value={preferredCinema} onChange={e => setPreferredCinema(e.target.value)} maxLength={120} placeholder="Enter your preferred cinema" className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm" />
                <button onClick={() => void saveCinema()} className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold">Save cinema</button>
              </div>
              <p className="text-xs text-muted-foreground">Ticket fulfilment is subject to availability at your selected cinema.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button onClick={() => void share()} className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold">Share your referral link</button>
              <Link href="/create" className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold">Create a public post</Link>
            </div>
            {state.own_completion?.verification_status === "rejected" && <p className="rounded-xl border border-red-500/40 p-3 text-sm">Your entry was not approved: {state.own_completion.verification_reason || "Please contact YRDLY support if you need clarification."}</p>}
            {state.completed && <p className="rounded-xl border border-primary/40 p-3 text-sm">{state.own_position && state.own_position > state.max_winners ? "You are on the waitlist. Your position can move into the first five if an earlier entry is rejected." : `You have completed the requirements. Your entry is ${state.own_completion?.verification_status === "approved" ? "verified" : "awaiting admin verification"}.`}</p>}
            {state.own_completion?.ticket_status === "issued" && <p className="rounded-xl border border-primary/40 p-3 text-sm">Your one cinema ticket has been issued for {state.own_completion.cinema}. Reference: <strong>{state.own_completion.ticket_reference}</strong></p>}
            <p className="text-sm text-muted-foreground">{state.own_position ? state.own_position <= state.max_winners ? `Your current winner position: #${state.own_position}.` : `You're on the waitlist at #${state.own_position}.` : "Your position is assigned when both requirements are completed."} {state.enabled ? `${state.remaining} winner places remaining.` : `The giveaway opens ${date(state.starts_at)}. The campaign will appear here once activated.`}</p>
          </>}
        </section>
      )}

      {error && <p role="alert" className="rounded-xl border border-red-500/40 p-3 text-sm">{error}</p>}
      {shareMessage && <p role="status" className="break-all text-sm text-muted-foreground">{shareMessage}</p>}

      <section className="space-y-3">
        <h2 className="text-2xl font-bold">Leaderboard</h2>
        {state?.winners.length ? state.winners.map(w => <div key={w.user_id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"><div><p className="font-semibold">#{w.position} · {w.name}</p><p className="text-xs text-muted-foreground">Completed {date(w.completed_at)} · {w.verification_status === "approved" ? "Verified" : w.verification_status === "rejected" ? "Not eligible" : "Under review"}</p></div><span className="text-xs font-semibold">{w.ticket_status === "issued" ? `Ticket issued · ${w.cinema || "Cinema pending"}` : "One ticket · pending verification"}</span></div>) : <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">No verified completion records yet. Your progress will appear here.</p>}
      </section>
      <section className="rounded-2xl border border-border p-6">
        <h2 className="text-xl font-bold">How it works</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
          <li>Publish a new eligible public YRDLY post during the giveaway and get at least 20 genuine likes on that one post.</li>
          <li>Refer 10 people who have never had a YRDLY account. Each must successfully register.</li>
          <li>The first five participants to complete both requirements are recorded in completion order.</li>
          <li>YRDLY verifies entries before confirming winners. Each verified winner receives one ticket at their selected cinema, subject to availability.</li>
        </ol>
        <p className="mt-4 text-xs text-muted-foreground">Self-referrals, duplicate accounts, existing accounts and artificial engagement do not count. Winner verification and ticket fulfilment are handled by YRDLY administrators.</p>
      </section>
    </main>
  );
}
