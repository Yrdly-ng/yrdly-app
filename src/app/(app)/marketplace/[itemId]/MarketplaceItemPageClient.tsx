"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useParams, useRouter } from "next/navigation";
import { useSafeBack } from "@/lib/navigation/safe-back";
import {
  ArrowLeft,
  Send,
  ShoppingBag,
  MapPin,
  X,
  MessageCircle,
  ChevronRight,
} from "lucide-react";
import { ShareIcon } from "@/components/icons/ShareIcon";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabase/supabase";
import type { Post as PostType } from "@/types";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import Image from "next/image";
import { BuyButton } from "@/components/escrow/BuyButton";
import { ClaimButton } from "@/components/escrow/ClaimButton";
import { GetDirectionsLink } from "@/components/location/GetDirectionsLink";

/* ─── colour tokens matching the yrdly design system ─────────────────────────── */
const BG = "var(--yrdly-dark)";
const CARD_BG = "var(--yrdly-glass-bg)";
const FADED = "var(--yrdly-label)";
const FONT_RALEWAY = "var(--yrdly-font-body)";

export default function MarketplaceItemPage() {
  const params = useParams();
  const router = useRouter();
  const goBack = useSafeBack();
  const { user, profile } = useAuth();
  const { toast } = useToast();

  const [item, setItem] = useState<PostType | null>(null);
  const [relatedItems, setRelatedItems] = useState<PostType[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [message, setMessage] = useState("Hi, is this still available?");
  const [composerOpen, setComposerOpen] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [justShared, setJustShared] = useState(false);
  const [isImageViewerOpen, setIsImageViewerOpen] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const handleShare = async () => {
    const shareUrl = typeof window !== "undefined" ? window.location.href : "";
    const shareData = {
      title: item?.title || item?.text || "Check this out on Yrdly Marketplace",
      text: item?.title || item?.text || "Check this out on Yrdly Marketplace",
      url: shareUrl,
    };

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch {
        // user cancelled or share failed — fall through to copy-link
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setJustShared(true);
      setTimeout(() => setJustShared(false), 2000);
    } catch {
      // clipboard not available — silently ignore
    }
  };

  // Gallery drag-to-swipe state
  const [dragOffset, setDragOffset] = useState(0);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [isImageAnimating, setIsImageAnimating] = useState(false);
  const [galleryWidth, setGalleryWidth] = useState(0);
  const galleryRef = useRef<HTMLDivElement>(null);
  const dragStartXRef = useRef(0);
  const lastXRef = useRef(0);
  const lastTimeRef = useRef(0);
  const velocityRef = useRef(0);

  const itemId = params.itemId as string;

  /* ── fetch item ── */
  useEffect(() => {
    if (!itemId) return;
    const fetchItem = async () => {
      try {
        setLoading(true);
        const { data, error } = await supabase
          .from("posts")
          .select(
            `*, user:public_profiles!posts_user_id_fkey(id, name, avatar_url, created_at)`,
          )
          .eq("id", itemId)
          .in("category", ["For Sale", "Giveaway"])
          .single();

        if (error) throw error;
        setItem({
          ...data,
          author_name: data.user?.name,
          author_image: data.user?.avatar_url,
        });

        /* fetch related items — same state as the viewed item */
        let relatedQuery = supabase
          .from("posts")
          .select(
            `*, user:public_profiles!posts_user_id_fkey(id, name, avatar_url)`,
          )
          .eq("category", "For Sale")
          .eq("is_sold", false)
          .neq("id", itemId)
          .order("timestamp", { ascending: false });
        if (data.state) relatedQuery = relatedQuery.eq("state", data.state);
        const { data: related } = await relatedQuery.limit(4);

        if (related) setRelatedItems(related as PostType[]);
      } catch {
        toast({
          variant: "destructive",
          title: "Error",
          description: "Failed to load item.",
        });
        router.push("/marketplace");
      } finally {
        setLoading(false);
      }
    };
    fetchItem();
  }, [itemId, router, toast]);

  /* ── send message → creates/opens conversation ── */
  const handleSendMessage = async () => {
    if (!user || !item || !message.trim()) return;
    if (user.id === item.user_id) {
      toast({
        variant: "destructive",
        title: "Error",
        description: "You cannot message yourself.",
      });
      return;
    }
    setSendingMessage(true);
    try {
      const { data: existing } = await supabase
        .from("conversations")
        .select("id")
        .contains("participant_ids", [user.id])
        .eq("type", "marketplace")
        .eq("item_id", item.id)
        .limit(1);

      let conversationId: string;

      if (!existing || existing.length === 0) {
        const { data: newConv, error } = await supabase
          .from("conversations")
          .insert({
            participant_ids: [user.id, item.user_id].sort(),
            type: "marketplace",
            item_id: item.id,
            item_title: item.title || item.text || "Item",
            item_image: item.image_urls?.[0] || "",
            item_price: item.price || 0,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .select("id")
          .single();
        if (error) throw error;
        conversationId = newConv.id;
      } else {
        conversationId = existing[0].id;
      }

      /* insert the first message */
      await supabase.from("messages").insert({
        conversation_id: conversationId,
        sender_id: user.id,
        text: message.trim(),
        created_at: new Date().toISOString(),
        is_read: false,
      });

      router.push(`/messages/${conversationId}`);
    } catch {
      toast({
        variant: "destructive",
        title: "Error",
        description: "Could not send message.",
      });
    } finally {
      setSendingMessage(false);
    }
  };

  const formatPrice = (price?: number | null) =>
    !price || price === 0 ? "FREE" : `₦${price.toLocaleString()}`;

  const images = item?.image_urls?.length
    ? item.image_urls
    : item?.image_url
      ? [item.image_url]
      : [];
  const isOwn = user?.id === item?.user_id;

  /* ── gallery: touch-drag on mobile, simple arrow buttons on desktop ── */
  useEffect(() => {
    if (!galleryRef.current) return;
    const measure = () => setGalleryWidth(galleryRef.current?.offsetWidth || 0);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [images.length]);

  const goToImage = (index: number) => {
    setIsImageAnimating(true);
    setCurrentImageIndex(index);
    setDragOffset(0);
  };

  const goToPrevImage = () => {
    if (currentImageIndex > 0) goToImage(currentImageIndex - 1);
  };

  const goToNextImage = () => {
    if (currentImageIndex < images.length - 1) goToImage(currentImageIndex + 1);
  };

  const startImageDrag = (clientX: number) => {
    setIsImageAnimating(false);
    setIsDraggingImage(true);
    dragStartXRef.current = clientX;
    lastXRef.current = clientX;
    lastTimeRef.current = performance.now();
    velocityRef.current = 0;
  };

  const moveImageDrag = (clientX: number) => {
    if (!isDraggingImage) return;
    const now = performance.now();
    const dt = now - lastTimeRef.current;
    if (dt > 0) velocityRef.current = (clientX - lastXRef.current) / dt;
    lastXRef.current = clientX;
    lastTimeRef.current = now;

    let offset = clientX - dragStartXRef.current;
    const atFirst = currentImageIndex === 0;
    const atLast = currentImageIndex === images.length - 1;
    if ((atFirst && offset > 0) || (atLast && offset < 0)) offset *= 0.35;
    setDragOffset(offset);
  };

  const endImageDrag = () => {
    if (!isDraggingImage) return;
    setIsDraggingImage(false);
    const width = galleryWidth || 1;
    const distanceRatio = dragOffset / width;
    const flingVelocity = velocityRef.current;
    setIsImageAnimating(true);

    const passedThreshold = Math.abs(distanceRatio) > 0.22;
    const flungFast = Math.abs(flingVelocity) > 0.5;

    if (
      (passedThreshold || flungFast) &&
      dragOffset < 0 &&
      currentImageIndex < images.length - 1
    ) {
      setCurrentImageIndex((prev) => prev + 1);
    } else if (
      (passedThreshold || flungFast) &&
      dragOffset > 0 &&
      currentImageIndex > 0
    ) {
      setCurrentImageIndex((prev) => prev - 1);
    }
    setDragOffset(0);
  };

  // Touch only — this is what makes mobile swipe work. Desktop uses the arrow buttons below instead,
  // so there's no fighting with the browser's native trackpad swipe-back gesture.
  const handleGalleryTouchStart = (e: React.TouchEvent) =>
    startImageDrag(e.targetTouches[0].clientX);
  const handleGalleryTouchMove = (e: React.TouchEvent) =>
    moveImageDrag(e.targetTouches[0].clientX);
  const handleGalleryTouchEnd = () => endImageDrag();
  const handleGalleryMouseDown = (e: React.MouseEvent) =>
    startImageDrag(e.clientX);
  const handleGalleryMouseMove = (e: React.MouseEvent) =>
    moveImageDrag(e.clientX);
  const handleGalleryMouseUp = () => endImageDrag();
  const handleGalleryMouseLeave = () => endImageDrag();

  /* ─────────────────────────────────────────── LOADING ── */
  if (loading) {
    return (
      <div className="min-h-[100dvh] p-4">
        <div className="flex flex-col lg:flex-row gap-4 mt-4">
          <Skeleton
            className="flex-1 h-[400px] lg:h-[670px] rounded-xl"
            style={{ background: CARD_BG }}
          />
          <Skeleton
            className="w-full lg:w-[320px] h-[200px] lg:h-[313px] rounded-xl"
            style={{ background: CARD_BG }}
          />
        </div>
      </div>
    );
  }

  if (!item) return null;

  /* ─────────────────────────────────────────── RENDER ── */
  const priceLabel = Number(item.price) > 0 ? formatPrice(item.price) : "Free";
  const area = [item.lga, item.state].filter(Boolean).join(", ");
  const postedAgo = (() => {
    const created = new Date(item.timestamp || (item as PostType & { created_at?: string }).created_at || Date.now());
    const days = Math.floor((Date.now() - created.getTime()) / 86_400_000);
    if (days <= 0) return "Listed today";
    if (days === 1) return "Listed yesterday";
    if (days < 30) return `Listed ${days} days ago`;
    return `Listed ${created.toLocaleDateString("en-NG", { day: "numeric", month: "short" })}`;
  })();
  const sellerName = item.author_name || "Seller";
  const canTransact = !isOwn && !item.is_sold;

  const buyAction = Number(item.price) > 0 ? (
    <BuyButton
      itemId={item.id}
      itemTitle={item.title || item.text || "Item"}
      itemImageUrl={images[0]}
      price={item.price || 0}
      condition={item.condition || "Used"}
      sellerId={item.user_id}
      sellerName={sellerName}
    />
  ) : (
    <ClaimButton
      itemId={item.id}
      itemTitle={item.title || item.text || "Item"}
      sellerId={item.user_id}
    />
  );

  return (
    <div className="min-h-[100dvh] bg-background pb-28 lg:pb-10">
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
        {/* ════ Photos first ════ */}
        <div className="relative min-w-0">
            <div
              ref={galleryRef}
              className="relative aspect-square w-full overflow-hidden bg-[var(--surface-container)] select-none cursor-zoom-in sm:aspect-[4/3] lg:rounded-2xl"
              onClick={() => {
                if (images.length > 0 && !isDraggingImage)
                  setIsImageViewerOpen(true);
              }}
              onTouchStart={
                images.length > 1 ? handleGalleryTouchStart : undefined
              }
              onTouchMove={
                images.length > 1 ? handleGalleryTouchMove : undefined
              }
              onTouchEnd={images.length > 1 ? handleGalleryTouchEnd : undefined}
              onMouseDown={
                images.length > 1 ? handleGalleryMouseDown : undefined
              }
              onMouseMove={
                images.length > 1 ? handleGalleryMouseMove : undefined
              }
              onMouseUp={images.length > 1 ? handleGalleryMouseUp : undefined}
              onMouseLeave={
                images.length > 1 ? handleGalleryMouseLeave : undefined
              }
            >
              {images.length > 0 ? (
                <div
                  className="flex h-full"
                  style={{
                    width: `${images.length * 100}%`,
                    transform: `translateX(calc(${(-currentImageIndex * 100) / images.length}% + ${
                      galleryWidth ? (dragOffset / galleryWidth) * 100 : 0
                    }%))`,
                    transition: isImageAnimating
                      ? "transform 320ms cubic-bezier(0.22, 1, 0.36, 1)"
                      : "none",
                  }}
                  onTransitionEnd={() => setIsImageAnimating(false)}
                >
                  {images.map((src, i) => (
                    <div
                      key={i}
                      className="relative h-full flex-shrink-0 bg-black"
                      style={{ width: `${100 / images.length}%` }}
                    >
                      <Image
                        src={src}
                        alt=""
                        fill
                        aria-hidden="true"
                        loading="lazy"
                        className="object-cover scale-110 blur-2xl brightness-75 pointer-events-none"
                        sizes="48px"
                        quality={10}
                      />
                      <Image
                        src={src}
                        alt={item.title || "Item image"}
                        fill
                        draggable={false}
                        sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                        className="object-contain pointer-events-none"
                        priority={i === currentImageIndex}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  className="w-full h-full flex items-center justify-center"
                  style={{ background: "var(--c-card2)" }}
                >
                  <ShoppingBag
                    className="w-16 h-16 text-primary"
                    style={{ opacity: 0.4 }}
                  />
                </div>
              )}

              {images.length > 0 && (
                <div className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">
                  {currentImageIndex + 1} / {images.length}
                </div>
              )}
            </div>

            {/* Dot indicators */}
            {images.length > 1 && (
              <div className="mt-3 flex items-center justify-center gap-2">
                {images.map((_, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      setIsImageAnimating(true);
                      setCurrentImageIndex(i);
                      setDragOffset(0);
                    }}
                    aria-label={`Photo ${i + 1}`}
                    className="h-2 w-2 rounded-full transition-colors"
                    style={{
                      background:
                        i === currentImageIndex ? "var(--c-text)" : FADED,
                    }}
                  />
                ))}
              </div>
            )}

          {/* Floating controls over the photo on phones */}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] lg:hidden">
            <button
              type="button"
              onClick={goBack}
              aria-label="Back"
              className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#111511] shadow-sm"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={handleShare}
              aria-label="Share this listing"
              className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#111511] shadow-sm"
            >
              <ShareIcon className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>

        {/* ════ Facts, seller, actions ════ */}
        <div className="min-w-0 px-4 lg:sticky lg:top-6 lg:self-start lg:px-0">
          <button
            type="button"
            onClick={goBack}
            className="mb-4 hidden min-h-10 items-center gap-2 text-sm font-medium text-[var(--yrdly-label)] hover:text-foreground lg:inline-flex"
          >
            <ArrowLeft className="h-4 w-4" /> Back
          </button>

          <div className="flex items-start justify-between gap-3">
            <p className="font-yrdly-display text-[28px] font-bold leading-tight tracking-tight text-foreground">
              {priceLabel}
            </p>
            <button
              type="button"
              onClick={handleShare}
              aria-label="Share this listing"
              className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--c-border)] hover:bg-[var(--surface-container)] lg:flex"
            >
              <ShareIcon className="h-4 w-4" />
            </button>
          </div>
          {justShared && <p className="mt-1 text-xs text-[var(--yrdly-action)]">Link copied</p>}
          <h1 className="mt-1 text-xl font-semibold leading-snug text-foreground">
            {item.title || item.text || "Item"}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--yrdly-label)]">
            {item.is_sold && (
              <span className="rounded-md bg-[#111511] px-2 py-0.5 text-xs font-semibold text-white">Sold</span>
            )}
            {item.condition && <span>{item.condition}</span>}
            {item.condition && area && <span aria-hidden="true">·</span>}
            {area && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" /> {area}
              </span>
            )}
            <span aria-hidden="true">·</span>
            <span>{postedAgo}</span>
          </p>

          {/* Desktop actions (phones use the fixed bar) */}
          {canTransact && (
            <div className="mt-5 hidden gap-3 lg:grid">
              {buyAction}
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-[var(--c-border)] text-[15px] font-semibold text-foreground hover:bg-[var(--surface-container)]"
              >
                <MessageCircle className="h-[18px] w-[18px]" /> Message seller
              </button>
            </div>
          )}
          {isOwn && (
            <div className="mt-5 flex items-center justify-between gap-3 rounded-xl bg-[var(--surface-container)] p-3 text-sm">
              <span className="text-[var(--yrdly-label)]">This is your listing</span>
              <button
                type="button"
                onClick={() => router.push(`/marketplace/edit/${item.id}`)}
                className="min-h-9 rounded-full px-3 font-semibold text-[var(--yrdly-action)] hover:bg-[var(--yrdly-lime-tint)]"
              >
                Edit
              </button>
            </div>
          )}

          {/* Seller */}
          <button
            type="button"
            className="mt-5 flex w-full items-center gap-3 rounded-2xl border border-[var(--c-border)] bg-card p-3 text-left transition-colors hover:bg-[var(--surface-container)]"
            onClick={() => router.push(`/profile/${item.user_id}`)}
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--yrdly-lime-tint)] text-sm font-bold text-[var(--yrdly-action)]">
              {item.author_image ? (
                <Image src={item.author_image} alt="" width={44} height={44} className="h-full w-full object-cover" />
              ) : (
                sellerName.slice(0, 1).toUpperCase()
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold text-foreground">{sellerName}</span>
              <span className="block text-[13px] text-[var(--yrdly-label)]">
                {item.user?.phone_verified ? "Phone verified · " : ""}On Yrdly since{" "}
                {new Date(item.user?.created_at || item.timestamp).getFullYear()}
              </span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-[var(--yrdly-label)]" />
          </button>

          {/* About */}
          <section className="mt-6">
            <h2 className="text-base font-semibold text-foreground">About this item</h2>
            <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-foreground/90">
              {item.description || item.text || "The seller hasn't added a description."}
            </p>
          </section>

          {/* Pickup */}
          <section className="mt-6">
            <h2 className="text-base font-semibold text-foreground">Pickup area</h2>
            <p className="mt-2 flex items-center gap-2 text-[15px] text-foreground/90">
              <MapPin className="h-4 w-4 text-[var(--yrdly-action)]" />
              {area || "Ask the seller where to collect"}
            </p>
            <p className="mt-1 text-[13px] text-[var(--yrdly-label)]">
              Approximate area only. Agree the exact pickup point with the seller.
            </p>
            {area && <GetDirectionsLink target={{ type: "marketplace", id: item.id }} className="mt-3 w-full" />}
          </section>
        </div>
      </div>

      {/* Fixed action bar on phones */}
      {canTransact && (
        <div className="fixed inset-x-0 bottom-0 z-50 border-t border-[var(--c-border)] bg-[var(--c-card)] px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3 lg:hidden">
          <div className="flex items-end gap-3">
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="flex h-12 shrink-0 items-center justify-center gap-2 rounded-full border border-[var(--c-border)] px-5 text-[15px] font-semibold text-foreground"
            >
              <MessageCircle className="h-[18px] w-[18px]" /> Message
            </button>
            <div className="min-w-0 flex-1">{buyAction}</div>
          </div>
        </div>
      )}

      {/* Message composer */}
      <Sheet open={composerOpen} onOpenChange={setComposerOpen}>
        <SheetContent side="bottom" className="rounded-t-2xl pb-[calc(env(safe-area-inset-bottom)+1rem)] md:mx-auto md:max-w-lg">
          <SheetHeader className="text-left">
            <SheetTitle className="font-yrdly-display text-lg">Message {sellerName}</SheetTitle>
          </SheetHeader>
          <div className="mt-3 flex items-center gap-3 rounded-xl bg-[var(--surface-container)] p-2.5">
            {images[0] && (
              <Image src={images[0]} alt="" width={44} height={44} className="h-11 w-11 rounded-lg object-cover" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{item.title || item.text || "Item"}</span>
              <span className="block text-sm text-[var(--yrdly-label)]">{priceLabel}</span>
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {["Is this still available?", "Can you do a lower price?", "Where can I pick it up?"].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setMessage(q)}
                className="min-h-9 rounded-full border border-[var(--c-border)] px-3 text-sm hover:bg-[var(--surface-container)]"
              >
                {q}
              </button>
            ))}
          </div>
          <label htmlFor="listing-message" className="sr-only">Your message</label>
          <textarea
            id="listing-message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Hi, is this still available?"
            rows={3}
            className="mt-3 w-full resize-none rounded-xl border border-[var(--c-border)] bg-background p-3 text-base outline-none focus:ring-2 focus:ring-primary"
          />
          <button
            type="button"
            onClick={async () => {
              await handleSendMessage();
              setComposerOpen(false);
            }}
            disabled={sendingMessage || !message.trim()}
            className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-semibold text-primary-foreground disabled:opacity-50"
          >
            <Send className="h-4 w-4" /> {sendingMessage ? "Sending…" : "Send message"}
          </button>
        </SheetContent>
      </Sheet>

      {/* ════ BOTTOM — Other Items You May Like ════ */}
      {relatedItems.length > 0 && (
        <div className="mx-auto mt-10 max-w-6xl px-4 lg:px-0">
          <h2 className="mb-3 font-yrdly-display text-lg font-semibold text-foreground">
            More nearby
          </h2>

          {/* 4-col grid — same card style as the marketplace listing */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {relatedItems.map((related) => (
              <RelatedCard
                key={related.id}
                item={related}
                formatPrice={formatPrice}
                onClick={() => router.push(`/marketplace/${related.id}`)}
              />
            ))}
          </div>
        </div>
      )}

      {/* ════ Full-screen image viewer ════ */}
      {isMounted &&
        isImageViewerOpen &&
        images.length > 0 &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex flex-col items-center justify-center"
            style={{ background: "rgba(0,0,0,0.92)" }}
            onClick={() => setIsImageViewerOpen(false)}
          >
            <button
              onClick={(e) => {
                e.stopPropagation();
                setIsImageViewerOpen(false);
              }}
              className="absolute top-4 right-4 z-10 flex items-center justify-center w-10 h-10 rounded-full"
              style={{ background: "rgba(255,255,255,0.12)" }}
              aria-label="Close"
            >
              <X className="w-5 h-5 text-white" />
            </button>

            <div
              className="relative w-full h-full flex items-center justify-center px-4 py-16"
              onClick={(e) => e.stopPropagation()}
            >
              <Image
                src={images[currentImageIndex]}
                alt={item.title || "Item image"}
                fill
                className="object-contain"
                sizes="100vw"
                priority
              />
            </div>

            {images.length > 1 && (
              <>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    goToPrevImage();
                  }}
                  disabled={currentImageIndex === 0}
                  className="absolute left-3 top-1/2 -translate-y-1/2 z-10 flex items-center justify-center w-10 h-10 rounded-full disabled:opacity-30"
                  style={{ background: "rgba(255,255,255,0.12)" }}
                  aria-label="Previous image"
                >
                  <ArrowLeft className="w-5 h-5 text-white" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    goToNextImage();
                  }}
                  disabled={currentImageIndex === images.length - 1}
                  className="absolute right-3 top-1/2 -translate-y-1/2 z-10 flex items-center justify-center w-10 h-10 rounded-full disabled:opacity-30"
                  style={{ background: "rgba(255,255,255,0.12)" }}
                  aria-label="Next image"
                >
                  <ArrowLeft className="w-5 h-5 text-white rotate-180" />
                </button>

                <div className="absolute bottom-6 z-10 flex items-center justify-center gap-2.5">
                  {images.map((_, i) => (
                    <button
                      key={i}
                      onClick={(e) => {
                        e.stopPropagation();
                        goToImage(i);
                      }}
                      className="w-[6px] h-[6px] rounded-full transition-colors"
                      style={{
                        background:
                          i === currentImageIndex
                            ? "#fff"
                            : "rgba(255,255,255,0.4)",
                      }}
                    />
                  ))}
                </div>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/* ─── Related item card ─────────────────────────────────────────── */
function RelatedCard({
  item,
  formatPrice,
  onClick,
}: {
  item: PostType;
  formatPrice: (p?: number | null) => string;
  onClick: () => void;
}) {
  const [imgError, setImgError] = useState(false);
  const imageUrl =
    !imgError && item.image_urls?.[0] ? item.image_urls[0] : null;

  return (
    <button
      className="text-left rounded-xl overflow-hidden transition-transform hover:scale-[1.02] hover:shadow-2xl w-full"
      style={{ background: CARD_BG }}
      onClick={onClick}
    >
      {/* Image */}
      <div className="relative w-full" style={{ height: "150px" }}>
        {imageUrl ? (
          <Image
            src={imageUrl}
            alt={item.title || item.text || "Item"}
            fill
            sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
            className="object-cover"
            onError={() => setImgError(true)}
          />
        ) : (
          <div
            className="w-full h-full flex items-center justify-center"
            style={{ background: "var(--c-card2)" }}
          >
            <ShoppingBag
              className="w-8 h-8 text-primary"
              style={{ opacity: 0.4 }}
            />
          </div>
        )}
      </div>

      {/* Info */}
      <div className="p-2.5">
        <p
          className="text-[0.8125rem] text-foreground line-clamp-1 mb-1"
          style={{ fontFamily: FONT_RALEWAY, fontWeight: 500 }}
        >
          {item.title || item.text || "Untitled"}
        </p>
        <p
          className="font-yrdly-display text-[17px] font-bold text-foreground"
          style={{ fontFamily: FONT_RALEWAY }}
        >
          {formatPrice(item.price)}
        </p>
      </div>
    </button>
  );
}
