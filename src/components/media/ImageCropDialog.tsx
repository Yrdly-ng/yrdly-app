"use client";

import React, { useEffect, useRef, useState } from "react";
import type { Area } from "react-easy-crop";
import { CropSelection } from "./CropSelection";
import { centeredVideoCrop, type VideoCrop } from "@/lib/media/video-editing";
import { Loader2, RotateCcw, Crop as CropIcon, Image as ImageIcon } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { cn } from "@/lib/shared/utils";

/** Aspect choices; "original" resolves to the photo's own shape. */
const ASPECTS: { label: string; value: number | null | "original" }[] = [
  { label: "Free", value: null },
  { label: "Original", value: "original" },
  { label: "1:1", value: 1 },
  { label: "4:5", value: 4 / 5 },
  { label: "16:9", value: 16 / 9 },
  { label: "9:16", value: 9 / 16 },
];

const FULL: VideoCrop = { x: 0, y: 0, width: 1, height: 1 };
const isFull = (c: VideoCrop) =>
  c.x === 0 && c.y === 0 && c.width === 1 && c.height === 1;

const MAX_OUTPUT_SIDE = 2048;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = src;
  });
}

async function cropToFile(
  src: string,
  area: Area,
  original: File,
): Promise<File> {
  const img = await loadImage(src);

  const scale = Math.min(
    1,
    MAX_OUTPUT_SIDE / Math.max(area.width, area.height),
  );
  const outW = Math.round(area.width * scale);
  const outH = Math.round(area.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported");

  ctx.drawImage(img, area.x, area.y, area.width, area.height, 0, 0, outW, outH);

  const keepType = ["image/png", "image/webp"].includes(original.type);
  const type = keepType ? original.type : "image/jpeg";

  const blob: Blob = await new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Crop failed"))),
      type,
      0.92,
    ),
  );

  const ext =
    type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const base = original.name.replace(/\.[^.]+$/, "") || "image";
  return new File([blob], `${base}-cropped.${ext}`, { type });
}

/** Turns the photo a quarter turn anticlockwise and returns it as a new object URL. */
async function rotateLeft(src: string, type: string): Promise<{ url: string; width: number; height: number }> {
  const img = await loadImage(src);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalHeight;
  canvas.height = img.naturalWidth;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported");
  ctx.translate(0, canvas.height);
  ctx.rotate(-Math.PI / 2);
  ctx.drawImage(img, 0, 0);
  const blob: Blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Rotate failed"))), type, 0.95),
  );
  return { url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height };
}

/** A small outline in the choice's shape, like the aspect icons in Instagram and X. */
function AspectGlyph({ value }: { value: number | null | "original" }) {
  if (value === null) return <CropIcon className="w-5 h-5" strokeWidth={1.75} />;
  if (value === "original") return <ImageIcon className="w-5 h-5" strokeWidth={1.75} />;
  const ratio = value;
  const w = ratio >= 1 ? 20 : 20 * ratio;
  const h = ratio >= 1 ? 20 / ratio : 20;
  return (
    <span className="w-5 h-5 flex items-center justify-center">
      <span className="block rounded-[3px] border-[1.75px] border-current" style={{ width: w, height: h }} />
    </span>
  );
}

interface ImageCropDialogProps {
  /** The file being cropped. Pass null to close the dialog. */
  file: File | null;
  /** Called with the cropped file. */
  onConfirm: (cropped: File) => void;
  /** Keep the image exactly as picked (Done with no changes). */
  onUseOriginal: (original: File) => void;
  /** Discard this image. */
  onCancel: () => void;
  /** Shown as "Photo 2 of 5" when cropping a batch. */
  progressLabel?: string;
}

