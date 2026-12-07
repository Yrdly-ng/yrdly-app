"use client";

import { useEffect, useMemo, useState } from "react";
import { Navigation, Plus, Search, ShoppingBag, SlidersHorizontal, X } from "lucide-react";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { EmptyState } from "@/components/ui/empty-state";
import { CategoryIcon } from "@/components/discovery/CategoryIcon";
import { useRouter } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import type { Post } from "@/types/index";
import { useLocation } from "@/contexts/LocationContext";
import { LocationChip } from "@/components/location/LocationChip";
import { MarketplaceCreatorOnboarding } from "./MarketplaceCreatorOnboarding";
import { MarketplaceItemCard } from "./MarketplaceItemCard";
import {
  discoverListings,
  MARKETPLACE_BUDGETS,
  MARKETPLACE_CATEGORIES,
  type MarketplaceBudget,
  type MarketplaceSort,
} from "@/lib/marketplace/discovery";

interface MarketplaceScreenProps {
  onItemClick?: (item: Post) => void;
  onMessageSeller?: (item: Post) => void;
  /** Inside Explore, which already titles the page. */
  embedded?: boolean;
}

const pillClass =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const gridClass =
  "grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] sm:gap-x-4";
const SORT_OPTIONS: { value: MarketplaceSort; label: string }[] = [
  { value: "newest", label: "Newest" },
  { value: "price-low", label: "Price: low to high" },
  { value: "price-high", label: "Price: high to low" },
];

