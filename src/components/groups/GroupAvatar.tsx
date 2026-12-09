import Image from "next/image";
import { cn } from "@/lib/shared/utils";

/** A group's photo, or its initials on a soft green tile. */
export function GroupAvatar({ name, url, size = 48, className }: { name: string; url?: string | null; size?: number; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");
  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#82DB7E]/20 font-yrdly-display font-bold text-[var(--yrdly-action)]",
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      aria-hidden="true"
    >
      {url ? <Image src={url} alt="" fill sizes={`${size}px`} className="object-cover" /> : initials || "G"}
    </div>
  );
}
