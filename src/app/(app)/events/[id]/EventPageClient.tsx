"use client";

import { authenticatedFetch } from "@/lib/auth/authenticated-fetch";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useSafeBack } from "@/lib/navigation/safe-back";
import Image from "next/image";
import Link from "next/link";
import {
  CalendarDays,
  MapPin,
  Clock,
  Users,
  Ticket,
  ArrowLeft,
  Globe,
  ChevronLeft,
  ChevronRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
  BadgeCheck,
  MessageCircle,
} from "lucide-react";
import { ShareIcon } from "@/components/icons/ShareIcon";
import { ImageSwiper } from "@/components/media/ImageSwiper";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabase/supabase";
import { getEventById } from "@/lib/events/event-service";
import { getTicketSaleAvailability } from "@/lib/events/event-availability";
import { AttendeeAvatars } from "@/components/events/AttendeeAvatars";
import { GetDirectionsLink } from "@/components/location/GetDirectionsLink";
import type { Event, TicketTier } from "@/types/events";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-NG", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}
function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-NG", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}
function formatPrice(naira: number) {
  return naira === 0 ? "Free" : `₦${naira.toLocaleString()}`;
}

interface PurchaseState {
  step: "idle" | "form" | "loading" | "success" | "error";
  tier: TicketTier | null;
  errorMsg: string;
}

