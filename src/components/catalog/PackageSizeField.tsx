"use client";

import type { useForm } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { PACKAGE_SIZE_KEYS, PACKAGE_SIZES } from "@/lib/marketplace/package-sizes";

/** Seller's parcel size for YRDLY delivery. Empty means the item is not offered for delivery. */
export function PackageSizeField({ form }: { form: ReturnType<typeof useForm<any>> }) {
  return (
    <FormField
      control={form.control}
      name="delivery_package_size"
      render={({ field }) => (
        <FormItem>
          <FormLabel className="text-muted-foreground">Delivery package size</FormLabel>
          <FormControl>
            <select
              {...field}
              value={field.value ?? ""}
              className="flex h-12 w-full rounded-xl border border-border bg-background px-4 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <option value="">Not available for delivery</option>
              {PACKAGE_SIZE_KEYS.map((size) => (
                <option key={size} value={size}>
                  {PACKAGE_SIZES[size].label} — {PACKAGE_SIZES[size].hint}
                </option>
              ))}
            </select>
          </FormControl>
          <p className="text-xs text-muted-foreground">
            Buyers in Lagos can choose YRDLY delivery. Pick the size of the packed item so the courier fee is right.
          </p>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