export function MarketplaceScreen({
  onItemClick,
  embedded = false,
}: MarketplaceScreenProps) {
  const { profile } = useAuth();
  const { activeFilter, userProfileLocation, setGlobalFilter, displayLabel } =
    useLocation();
  const filterState = activeFilter?.state;
  const filterLga = activeFilter?.lga;
  const filterWard = activeFilter?.ward;
  const router = useRouter();
  const [items, setItems] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeCategory, setActiveCategory] = useState("All Items");
  const [budget, setBudget] = useState<MarketplaceBudget>("all");
  const [sort, setSort] = useState<MarketplaceSort>("newest");
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const nearHome =
    !!userProfileLocation?.state &&
    !!userProfileLocation?.lga &&
    filterState === userProfileLocation.state &&
    filterLga === userProfileLocation.lga &&
    !filterWard;
  const activeFilterCount = (budget !== "all" ? 1 : 0) + (sort !== "newest" ? 1 : 0);
  const hasFilters =
    !!searchTerm || activeCategory !== "All Items" || budget !== "all";

  const handleCreateItem = () => {
    if (!profile?.phone_verified) {
      router.push("/verify-phone");
    } else if (
      (profile as typeof profile & { onboarded_marketplace?: boolean })
        ?.onboarded_marketplace
    ) {
      router.push("/marketplace/create");
    } else {
      setOnboardingOpen(true);
    }
  };

  useEffect(() => {
    let current = true;
    setLoading(true);
    setLoadError(false);
    const fetchItems = async () => {
      try {
        let query = supabase
          .from("posts")
          .select(
            "*, user:public_profiles!posts_user_id_fkey(id, name, avatar_url, phone_verified)",
          )
          .in("category", ["For Sale", "Giveaway"])
          .eq("is_sold", false);
        if (filterState) query = query.eq("state", filterState);
        if (filterLga) query = query.eq("lga", filterLga);
        if (filterWard) query = query.eq("ward", filterWard);
        const { data, error } = await query.order("created_at", {
          ascending: false,
        });
        if (error) throw error;
        if (current) { const blockedUsers = (profile as (typeof profile & { blocked_users?: string[] }) | null)?.blocked_users || []; setItems((data || []).filter((item) => !blockedUsers.includes(item.user_id))); }
      } catch {
        if (current) {
          setItems([]);
          setLoadError(true);
        }
      } finally {
        if (current) setLoading(false);
      }
    };
    void fetchItems();
    return () => {
      current = false;
    };
  }, [filterState, filterLga, filterWard, retry, profile]);

  const filteredItems = useMemo(
    () =>
      discoverListings(items, {
        search: searchTerm,
        category: activeCategory,
        budget,
        sort,
      }),
    [items, searchTerm, activeCategory, budget, sort],
  );

  const resetFilters = () => {
    setSearchTerm("");
    setActiveCategory("All Items");
    setBudget("all");
    setSort("newest");
  };

  return (
    <div className="w-full space-y-4 pb-8 font-yrdly-body">
      <header className="space-y-3">
        <div className={embedded ? "sr-only" : "flex items-center justify-between gap-3"}>
          <h1 className="font-yrdly-display text-2xl font-bold tracking-tight text-foreground">
            Marketplace
          </h1>
          {!embedded && (
          <button
            type="button"
            onClick={handleCreateItem}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Sell
          </button>
          )}
        </div>
        <div className="flex items-center gap-2">
        <div
          role="search"
          aria-label="Marketplace"
          className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl bg-[var(--surface-container)] px-3 focus-within:ring-2 focus-within:ring-primary"
        >
          <Search className="h-5 w-5 shrink-0 text-[var(--yrdly-label)]" aria-hidden="true" />
          <label htmlFor="marketplace-search" className="sr-only">
            Search marketplace
          </label>
          <input
            id="marketplace-search"
            type="search"
            placeholder="Search listings nearby"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            className="h-full w-full min-w-0 bg-transparent text-base text-foreground outline-none placeholder:text-[var(--yrdly-label)] [&::-webkit-search-cancel-button]:appearance-none"
          />
          {searchTerm && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearchTerm("");
                document.getElementById("marketplace-search")?.focus();
              }}
              className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--yrdly-label)] hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
        {embedded && (
          <button
            type="button"
            onClick={handleCreateItem}
            className="inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Sell
          </button>
        )}
        </div>

        {/* One control row: Filters, then categories. Budget, sort and
            "near me" live in the Filters sheet. */}
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-none md:mx-0 md:px-0">
          <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                className={`${pillClass} ${activeFilterCount ? "border-[var(--yrdly-action)] bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]" : "border-[var(--c-border)] bg-card text-foreground"}`}
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                Filters
                {activeFilterCount > 0 && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--yrdly-action)] px-1 text-xs font-bold text-white">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl pb-[calc(env(safe-area-inset-bottom)+1rem)] md:mx-auto md:max-w-lg">
              <SheetHeader className="text-left">
                <SheetTitle className="font-yrdly-display text-lg">Filters</SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-6">
                <fieldset>
                  <legend className="mb-2 text-sm font-semibold text-foreground">Area</legend>
                  <div className="flex flex-wrap items-center gap-2">
                    <LocationChip />
                    {userProfileLocation?.state && userProfileLocation?.lga && (
                      <button
                        type="button"
                        aria-pressed={nearHome}
                        onClick={() =>
                          setGlobalFilter({
                            state: userProfileLocation.state,
                            lga: userProfileLocation.lga,
                          })
                        }
                        className={`${pillClass} ${nearHome ? "border-[var(--yrdly-action)] bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]" : "border-[var(--c-border)] bg-card text-foreground"}`}
                      >
                        <Navigation className="h-4 w-4" aria-hidden="true" /> Near home
                      </button>
                    )}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="mb-2 text-sm font-semibold text-foreground">Price</legend>
                  <div className="flex flex-wrap gap-2">
                    {MARKETPLACE_BUDGETS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={budget === option.value}
                        onClick={() => setBudget(option.value)}
                        className={`${pillClass} ${budget === option.value ? "border-[var(--yrdly-action)] bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]" : "border-[var(--c-border)] bg-card text-foreground"}`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="mb-2 text-sm font-semibold text-foreground">Sort by</legend>
                  <div className="flex flex-wrap gap-2">
                    {SORT_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={sort === option.value}
                        onClick={() => setSort(option.value)}
                        className={`${pillClass} ${sort === option.value ? "border-[var(--yrdly-action)] bg-[var(--yrdly-lime-tint)] text-[var(--yrdly-action)]" : "border-[var(--c-border)] bg-card text-foreground"}`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setBudget("all");
                      setSort("newest");
                    }}
                    className="h-12 flex-1 rounded-full border border-[var(--c-border)] text-sm font-semibold text-foreground"
                  >
                    Reset
                  </button>
                  <SheetClose asChild>
                    <button type="button" className="h-12 flex-[2] rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                      Show {filteredItems.length} {filteredItems.length === 1 ? "listing" : "listings"}
                    </button>
                  </SheetClose>
                </div>
              </div>
            </SheetContent>
          </Sheet>

          <div role="group" aria-label="Listing categories" className="flex gap-2">
            {MARKETPLACE_CATEGORIES.map((category) => (
              <button
                key={category.label}
                type="button"
                aria-pressed={activeCategory === category.label}
                onClick={() => setActiveCategory(category.label)}
                className={`${pillClass} ${activeCategory === category.label ? "border-[#111511] bg-[#111511] text-white dark:border-white dark:bg-white dark:text-[#111511]" : "border-[var(--c-border)] bg-card text-foreground hover:border-[var(--yrdly-action)]/50"}`}
              >
                <CategoryIcon
                  category={category.label}
                  size={16}
                  className="shrink-0"
                />
                {category.label === "All Items" ? "All" : category.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <section aria-label="Marketplace listings" aria-busy={loading} className="space-y-3">
        <div className="flex min-h-8 items-center justify-between gap-2">
          <p role="status" className="min-w-0 truncate text-sm text-[var(--yrdly-label)]">
            {loading
              ? "Finding listings…"
              : loadError
                ? "Listings unavailable"
                : `${filteredItems.length} ${filteredItems.length === 1 ? "listing" : "listings"} in ${displayLabel}`}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-10 shrink-0 rounded-lg px-2 text-sm font-semibold text-[var(--yrdly-action)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Clear all
            </button>
          )}
        </div>
        {loading ? (
          <div className={gridClass}>
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="space-y-2">
                <Skeleton className="aspect-square w-full rounded-xl" />
                <Skeleton className="h-5 w-20 rounded-md" />
                <Skeleton className="h-4 w-full rounded-md" />
                <Skeleton className="h-3.5 w-2/3 rounded-md" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-2xl border border-border bg-card px-5 py-10 text-center"
          >
            <h2 className="text-lg font-semibold text-foreground">
              Couldn’t load listings
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Check your connection and try again.
            </p>
            <button
              type="button"
              onClick={() => setRetry((value) => value + 1)}
              className="mt-4 min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Try again
            </button>
          </div>
        ) : filteredItems.length ? (
          <div className={gridClass}>
            {filteredItems.map((item) => (
              <MarketplaceItemCard
                key={item.id}
                item={item}
                onPress={onItemClick ? () => onItemClick(item) : undefined}

              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<ShoppingBag className="h-7 w-7" aria-hidden="true" />}
            title={hasFilters ? "No matching listings" : "Nothing for sale here yet"}
            body={
              hasFilters
                ? "Try another search, category or price, or widen your area."
                : "Be the first to list something your neighbours might love."
            }
            action={
              hasFilters
                ? { label: "Show all listings", onClick: resetFilters }
                : { label: "Sell something", onClick: handleCreateItem }
            }
          />
        )}
      </section>
      <MarketplaceCreatorOnboarding
        isOpen={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onContinue={() => router.push("/marketplace/create")}
      />
    </div>
  );
}
