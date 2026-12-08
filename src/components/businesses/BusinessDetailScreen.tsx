"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  ArrowLeft,
  Star,
  MapPin,
  Clock,
  Phone,
  Mail,
  MessageCircle,
  Heart,
  MoreVertical,
  Edit,
  Trash2,
  Plus,
  Package,
  ShoppingCart,
  Minus,
  X,
} from "lucide-react";
import { ShareIcon } from "@/components/icons/ShareIcon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import type { Business, CatalogItem } from "@/types/index";
import { useState, useEffect } from "react";
import { supabase } from "@/lib/supabase/supabase";
import { useAuth } from "@/hooks/use-supabase-auth";
import Image from "next/image";
import { shortenAddress } from "@/lib/shared/utils";
import { CATALOG_ITEM_COLUMNS } from "@/lib/marketplace/package-sizes";
import { CreateCatalogItemDialog } from "@/components/catalog/CreateCatalogItemDialog";
import { CreateBusinessDialog } from "@/components/businesses/CreateBusinessDialog";
import { CatalogService } from "@/lib/catalog/catalog-service";
import { ReviewService } from "@/lib/reviews/review-service";
import { WriteBusinessReviewDialog } from "@/components/reviews/WriteBusinessReviewDialog";
import { useToast } from "@/hooks/use-toast";
import { useRouter } from "next/navigation";
import { useServiceOfferings } from "@/hooks/use-bookings";
import {
  getBusinessModeLabel,
  getBusinessLogo,
  isCatalogItemAvailable,
  getBusinessCatalogItems,
  getCatalogItemImage,
  shouldShowBusinessCatalog,
} from "@/lib/businesses/presentation";
import { GetDirectionsLink } from "@/components/location/GetDirectionsLink";
import { BOTTOM_NAV_CLEARANCE } from "@/components/layout/BottomNav";
import { useBusinessCart } from "@/hooks/use-business-cart";
import { BusinessOrdersPanel } from "@/components/businesses/BusinessOrdersPanel";
import { DeliveryOptions, type Fulfilment } from "@/components/escrow/DeliveryOptions";
import { deliveryEnabledClient } from "@/lib/marketplace/package-sizes";
import { formatKobo } from "@/lib/marketplace/delivery-total";

const deliveryPaymentOpen = process.env.NEXT_PUBLIC_SHIPBUBBLE_DELIVERY_PAYMENT_ENABLED === "true";

interface BusinessDetailScreenProps {
  business: Business;
  onBack: () => void;
  onBusinessUpdated: () => void;
  onBusinessDeleted: () => void;
  onMessageOwner: (business: Business, item?: CatalogItem) => void;
  onViewCatalogItem: (item: CatalogItem) => void;
}