export default function EventDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const goBack = useSafeBack();
  const { user } = useAuth();
  const { toast } = useToast();

  const [event, setEvent] = useState<Event | null>(null);
  const [loading, setLoading] = useState(true);
  const purchaseInFlight = useRef(false);
  const [purchase, setPurchase] = useState<PurchaseState>({
    step: "idle",
    tier: null,
    errorMsg: "",
  });
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    quantity: 1,
  });
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [hasTicket, setHasTicket] = useState(false);
  const [ownedTicketCounts, setOwnedTicketCounts] = useState<Record<string, number>>({});
  const [contactingOrganizer, setContactingOrganizer] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!id) return;
    let current = true;
    setLoading(true);
    setLoadError(false);
    void getEventById(id)
      .then((record) => {
        if (current) setEvent(record);
      })
      .catch(() => {
        if (current) {
          setEvent(null);
          setLoadError(true);
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [id, reload]);

  useEffect(() => {
    let current = true;
    let request = 0;
    setHasTicket(false);
    setOwnedTicketCounts({});
    const refreshOwnership = () => {
      if (!user || !id || document.hidden) return;
      const version = ++request;
      void supabase.from("tickets").select("tier_id")
        .eq("buyer_id", user.id).eq("event_id", id)
        .in("status", ["PAID", "USED"])
        .then(({ data, error }) => {
          if (!current || version !== request || error) return;
          const counts: Record<string, number> = {};
          for (const ticket of data || []) counts[ticket.tier_id] = (counts[ticket.tier_id] || 0) + 1;
          setOwnedTicketCounts(counts);
          setHasTicket((data || []).length > 0);
        });
    };
    refreshOwnership();
    window.addEventListener("focus", refreshOwnership);
    document.addEventListener("visibilitychange", refreshOwnership);
    const interval = window.setInterval(refreshOwnership, 30000);
    return () => {
      current = false;
      window.removeEventListener("focus", refreshOwnership);
      document.removeEventListener("visibilitychange", refreshOwnership);
      window.clearInterval(interval);
    };
  }, [user?.id, id]);

  // Pre-fill form with auth user data
  useEffect(() => {
    if (user) {
      setForm((f) => ({
        ...f,
        name: user.user_metadata?.name || f.name,
        email: user.email || f.email,
      }));
    }
  }, [user]);

  const handleContactOrganizer = async () => {
    if (!event || contactingOrganizer) return;
    if (!user) { router.push('/login'); return; }
    if (user.id === event.organizer_id) return;
    setContactingOrganizer(true);
    try {
      const { data: conversations, error: lookupError } = await supabase.from('conversations')
        .select('id, participant_ids').eq('type', 'event').eq('context->>event_id', event.id)
        .contains('participant_ids', [user.id, event.organizer_id]);
      if (lookupError) throw lookupError;
      let conversationId = conversations?.find((conversation) => conversation.participant_ids?.length === 2)?.id;
      if (!conversationId) {
        const { data, error } = await supabase.from('conversations').insert({
          type: 'event', participant_ids: [user.id, event.organizer_id], context: { event_id: event.id },
          item_title: event.title, item_image: event.cover_image_url,
        }).select('id').single();
        if (error || !data?.id) throw error || new Error('Conversation unavailable');
        conversationId = data.id;
      }
      router.push(`/messages/${conversationId}`);
    } catch {
      toast({ variant: 'destructive', title: 'Could not contact organiser', description: 'Please try again. No message has been sent.' });
    } finally { setContactingOrganizer(false); }
  };

  const handleSelectTier = (tier: TicketTier) => {
    if (!user) {
      router.push("/login");
      return;
    }
    if (!event || !getTicketSaleAvailability(event, tier).available || user.id === event.organizer_id) return;
    if ((ownedTicketCounts[tier.id] || 0) >= 5) return;
    setForm((previous) => ({ ...previous, quantity: 1 }));
    setPurchase({ step: "form", tier, errorMsg: "" });
  };

  const handlePurchase = async () => {
    if (!purchase.tier || purchaseInFlight.current) return;
    if (!event || !getTicketSaleAvailability(event, purchase.tier).available) {
      setPurchase((state) => ({ ...state, errorMsg: 'These tickets are no longer available. Refresh the event for current availability.' }));
      return;
    }
    if (!form.name.trim() || !form.email.trim()) {
      setPurchase((s) => ({ ...s, errorMsg: "Name and email are required." }));
      return;
    }
    purchaseInFlight.current = true;
    setPurchase((s) => ({ ...s, step: "loading", errorMsg: "" }));

    try {
      const data = await authenticatedFetch("/api/events/tickets/purchase", {
        event_id: id,
        payment_client: "hosted-v1",
        tier_id: purchase.tier.id,
        attendee_name: form.name.trim(),
        attendee_email: form.email.trim(),
        attendee_phone: form.phone.trim() || undefined,
        quantity: Math.min(5, Math.max(1, form.quantity || 1)),
      });
      if (data?.success !== true) {
        throw new Error("Could not confirm checkout. Check My Tickets before trying again.");
      }

      if (data.free || data.alreadyPaid) {
        // Recover an already-paid order through the authenticated verification path.
        if (!data.free && data.alreadyPaid && typeof data.tx_ref === 'string') {
          try { await authenticatedFetch('/api/events/tickets/verify', { tx_ref: data.tx_ref }); }
          catch { /* Existing ticket issuance remains authoritative. */ }
        }
        setPurchase((s) => ({ ...s, step: "success" }));
        setTimeout(() => router.push("/my-tickets?success=1"), 1500);
      } else if (data.paylukPaymentToken) {
        const publicKey = process.env.NEXT_PUBLIC_PAYLUK_PUBLIC_KEY;
        if (!publicKey)
          throw new Error(
            "Payment checkout is unavailable. Please contact support.",
          );
        const { initEscrowCheckout, pay } =
          await import("payluk-escrow-inline-checkout");
        initEscrowCheckout({ publicKey });
        let confirmed = false;
        let successReported = false;
        let closing: Promise<void> | null = null;
        let verification: Promise<void> | null = null;
        const confirm = () => {
          if (confirmed) return Promise.resolve();
          // The provider may send success and close together. Both must await
          // the same server verification, rather than racing cancellation.
          verification ??= (async () => {
            const result = await authenticatedFetch("/api/events/tickets/verify", {
              tx_ref: data.tx_ref,
            });
            if (result?.success !== true || !result.ticket?.id) {
              throw new Error("Ticket confirmation is still processing.");
            }
            confirmed = true;
            setPurchase((s) => ({ ...s, step: "success" }));
            router.push(
              `/my-tickets?success=1&tx_ref=${encodeURIComponent(data.tx_ref)}`,
            );
          })().finally(() => { verification = null; });
          return verification;
        };
        const showPending = () => setPurchase((s) => ({
          ...s, step: "form",
          errorMsg: "Payment is being verified. Check My Tickets before trying again.",
        }));
        await pay({
          paymentToken: data.paylukPaymentToken,
          reference: data.tx_ref,
          redirectUrl: `${window.location.origin}/my-tickets?tx_ref=${encodeURIComponent(data.tx_ref)}`,
          brand: "Yrdly",
          customerId: data.buyerPaylukId,
          callback: async () => {
            successReported = true;
            try { await confirm(); }
            catch { showPending(); }
          },
          onClose: () => {
            if (confirmed) return Promise.resolve();
            closing ??= (async () => {
              try {
                await confirm();
                return;
              } catch (error) {
                // Only a definitive unpaid answer permits cancellation. A
                // provider success, network error or outage leaves it held.
                if (successReported ||
                    (error as { code?: string }).code !== "payment_pending") {
                  showPending();
                  return;
                }
              }
              try {
                await authenticatedFetch("/api/events/tickets/cancel-checkout", {
                  transactionId: data.transactionId,
                });
                setPurchase((s) => ({
                  ...s, step: "form", errorMsg: "Unpaid checkout cancelled.",
                }));
              } catch {
                showPending();
              }
            })();
            return closing;
          },
        });
      } else {
        throw new Error("Could not open payment checkout. Please retry.");
      }
    } catch (err) {
      setPurchase((s) => ({
        ...s, step: "form",
        errorMsg: err instanceof Error && !(err instanceof SyntaxError)
          ? err.message
          : "Could not open checkout. Check My Tickets before trying again.",
      }));
    } finally {
      purchaseInFlight.current = false;
    }
  };

  const handleShare = () => {
    const url = window.location.href;
    if (navigator.share) {
      navigator.share({ title: event?.title, url });
    } else {
      navigator.clipboard.writeText(url);
      toast({ title: "Link copied!" });
    }
  };

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </div>
    );
  }

  if (!event) {
    return (
      <div className="min-h-[100dvh] bg-background flex flex-col items-center justify-center gap-4 text-foreground p-6">
        <AlertCircle className="w-12 h-12 text-red-400" />
        <p className="font-yrdly-display text-2xl font-bold">
          {loadError ? "Couldn’t load this event" : "Event not found"}
        </p>
        {loadError && (
          <Button onClick={() => setReload((value) => value + 1)}>
            Try again
          </Button>
        )}
        <Button
          onClick={() => router.push("/events")}
          variant="outline"
          className="border-border text-foreground"
        >
          Back to Events
        </Button>
      </div>
    );
  }

  const isOrganizer = user?.id === event.organizer_id;
  const isCancelled = event.status === "CANCELLED";
  const tiers = event.ticket_tiers || [];

  // Collect all images: image_urls array > cover_image_url fallback
  const eventImages: string[] = (event as any).image_urls?.length
    ? (event as any).image_urls
    : event.cover_image_url
      ? [event.cover_image_url]
      : [];

  const hasMultipleImages = eventImages.length > 1;

  return (
    <div className="min-h-[100dvh] bg-background text-foreground font-yrdly-body pb-32 lg:pb-12">
      {/* Hero Carousel */}
      <div className="relative mx-auto w-full max-w-6xl aspect-[4/3] sm:aspect-[16/7] max-h-[420px] lg:mt-4 lg:rounded-2xl bg-[var(--surface-container)] overflow-hidden">
        {eventImages.length > 0 ? (
          <>
            {/* Images — touch-swipeable strip */}
            <div
              className="absolute inset-0 flex transition-transform duration-300 ease-out"
              style={{ transform: `translateX(-${activeImageIndex * 100}%)` }}
            >
              {eventImages.map((src, i) => (
                <div
                  key={i}
                  className="relative w-full h-full flex-shrink-0 cursor-pointer"
                  onClick={() => setLightboxOpen(true)}
                >
                  <Image
                    src={src}
                    alt={`${event.title} — image ${i + 1}`}
                    fill
                    sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                    className="object-cover"
                    priority={i === 0}
                  />
                </div>
              ))}
            </div>

            {/* Prev/Next arrows — only when multiple */}
            {hasMultipleImages && (
              <>
                <button
                  onClick={() =>
                    setActiveImageIndex(
                      (p) => (p - 1 + eventImages.length) % eventImages.length,
                    )
                  }
                  aria-label="Previous event photo"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 text-[#111511] flex items-center justify-center z-10"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  onClick={() =>
                    setActiveImageIndex((p) => (p + 1) % eventImages.length)
                  }
                  aria-label="Next event photo"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 text-[#111511] flex items-center justify-center z-10"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}

            {/* Dot indicators */}
            {hasMultipleImages && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5 z-10">
                {eventImages.map((_, i) => (
                  <button
                    key={i}
                    onClick={() => setActiveImageIndex(i)}
                    className={`rounded-full transition-all duration-200 ${
                      i === activeImageIndex
                        ? "w-4 h-1.5 bg-white"
                        : "w-1.5 h-1.5 bg-white/50"
                    }`}
                  />
                ))}
              </div>
            )}

            {/* Counter pill */}
            {hasMultipleImages && (
              <div className="absolute bottom-3 right-3 bg-black/60 text-white text-xs font-semibold px-2.5 py-1 rounded-full z-10">
                {activeImageIndex + 1} / {eventImages.length}
              </div>
            )}
          </>
        ) : (
          // Designed fallback: the date is the picture.
          <div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(120%_90%_at_20%_10%,#EAF7E6_0%,#D3EFCB_45%,#B6E3AC_100%)] dark:bg-[radial-gradient(120%_90%_at_20%_10%,#1C2A1F_0%,#16301E_60%,#123A20_100%)]">
            <div className="flex flex-col items-center rounded-3xl bg-white/90 px-8 py-5 text-center shadow-sm dark:bg-black/40">
              <span className="text-sm font-semibold uppercase tracking-widest text-[var(--yrdly-action)]">
                {new Date(event.start_time).toLocaleDateString("en-NG", { month: "short" })}
              </span>
              <span className="font-yrdly-display text-6xl font-bold leading-none text-foreground">
                {new Date(event.start_time).getDate()}
              </span>
              <span className="mt-1 text-sm font-medium text-[var(--yrdly-label)]">
                {new Date(event.start_time).toLocaleDateString("en-NG", { weekday: "long" })}
              </span>
            </div>
          </div>
        )}

        {/* Top scrim only, so the buttons stay legible on bright photos */}
        {eventImages.length > 0 && (
          <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/35 to-transparent pointer-events-none" />
        )}

        {/* Top nav */}
        <div className="absolute top-3 left-3 right-3 flex items-center justify-between z-10 pt-[env(safe-area-inset-top)]">
          <button
            onClick={goBack}
            aria-label="Back"
            className="w-10 h-10 rounded-full bg-white/95 text-[#111511] shadow-sm flex items-center justify-center"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            {isOrganizer && (
              <Link
                href={`/events/${id}/manage`}
                className="flex h-10 items-center rounded-full bg-white/95 px-4 text-sm font-semibold text-[#111511] shadow-sm"
              >
                Manage
              </Link>
            )}
            <button
              onClick={handleShare}
              aria-label="Share event"
              className="w-10 h-10 rounded-full bg-white/95 text-[#111511] shadow-sm flex items-center justify-center"
            >
              <ShareIcon className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>

        {/* Status badge */}
        {isCancelled && (
          <div className="absolute bottom-3 left-3 z-10">
            <Badge className="bg-[#C4161C] text-white border-0 font-sans">
              Cancelled
            </Badge>
          </div>
        )}
      </div>

      {/* Lightbox */}
      {eventImages.length > 0 && (
        <ImageSwiper
          images={eventImages}
          isOpen={lightboxOpen}
          onClose={() => setLightboxOpen(false)}
          initialIndex={activeImageIndex}
        />
      )}

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-0 pt-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)] gap-6 lg:gap-12">
        <div className="min-w-0 space-y-6">
          {/* Title & category */}
          <div>
            {event.category && (
              <p className="mb-1.5 text-[13px] font-semibold uppercase tracking-wide text-[var(--yrdly-action)]">
                {event.category}
              </p>
            )}
            <h1 className="font-yrdly-display font-bold text-[28px] sm:text-4xl text-foreground leading-tight tracking-tight">
              {event.title}
            </h1>
          </div>

          {/* Facts: when, where, who's going, who's hosting */}
          <ul className="divide-y divide-[var(--c-border)] rounded-2xl border border-[var(--c-border)] bg-card">
            <li className="flex items-start gap-3 p-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]">
                <CalendarDays className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-foreground">{formatDate(event.start_time)}</p>
                <p className="text-sm text-[var(--yrdly-label)]">
                  {formatTime(event.start_time)}
                  {event.end_time && ` – ${formatTime(event.end_time)}`}
                </p>
              </div>
            </li>

            {event.location_online ? (
              <li className="flex items-start gap-3 p-3.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]">
                  <Globe className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-foreground">Online event</p>
                  {event.online_link ? (
                    <a
                      href={event.online_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-semibold text-[var(--yrdly-action)] underline underline-offset-2"
                    >
                      Join online
                    </a>
                  ) : (
                    <p className="text-sm text-[var(--yrdly-label)]">Link shared with ticket holders</p>
                  )}
                </div>
              </li>
            ) : (
              <li className="flex items-start gap-3 p-3.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]">
                  <MapPin className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold text-foreground break-words">
                    {event.location_address || [event.lga, event.state].filter(Boolean).join(", ") || "Venue to be announced"}
                  </p>
                  {event.location_address && (event.lga || event.state) && (
                    <p className="text-sm text-[var(--yrdly-label)]">
                      {[event.lga, event.state].filter(Boolean).join(", ")}
                    </p>
                  )}
                  <GetDirectionsLink target={{ type: "event", id: event.id }} className="mt-2" />
                </div>
              </li>
            )}

            <li className="flex items-center gap-3 p-3.5">
              <AttendeeAvatars
                attendees={event.attendees}
                totalCount={event.attendee_count}
                maxVisible={4}
              />
              <p className="text-sm text-[var(--yrdly-label)]">
                <span className="font-semibold text-foreground">{event.attendee_count}</span> going
              </p>
            </li>

            <li className="flex flex-wrap items-center gap-3 p-3.5">
              <Link href={`/profile/${event.organizer_id}`} className="flex min-w-0 flex-1 items-center gap-3">
                <Avatar className="w-10 h-10">
                  <AvatarImage src={(event.organizer as any)?.avatar_url} />
                  <AvatarFallback className="bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)] text-sm font-bold">
                    {(event.organizer as any)?.name?.charAt(0) || "O"}
                  </AvatarFallback>
                </Avatar>
                <span className="min-w-0">
                  <span className="block text-[13px] text-[var(--yrdly-label)]">Hosted by</span>
                  <span className="flex items-center gap-1 text-[15px] font-semibold text-foreground">
                    <span className="truncate">{(event.organizer as any)?.name || "Organiser"}</span>
                    {((event.organizer as any)?.verified_seller ||
                      (event.organizer as any)?.is_verified) && (
                      <BadgeCheck className="w-4 h-4 text-[var(--yrdly-action)] shrink-0" />
                    )}
                  </span>
                </span>
              </Link>
              {!isOrganizer && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-10 rounded-full"
                  disabled={contactingOrganizer}
                  onClick={() => void handleContactOrganizer()}
                >
                  <MessageCircle className="mr-1.5 h-4 w-4" />
                  {contactingOrganizer ? "Opening…" : "Message"}
                </Button>
              )}
            </li>
          </ul>
          <p className="text-[13px] text-[var(--yrdly-label)]">
            Questions or refunds? Message the host. You can track a refund request in My tickets.
          </p>

          {/* Description */}
          {event.description && (
            <div>
              <h2 className="font-yrdly-display font-semibold text-lg text-foreground mb-2">
                About this event
              </h2>
              <p className="text-[15px] text-foreground/90 leading-relaxed whitespace-pre-wrap break-words">
                {event.description}
              </p>
            </div>
          )}
        </div>
        {/* Ticket Tiers */}
        {!isCancelled && tiers.length > 0 && (
          <aside id="tickets" className="min-w-0 scroll-mt-4 rounded-2xl border border-[var(--c-border)] bg-card p-4 sm:p-5 self-start lg:sticky lg:top-6">
            <h2 className="font-yrdly-display font-semibold text-lg text-foreground mb-3">
              Tickets
            </h2>
            {hasTicket && <Link href="/my-tickets" className="mb-4 inline-flex text-sm font-semibold text-primary underline">View my tickets</Link>}
            <div className="space-y-3">
              {tiers
                .filter((t) => t.is_visible)
                .map((tier) => {
                  const availability = getTicketSaleAvailability(event, tier);
                  const soldOut = !availability.available;
                  const ownedCount = ownedTicketCounts[tier.id] || 0;
                  const reachedLimit = ownedCount >= 5;
                  const remaining =
                    tier.capacity !== null
                      ? Math.max(0, tier.capacity - tier.sold)
                      : null;
                  const isLimited =
                    remaining !== null &&
                    remaining > 0 &&
                    tier.capacity !== null &&
                    remaining <= tier.capacity * 0.4;
                  return (
                    <div
                      key={tier.id}
                      className="rounded-xl border border-[var(--c-border)] p-3.5 flex flex-col gap-3"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-[15px] text-foreground">
                          {tier.name}
                        </p>
                        {ownedCount > 0 && <p className="mt-1 text-xs font-semibold text-primary">{ownedCount} ticket{ownedCount === 1 ? '' : 's'} owned</p>}
                        {tier.description && (
                          <p className="font-sans text-xs text-muted-foreground mt-0.5 break-words">
                            {tier.description}
                          </p>
                        )}
                        {isLimited && (
                          <p className="text-xs font-semibold text-[#B45309] mt-1">
                            Selling fast
                          </p>
                        )}
                        {tier.capacity !== null && (
                          <p className="font-sans text-xs text-muted-foreground mt-1">
                            {Math.max(0, tier.capacity - tier.sold)} left
                          </p>
                        )}
                      </div>
                      <div className="flex w-full flex-wrap items-center justify-between gap-3">
                        <span className="font-yrdly-display font-bold text-foreground text-lg">
                          {formatPrice(tier.price)}
                        </span>
                        <Button
                          size="sm"
                          disabled={soldOut || isOrganizer || reachedLimit}
                          onClick={() => handleSelectTier(tier)}
                          className={`h-10 rounded-full px-5 text-sm font-semibold ${soldOut ? "bg-[var(--surface-container)] text-[var(--yrdly-label)]" : "bg-primary text-primary-foreground"}`}
                        >
                          {soldOut
                            ? availability.label
                            : isOrganizer
                              ? "Yours"
                              : reachedLimit
                                ? "Limit reached"
                                : ownedCount > 0
                                  ? "Get more"
                                  : "Get tickets"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </aside>
        )}
      </div>

      {/* Fixed ticket bar on phones: the price and one action, always in reach */}
      {!isCancelled && tiers.some((t) => t.is_visible) && (
        <div className="fixed inset-x-0 bottom-0 z-50 flex items-center gap-3 border-t border-[var(--c-border)] bg-[var(--c-card)] px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3 lg:hidden">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-[var(--yrdly-label)]">
              {tiers.filter((t) => t.is_visible).length > 1 ? "From" : "Price"}
            </p>
            <p className="font-yrdly-display text-lg font-bold leading-tight text-foreground">
              {formatPrice(Math.min(...tiers.filter((t) => t.is_visible).map((t) => Number(t.price) || 0)))}
            </p>
          </div>
          {hasTicket ? (
            <Link href="/my-tickets" className="flex h-12 items-center rounded-full border border-[var(--c-border)] px-5 text-[15px] font-semibold">
              My tickets
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => document.getElementById("tickets")?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className="flex h-12 items-center rounded-full bg-primary px-6 text-[15px] font-semibold text-primary-foreground"
          >
            {isOrganizer ? "View tickets" : "Get tickets"}
          </button>
        </div>
      )}

      {/* Purchase drawer overlay */}
      {(purchase.step === "form" ||
        purchase.step === "loading" ||
        purchase.step === "success") && (
        <div
          className="fixed inset-0 z-[110] flex items-end"
          onClick={() =>
            purchase.step === "form" &&
            setPurchase({ step: "idle", tier: null, errorMsg: "" })
          }
        >
          {/* Scrim */}
          <div className="absolute inset-0 bg-black/60" />

          <div
            className="relative w-full max-w-lg mx-auto rounded-t-3xl bg-card border border-border shadow-2xl flex flex-col overflow-hidden"
            style={{ maxHeight: "92dvh" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag handle */}
            <div className="flex justify-center pt-3 pb-1 flex-shrink-0">
              <div className="w-10 h-1 rounded-full bg-background/20" />
            </div>

            {/* Scrollable body */}
            <div
              className="overflow-y-auto flex-1 px-6 pt-3 space-y-5"
              style={{
                paddingBottom: "calc(1.5rem + env(safe-area-inset-bottom))",
              }}
            >
              {purchase.step === "success" ? (
                <div className="flex flex-col items-center gap-3 py-8">
                  <CheckCircle2 className="w-14 h-14 text-[#4CAF50]" />
                  <p className="font-sans font-bold text-lg text-foreground">
                    Ticket Confirmed!
                  </p>
                  <p className="font-sans text-sm text-muted-foreground">
                    Redirecting to your tickets…
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <h3 className="font-sans font-bold text-base text-foreground">
                      {purchase.tier?.name} —{" "}
                      {formatPrice(purchase.tier?.price || 0)}
                    </h3>
                    <button
                      onClick={() =>
                        setPurchase({ step: "idle", tier: null, errorMsg: "" })
                      }
                      className="w-7 h-7 rounded-full bg-background/10 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-background/20 transition"
                    >
                      <ChevronRight className="w-4 h-4 rotate-90" />
                    </button>
                  </div>

                  <div className="space-y-3">
                    <input
                      className="w-full bg-background border border-border rounded-xl px-4 py-3 text-foreground font-sans text-sm placeholder:text-muted-foreground outline-none focus:border-primary"
                      placeholder="Full Name *"
                      value={form.name}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, name: e.target.value }))
                      }
                    />
                    <input
                      className="w-full bg-background border border-border rounded-xl px-4 py-3 text-foreground font-sans text-sm placeholder:text-muted-foreground outline-none focus:border-primary"
                      placeholder="Email Address *"
                      type="email"
                      value={form.email}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, email: e.target.value }))
                      }
                    />
                    <input
                      className="w-full bg-background border border-border rounded-xl px-4 py-3 text-foreground font-sans text-sm placeholder:text-muted-foreground outline-none focus:border-primary"
                      placeholder="Phone (optional)"
                      type="tel"
                      value={form.phone}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, phone: e.target.value }))
                      }
                    />

                    <div className="flex items-center justify-between bg-background border border-border rounded-xl px-4 py-2.5">
                      <div>
                        <p className="font-sans text-xs font-medium text-foreground">
                          Quantity
                        </p>
                        <p className="font-sans text-[10px] text-muted-foreground">
                          Max 5 tickets per tier
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              quantity: Math.max(1, (f.quantity || 1) - 1),
                            }))
                          }
                          className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center font-bold text-foreground hover:bg-muted/80 transition"
                        >
                          -
                        </button>
                        <span className="font-sans font-bold text-sm text-foreground">
                          {form.quantity || 1}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              quantity: Math.max(1, Math.min(purchase.tier ? Math.min(getTicketSaleAvailability(event, purchase.tier).maxQuantity, 5 - (ownedTicketCounts[purchase.tier.id] || 0)) : 1, (f.quantity || 1) + 1)),
                            }))
                          }
                          className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center font-bold text-foreground hover:bg-muted/80 transition"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>

                  {(purchase.tier?.price || 0) > 0 && (
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Refund requests are reviewed by the organiser with Yrdly support. Retained payment fees are deducted, even if the event is cancelled, so a refund may be less than your ticket price. Yrdly does not cover these fees. Request any refund before the organiser payout starts. Payluk cannot refund funds after they are released to the organiser.
                    </p>
                  )}
                  {purchase.tier && !getTicketSaleAvailability(event, purchase.tier).available && (
                    <p role="status" className="text-sm text-muted-foreground">
                      {getTicketSaleAvailability(event, purchase.tier).label}. Close this form and refresh the event for current availability.
                    </p>
                  )}
                  {purchase.errorMsg && (
                    <p className="font-sans text-xs text-red-400 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3" /> {purchase.errorMsg}
                    </p>
                  )}

                  <Button
                    className="w-full rounded-full h-12 font-sans font-medium text-primary-foreground text-sm"
                    style={{ background: "hsl(var(--primary))" }}
                    disabled={purchase.step === "loading" || !purchase.tier || !getTicketSaleAvailability(event, purchase.tier).available}
                    onClick={handlePurchase}
                  >
                    {purchase.step === "loading" ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin mr-2" />{" "}
                        Processing…
                      </>
                    ) : purchase.tier?.price === 0 ? (
                      "Get Free Ticket"
                    ) : (
                      `Pay ${formatPrice((purchase.tier?.price || 0) * (form.quantity || 1))}`
                    )}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
