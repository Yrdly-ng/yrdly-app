"use client";

import React, { useState, useEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { useToast } from "@/hooks/use-toast";
import {
  getListingCover,
  getListingPriceLabel,
} from "@/lib/marketplace/card-display";
import { useRouter } from "next/navigation";
import { Bookmark, ShoppingBag, MapPin } from "lucide-react";
import type { Post } from "@/types/index";
import { formatPrice } from "@/lib/shared/utils";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";

interface MarketplaceItemCardProps {
  item: Post;
  onPress?: () => void;
  onMessageSeller?: (item: Post) => void;
  onBuyNow?: (item: Post) => void;
}

export function MarketplaceItemCard({
  item,
  onPress,
}: MarketplaceItemCardProps) {
  const { user } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [failedImage, setFailedImage] = useState<string>();
  const isOwner = user?.id === item.user_id;
  const [saved, setSaved] = useState(false);
  const savePending = useRef(false);
  const saveRevision = useRef(0);

  useEffect(() => {
    let active = true;
    const currentRevision = ++saveRevision.current;
    setSaved(false);

    const handleBookmark = (event: Event) => {
      const detail = (event as CustomEvent<{ postId: string; saved: boolean }>)
        .detail;
      if (detail?.postId === item.id) {
        saveRevision.current++;
        setSaved(detail.saved);
      }
    };
    window.addEventListener("yrdly:bookmark", handleBookmark);

    if (user) {
      void supabase
        .from("post_bookmarks")
        .select("id")
        .eq("post_id", item.id)
        .eq("user_id", user.id)
        .maybeSingle()
        .then(({ data, error }) => {
          if (active && !error && currentRevision === saveRevision.current)
            setSaved(!!data);
        });
    }

    return () => {
      active = false;
      window.removeEventListener("yrdly:bookmark", handleBookmark);
    };
  }, [item.id, user?.id]);

  const imageUrl = getListingCover(item);
  const isPhoneVerified = item.user?.phone_verified;
  const locationText = [item.lga, item.state].filter(Boolean).join(", ");

  const toggleSaved = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) {
      toast({
        title: "Sign in to save listings",
        description: "Sign in to keep this listing in your saved items.",
      });
      router.push("/login");
      return;
    }
    if (savePending.current) return;
    savePending.current = true;
    setSaving(true);
    saveRevision.current++;
    const nextSaved = !saved;
    setSaved(nextSaved);

    try {
      const result = nextSaved
        ? await supabase
            .from("post_bookmarks")
            .insert({ post_id: item.id, user_id: user.id })
        : await supabase
            .from("post_bookmarks")
            .delete()
            .match({ post_id: item.id, user_id: user.id });
      if (result.error && !(nextSaved && result.error.code === "23505"))
        throw result.error;
      window.dispatchEvent(
        new CustomEvent("yrdly:bookmark", {
          detail: { postId: item.id, saved: nextSaved },
        }),
      );
    } catch (error) {
      console.error("Failed to toggle saved item", error);
      setSaved(!nextSaved);
      toast({
        variant: "destructive",
        title: "Could not update saved item",
        description: "Please try again.",
      });
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  };

  const handleDetailClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      onPress &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.button === 0
    ) {
      event.preventDefault();
      onPress();
    }
  };

  // Cards only browse: price first, then what it is and where. Message and
  // Buy live on the listing page, where the buyer can see the whole item.
  return (
    <article className="group relative flex w-full flex-col">
      <Link
        href={`/marketplace/${item.id}`}
        onClick={handleDetailClick}
        aria-label={`${getListingPriceLabel(item.price, formatPrice)}, ${item.title || item.text || "listing"}`}
        className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--surface-container)]">
          {imageUrl && failedImage !== imageUrl ? (
            <Image
              src={imageUrl}
              onError={() => setFailedImage(imageUrl)}
              alt=""
              fill
              sizes="(max-width: 640px) 50vw, 280px"
              className={`object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.03] ${item.is_sold ? "opacity-60" : ""}`}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-[var(--yrdly-lime-tint)]">
              <ShoppingBag className="h-9 w-9 text-[var(--yrdly-action)]" aria-hidden="true" />
            </div>
          )}
          {item.is_sold ? (
            <span className="absolute left-2 top-2 rounded-md bg-[#111511] px-2 py-0.5 text-xs font-semibold text-white">
              Sold
            </span>
          ) : (
            item.condition && (
              <span className="absolute left-2 top-2 max-w-[calc(100%-3.5rem)] truncate rounded-md bg-white/95 px-2 py-0.5 text-xs font-semibold text-[#111511]">
                {item.condition}
              </span>
            )
          )}
        </div>

        <div className="pt-2.5">
          <p className="font-yrdly-display text-[17px] font-bold leading-6 tracking-tight text-foreground">
            {getListingPriceLabel(item.price, formatPrice)}
          </p>
          <h2 className="mt-0.5 line-clamp-2 break-words text-sm leading-5 text-foreground">
            {item.title || item.text || "Item"}
          </h2>
          {!!locationText && (
            <p className="mt-1 flex min-w-0 items-center gap-1 text-[13px] text-[var(--yrdly-label)]">
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{locationText}</span>
              {isPhoneVerified === true && (
                <span className="sr-only">, seller phone verified</span>
              )}
            </p>
          )}
        </div>
      </Link>

      {!isOwner && (
        <button
          aria-label={saved ? "Remove from saved" : "Save listing"}
          aria-pressed={saved}
          aria-busy={saving}
          disabled={saving}
          onClick={toggleSaved}
          className="absolute right-1.5 top-1.5 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#111511] shadow-sm transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
        >
          <Bookmark className={`h-[18px] w-[18px] ${saved ? "fill-[#237A45] text-[#237A45]" : ""}`} />
        </button>
      )}
    </article>
  );
}
