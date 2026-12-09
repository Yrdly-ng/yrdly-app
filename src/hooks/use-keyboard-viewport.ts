import { useEffect, useState } from "react";

export type KeyboardViewport = {
  /** True while an on-screen keyboard covers part of the page. */
  open: boolean;
  /** Height of the area left above the keyboard, in px (0 while closed). */
  height: number;
  /** How far the visible area has been panned down from the top of the page, in px. */
  offsetTop: number;
};

const CLOSED: KeyboardViewport = { open: false, height: 0, offsetTop: 0 };

/** Anything shorter than this is browser chrome moving, not a keyboard. */
const MIN_KEYBOARD_HEIGHT = 120;

/**
 * Phones keep the page the same height when the keyboard opens and pan the screen instead,
 * so a full-height layout slides up and its top disappears. The visual viewport is the part
 * that is still visible. `layoutHeight` is window.innerHeight.
 */
export function readKeyboardViewport(
  layoutHeight: number,
  viewport: { height: number; offsetTop: number; scale: number },
): KeyboardViewport {
  // Pinch-zooming also shrinks the visual viewport; that is not a keyboard.
  if (viewport.scale > 1.01) return CLOSED;
  if (layoutHeight - viewport.height < MIN_KEYBOARD_HEIGHT) return CLOSED;
  return {
    open: true,
    height: Math.round(viewport.height),
    offsetTop: Math.max(0, Math.round(viewport.offsetTop)),
  };
}

export function useKeyboardViewport(): KeyboardViewport {
  const [state, setState] = useState<KeyboardViewport>(CLOSED);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const update = () => {
      const next = readKeyboardViewport(window.innerHeight, viewport);
      setState((previous) =>
        previous.open === next.open &&
        previous.height === next.height &&
        previous.offsetTop === next.offsetTop
          ? previous
          : next,
      );
    };

    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    update();
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);

  return state;
}
