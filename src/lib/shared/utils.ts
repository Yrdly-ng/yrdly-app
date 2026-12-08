
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function timeAgo(date: Date | undefined | null): string {
  if (!date) {
    return "just now";
  }

  const seconds = Math.floor((new Date().getTime() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  // "1 day ago", never "1 days ago".
  const units: [number, string][] = [
    [31536000, "year"],
    [2592000, "month"],
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [size, unit] of units) {
    const count = Math.floor(seconds / size);
    if (count >= 1) return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
  }
  return "just now";
}

export const formatPrice = (price?: number) => {
    if (price === undefined || price === null) return "Free";
    // Whole naira amounts read as "₦45,000", not "₦45,000.00".
    const whole = Number.isInteger(Number(price));
    return new Intl.NumberFormat('en-NG', {
        style: 'currency',
        currency: 'NGN',
        minimumFractionDigits: whole ? 0 : 2,
        maximumFractionDigits: 2,
    }).format(price);
};

export const shortenAddress = (address: string, maxLength: number = 50): string => {
    if (!address || address.length <= maxLength) {
        return address;
    }
    
    // Try to find a good breaking point (comma, space, etc.)
    const truncated = address.substring(0, maxLength);
    const lastComma = truncated.lastIndexOf(',');
    const lastSpace = truncated.lastIndexOf(' ');
    
    // Use the last comma if it's within a reasonable range, otherwise use last space
    const breakPoint = lastComma > maxLength * 0.7 ? lastComma : lastSpace;
    
    if (breakPoint > maxLength * 0.5) {
        return address.substring(0, breakPoint) + '...';
    }
    
    // If no good break point, just truncate and add ellipsis
    return truncated + '...';
};