export default function ImageCropDialog({
  file,
  onConfirm,
  onUseOriginal,
  onCancel,
  progressLabel,
}: ImageCropDialogProps) {
  const [src, setSrc] = useState("");
  const [dimensions, setDimensions] = useState({ width: 1, height: 1 });
  const [crop, setCrop] = useState<VideoCrop>(FULL);
  const [choice, setChoice] = useState<string>("Free");
  const [aspect, setAspect] = useState<number | null>(null);
  const [rotations, setRotations] = useState(0);
  const [working, setWorking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const sourceRevision = useRef(0);
  const ready = useRef(false);
  const rotatedUrls = useRef<string[]>([]);

  useEffect(() => {
    if (!file) return;
    let active = true;
    const revision = ++sourceRevision.current;
    ready.current = false;
    setLoading(true);
    setWorking(false);
    const url = URL.createObjectURL(file);
    setSrc(url);
    setCrop(FULL);
    setAspect(null);
    setChoice("Free");
    setRotations(0);
    setError("");
    void loadImage(url)
      .then((image) => {
        if (active && revision === sourceRevision.current) {
          setDimensions({ width: image.naturalWidth, height: image.naturalHeight });
          ready.current = true;
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setError("Could not open this photo.");
          setLoading(false);
        }
      });
    const rotated = rotatedUrls.current;
    return () => {
      active = false;
      sourceRevision.current++;
      ready.current = false;
      URL.revokeObjectURL(url);
      rotated.splice(0).forEach((u) => URL.revokeObjectURL(u));
    };
  }, [file]);

  const changed = !isFull(crop) || rotations % 4 !== 0;

  function pickAspect(label: string, value: number | null | "original") {
    const ratio = value === "original" ? dimensions.width / dimensions.height : value;
    setChoice(label);
    setAspect(ratio);
    setCrop(centeredVideoCrop(dimensions.width, dimensions.height, ratio));
  }

  async function rotate() {
    if (!file || working || !ready.current) return;
    const revision = sourceRevision.current;
    setWorking(true);
    try {
      const turned = await rotateLeft(src, ["image/png", "image/webp"].includes(file.type) ? file.type : "image/jpeg");
      if (revision !== sourceRevision.current) return URL.revokeObjectURL(turned.url);
      rotatedUrls.current.push(turned.url);
      setSrc(turned.url);
      setDimensions({ width: turned.width, height: turned.height });
      setRotations((r) => r + 1);
      setCrop(FULL);
      setAspect(null);
      setChoice("Free");
    } catch {
      setError("Could not rotate this photo.");
    } finally {
      if (revision === sourceRevision.current) setWorking(false);
    }
  }

  function reset() {
    if (rotations % 4 !== 0 && file) {
      // Back to the untouched photo.
      const url = URL.createObjectURL(file);
      rotatedUrls.current.push(url);
      setSrc(url);
      void loadImage(url).then((img) => setDimensions({ width: img.naturalWidth, height: img.naturalHeight }));
    }
    setRotations(0);
    setCrop(FULL);
    setAspect(null);
    setChoice("Free");
  }

  async function done() {
    if (!file || working || !ready.current) return;
    if (!changed) return onUseOriginal(file);
    const revision = sourceRevision.current;
    setWorking(true);
    setError("");
    try {
      const output = await cropToFile(
        src,
        {
          x: crop.x * dimensions.width,
          y: crop.y * dimensions.height,
          width: crop.width * dimensions.width,
          height: crop.height * dimensions.height,
        },
        file,
      );
      if (revision === sourceRevision.current) onConfirm(output);
    } catch {
      setError("Could not save this crop. Your original photo is safe.");
    } finally {
      if (revision === sourceRevision.current) setWorking(false);
    }
  }

  return (
    <Dialog
      open={!!file}
      onOpenChange={(open) => {
        if (!open && !working) onCancel();
      }}
    >
      <DialogContent
        hideClose
        className="p-0 gap-0 border-0 bg-black text-white flex flex-col overflow-hidden max-w-none w-screen h-[100dvh] rounded-none sm:w-[min(94vw,760px)] sm:h-[min(94dvh,900px)] sm:rounded-2xl"
      >
        {/* Top bar: Cancel · title · Done */}
        <div className="flex items-center justify-between px-4 h-14 flex-shrink-0 pt-[env(safe-area-inset-top)]">
          <button
            type="button"
            onClick={onCancel}
            disabled={working}
            className="text-[0.9375rem] text-white/90 hover:text-white disabled:opacity-40 min-w-16 text-left"
          >
            Cancel
          </button>
          <div className="text-center leading-tight">
            <DialogTitle className="text-[0.9375rem] font-semibold text-white">Crop</DialogTitle>
            {progressLabel && <p className="text-[0.6875rem] text-white/55">{progressLabel}</p>}
            <DialogDescription className="sr-only">
              Drag the corners or edges to crop, drag inside to move, pinch to zoom.
            </DialogDescription>
          </div>
          <button
            type="button"
            onClick={() => void done()}
            disabled={working || loading || !!error && !ready.current}
            className="text-[0.9375rem] font-semibold text-[var(--yrdly-g)] hover:brightness-110 disabled:opacity-40 min-w-16 text-right flex justify-end"
          >
            {working ? <Loader2 className="h-5 w-5 animate-spin" aria-label="Saving" /> : "Done"}
          </button>
        </div>

        {/* Photo, edge to edge */}
        <div className="flex-1 min-h-0 flex items-center justify-center px-3 sm:px-6">
          {loading ? (
            <div role="status" className="flex justify-center">
              <Loader2 className="animate-spin text-white/70" aria-label="Opening photo" />
            </div>
          ) : (
            <CropSelection
              crop={crop}
              onChange={setCrop}
              aspect={aspect}
              sourceAspect={dimensions.width / dimensions.height}
              disabled={working || (!!error && !ready.current)}
              maxHeight="min(calc(100dvh - 250px), 640px)"
            >
              <img src={src} alt="Photo to crop" className="w-full h-full object-contain" draggable={false} />
            </CropSelection>
          )}
        </div>

        {error && (
          <p role="alert" className="text-center text-sm text-red-300 px-4 pt-2">
            {error}
          </p>
        )}

        {/* Bottom bar: rotate · aspect choices · reset */}
        <div className="flex-shrink-0 px-2 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
          <div className="flex items-end justify-center gap-1 overflow-x-auto scrollbar-hide">
            {ASPECTS.map((option) => {
              const selected = choice === option.label;
              return (
                <button
                  key={option.label}
                  type="button"
                  disabled={working || loading}
                  aria-pressed={selected}
                  onClick={() => pickAspect(option.label, option.value)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 w-[3.75rem] py-1.5 rounded-xl transition-colors disabled:opacity-40",
                    selected ? "text-white" : "text-white/45 hover:text-white/75",
                  )}
                >
                  <AspectGlyph value={option.value} />
                  <span className={cn("text-[0.6875rem]", selected && "font-semibold")}>{option.label}</span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between px-3 mt-2 h-9">
            <button
              type="button"
              onClick={() => void rotate()}
              disabled={working || loading}
              aria-label="Rotate left"
              className="h-9 w-9 rounded-full flex items-center justify-center text-white/85 hover:bg-white/10 disabled:opacity-40"
            >
              <RotateCcw className="w-5 h-5" />
            </button>
            {changed ? (
              <button type="button" onClick={reset} disabled={working} className="text-[0.8125rem] font-semibold text-white/85 hover:text-white disabled:opacity-40">
                Reset
              </button>
            ) : (
              <span className="text-[0.75rem] text-white/40">Drag corners to crop</span>
            )}
            <span className="w-9" />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