export function BusinessDetailScreen({
  business,
  onBack,
  onBusinessUpdated,
  onBusinessDeleted,
  onMessageOwner,
  onViewCatalogItem,
}: BusinessDetailScreenProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState(
    business.mode === "service" ? "services" : "catalog",
  );
  const {
    offerings,
    loading: servicesLoading,
    error: servicesError,
    refresh: refreshServices,
  } = useServiceOfferings(business.id);
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [reviewsError, setReviewsError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [showOutOfStock, setShowOutOfStock] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);
  const [isEditBusinessOpen, setIsEditBusinessOpen] = useState(false);
  const [isDeleteBusinessOpen, setIsDeleteBusinessOpen] = useState(false);
  const [isDeletingBusiness, setIsDeletingBusiness] = useState(false);
  const [isFavorited, setIsFavorited] = useState(false);
  const [favoriteLoading, setFavoriteLoading] = useState(false);
  const [hasReviewed, setHasReviewed] = useState(false);
  const { user } = useAuth();
  const { toast } = useToast();
  const businessCart = useBusinessCart(business.id);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartFulfilment, setCartFulfilment] = useState<Fulfilment>({ method: "meetup", quote: null });
  const cartDelivery = deliveryEnabledClient && cartFulfilment.method === "delivery";
  const cartPaymentBlocked = cartDelivery && (!deliveryPaymentOpen || !cartFulfilment.quote);
  const cartContents = businessCart.items.map((entry) => `${entry.catalog_item_id}:${entry.quantity}`).join(",");
  const isOwner = user?.id === business.owner_id;
  const reviewCount = reviews.length;
  const averageRating =
    reviewCount > 0
      ? reviews.reduce((sum, r) => sum + (r.rating || 0), 0) / reviewCount
      : 0;

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "reviews") {
      setActiveTab("reviews");
    } else if (business.mode === "service" || business.mode === "both") {
      setActiveTab("services");
    }
  }, [business.mode, catalogItems.length, catalogError]);

  useEffect(() => {
    const fetchCatalogItems = async () => {
      setCatalogError("");
      try {
        const { data, error } = await supabase
          .from("catalog_items")
          .select(CATALOG_ITEM_COLUMNS)
          .eq("business_id", business.id)
          .order("created_at", { ascending: false });

        if (error) {
          setCatalogError("We couldn’t load the products. Please try again.");
        } else {
          setCatalogItems((data || []) as CatalogItem[]);
        }
      } catch (error) {
        setCatalogError("We couldn’t load the products. Please try again.");
      }
    };

    const fetchReviews = async () => {
      setReviewsError("");
      try {
        const { data, error } = await supabase
          .from("business_reviews")
          .select(
            `
            *,
            users:public_profiles!business_reviews_user_id_fkey(
              name,
              avatar_url
            )
          `,
          )
          .eq("business_id", business.id)
          .order("created_at", { ascending: false });

        if (error) {
          setReviewsError("We couldn’t load the reviews. Please try again.");
        } else {
          setReviews(data || []);
        }
      } catch (error) {
        setReviewsError("We couldn’t load the reviews. Please try again.");
      } finally {
        setLoading(false);
      }
    };

    const fetchFavoriteStatus = async () => {
      if (!user) {
        setIsFavorited(false);
        return;
      }
      try {
        const { data, error } = await supabase
          .from("business_favorites")
          .select("id")
          .eq("business_id", business.id)
          .eq("user_id", user.id)
          .maybeSingle();

        if (!error) setIsFavorited(!!data);
      } catch (error) {
        setIsFavorited(false);
      }
    };

    const fetchReviewEligibility = async () => {
      if (!user || user.id === business.owner_id) {
        setHasReviewed(false);
        return;
      }
      try {
        const reviewed = await ReviewService.hasUserReviewedBusiness(
          user.id,
          business.id,
        );
        setHasReviewed(reviewed);
      } catch (error) {
        console.error("Could not verify business review eligibility:", error);
        setHasReviewed(true);
      }
    };

    fetchCatalogItems();
    fetchReviews();
    fetchFavoriteStatus();
    fetchReviewEligibility();
  }, [business.id, business.owner_id, user, loadAttempt]);

  const handleToggleFavorite = async () => {
    if (!user) {
      toast({
        title: "Sign in required",
        description: "Log in to save businesses to your favorites.",
        variant: "destructive",
      });
      return;
    }
    setFavoriteLoading(true);
    try {
      if (isFavorited) {
        const { error } = await supabase
          .from("business_favorites")
          .delete()
          .eq("business_id", business.id)
          .eq("user_id", user.id);
        if (error) throw error;
        setIsFavorited(false);
      } else {
        const { error } = await supabase
          .from("business_favorites")
          .insert({ business_id: business.id, user_id: user.id });
        if (error) throw error;
        setIsFavorited(true);
      }
    } catch (error) {
      console.error("Error toggling favorite:", error);
      toast({
        title: "Error",
        description: "Failed to update favorites. Please try again.",
        variant: "destructive",
      });
    } finally {
      setFavoriteLoading(false);
    }
  };

  const handleReviewSuccess = async () => {
    setHasReviewed(true);
    const { data } = await supabase
      .from("business_reviews")
      .select(
        `*, users:public_profiles!business_reviews_user_id_fkey(name, avatar_url)`,
      )
      .eq("business_id", business.id)
      .order("created_at", { ascending: false });
    setReviews(data || []);
  };

  const handleCall = () => {
    if (business.phone) {
      window.open(`tel:${business.phone}`, "_self");
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: business.name,
          text: business.description,
          url: window.location.href,
        });
      } catch (error) {}
    } else {
      // Fallback to clipboard
      navigator.clipboard.writeText(window.location.href);
    }
  };

  const refreshCatalog = async () => {
    try {
      // Keep browser reads on the approved public projection. RLS exposes
      // the owner's pending rows without granting access to moderation metadata.
      const { data, error } = await supabase
        .from("catalog_items")
        .select(CATALOG_ITEM_COLUMNS)
        .eq("business_id", business.id)
        .order("created_at", { ascending: false });

      if (error) throw error;
      setCatalogItems((data || []) as CatalogItem[]);
    } catch (error) {
      console.error("Error refreshing catalog:", error);
    }
  };

  const handleToggleStock = async (itemId: string, currentStock: boolean) => {
    const item = catalogItems.find((entry) => entry.id === itemId);
    if (
      !currentStock &&
      item &&
      (item.quantity ?? item.inventory_count ?? 1) <= 0
    ) {
      toast({
        title: "Restock item",
        description:
          "Enter the available quantity to put this item back in stock.",
      });
      return;
    }
    try {
      await CatalogService.toggleStockStatus(
        itemId,
        business.id,
        !currentStock,
      );
      await refreshCatalog();
      toast({
        title: "Success",
        description: `Item marked as ${!currentStock ? "in stock" : "out of stock"}`,
      });
    } catch (error) {
      console.error("Error toggling stock:", error);
      toast({
        title: "Error",
        description: "Failed to update stock status",
        variant: "destructive",
      });
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await CatalogService.deleteCatalogItem(itemId, business.id);
      await refreshCatalog();
      setItemToDelete(null);
      toast({
        title: "Success",
        description: "Item deleted successfully",
      });
    } catch (error) {
      console.error("Error deleting item:", error);
      toast({
        title: "Error",
        description: "Failed to delete item",
        variant: "destructive",
      });
    }
  };

  const handleDeleteBusiness = async () => {
    if (!user || !isOwner) return;
    setIsDeletingBusiness(true);
    try {
      const { data, error } = await supabase
        .from("businesses")
        .update({ is_active: false })
        .eq("id", business.id)
        .eq("owner_id", user.id)
        .select("id")
        .maybeSingle();

      if (error) throw error;
      if (!data)
        throw new Error(
          "Business not found or you do not have permission to delete it.",
        );

      toast({
        title: "Business deleted",
        description: "This business is no longer visible to customers.",
      });
      setIsDeleteBusinessOpen(false);
      onBusinessDeleted();
    } catch (error) {
      console.error("Error deleting business:", error);
      toast({
        title: "Error",
        description: "Failed to delete business.",
        variant: "destructive",
      });
    } finally {
      setIsDeletingBusiness(false);
    }
  };

  const handleAddToCart = async (item: CatalogItem) => {
    if (!user) {
      toast({ title: "Sign in required", description: "Log in to add products to your cart." });
      return;
    }
    try {
      await businessCart.add(item.id);
      toast({ title: "Added to cart", description: item.title });
    } catch (error: any) {
      toast({ title: "Could not add item", description: error?.message || "Please try again.", variant: "destructive" });
    }
  };

  const handleBusinessCartCheckout = async () => {
    if (!user) {
      toast({ title: "Sign in required", description: "Log in to check out." });
      return;
    }
    if (!businessCart.cartId || !businessCart.count || businessCart.checkingOut || cartPaymentBlocked) return;
    const deliveryQuoteToken = cartDelivery ? cartFulfilment.quote?.token : undefined;
    businessCart.setCheckingOut(true);
    let checkoutWidgetOpened = false;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again.");
      const response = await fetch("/api/business-cart/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ cartId: businessCart.cartId, ...(deliveryQuoteToken ? { deliveryQuoteToken } : {}) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start checkout.");
      if (result.alreadyPaid) {
        toast({ title: "Order already paid", description: "Opening your order details." });
        router.push(`/transactions/${result.transactionId}`);
        return;
      }
      const publicKey = process.env.NEXT_PUBLIC_PAYLUK_PUBLIC_KEY;
      if (!publicKey || !result.paylukPaymentToken || !result.buyerPaylukId) throw new Error("Secure payment is not configured.");
      const { initEscrowCheckout, pay } = await import("payluk-escrow-inline-checkout");
      initEscrowCheckout({ publicKey });

      // Payluk's documented callback contains paymentId/reference, not a
      // guaranteed status field. Treat every callback as a signal to verify
      // with our server; only the server's Payluk API check can confirm payment.
      let paymentConfirmed = false;
      let verificationInFlight: Promise<void> | null = null;
      const verifyBusinessOrder = (): Promise<void> => {
        if (paymentConfirmed) return Promise.resolve();
        if (verificationInFlight) return verificationInFlight;
        verificationInFlight = (async () => {
          try {
            const verification = await fetch("/api/payment/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
              body: JSON.stringify({ txRef: result.transactionId }),
            });
            const verified = await verification.json();
            if (verification.ok && verified.success) {
              paymentConfirmed = true;
              toast({ title: "Payment confirmed", description: "Your business order has been placed." });
              router.push(`/transactions/${result.transactionId}`);
            } else {
              toast({ title: "Payment awaiting confirmation", description: "Your order is saved. Check its status before paying again.", variant: "destructive" });
            }
          } catch {
            toast({ title: "Payment awaiting confirmation", description: "Your order is saved. Check its status before paying again.", variant: "destructive" });
          }
        })().finally(() => {
          verificationInFlight = null;
        });
        return verificationInFlight;
      };

      await pay({
        paymentToken: result.paylukPaymentToken,
        reference: `yrdly-${result.transactionId}-${crypto.randomUUID()}`,
        redirectUrl: `${window.location.origin}/transactions/${result.transactionId}`,
        brand: "Yrdly",
        customerId: result.buyerPaylukId,
        callback: async () => {
          await verifyBusinessOrder();
        },
        onClose: async () => {
          if (!paymentConfirmed) await verifyBusinessOrder();
          businessCart.setCheckingOut(false);
        },
      } as any);
      // The SDK promise resolves when the widget opens, not when payment ends.
      // Keep checkout disabled until its onClose callback runs.
      checkoutWidgetOpened = true;
    } catch (error: any) {
      toast({ title: "Checkout could not start", description: error?.message || "Please try again.", variant: "destructive" });
      await businessCart.reload();
    } finally {
      if (!checkoutWidgetOpened) businessCart.setCheckingOut(false);
    }
  };

  const filteredCatalogItems = getBusinessCatalogItems(
    catalogItems,
    isOwner,
    showOutOfStock,
  );
  const showCatalogTab = shouldShowBusinessCatalog(
    business.mode,
    catalogItems.length,
    Boolean(catalogError),
  );

  const coverUrl: string | null =
    business.cover_image ||
    (business as any).cover_url ||
    (business as any).banner_url ||
    (business as any).banner ||
    business.image_urls?.[0] ||
    null;
  const locationText =
    typeof business.location === "string"
      ? business.location
      : business.location?.address ||
        [business.lga, business.state].filter(Boolean).join(", ") ||
        "Location not specified";

  return (
    <div className="mx-auto flex min-h-full max-w-6xl flex-col bg-background font-yrdly-body text-foreground pb-16 lg:py-4">
      {/* Header with cover image */}
      <div className="relative">
        <div className="relative h-44 sm:h-64 sm:rounded-2xl overflow-hidden bg-[radial-gradient(120%_90%_at_20%_10%,#EAF7E6_0%,#D3EFCB_45%,#B6E3AC_100%)] dark:bg-[radial-gradient(120%_90%_at_20%_10%,#1C2A1F_0%,#16301E_60%,#123A20_100%)]">
          {coverUrl && (
            <Image
              src={coverUrl}
              alt=""
              fill
              sizes="(max-width: 1152px) 100vw, 1152px"
              className="object-cover"
              priority
            />
          )}
          {coverUrl && <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/35 to-transparent" />}
        </div>

        <div className="absolute inset-x-3 top-3 flex items-center justify-between pt-[env(safe-area-inset-top)]">
          <button
            type="button"
            aria-label="Back"
            onClick={onBack}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#111511] shadow-sm"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            aria-label="Share"
            onClick={handleShare}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#111511] shadow-sm"
          >
            <ShareIcon className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* Business logo */}
        <div className="absolute -bottom-9 left-4 sm:left-6">
          <div className="flex h-[76px] w-[76px] items-center justify-center overflow-hidden rounded-2xl border-4 border-background bg-[var(--yrdly-lime-tint)] shadow-sm">
            {getBusinessLogo(business) ? (
              <Image
                src={getBusinessLogo(business)!}
                alt=""
                width={76}
                height={76}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="font-yrdly-display text-3xl font-bold text-[var(--yrdly-action)]">
                {business.name.charAt(0).toUpperCase()}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Business info */}
      <div className="px-4 pb-5 pt-12 space-y-4 sm:px-6">
        <div>
          <h1 className="font-yrdly-display text-[26px] sm:text-3xl font-bold leading-tight tracking-tight text-foreground break-words">
            {business.name}
          </h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--yrdly-label)]">
            <span>{business.category}</span>
            <span aria-hidden="true">·</span>
            <span>{getBusinessModeLabel(business.mode)}</span>
            <span aria-hidden="true">·</span>
            {reviewCount ? (
              <button type="button" onClick={() => setActiveTab("reviews")} className="inline-flex items-center gap-1 font-semibold text-foreground">
                <Star className="w-4 h-4 fill-[#E8A317] text-[#E8A317]" />
                {averageRating.toFixed(1)}
                <span className="font-normal text-[var(--yrdly-label)]">({reviewCount})</span>
              </button>
            ) : (
              <span>New on Yrdly</span>
            )}
            {(business as Business & { phone_verified?: boolean }).phone_verified === true && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-[var(--yrdly-action)]">
                  <Phone size={13} aria-hidden="true" /> Verified
                </span>
              </>
            )}
          </p>
        </div>

        <ul className="space-y-2 text-sm">
          {business.hours && (
            <li className="flex items-center gap-2 text-foreground/90">
              <Clock className="w-4 h-4 shrink-0 text-[var(--yrdly-label)]" />
              <span>{business.hours}</span>
            </li>
          )}
          <li className="flex items-start gap-2 text-foreground/90">
            <MapPin className="mt-0.5 w-4 h-4 shrink-0 text-[var(--yrdly-label)]" />
            <span className="min-w-0 flex-1" title={locationText}>
              {shortenAddress(locationText, 60)}
            </span>
          </li>
        </ul>
        <GetDirectionsLink target={{ type: "business", id: business.id }} />

        {/* One action row */}
        {!isOwner && (
          <div className="flex gap-2">
            <Button
              className="h-12 flex-1 rounded-full bg-primary text-[15px] font-semibold text-primary-foreground hover:bg-primary/90"
              onClick={() => onMessageOwner(business)}
            >
              <MessageCircle className="w-[18px] h-[18px] mr-2" />
              Message
            </Button>
            <Button
              variant="outline"
              className="h-12 flex-1 rounded-full border-[var(--c-border)] text-[15px] font-semibold"
              onClick={handleCall}
              disabled={!business.phone}
            >
              <Phone className="w-[18px] h-[18px] mr-2" />
              Call
            </Button>
            <Button
              aria-label={isFavorited ? "Remove from saved" : "Save business"}
              aria-pressed={isFavorited}
              variant="outline"
              className="h-12 w-12 shrink-0 rounded-full border-[var(--c-border)] p-0"
              onClick={handleToggleFavorite}
              disabled={favoriteLoading}
            >
              <Heart className={`w-5 h-5 ${isFavorited ? "fill-[#237A45] text-[#237A45]" : ""}`} />
            </Button>
          </div>
        )}

        {/* Owner tools, compact */}
        {isOwner && (
          <div className="rounded-2xl border border-[var(--c-border)] bg-card p-3">
            <p className="mb-2 text-[13px] font-semibold text-[var(--yrdly-label)]">Your business</p>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5 [&>button]:h-10 [&>button]:shrink-0 [&>button]:rounded-full [&>button]:text-sm">
              <Button variant="outline" onClick={() => setIsEditBusinessOpen(true)}>
                <Edit className="w-4 h-4 mr-1.5" /> Edit
              </Button>
              {(business.mode === "service" || business.mode === "both") && (
                <Button variant="outline" onClick={() => router.push(`/businesses/${business.id}/bookings`)}>
                  Bookings
                </Button>
              )}
              {(business.mode === "service" || business.mode === "both") && (
                <Button variant="outline" onClick={() => router.push(`/businesses/${business.id}/manage-services`)}>
                  Services
                </Button>
              )}
              <Button variant="outline" onClick={() => router.push(`/businesses/${business.id}/manage-availability`)}>
                Availability
              </Button>
              <Button variant="ghost" className="text-[#C4161C] hover:bg-[#C4161C]/10 hover:text-[#C4161C]" onClick={() => setIsDeleteBusinessOpen(true)}>
                <Trash2 className="w-4 h-4 mr-1.5" /> Delete
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="flex-1 flex flex-col"
      >
        <TabsList className="sticky top-0 z-20 h-auto w-full justify-start gap-5 overflow-x-auto rounded-none border-b border-[var(--c-border)] bg-background px-4 py-0 sm:px-6">
          {showCatalogTab && (
            <TabsTrigger
              value="catalog"
              className="-mb-px min-h-12 rounded-none border-b-2 border-transparent bg-transparent px-0 text-[15px] font-semibold text-[var(--yrdly-label)] shadow-none data-[state=active]:border-[var(--yrdly-action)] data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
            >
              Products
            </TabsTrigger>
          )}
          {(business.mode === "service" || business.mode === "both") && (
            <TabsTrigger
              value="services"
              className="-mb-px min-h-12 rounded-none border-b-2 border-transparent bg-transparent px-0 text-[15px] font-semibold text-[var(--yrdly-label)] shadow-none data-[state=active]:border-[var(--yrdly-action)] data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
            >
              Services
            </TabsTrigger>
          )}
          <TabsTrigger
            value="about"
            className="-mb-px min-h-12 rounded-none border-b-2 border-transparent bg-transparent px-0 text-[15px] font-semibold text-[var(--yrdly-label)] shadow-none data-[state=active]:border-[var(--yrdly-action)] data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
          >
            About
          </TabsTrigger>
          <TabsTrigger
            value="reviews"
            className="-mb-px min-h-12 rounded-none border-b-2 border-transparent bg-transparent px-0 text-[15px] font-semibold text-[var(--yrdly-label)] shadow-none data-[state=active]:border-[var(--yrdly-action)] data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
          >
            Reviews
          </TabsTrigger>
        </TabsList>

        <div className="flex-1">
          {showCatalogTab && (
            <TabsContent value="catalog" className="p-4 mt-0">
              {/* Owner Controls */}
              {isOwner && (
                <div className="mb-4 space-y-3">
                  <CreateCatalogItemDialog
                    businessCategory={business.category}
                    businessId={business.id}
                    onSuccess={refreshCatalog}
                  >
                    <Button className="w-full">
                      <Plus className="mr-2 h-4 w-4" />
                      Add Catalog Item
                    </Button>
                  </CreateCatalogItemDialog>

                  {catalogItems.length > 0 && (
                    <div className="flex items-center justify-between p-3 border rounded-lg">
                      <span className="text-sm font-medium">
                        Show Out of Stock Items
                      </span>
                      <Switch
                        checked={showOutOfStock}
                        onCheckedChange={setShowOutOfStock}
                      />
                    </div>
                  )}
                </div>
              )}

              {catalogError ? (
                <div
                  role="alert"
                  className="rounded-2xl border border-destructive/30 p-5"
                >
                  {catalogError}
                  <Button
                    variant="outline"
                    className="ml-3"
                    onClick={() => setLoadAttempt((value) => value + 1)}
                  >
                    Try again
                  </Button>
                </div>
              ) : loading ? (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                  {[...Array(4)].map((_, i) => (
                    <Card key={i} className="overflow-hidden">
                      <div className="aspect-square bg-muted animate-pulse" />
                      <div className="p-3 space-y-2">
                        <div className="h-4 bg-muted rounded animate-pulse" />
                        <div className="h-6 bg-muted rounded animate-pulse" />
                      </div>
                    </Card>
                  ))}
                </div>
              ) : filteredCatalogItems.length > 0 ? (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredCatalogItems.map((item) => (
                    <Card
                      key={item.id}
                      className="overflow-hidden rounded-3xl border-border transition-colors hover:border-primary/50 relative"
                    >
                      <div
                        className="relative aspect-square bg-muted cursor-pointer"
                        onClick={() => !isOwner && onViewCatalogItem(item)}
                      >
                        <Image
                          src={getCatalogItemImage(item.images)}
                          alt={item.title}
                          width={200}
                          height={200}
                          className="w-full h-full object-cover"
                        />
                        {!isCatalogItemAvailable(item) && (
                          <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                            <Badge variant="secondary">Out of Stock</Badge>
                          </div>
                        )}
                      </div>
                      <div className="p-3 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div
                            className="flex-1 cursor-pointer"
                            onClick={() => !isOwner && onViewCatalogItem(item)}
                          >
                            <h4 className="font-semibold text-sm text-foreground truncate">
                              {item.title}
                            </h4>
                            <p className="text-lg font-bold text-primary">
                              ₦{item.price.toLocaleString()}
                            </p>
                          </div>

                          {/* Owner Controls */}
                          {isOwner && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  aria-label="More options"
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <CreateCatalogItemDialog
                                  businessCategory={business.category}
                                  businessId={business.id}
                                  itemToEdit={item}
                                  onSuccess={refreshCatalog}
                                >
                                  <DropdownMenuItem
                                    onSelect={(e) => e.preventDefault()}
                                  >
                                    <Edit className="mr-2 h-4 w-4" />
                                    Edit
                                  </DropdownMenuItem>
                                </CreateCatalogItemDialog>
                                <DropdownMenuItem
                                  onClick={() => setItemToDelete(item.id)}
                                >
                                  <Trash2 className="mr-2 h-4 w-4" />
                                  Delete
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </div>

                        {!isOwner && isCatalogItemAvailable(item) && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="mt-2 w-full"
                            disabled={businessCart.busyItemId === item.id}
                            onClick={() => void handleAddToCart(item)}
                          >
                            <ShoppingCart className="mr-2 h-4 w-4" />
                            {businessCart.busyItemId === item.id ? "Adding..." : "Add to Cart"}
                          </Button>
                        )}

                        {/* Stock Toggle for Owner */}
                        {isOwner && (
                          <div className="flex items-center justify-between pt-2 border-t">
                            <span className="text-xs text-muted-foreground">
                              In Stock
                            </span>
                            <Switch
                              checked={isCatalogItemAvailable(item)}
                              onCheckedChange={() =>
                                handleToggleStock(
                                  item.id,
                                  isCatalogItemAvailable(item),
                                )
                              }
                              className="scale-75"
                            />
                          </div>
                        )}
                      </div>
                    </Card>
                  ))}
                </div>
              ) : (
                <div className="text-center py-12">
                  <Package className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
                  <p className="text-muted-foreground mb-4">
                    {isOwner
                      ? "No catalog items yet. Add your first item to start selling!"
                      : "No catalog items available yet."}
                  </p>
                  {isOwner && (
                    <CreateCatalogItemDialog
                      businessCategory={business.category}
                      businessId={business.id}
                      onSuccess={refreshCatalog}
                    >
                      <Button>
                        <Plus className="mr-2 h-4 w-4" />
                        Add First Item
                      </Button>
                    </CreateCatalogItemDialog>
                  )}
                </div>
              )}

              {!isOwner && businessCart.count > 0 && (
                // Pinned to the screen (above the phone tab bar) so the cart is always in reach,
                // not only after scrolling past the whole catalog.
                <>
                  <div aria-hidden="true" className="h-28" />
                  <div
                    className="fixed inset-x-3 z-40 mx-auto max-w-2xl rounded-2xl border border-primary/30 bg-card shadow-xl lg:bottom-4"
                    style={{ bottom: BOTTOM_NAV_CLEARANCE }}
                  >
                    {cartOpen && (
                      <div className="max-h-[40vh] space-y-2 overflow-y-auto border-b border-border p-4">
                    {businessCart.items.map((entry) => (
                      <div key={entry.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="min-w-0 truncate">{entry.catalog_items?.title} × {entry.quantity}</span>
                        <div className="flex items-center gap-1">
                          <button aria-label="Decrease quantity" className="rounded border p-1" onClick={() => void (entry.quantity <= 1 ? businessCart.remove(entry.catalog_item_id) : businessCart.changeQuantity(entry.catalog_item_id, entry.quantity - 1)).catch((e) => toast({ title: "Cart update failed", description: e.message, variant: "destructive" }))}><Minus className="h-3 w-3" /></button>
                          <button aria-label="Increase quantity" className="rounded border p-1" onClick={() => void businessCart.changeQuantity(entry.catalog_item_id, entry.quantity + 1).catch((e) => toast({ title: "Cart update failed", description: e.message, variant: "destructive" }))}><Plus className="h-3 w-3" /></button>
                          <button aria-label="Remove item" className="rounded border p-1" onClick={() => void businessCart.remove(entry.catalog_item_id).catch((e) => toast({ title: "Cart update failed", description: e.message, variant: "destructive" }))}><X className="h-3 w-3" /></button>
                        </div>
                      </div>
                    ))}
                        {deliveryEnabledClient && businessCart.cartId ? (
                          <div className="pt-2">
                            <DeliveryOptions cartId={businessCart.cartId} resetKey={cartContents}
                              disabled={businessCart.checkingOut} onChange={setCartFulfilment} />
                            {cartDelivery && !deliveryPaymentOpen && (
                              <p className="mt-2 text-xs text-muted-foreground">Paying for delivery is not open yet. Choose meet in person to check out now.</p>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">In-person handover; delivery is arranged separately.</p>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-3 p-3">
                      <button
                        type="button"
                        onClick={() => setCartOpen((open) => !open)}
                        aria-expanded={cartOpen}
                        className="min-w-0 text-left"
                      >
                        <p className="flex items-center gap-2 font-semibold">
                          <ShoppingCart className="h-4 w-4" /> {businessCart.count} item{businessCart.count === 1 ? "" : "s"} · ₦{businessCart.subtotal.toLocaleString()}
                        </p>
                        {cartDelivery && cartFulfilment.quote && (
                          <p className="text-xs text-foreground">
                            + {formatKobo(cartFulfilment.quote.feeKobo)} delivery = {formatKobo(Math.round(businessCart.subtotal * 100) + cartFulfilment.quote.feeKobo)}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">{cartOpen ? "Hide items" : "View cart"} · this business only</p>
                      </button>
                      <Button onClick={() => void handleBusinessCartCheckout()} disabled={businessCart.checkingOut || !businessCart.cartId || cartPaymentBlocked}>
                        {businessCart.checkingOut ? "Starting..." : cartPaymentBlocked && deliveryPaymentOpen ? "Get a quote" : "Checkout"}
                      </Button>
                    </div>
                  </div>
                </>
              )}

              {isOwner && <BusinessOrdersPanel businessId={business.id} />}

              {/* Delete Confirmation Dialog */}
              <AlertDialog
                open={!!itemToDelete}
                onOpenChange={() => setItemToDelete(null)}
              >
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete Catalog Item?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This action cannot be undone. This will permanently delete
                      this catalog item.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() =>
                        itemToDelete && handleDeleteItem(itemToDelete)
                      }
                      className="bg-destructive hover:bg-destructive/90"
                    >
                      Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </TabsContent>
          )}

          {(business.mode === "service" || business.mode === "both") && (
            <TabsContent value="services" className="p-4 mt-0 space-y-3">
              {servicesError ? (
                <div
                  role="alert"
                  className="rounded-2xl border border-destructive/30 p-5"
                >
                  {servicesError}
                  <Button
                    variant="outline"
                    className="ml-3"
                    onClick={() => void refreshServices()}
                  >
                    Try again
                  </Button>
                </div>
              ) : servicesLoading ? (
                <div className="py-12 text-center text-muted-foreground">
                  Loading services...
                </div>
              ) : offerings.length ? (
                offerings.map((service) => (
                  <Card
                    key={service.id}
                    className="rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <h3 className="font-semibold text-foreground">
                        {service.name}
                      </h3>
                      {service.description && (
                        <p className="text-sm text-muted-foreground mt-1">
                          {service.description}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-3 mt-2 text-sm">
                        <span className="text-muted-foreground">
                          {service.duration_minutes} min
                        </span>
                        {service.price != null && (
                          <span className="font-semibold text-primary">
                            {service.price_is_from ? "From " : ""}₦
                            {Number(service.price).toLocaleString()}
                          </span>
                        )}
                      </div>
                    </div>
                    {isOwner ? (
                      <Button
                        variant="outline"
                        onClick={() =>
                          router.push(
                            `/businesses/${business.id}/manage-services`,
                          )
                        }
                      >
                        Edit services
                      </Button>
                    ) : (
                      <Button
                        onClick={() =>
                          router.push(
                            `/bookings/create?businessId=${encodeURIComponent(business.id)}&serviceId=${encodeURIComponent(service.id)}`,
                          )
                        }
                      >
                        Request booking
                      </Button>
                    )}
                  </Card>
                ))
              ) : (
                <div className="text-center py-12">
                  <p className="text-muted-foreground mb-4">
                    {isOwner
                      ? "Add a service so customers can book you."
                      : "No services are listed yet."}
                  </p>
                  {isOwner && (
                    <Button
                      onClick={() =>
                        router.push(
                          `/businesses/${business.id}/manage-services`,
                        )
                      }
                    >
                      Add your first service
                    </Button>
                  )}
                </div>
              )}
            </TabsContent>
          )}

          <TabsContent value="about" className="p-4 mt-0 space-y-4">
            <div>
              <h3 className="font-semibold text-foreground mb-2">About</h3>
              <p className="text-muted-foreground">{business.description}</p>
            </div>

            <div>
              <h3 className="font-semibold text-foreground mb-2">
                Contact Information
              </h3>
              <div className="space-y-2">
                {business.email && (
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-muted-foreground" />
                    <span className="text-muted-foreground">
                      {business.email}
                    </span>
                  </div>
                )}
                {business.phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-muted-foreground" />
                    <span className="text-muted-foreground">
                      {business.phone}
                    </span>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-muted-foreground" />
                  <span
                    className="text-muted-foreground"
                    title={
                      typeof business.location === "string"
                        ? business.location
                        : business.location?.address || "Location not specified"
                    }
                  >
                    {typeof business.location === "string"
                      ? shortenAddress(business.location, 50)
                      : business.location?.address
                        ? shortenAddress(business.location.address, 50)
                        : business.state || business.lga
                          ? [business.lga, business.state]
                              .filter(Boolean)
                              .join(", ")
                          : "Location not specified"}
                  </span>
                </div>
                {business.website && (
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">
                      {business.website}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div>
              <h3 className="font-semibold text-foreground mb-2">
                Business Owner
              </h3>
              <div className="flex items-center gap-3">
                <Avatar className="w-12 h-12">
                  <AvatarImage
                    src={business.owner_avatar || "/placeholder.svg"}
                  />
                  <AvatarFallback>
                    {business.owner_name?.[0] || "O"}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <p className="font-semibold text-foreground">
                    {business.owner_name}
                  </p>
                  <p className="text-sm text-muted-foreground">Owner</p>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="reviews" className="p-4 mt-0 space-y-4">
            {!isOwner && user && !hasReviewed && (
              <WriteBusinessReviewDialog
                businessId={business.id}
                businessName={business.name}
                onSuccess={handleReviewSuccess}
              >
                <Button className="w-full">
                  <Star className="w-4 h-4 mr-2" />
                  Write a Review
                </Button>
              </WriteBusinessReviewDialog>
            )}
            {reviewsError ? (
              <div
                role="alert"
                className="rounded-2xl border border-destructive/30 p-5"
              >
                {reviewsError}
                <Button
                  variant="outline"
                  className="ml-3"
                  onClick={() => setLoadAttempt((value) => value + 1)}
                >
                  Try again
                </Button>
              </div>
            ) : loading ? (
              <div className="space-y-4">
                {[...Array(3)].map((_, i) => (
                  <Card key={i} className="p-4">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 bg-muted rounded-full animate-pulse" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 bg-muted rounded animate-pulse w-1/3" />
                        <div className="h-3 bg-muted rounded animate-pulse w-1/4" />
                        <div className="h-4 bg-muted rounded animate-pulse" />
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            ) : reviews.length > 0 ? (
              reviews.map((review) => (
                <Card key={review.id} className="p-4">
                  <div className="flex items-start gap-3">
                    <Avatar className="w-10 h-10">
                      <AvatarImage
                        src={review.users?.avatar_url || "/placeholder.svg"}
                      />
                      <AvatarFallback>
                        {review.users?.name?.[0] || "U"}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="font-semibold text-foreground">
                          {review.users?.name || "Anonymous"}
                        </p>
                        <div className="flex items-center gap-1">
                          <Star className="w-3 h-3 fill-yellow-400 text-yellow-400" />
                          <span className="text-sm">{review.rating}</span>
                        </div>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {review.comment}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(review.created_at).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                </Card>
              ))
            ) : (
              <div className="text-center py-8">
                <p className="text-muted-foreground">
                  {isOwner
                    ? "Customer reviews will appear here."
                    : "No reviews yet. Be the first to review this business!"}
                </p>
              </div>
            )}
          </TabsContent>
        </div>
      </Tabs>

      <CreateBusinessDialog
        open={isEditBusinessOpen}
        onOpenChange={setIsEditBusinessOpen}
        businessToEdit={business}
        onCreated={onBusinessUpdated}
      />

      <AlertDialog
        open={isDeleteBusinessOpen}
        onOpenChange={setIsDeleteBusinessOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {business.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The business will be removed from customer listings. Its bookings,
              reviews, and business records will be preserved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingBusiness}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteBusiness}
              disabled={isDeletingBusiness}
            >
              {isDeletingBusiness ? "Deleting..." : "Delete Business"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
