"use client";
import { useRef, useState, type ReactNode } from "react";
import type { VideoCrop } from "@/lib/media/video-editing";
const handles = ["nw", "n", "ne", "w", "e", "sw", "s", "se"] as const;
export function CropSelection({
  children,
  crop,
  onChange,
  sourceAspect,
  aspect,
  disabled,
  showCrop = true,
  maxHeight = "380px",
}: {
  children: ReactNode;
  crop: VideoCrop;
  onChange: (crop: VideoCrop) => void;
  sourceAspect: number;
  aspect?: number | null;
  disabled?: boolean;
  showCrop?: boolean;
  /** Tallest the stage may grow, as a CSS length; width follows the photo's shape. */
  maxHeight?: string;
}) {
  // The thirds grid only appears while the frame is being adjusted, as in Instagram.
  const [active, setActive] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    crop: VideoCrop;
    x: number;
    y: number;
    handle: string;
    distance: number;
  } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  function change(dx: number, dy: number, handle: string, initial: VideoCrop) {
    let left = initial.x,
      top = initial.y,
      right = left + initial.width,
      bottom = top + initial.height;
    if (handle === "move") {
      left = Math.max(0, Math.min(1 - initial.width, left + dx));
      top = Math.max(0, Math.min(1 - initial.height, top + dy));
      onChange({ ...initial, x: left, y: top });
      return;
    }
    if (handle.includes("w"))
      left = Math.max(0, Math.min(right - 0.02, left + dx));
    if (handle.includes("e"))
      right = Math.min(1, Math.max(left + 0.02, right + dx));
    if (handle.includes("n"))
      top = Math.max(0, Math.min(bottom - 0.02, top + dy));
    if (handle.includes("s"))
      bottom = Math.min(1, Math.max(top + 0.02, bottom + dy));
    if (aspect) {
      const ratio = aspect / sourceAspect;
      if (handle === "n" || handle === "s")
        right = left + (bottom - top) * ratio;
      else bottom = top + (right - left) / ratio;
      if (right > 1 || bottom > 1) return;
    }
    onChange({ x: left, y: top, width: right - left, height: bottom - top });
  }
  return (
    <div
      ref={frame}
      className="relative overflow-hidden mx-auto w-full select-none"
      style={{
        aspectRatio: sourceAspect,
        maxWidth: `min(900px, calc(${maxHeight} * ${sourceAspect}))`,
        touchAction: "none",
      }}
      onPointerDown={(event) => {
        if (disabled) return;
        const rect = frame.current!.getBoundingClientRect();
        pointers.current.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });
        event.currentTarget.setPointerCapture(event.pointerId);
        setActive(true);
        const points = [...pointers.current.values()];
        drag.current = {
          crop,
          x: event.clientX / rect.width,
          y: event.clientY / rect.height,
          handle:
            (event.target as HTMLElement).closest<HTMLElement>(
              "[data-crop-handle]",
            )?.dataset.cropHandle || "move",
          distance:
            points.length > 1
              ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
              : 0,
        };
      }}
      onPointerMove={(event) => {
        const state = drag.current,
          rect = frame.current?.getBoundingClientRect();
        if (!state || !rect || disabled) return;
        if (!pointers.current.has(event.pointerId)) return;
        pointers.current.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });
        const points = [...pointers.current.values()];
        if (points.length > 1 && state.distance > 0) {
          const distance = Math.hypot(
            points[0].x - points[1].x,
            points[0].y - points[1].y,
          );
          const factor = Math.max(
            0.05 / Math.min(state.crop.width, state.crop.height),
            Math.min(
              1 / Math.max(state.crop.width, state.crop.height),
              state.distance / Math.max(1, distance),
            ),
          );
          const w = state.crop.width * factor,
            h = state.crop.height * factor;
          onChange({
            x: Math.max(
              0,
              Math.min(1 - w, state.crop.x + (state.crop.width - w) / 2),
            ),
            y: Math.max(
              0,
              Math.min(1 - h, state.crop.y + (state.crop.height - h) / 2),
            ),
            width: w,
            height: h,
          });
        } else
          change(
            event.clientX / rect.width - state.x,
            event.clientY / rect.height - state.y,
            state.handle,
            state.crop,
          );
      }}
      onPointerUp={(event) => {
        pointers.current.delete(event.pointerId);
        drag.current = null;
        if (pointers.current.size === 0) setActive(false);
      }}
      onPointerCancel={() => {
        pointers.current.clear();
        drag.current = null;
        setActive(false);
      }}
    >
      {children}
      {showCrop && (
        <div
          className="absolute border border-white/90"
          style={{
            left: `${crop.x * 100}%`,
            top: `${crop.y * 100}%`,
            width: `${crop.width * 100}%`,
            height: `${crop.height * 100}%`,
            boxShadow: "0 0 0 9999px rgba(0,0,0,0.6)",
          }}
        >
          <span
            aria-hidden
            className="absolute inset-0 pointer-events-none transition-opacity duration-200"
            style={{ opacity: active ? 1 : 0 }}
          >
            {[1, 2].map((index) => (
              <span key={index}>
                <span
                  className="absolute inset-y-0 w-px bg-white/50"
                  style={{ left: `${(index * 100) / 3}%` }}
                />
                <span
                  className="absolute inset-x-0 h-px bg-white/50"
                  style={{ top: `${(index * 100) / 3}%` }}
                />
              </span>
            ))}
          </span>
          {handles.map((handle) => {
            const corner = handle.length === 2;
            return (
              <button
                key={handle}
                type="button"
                data-crop-handle={handle}
                disabled={disabled}
                aria-label={`Resize crop ${handle}`}
                className="yrdly-no-tap-scale absolute w-11 h-11 -ml-[22px] -mt-[22px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--yrdly-g)] rounded-md"
                style={{
                  left: handle.includes("w")
                    ? "0%"
                    : handle.includes("e")
                      ? "100%"
                      : "50%",
                  top: handle.includes("n")
                    ? "0%"
                    : handle.includes("s")
                      ? "100%"
                      : "50%",
                  cursor: `${handle}-resize`,
                }}
                onKeyDown={(event) => {
                  if (
                    ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                      event.key,
                    )
                  ) {
                    event.preventDefault();
                    change(
                      event.key === "ArrowLeft"
                        ? -0.01
                        : event.key === "ArrowRight"
                          ? 0.01
                          : 0,
                      event.key === "ArrowUp"
                        ? -0.01
                        : event.key === "ArrowDown"
                          ? 0.01
                          : 0,
                      handle,
                      crop,
                    );
                  }
                }}
              >
                {corner ? (
                  // L-shaped corner bracket hugging the frame's corner.
                  <span
                    aria-hidden
                    className="absolute w-5 h-5 border-white"
                    style={{
                      left: handle.includes("w") ? "50%" : undefined,
                      right: handle.includes("e") ? "50%" : undefined,
                      top: handle.includes("n") ? "50%" : undefined,
                      bottom: handle.includes("s") ? "50%" : undefined,
                      margin: -1.5,
                      borderTopWidth: handle.includes("n") ? 3 : 0,
                      borderBottomWidth: handle.includes("s") ? 3 : 0,
                      borderLeftWidth: handle.includes("w") ? 3 : 0,
                      borderRightWidth: handle.includes("e") ? 3 : 0,
                    }}
                  />
                ) : (
                  <span
                    aria-hidden
                    className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
                    style={
                      handle === "n" || handle === "s"
                        ? { width: 18, height: 3 }
                        : { width: 3, height: 18 }
                    }
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
