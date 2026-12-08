"use client";

import { authenticatedFetch } from "@/lib/auth/authenticated-fetch";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabase/supabase";
import { ArrowLeft, X, AlertTriangle, Check, ShieldAlert, Loader2 } from "lucide-react";
import { LocationInput } from "@/components/location/LocationInput";
import { cn } from "@/lib/shared/utils";

const SEVERITY_COLORS = {
  information: {
    bg: "rgba(59,130,246,0.08)",
    border: "rgba(59,130,246,0.2)",
    text: "#3b82f6",
    icon: "#3b82f6",
  },
  caution: {
    bg: "rgba(245,158,11,0.08)",
    border: "rgba(245,158,11,0.2)",
    text: "#f59e0b",
    icon: "#f59e0b",
  },
  urgent: {
    bg: "rgba(239,68,68,0.08)",
    border: "rgba(239,68,68,0.2)",
    text: "#ef4444",
    icon: "#ef4444",
  },
};

const TYPE_LABELS = {
  safety: "SAFETY ALERT",
  amber: "AMBER ALERT",
  info: "COMMUNITY INFO",
};

export default function AdminCreateAlertPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();

  const [step, setStep] = useState<"form" | "preview">("form");
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [severity, setSeverity] = useState<"information" | "caution" | "urgent">("caution");
  const [type, setType] = useState<"safety" | "amber" | "info">("safety");
  const [area, setArea] = useState("");
  const [action, setAction] = useState("");

  const [published, setPublished] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canPreview = title.trim() && desc.trim() && area.trim();

  const handlePublish = async () => {
    if (!user) return;
    setIsSubmitting(true);
    try {
      await authenticatedFetch('/api/safety-alerts', {
        title, description: desc, severity, type, area_name: area, action, publish: true,
      });
      toast({ title: "Alert published", description: "Neighbours in that area can see it now." });
      router.replace("/alerts");
    } catch (err: any) {
      console.error(err);
      toast({
        title: "Error",
        description: err.message || "Failed to publish alert.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };


  return (
    <div className="min-h-screen bg-[var(--yrdly-dark)] text-foreground font-yrdly-body flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--yrdly-glass-border)]">
        <button
          onClick={() => router.back()}
          className="w-9 h-9 rounded-xl bg-card border border-[var(--yrdly-glass-border)] flex items-center justify-center hover:opacity-70 transition-opacity"
        >
          <X className="w-5 h-5 text-foreground" />
        </button>
        <h1 className="text-lg font-bold font-yrdly-display">Create Safety Alert</h1>
        <div className="w-9" />
      </div>

      {/* Form Content */}
      <div className="p-6 max-w-2xl mx-auto w-full space-y-6 flex-1">
        {/* Severity */}
        <div>
          <label className="text-xs font-bold text-[var(--yrdly-label)] uppercase tracking-wider mb-2 block">
            Severity
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["information", "Info", "#64B5F6"],
                ["caution", "Caution", "#FFB74D"],
                ["urgent", "Urgent", "#EF4444"],
              ] as const
            ).map(([key, label, color]) => {
              const isSelected = severity === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSeverity(key)}
                  className={cn(
                    "py-2.5 rounded-xl border text-xs font-bold transition-all",
                    isSelected
                      ? "border-current"
                      : "bg-card border-[var(--yrdly-glass-border)] text-[var(--yrdly-label)]"
                  )}
                  style={{
                    backgroundColor: isSelected ? `${color}15` : undefined,
                    borderColor: isSelected ? color : undefined,
                    color: isSelected ? color : undefined,
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Alert Type */}
        <div>
          <label className="text-xs font-bold text-[var(--yrdly-label)] uppercase tracking-wider mb-2 block">
            Alert Type
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["safety", "Safety Alert"],
                ["amber", "Amber Alert"],
                ["info", "Community Info"],
              ] as const
            ).map(([key, label]) => {
              const isSelected = type === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setType(key)}
                  className={cn(
                    "py-2.5 rounded-xl border text-xs font-bold transition-all",
                    isSelected
                      ? "bg-card border-[#82DB7E] text-foreground"
                      : "bg-transparent border-[var(--yrdly-glass-border)] text-[var(--yrdly-label)]"
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Title */}
        <div>
          <label className="text-xs font-bold text-[var(--yrdly-label)] uppercase tracking-wider mb-2 block">
            Alert Title
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Road closure at Admiralty Way"
            className="w-full bg-card rounded-2xl border border-[var(--yrdly-glass-border)] px-4 py-3.5 text-sm text-foreground placeholder:text-[var(--yrdly-label)] outline-none"
          />
        </div>

        {/* Affected Area */}
        <div>
          <label className="text-xs font-bold text-[var(--yrdly-label)] uppercase tracking-wider mb-2 block">
            Affected Area
          </label>
          <input
            type="text"
            value={area}
            onChange={(e) => setArea(e.target.value)}
            placeholder="e.g. Lekki Phase 1, Lagos"
            className="w-full bg-card rounded-2xl border border-[var(--yrdly-glass-border)] px-4 py-3.5 text-sm text-foreground placeholder:text-[var(--yrdly-label)] outline-none"
          />
        </div>

        {/* Recommended Action */}
        <div>
          <label className="text-xs font-bold text-[var(--yrdly-label)] uppercase tracking-wider mb-2 block">
            Recommended Action
          </label>
          <input
            type="text"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            placeholder="e.g. Avoid Admiralty Way, use Chevron Drive"
            className="w-full bg-card rounded-2xl border border-[var(--yrdly-glass-border)] px-4 py-3.5 text-sm text-foreground placeholder:text-[var(--yrdly-label)] outline-none"
          />
        </div>

        {/* Description */}
        <div>
          <label className="text-xs font-bold text-[var(--yrdly-label)] uppercase tracking-wider mb-2 block">
            Description
          </label>
          <textarea
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="Factual description of what is happening…"
            rows={4}
            className="w-full bg-card rounded-2xl border border-[var(--yrdly-glass-border)] px-4 py-3.5 text-sm text-foreground placeholder:text-[var(--yrdly-label)] outline-none resize-none"
          />
        </div>
      </div>

      {/* Bottom Bar */}
      <div className="p-6 border-t border-[var(--yrdly-glass-border)] max-w-2xl mx-auto w-full">
        <button
          disabled={!canPreview}
          onClick={() => setStep("preview")}
          className="w-full py-4 rounded-2xl bg-[#82DB7E] text-black font-extrabold text-base transition-opacity disabled:opacity-30 hover:opacity-90"
        >
          Preview Alert
        </button>
      </div>
    </div>
  );
}
