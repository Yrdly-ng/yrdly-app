"use client";

import React, { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useServiceOfferings } from "@/hooks/use-bookings";
import { BookingService } from "@/lib/bookings/booking-service";
import { MIN_PAID_PRICE } from "@/lib/shared/constants";
import { servicePriceError } from "@/lib/marketplace/price-policy";
import { useFeatures } from "@/lib/config/use-features";

export default function ManageServicesWebPage() {
  const params = useParams();
  const router = useRouter();
  const businessId = params.businessId as string;

  const {
    offerings,
    loading,
    error: loadError,
    refresh,
  } = useServiceOfferings(businessId);

  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("60");
  const [price, setPrice] = useState("");
  const [priceIsFrom, setPriceIsFrom] = useState(false);
  const features = useFeatures();
  const [depositRequired, setDepositRequired] = useState(false);
  const [depositAmount, setDepositAmount] = useState("");
  const [depositPercent, setDepositPercent] = useState("");
  const [requiresFullPayment, setRequiresFullPayment] = useState(false);
  const [escrowEnabled, setEscrowEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const openAddModal = () => {
    setEditingId(null);
    setName("");
    setDescription("");
    setDurationMinutes("60");
    setPrice("");
    setPriceIsFrom(false);
    setDepositRequired(false);
    setDepositAmount("");
    setDepositPercent("");
    setRequiresFullPayment(false);
    setEscrowEnabled(false);
    setErrorMsg("");
    setModalVisible(true);
  };

  const openEditModal = (offering: any) => {
    setEditingId(offering.id);
    setName(offering.name);
    setDescription(offering.description || "");
    setDurationMinutes(String(offering.duration_minutes));
    setPrice(offering.price ? String(offering.price) : "");
    setPriceIsFrom(offering.price_is_from || false);
    setDepositRequired(offering.deposit_required || false);
    setDepositAmount(
      offering.deposit_amount ? String(offering.deposit_amount) : "",
    );
    setDepositPercent(
      offering.deposit_percent ? String(offering.deposit_percent) : "",
    );
    setRequiresFullPayment(offering.requires_full_payment || false);
    setEscrowEnabled(offering.escrow_enabled || false);
    setErrorMsg("");
    setModalVisible(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErrorMsg("Service name is required");
    const duration = Number(durationMinutes);
    if (!Number.isSafeInteger(duration) || duration <= 0)
      return setErrorMsg("Valid duration in minutes is required");

    setSaving(true);
    setErrorMsg("");
    try {
      const parsedPrice = price.trim() ? parseFloat(price) : undefined;
      const parsedDepAmt = depositAmount.trim()
        ? parseFloat(depositAmount)
        : undefined;
      const parsedDepPct = depositPercent.trim()
        ? Number(depositPercent)
        : undefined;

      const payload = {
        name: name.trim(),
        description: description.trim() || undefined,
        duration_minutes: duration,
        price: parsedPrice,
        price_is_from: priceIsFrom,
        deposit_required: depositRequired,
        deposit_amount: parsedDepAmt,
        deposit_percent: parsedDepPct,
        requires_full_payment: requiresFullPayment,
        escrow_enabled: escrowEnabled,
      };

      const priceError = servicePriceError(payload);
      if (priceError) throw new Error(priceError);

      if (editingId) {
        await BookingService.updateServiceOffering(editingId, payload);
      } else {
        await BookingService.createServiceOffering({
          business_id: businessId,
          ...payload,
          is_active: true,
        });
      }
      setModalVisible(false);
      refresh();
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to save service offering");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (offeringId: string) => {
    if (!confirm("Are you sure you want to remove this service?")) return;
    try {
      await BookingService.deleteServiceOffering(offeringId);
      refresh();
    } catch (err: any) {
      alert(err.message || "Failed to delete service");
    }
  };

  return (
    <div className="min-h-screen font-yrdly-body bg-background text-foreground p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-7 border-b border-border">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.back()}
              className="p-2 rounded-lg bg-card border border-border hover:bg-muted text-muted-foreground hover:text-foreground transition"
            >
              ← Back
            </button>
            <div>
              <h1 className="font-yrdly-display text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
                Your service menu
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Clear names, prices and durations make it easier for customers
                to book.
              </p>
            </div>
          </div>
          <button
            onClick={openAddModal}
            className="px-4 py-2.5 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold rounded-xl text-sm transition shadow-lg shadow-none"
          >
            + Add a service
          </button>
        </div>

        {/* Content */}
        {loadError ? (
          <div
            role="alert"
            className="my-6 rounded-3xl border border-destructive/30 p-5"
          >
            {loadError}
            <button
              onClick={() => void refresh()}
              className="ml-3 font-semibold underline"
            >
              Try again
            </button>
          </div>
        ) : loading ? (
          <div className="py-20 text-center text-muted-foreground">
            Loading service offerings...
          </div>
        ) : offerings.length === 0 ? (
          <div className="py-20 text-center border border-dashed border-border rounded-3xl my-8 bg-card">
            <p className="text-muted-foreground text-lg mb-4">
              No service offerings added yet
            </p>
            <button
              onClick={openAddModal}
              className="px-4 py-2 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold rounded-xl text-sm transition"
            >
              + Create Your First Service
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
            {offerings.map((item) => (
              <div
                key={item.id}
                className="bg-card border border-border rounded-3xl p-6 hover:border-border transition"
              >
                <div className="flex items-start justify-between">
                  <h3 className="font-yrdly-display text-xl font-bold text-foreground">
                    {item.name}
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openEditModal(item)}
                      className="px-2.5 py-1 text-xs bg-muted hover:bg-accent text-foreground rounded-lg transition"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => handleDelete(item.id)}
                      className="px-2.5 py-1 text-xs bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg transition"
                    >
                      Delete
                    </button>
                  </div>
                </div>

                {item.description && (
                  <p className="text-sm leading-relaxed text-muted-foreground mt-2 line-clamp-2">
                    {item.description}
                  </p>
                )}

                <div className="flex items-center gap-3 mt-4 pt-3 border-t border-border text-xs text-muted-foreground">
                  <span className="bg-background px-2.5 py-1 rounded-md border border-border">
                    ⏱ {item.duration_minutes} mins
                  </span>
                  {item.price !== undefined && item.price !== null && (
                    <span className="bg-background px-2.5 py-1 rounded-md border border-border text-primary font-semibold">
                      {item.price_is_from ? "From " : ""}₦
                      {item.price.toLocaleString()}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Modal */}
        {modalVisible && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <form
              onSubmit={handleSave}
              role="dialog"
              aria-modal="true"
              aria-labelledby="service-editor-title"
              className="bg-card border border-border rounded-3xl p-6 max-w-lg w-full max-h-[85dvh] overflow-y-auto shadow-2xl"
            >
              <h2
                id="service-editor-title"
                className="font-yrdly-display text-2xl font-bold text-foreground mb-4"
              >
                {editingId ? "Edit service" : "Add a service"}
              </h2>

              {errorMsg && (
                <div className="p-3 bg-red-500/10 border border-red-500/20 text-red-400 text-xs rounded-xl mb-4">
                  {errorMsg}
                </div>
              )}

              <div className="space-y-4 text-sm">
                <div>
                  <label className="block text-muted-foreground font-medium mb-1">
                    Service Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Haircut & Beard Trim"
                    className="w-full bg-background border border-border rounded-xl p-3 text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-muted-foreground font-medium mb-1">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Details about what's included..."
                    className="w-full bg-background border border-border rounded-xl p-3 text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary resize-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-muted-foreground font-medium mb-1">
                      Duration (mins) *
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(e.target.value)}
                      className="w-full bg-background border border-border rounded-xl p-3 text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="service-price"
                      className="block text-muted-foreground font-medium mb-1"
                    >
                      Price (₦)
                    </label>
                    <input
                      type="number"
                      min={0}
                      id="service-price"
                      step="0.01"
                      aria-describedby="service-price-help"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      placeholder="e.g. 5000"
                      className="w-full bg-background border border-border rounded-xl p-3 text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <p
                  id="service-price-help"
                  className="text-xs text-muted-foreground"
                >
                  Paid services and online deposits start at ₦
                  {MIN_PAID_PRICE.toLocaleString("en-NG")}. Leave the price
                  blank for quotes, or enter 0 for a free service.
                </p>
                <label className="flex items-center gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={priceIsFrom}
                    onChange={(e) => setPriceIsFrom(e.target.checked)}
                    className="w-4 h-4 rounded accent-emerald-500 bg-background border-border"
                  />
                  <span className="text-muted-foreground text-xs">
                    Price is a &quot;Starting from&quot; estimate
                  </span>
                </label>

                {/* Deposit & Escrow Settings */}
                <div className="pt-3 border-t border-border/80 space-y-3">
                  <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Payment & Deposit Settings
                  </h4>
                  {features?.bookingPayments === false && (
                    <p className="text-xs text-muted-foreground">
                      Online booking payments aren&apos;t open yet. Until they are, customers pay you
                      directly and these settings are saved for later.
                    </p>
                  )}

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={depositRequired}
                      onChange={(e) => setDepositRequired(e.target.checked)}
                      className="w-4 h-4 rounded accent-emerald-500 bg-background border-border"
                    />
                    <span className="text-muted-foreground text-xs font-medium">
                      Require Deposit to Book
                    </span>
                  </label>

                  {depositRequired && (
                    <div className="grid grid-cols-2 gap-3 pl-6 pt-1">
                      <div>
                        <label className="block text-muted-foreground text-xs mb-1">
                          Deposit Amt (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={depositAmount}
                          onChange={(e) => setDepositAmount(e.target.value)}
                          placeholder={String(MIN_PAID_PRICE)}
                          step="0.01"
                          aria-label="Deposit amount"
                          className="w-full bg-background border border-border rounded-lg p-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label className="block text-muted-foreground text-xs mb-1">
                          Deposit (%)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="1"
                          aria-label="Deposit percentage"
                          value={depositPercent}
                          onChange={(e) => setDepositPercent(e.target.value)}
                          placeholder="e.g. 20"
                          className="w-full bg-background border border-border rounded-lg p-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-4 pt-1">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={requiresFullPayment}
                        onChange={(e) =>
                          setRequiresFullPayment(e.target.checked)
                        }
                        className="w-4 h-4 rounded accent-emerald-500 bg-background border-border"
                      />
                      <span className="text-muted-foreground text-xs">
                        Full Payment Upfront
                      </span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={escrowEnabled}
                        onChange={(e) => setEscrowEnabled(e.target.checked)}
                        className="w-4 h-4 rounded accent-emerald-500 bg-background border-border"
                      />
                      <span className="text-muted-foreground text-xs font-semibold text-primary">
                        Escrow Protected
                      </span>
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 mt-6 pt-4 border-t border-border">
                <button
                  type="button"
                  onClick={() => setModalVisible(false)}
                  disabled={saving}
                  className="px-4 py-2 bg-muted hover:bg-accent text-muted-foreground text-sm font-semibold rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-semibold rounded-xl transition disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Service"}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
