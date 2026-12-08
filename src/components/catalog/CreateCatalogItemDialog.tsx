"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { PackageSizeField } from "./PackageSizeField";
import { deliveryEnabledClient, isPackageSize } from "@/lib/marketplace/package-sizes";
import { X, Image as ImageIcon, Loader2, PlusCircle } from "lucide-react";
import { useState, useEffect, memo, useCallback, useMemo } from "react";
import * as React from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import type { CatalogItem } from "@/types/index";
import Image from "next/image";
import { CatalogService } from "@/lib/catalog/catalog-service";
import { useToast } from "@/hooks/use-toast";
import {
  isPaidPrice,
  MINIMUM_PRICE_MESSAGE,
} from "@/lib/marketplace/price-policy";
import { MARKETPLACE_CONSTANTS } from "@/lib/shared/constants";
import {
  getCatalogCategories,
  MAX_CATALOG_IMAGES,
} from "@/lib/businesses/catalog-categories";

/* ─── design tokens (shared with CreateItemDialog) ─────────────────── */
const BG_DARK = "var(--c-bg)";

const BlobImage = memo(
  ({
    file,
    className,
    alt,
  }: {
    file: File;
    className?: string;
    alt?: string;
  }) => {
    const [url, setUrl] = useState<string>("");
    useEffect(() => {
      const objectUrl = URL.createObjectURL(file);
      setUrl(objectUrl);
      return () => URL.revokeObjectURL(objectUrl);
    }, [file]);
    if (!url) return null;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={alt || ""} className={className} />;
  },
);
BlobImage.displayName = "BlobImage";

const getFormSchema = (existingImageCount: number) =>
  z.object({
    title: z
      .string()
      .min(3, "Title must be at least 3 characters.")
      .max(100, "Title too long"),
    description: z
      .string()
      .min(1, "Description is required.")
      .max(1000, "Description too long"),
    price: z.preprocess(
      (val) =>
        val === "" || val === null || val === undefined
          ? undefined
          : Number(val),
      z.number().refine(isPaidPrice, MINIMUM_PRICE_MESSAGE),
    ),
    category: z.string().min(1, "Category is required."),
    in_stock: z.boolean().default(true),
    delivery_package_size: z.string().optional(),
    quantity: z.preprocess(
      (val) =>
        val === "" || val === null || val === undefined ? 1 : Number(val),
      z
        .number()
        .int("Enter a whole number of items.")
        .min(0, "Stock quantity cannot be negative."),
    ),
    image: z
      .any()
      .refine(
        (files) => existingImageCount + (files?.length || 0) > 0,
        "At least one image is required.",
      )
      .refine((files) => {
        return existingImageCount + (files?.length || 0) <= MAX_CATALOG_IMAGES;
      }, "You can add up to 4 images per item."),
  });

type CreateCatalogItemDialogProps = {
  children?: React.ReactNode;
  businessId: string;
  businessCategory: string;
  itemToEdit?: CatalogItem;
  onOpenChange?: (open: boolean) => void;
  onSuccess?: () => void;
};

/* ─── inner form body shared by Dialog & Sheet ───────────────────── */
interface FormBodyProps {
  form: ReturnType<typeof useForm<any>>;
  onSubmit: (values: any) => Promise<void>;
  loading: boolean;
  isEditMode: boolean;
  itemToEdit?: CatalogItem;
  removedImageIndexes: number[];
  setRemovedImageIndexes: React.Dispatch<React.SetStateAction<number[]>>;
  remainingExistingImages: number;
  onClose: () => void;
  categories: string[];
  businessCategory: string;
  /** Rendered after stock when delivery is on; kept out of FormBody so it needs no delivery imports. */
  packageSizeField?: React.ReactNode;
}

