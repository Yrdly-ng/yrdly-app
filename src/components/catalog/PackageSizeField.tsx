"use client";

import type { useForm } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { PACKAGE_SIZE_KEYS, PACKAGE_SIZES } from "@/lib/marketplace/package-sizes";

/** Optional packed weight for YRDLY delivery. Empty means the seller arranges delivery themselves. */
export function PackageSizeField({ form }: { form: ReturnType<typeof useForm<any>> }) {
  return (
    <FormField
      control={form.control}
      name="delivery_package_size"
      render={({ field }) => (
        <FormItem>
          <FormLabel className="text-muted-foreground">Item weight (optional)</FormLabel>
          <FormControl>
            <select
              {...field}
              value={field.value ?? ""}
              className="flex h-12 w-full rounded-xl border border-border bg-background px-4 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <option value="">No weight: I&apos;ll arrange delivery myself</option>
              {PACKAGE_SIZE_KEYS.map((size) => (
                <option key={size} value={size}>
                  {PACKAGE_SIZES[size].label} · {PACKAGE_SIZES[size].hint}
                </option>
              ))}
            </select>
          </FormControl>
          <p className="text-xs text-muted-foreground">
            Add the packed weight and buyers in Lagos can choose YRDLY delivery, with a courier fee worked out from it. Leave it blank and you arrange delivery or pickup with the buyer in chat.
          </p>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
