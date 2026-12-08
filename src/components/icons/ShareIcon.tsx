import type { SVGProps } from 'react';

type ShareIconProps = SVGProps<SVGSVGElement> & { size?: number | string };

/**
 * YRDLY's share icon: an arrow rising out of an open box. Drop-in for lucide's
 * Share2 (size, className and strokeWidth work the same; colour follows currentColor).
 */
export function ShareIcon({ size = 24, strokeWidth = 1.75, ...props }: ShareIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinejoin="miter"
      aria-hidden="true"
      {...props}
    >
      <path d="M12 2V15" />
      <path d="M8 6L12 2L16 6" />
      <path d="M9.5 8H6a1.5 1.5 0 0 0-1.5 1.5v10A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-10A1.5 1.5 0 0 0 18 8h-3.5" />
    </svg>
  );
}