function FormBody({
  form,
  onSubmit,
  loading,
  isEditMode,
  itemToEdit,
  removedImageIndexes,
  setRemovedImageIndexes,
  remainingExistingImages,
  onClose,
  categories,
  businessCategory,
  packageSizeField,
}: FormBodyProps) {
  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6 text-foreground pb-6 font-yrdly-body">
      <div className="flex items-center justify-between mb-8">
        <h1 className="text-3xl font-bold font-yrdly-display">
          {isEditMode ? "Edit Catalog Item" : "Add Catalog Item"}
        </h1>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close product editor"
          className="w-11 h-11 rounded-full bg-background/10 flex items-center justify-center hover:bg-background/20 transition"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
          <div className="space-y-4 p-6 rounded-3xl bg-card border border-border">
            <h2 className="text-xl font-bold font-yrdly-display text-primary">
              01 · Product details
            </h2>

            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-muted-foreground">
                    Item Title
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="e.g., iPhone 15 Pro"
                      className="bg-background border-border h-12 rounded-xl text-base"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-muted-foreground">
                    Description
                  </FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder="Describe your item..."
                      className="bg-background border-border rounded-xl resize-none h-24 text-base"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="price"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-muted-foreground">
                      Price (₦)
                    </FormLabel>
                    <FormControl>
                      <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground">
                          ₦
                        </span>
                        <Input
                          type="number"
                          min={MARKETPLACE_CONSTANTS.MIN_PRICE}
                          step="0.01"
                          placeholder={String(MARKETPLACE_CONSTANTS.MIN_PRICE)}
                          className="bg-background border-border h-12 rounded-xl pl-8 text-base"
                          {...field}
                        />
                      </div>
                    </FormControl>
                    <p className="text-xs text-muted-foreground">
                      Minimum paid price: ₦
                      {MARKETPLACE_CONSTANTS.MIN_PRICE.toLocaleString("en-NG")}.
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="category"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-muted-foreground">
                      Category
                    </FormLabel>
                    <FormControl>
                      <select
                        {...field}
                        className="flex h-12 w-full rounded-xl border border-border bg-background px-4 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        {categories.map((category) => (
                          <option key={category} value={category}>
                            {category}
                          </option>
                        ))}
                      </select>
                    </FormControl>
                    <p className="text-xs text-muted-foreground">
                      Categories for {businessCategory || "your business"}
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="in_stock"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between rounded-xl border border-border bg-background p-4">
                  <div className="space-y-0.5">
                    <FormLabel className="text-base">In Stock</FormLabel>
                    <div className="text-sm text-muted-foreground">
                      Mark this item as available for purchase
                    </div>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="quantity"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-muted-foreground">
                    Stock Quantity
                  </FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min="0"
                      placeholder="5"
                      className="bg-background border-border h-12 rounded-xl text-base"
                      {...field}
                    />

            {packageSizeField}
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormItem>
              <FormLabel className="text-muted-foreground">
                Photos (up to 4 — select several at once)
              </FormLabel>
              <label className="flex items-center gap-3 w-full bg-background border border-border h-12 rounded-xl px-4 cursor-pointer hover:bg-accent transition">
                <ImageIcon className="w-5 h-5 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">
                  {`${remainingExistingImages + (form.watch("image")?.length || 0)} / ${MAX_CATALOG_IMAGES} photos · Choose photos`}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={
                    loading ||
                    remainingExistingImages +
                      (form.watch("image")?.length || 0) >=
                      MAX_CATALOG_IMAGES
                  }
                  className="hidden"
                  onChange={(e) => {
                    const files = e.target.files;
                    if (!files || files.length === 0) return;
                    const remainingSlots = Math.max(
                      MAX_CATALOG_IMAGES - Math.max(remainingExistingImages, 0),
                      0,
                    );

                    // Keep files already picked in an earlier pass, then add the new ones on top
                    const currentValue = form.getValues("image");
                    const alreadyPicked: File[] =
                      currentValue && typeof currentValue.length === "number"
                        ? Array.from(currentValue as FileList).filter(
                            (f) => f instanceof File,
                          )
                        : [];

                    const combined = [
                      ...alreadyPicked,
                      ...Array.from(files),
                    ].slice(0, remainingSlots);
                    form.setValue("image", combined, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });

                    // Reset the input so picking the same file again still fires onChange
                    e.target.value = "";
                  }}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                The first photo is your cover. Remove a photo to make room for
                another.
              </p>
              {form.formState.errors.image?.message && (
                <p role="alert" className="text-sm text-destructive">
                  {String(form.formState.errors.image.message)}
                </p>
              )}
            </FormItem>

            {/* Newly selected image previews */}
            {form.watch("image") &&
              form.watch("image").length > 0 &&
              Array.from(form.watch("image") as FileList).some(
                (f) => f instanceof File,
              ) && (
                <div className="space-y-2 mt-4">
                  <p className="text-sm text-muted-foreground font-sans">
                    New images:
                  </p>
                  <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
                    {Array.from(form.watch("image") as FileList)
                      .filter((f) => f instanceof File)
                      .map((file, i) => (
                        <div
                          key={i}
                          className="relative w-16 h-16 flex-shrink-0 rounded-md overflow-hidden group"
                        >
                          <BlobImage
                            file={file as File}
                            alt="Preview"
                            className="w-full h-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const currentValue = form.getValues("image");
                              const remaining = Array.from(
                                currentValue as FileList,
                              ).filter((f) => f instanceof File) as File[];
                              remaining.splice(i, 1);
                              form.setValue("image", remaining, {
                                shouldValidate: true,
                              });
                            }}
                            aria-label={`Remove new photo ${i + 1}`}
                            className="absolute top-0.5 right-0.5 w-7 h-7 bg-black/70 rounded-full flex items-center justify-center"
                          >
                            <X size={12} className="text-white" />
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}

            {/* Existing images (edit mode) */}
            {itemToEdit?.images && itemToEdit.images.length > 0 && (
              <div className="space-y-2 mt-4">
                <p className="text-sm text-muted-foreground font-sans">
                  Current images ({itemToEdit.images.length}):
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {itemToEdit.images.map((url, index) => {
                    const isRemoved = removedImageIndexes.includes(index);
                    return (
                      <div
                        key={index}
                        className={`relative group rounded-lg overflow-hidden ${isRemoved ? "opacity-40" : ""}`}
                      >
                        <Image
                          src={url}
                          alt={`Image ${index + 1}`}
                          width={80}
                          height={64}
                          className="w-full h-16 object-cover"
                        />
                        {!isRemoved && (
                          <button
                            type="button"
                            onClick={() =>
                              setRemovedImageIndexes((p) => [...p, index])
                            }
                            aria-label={`Remove existing photo ${index + 1}`}
                            className="absolute top-0.5 right-0.5 w-7 h-7 bg-red-500 rounded-full flex items-center justify-center"
                          >
                            <X className="w-3 h-3 text-foreground" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full h-14 rounded-full font-sans font-bold text-lg bg-primary flex items-center justify-center hover:bg-[#2E7D32] transition-colors disabled:opacity-50"
            disabled={loading}
          >
            {loading ? (
              <>
                <Loader2 className="w-5 h-5 mr-2 animate-spin" />{" "}
                {isEditMode ? "Saving..." : "Adding..."}
              </>
            ) : isEditMode ? (
              "Save Changes"
            ) : (
              "List Item"
            )}
          </button>
        </form>
      </Form>
    </div>
  );
}

/* ─── main component ─────────────────────────────────────────────── */
const CreateCatalogItemDialogComponent = ({
  children,
  businessId,
  businessCategory,
  itemToEdit,
  onOpenChange,
  onSuccess,
}: CreateCatalogItemDialogProps) => {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [removedImageIndexes, setRemovedImageIndexes] = useState<number[]>([]);
  const isMobile = useIsMobile();
  const isEditMode = !!itemToEdit;
  const { toast } = useToast();
  const categories = getCatalogCategories(
    businessCategory,
    itemToEdit?.category,
  );

  const remainingExistingImages =
    (itemToEdit?.images?.length || 0) - removedImageIndexes.length;
  const formSchema = useMemo(
    () => getFormSchema(Math.max(remainingExistingImages, 0)),
    [remainingExistingImages],
  );

  const form = useForm<z.input<typeof formSchema>, unknown, z.output<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: "",
      description: "",
      price: "" as any,
      category: getCatalogCategories(businessCategory)[0],
      in_stock: true,
      quantity: 5,
      delivery_package_size: "",
      image: undefined,
    },
  });

  const stableFormReset = useCallback(
    (values: any) => form.reset(values),
    [form],
  );

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => {
        if (isEditMode && itemToEdit) {
          stableFormReset({
            title: itemToEdit.title,
            description: itemToEdit.description,
            price: itemToEdit.price,
            category:
              itemToEdit.category || getCatalogCategories(businessCategory)[0],
            in_stock: itemToEdit.in_stock ?? true,
            delivery_package_size: itemToEdit.delivery_package_size ?? "",
            quantity:
              itemToEdit.quantity ??
              itemToEdit.inventory_count ??
              (itemToEdit.in_stock ? 1 : 0),
            image: [],
          });
        } else if (!isEditMode) {
          stableFormReset({
            title: "",
            description: "",
            price: "",
            category: getCatalogCategories(businessCategory)[0],
            in_stock: true,
            quantity: 5,
            delivery_package_size: "",
            image: undefined,
          });
        }
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [open, isEditMode, itemToEdit, stableFormReset, businessCategory]);

  const handleOpenChange = useCallback(
    (newOpen: boolean) => {
      setOpen(newOpen);
      onOpenChange?.(newOpen);
      if (!newOpen) {
        form.reset();
        setRemovedImageIndexes([]);
      }
    },
    [onOpenChange, form],
  );

  async function onSubmit(values: z.output<typeof formSchema>) {
    setLoading(true);
    // Only send the column when delivery is on: it exists only after its migration.
    const delivery = deliveryEnabledClient
      ? { delivery_package_size: isPackageSize(values.delivery_package_size) ? values.delivery_package_size : null }
      : {};
    try {
      let existingImages: string[] = [];
      if (itemToEdit?.images) {
        existingImages = itemToEdit.images.filter(
          (_, index) => !removedImageIndexes.includes(index),
        );
      }

      let validImageFiles: File[] | undefined;
      if (values.image && values.image.length > 0) {
        const validFiles = Array.from(values.image).filter(
          (f) =>
            f && f instanceof File && (f as File).name && (f as File).size > 0,
        );
        if (validFiles.length > 0) {
          validImageFiles = validFiles as File[];
        }
      }

      if (isEditMode && itemToEdit) {
        await CatalogService.updateCatalogItem(
          itemToEdit.id,
          businessId,
          {
            title: values.title,
            description: values.description,
            price: values.price,
            category: values.category,
            in_stock: values.in_stock,
            quantity: values.quantity,
            ...delivery,
          },
          validImageFiles,
          existingImages,
        );
        toast({
          title: "Success",
          description: "Catalog item updated successfully",
        });
      } else {
        await CatalogService.createCatalogItem(
          businessId,
          {
            title: values.title,
            description: values.description,
            price: values.price,
            category: values.category,
            in_stock: values.in_stock,
            quantity: values.quantity,
            ...delivery,
          },
          validImageFiles,
        );
        toast({
          title: "Success",
          description: "Catalog item created successfully",
        });
      }

      handleOpenChange(false);
      onSuccess?.();
    } catch (error) {
      console.error("Error saving catalog item:", error);
      toast({
        title: "Error",
        description: "Failed to save catalog item. Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }

  const formBodyProps: FormBodyProps = {
    categories,
    businessCategory,
    form,
    onSubmit,
    loading,
    isEditMode,
    itemToEdit,
    removedImageIndexes,
    setRemovedImageIndexes,
    remainingExistingImages,
    onClose: () => handleOpenChange(false),
    packageSizeField: deliveryEnabledClient ? <PackageSizeField form={form} /> : null,
  };

  const trigger = children ?? (
    <button
      type="button"
      className="inline-flex items-center px-4 h-10 rounded-full bg-primary font-sans font-bold text-sm"
    >
      <PlusCircle className="h-5 w-5 mr-2" />
      Add Item
    </button>
  );

  /* ── Mobile: bottom Sheet ── */
  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent
          side="bottom"
          className="p-0 border-0 rounded-t-2xl overflow-y-auto max-h-[92dvh]"
          style={{
            background: BG_DARK,
            zIndex: 110,
            paddingBottom: "calc(1.5rem + env(safe-area-inset-bottom))",
          }}
          hideClose
        >
          <FormBody {...formBodyProps} />
        </SheetContent>
      </Sheet>
    );
  }

  /* ── Desktop: centered Dialog ── */
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        className="p-0 border-0 shadow-2xl sm:max-w-[672px] max-h-[90dvh] overflow-y-auto"
        style={{ background: BG_DARK, zIndex: 110 }}
        hideClose
      >
        <FormBody {...formBodyProps} />
      </DialogContent>
    </Dialog>
  );
};

export const CreateCatalogItemDialog = memo(CreateCatalogItemDialogComponent);
