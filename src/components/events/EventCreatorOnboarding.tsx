"use client";

import { EVENT_CONSTANTS } from "@/lib/shared/constants";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/supabase";
import { useAuth } from "@/hooks/use-supabase-auth";
import { X, Ticket, Banknote, Zap, CheckCircle2, ArrowRight, Loader2 } from "lucide-react";

const GREEN = "hsl(var(--primary))";
const DARK = "var(--c-bg)";
const CARD = "var(--c-card)";
const BORDER = "rgba(56,142,60,0.3)";

type EventType = "free" | "paid" | null;
type Step = 1 | 2 | 3;

interface EventCreatorOnboardingProps {
  isOpen: boolean;
  onClose: () => void;
  onContinue?: () => void;
}

export function EventCreatorOnboarding({ isOpen, onClose, onContinue }: EventCreatorOnboardingProps) {
  const { user } = useAuth();
  const router = useRouter();
  const [step, setStep] = useState<Step>(1);
  const [eventType, setEventType] = useState<EventType>(null);
  const [hasPayout, setHasPayout] = useState<boolean | null>(null);
  const [checkingPayout, setCheckingPayout] = useState(false);

  // Check if user already has a payout account when modal opens
  useEffect(() => {
    if (!isOpen || !user) return;
    setStep(1);
    setEventType(null);
    const check = async () => {
      setCheckingPayout(true);
      const [{ data: userData }, { data: sellerData }] = await Promise.all([
        supabase
          .from('public_profiles')
          .select("verified_seller")
          .eq("id", user.id)
          .single(),
        supabase
          .from("seller_accounts")
          .select("id, verification_status")
          .eq("user_id", user.id)
          .eq("is_active", true)
          .maybeSingle(),
      ]);

      const isVerified = 
        !!userData?.verified_seller || 
        (!!sellerData && sellerData.verification_status === "verified");

      setHasPayout(isVerified);
      setCheckingPayout(false);
    };
    check();
  }, [isOpen, user]);

  if (!isOpen) return null;

  const handleEventTypeSelect = (type: EventType) => {
    setEventType(type);
    if (type === "free") {
      // Skip payout step — go straight to step 3
      setStep(3);
    } else {
      // Paid — check payout and go to step 2
      if (hasPayout) {
        setStep(3);
      } else {
        setStep(2);
      }
    }
  };

  const handleGoToPayout = () => {
    onClose();
    router.push("/profile/payout-settings?returnTo=events/create");
  };

  const handleCreateEvent = () => {
    onClose();
    if (onContinue) {
      onContinue();
    } else {
      router.push("/events/create");
    }
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center"
        style={{ background: "rgba(0,0,0,0.7)", backdropFilter: "blur(4px)" }}
        onClick={onClose}
      >
        {/* Sheet */}
        <div
          className="relative w-full max-w-md rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden"
          style={{
            background: 'var(--c-card)',
            border: `1px solid ${BORDER}`,
            maxHeight: "92dvh",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Progress bar */}
          <div className="h-1 w-full flex-shrink-0" style={{ background: "var(--c-border)" }}>
            <div
              className="h-full transition-all duration-500"
              style={{ background: GREEN, width: step === 1 ? "33%" : step === 2 ? "66%" : "100%" }}
            />
          </div>

          {/* Close */}
          <button
            onClick={onClose}
            className="absolute top-4 right-4 min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-full z-10"
            style={{ background: "var(--c-border)" }}
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>

          <div
            className="overflow-y-auto flex-1 p-6"
            style={{ paddingBottom: "calc(2rem + env(safe-area-inset-bottom))" }}
          >
            {/* ── Step 1: Choose event type ── */}
            {step === 1 && (
              <div className="space-y-6">
                <div>
                  <p className="text-xs font-sans text-muted-foreground uppercase tracking-widest mb-1">Step 1 of 3</p>
                  <h2 className="text-2xl font-black text-foreground font-sans leading-tight">
                    What kind of<br />event are you hosting?
                  </h2>
                  <p className="text-sm text-muted-foreground font-sans mt-2">
                    Choose your event type to get started.
                  </p>
                </div>

                <div className="space-y-3">
                  {/* Free */}
                  <button
                    onClick={() => handleEventTypeSelect("free")}
                    className="w-full text-left p-4 rounded-2xl border transition-all hover:border-green-500/60 group"
                    style={{ background: "rgba(56,142,60,0.06)", borderColor: BORDER }}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: "rgba(56,142,60,0.15)" }}>
                        <Ticket className="w-5 h-5 text-primary" />
                      </div>
                      <div>
                        <p className="font-bold text-foreground font-sans text-[0.9375rem]">Free Event</p>
                        <p className="text-xs text-muted-foreground font-sans mt-0.5">Community meetups, block parties, open events. No payment setup needed.</p>
                        <div className="flex items-center gap-1 mt-2">
                          <span className="text-[0.6875rem] font-bold px-2 py-0.5 rounded-full text-primary" style={{ background: "rgba(56,142,60,0.2)" }}>
                            ✓ Start immediately
                          </span>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-muted-foreground ml-auto flex-shrink-0 mt-3 transition-colors" />
                    </div>
                  </button>

                  {/* Paid */}
                  <button
                    onClick={() => handleEventTypeSelect("paid")}
                    className="w-full text-left p-4 rounded-2xl border transition-all hover:border-green-500/60 group"
                    style={{ background: "rgba(56,142,60,0.06)", borderColor: BORDER }}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: "rgba(56,142,60,0.15)" }}>
                        <Banknote className="w-5 h-5 text-primary" />
                      </div>
                      <div>
                        <p className="font-bold text-foreground font-sans text-[0.9375rem]">Paid Event</p>
                        <p className="text-xs text-muted-foreground font-sans mt-0.5">Concerts, workshops, classes, VIP experiences. Sell tickets directly.</p>
                        <div className="flex items-center gap-2 mt-2 flex-wrap">
                          <span className="text-[0.6875rem] font-bold px-2 py-0.5 rounded-full text-primary" style={{ background: "rgba(56,142,60,0.2)" }}>
                            You keep {100 - EVENT_CONSTANTS.COMMISSION_RATE * 100}%
                          </span>
                          <span className="text-[0.6875rem] text-muted-foreground font-sans">Yrdly takes {EVENT_CONSTANTS.COMMISSION_RATE * 100}%</span>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-muted-foreground ml-auto flex-shrink-0 mt-3 transition-colors" />
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* ── Step 2: Payout setup needed ── */}
            {step === 2 && (
              <div className="space-y-6">
                <div>
                  <p className="text-xs font-sans text-muted-foreground uppercase tracking-widest mb-1">Step 2 of 3</p>
                  <h2 className="text-2xl font-black text-foreground font-sans leading-tight">
                    Set up your<br />payout account
                  </h2>
                  <p className="text-sm text-muted-foreground font-sans mt-2">
                    To collect ticket payments, link your bank account. It only takes 2 minutes.
                  </p>
                </div>

                {/* How it works */}
                <div className="space-y-3">
                  {[
                    { icon: Zap, label: "Instant setup", desc: "Link your Nigerian bank account via Payluk" },
                    { icon: Banknote, label: "Automatic payouts", desc: "Funds are released after your event ends" },
                    { icon: CheckCircle2, label: `You keep ${100 - EVENT_CONSTANTS.COMMISSION_RATE * 100}%`, desc: `Yrdly takes a ${EVENT_CONSTANTS.COMMISSION_RATE * 100}% platform fee on paid tickets; processing fees may apply` },
                  ].map(({ icon: Icon, label, desc }) => (
                    <div key={label} className="flex items-center gap-3 p-3 rounded-xl" style={{ border: "1px solid var(--c-border)" }}>
                      <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: "rgba(56,142,60,0.15)" }}>
                        <Icon className="w-4 h-4 text-primary" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-foreground font-sans">{label}</p>
                        <p className="text-xs text-muted-foreground font-sans">{desc}</p>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <button
                    onClick={handleGoToPayout}
                    className="w-full h-12 rounded-full font-sans font-bold text-primary-foreground text-sm transition-opacity hover:opacity-90"
                    style={{ background: GREEN }}
                  >
                    Set Up Payout Account →
                  </button>
                  <button
                    onClick={() => setStep(1)}
                    className="w-full h-10 rounded-full font-sans text-sm text-muted-foreground hover:text-foreground transition-colors"
                  >
                    ← Go back
                  </button>
                </div>
              </div>
            )}

            {/* ── Step 3: All set ── */}
            {step === 3 && (
              <div className="space-y-6 text-center">
                <div>
                  <p className="text-xs font-sans text-muted-foreground uppercase tracking-widest mb-4">Step 3 of 3</p>
                  <div
                    className="w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-4"
                    style={{ background: "rgba(56,142,60,0.15)" }}
                  >
                    <CheckCircle2 className="w-10 h-10 text-primary" />
                  </div>
                  <h2 className="text-2xl font-black text-foreground font-sans">
                    You&apos;re all set!
                  </h2>
                  <p className="text-sm text-muted-foreground font-sans mt-2">
                    {eventType === "free"
                      ? "Create your free event and invite your neighbors."
                      : "Your payout account is ready. Create your paid event and start selling tickets."}
                  </p>
                </div>

                {/* Checklist */}
                <div className="text-left space-y-2">
                  {[
                    "Set your event title, date & location",
                    "Add ticket tiers (free or paid)",
                    "Publish to your neighborhood",
                  ].map((item, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <div className="w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "rgba(56,142,60,0.2)" }}>
                        <span className="text-[0.625rem] font-bold text-primary">{i + 1}</span>
                      </div>
                      <span className="text-sm text-muted-foreground font-sans">{item}</span>
                    </div>
                  ))}
                </div>

                <button
                  onClick={handleCreateEvent}
                  className="w-full h-12 rounded-full font-sans font-bold text-primary-foreground text-sm transition-opacity hover:opacity-90"
                  style={{ background: GREEN }}
                >
                  Build My Event →
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}