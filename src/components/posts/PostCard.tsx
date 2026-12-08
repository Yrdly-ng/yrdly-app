"use client";

import type { User, Post } from "@/types/index";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import Image from "next/image";
import { ShoppablePhotoCollage } from "./ShoppablePhotoCollage";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Heart,
  MessageCircleMore,
  Share2,
  Bookmark,
  MapPin,
  Calendar,
  MoreHorizontal,
  Trash2,
  Edit,
  Flag,
  Volume2,
  VolumeX,
  RotateCw,
  RotateCcw,
  Pause,
  Play,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useLocation } from "@/contexts/LocationContext";
import { supportsPostEngagement } from "@/lib/posts/post-engagement";
import { supabase } from "@/lib/supabase/supabase";
import { Skeleton } from "../ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogTrigger,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useToast } from "@/hooks/use-toast";
import { CommentSection } from "@/components/CommentSection";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
} from "@/components/ui/drawer";
import { timeAgo, formatPrice, cn } from "@/lib/shared/utils";
import { useRouter } from "next/navigation";
import { GlassCard } from "@/components/ui/glass-card";
import { DailyPromptQuote } from "./DailyPromptQuote";
import { DailyChallengeQuote } from "./DailyChallengeQuote";

/* ─── design tokens ─────────────────────────────────────────────── */
const GREEN = "hsl(var(--primary))";

function fmt(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return String(n);
}

/* ─── Category tag chips ──────────────────────────────────────── */
function CategoryTag({ category }: { category: string }) {
  const label = category || "General";
  const styles: Record<string, string> = {
    General:
      "bg-[#E0F2FE] text-[#0284C7] border-[#BAE6FD] dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900/60",
    Event:
      "bg-[#F3E8FF] text-[#7E22CE] border-[#E9D5FF] dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-900/60",
    "For Sale":
      "bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0] dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900/60",
  };
  const style = styles[label] || styles.General;
  return (
    <span
      className={`px-3 py-1 rounded-full font-yrdly-body font-semibold text-[0.75rem] leading-[14px] border ${style}`}
    >
      {label}
    </span>
  );
}

export interface MediaItem {
  type: "image" | "video";
  url: string;
}

/* ─── swipeable media carousel for post card ────────────────────────── */
export function MediaCollage({
  items,
  onImageClick,
  videoRef,
  isVideoMuted,
  setIsVideoMuted,
  isVideoPaused,
  setIsVideoPaused,
  videoProgress,
  setVideoProgress,
  seekFlash,
  handleVideoTap,
  poster,
  expanded = false,
}: {
  items: MediaItem[];
  onImageClick: (index: number) => void;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  isVideoMuted?: boolean;
  setIsVideoMuted?: React.Dispatch<React.SetStateAction<boolean>>;
  isVideoPaused?: boolean;
  setIsVideoPaused?: React.Dispatch<React.SetStateAction<boolean>>;
  videoProgress?: number;
  setVideoProgress?: React.Dispatch<React.SetStateAction<number>>;
  seekFlash?: "back" | "forward" | null;
  handleVideoTap?: (e: React.MouseEvent<HTMLVideoElement>) => void;
  poster?: string;
  expanded?: boolean;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [mediaAspects, setMediaAspects] = useState<Record<string, number>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragStartPos = useRef<{ x: number; y: number } | null>(null);

  const isSwiping = useRef(false);
  const mediaKey = items.map((item) => `${item.type}:${item.url}`).join("|");
  useEffect(() => {
    const videos = Array.from(
      scrollRef.current?.querySelectorAll("video") || [],
    );
    const selected =
      videos.find((video) => video.dataset.active === "true") || null;
    if (videoRef) videoRef.current = selected;
    videos.forEach((video) => {
      if (video !== selected) video.pause();
    });
    if (!selected) return;
    const update = (visible: boolean) => {
      if (!visible || document.hidden || isVideoPaused) selected.pause();
      else if (!expanded) void selected.play().catch(() => {});
    };
    let visible = false;
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        update(visible);
      },
      { threshold: 0.6 },
    );
    const onVisibility = () => update(visible);
    observer.observe(selected);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      selected.pause();
    };
  }, [activeIndex, mediaKey, isVideoPaused, videoRef, expanded]);

  const handleScroll = () => {
    if (!scrollRef.current) return;
    const { scrollLeft, clientWidth } = scrollRef.current;
    if (clientWidth > 0) {
      const idx = Math.round(scrollLeft / clientWidth);
      setActiveIndex(idx);
    }
  };

  const scrollToSlide = (idx: number) => {
    if (!scrollRef.current) return;
    const targetIdx = Math.max(0, Math.min(idx, items.length - 1));
    const width = scrollRef.current.clientWidth;
    scrollRef.current.scrollTo({
      left: targetIdx * width,
      behavior: "smooth",
    });
    setActiveIndex(targetIdx);
  };

  return (
    <div
      className="relative w-full overflow-hidden rounded-yrdly-md group bg-black"
      style={{ aspectRatio: mediaAspects[items[activeIndex]?.url] || 1 }}
    >
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`absolute inset-0 flex w-full h-full overflow-y-hidden overscroll-x-contain snap-x snap-mandatory scrollbar-hide select-none ${items.length > 1 ? "overflow-x-auto" : "overflow-x-hidden"}`}
      >
        {items.map((item, i) => {
          if (item.type === "image") {
            return (
              <div
                key={i}
                className="relative flex-shrink-0 w-full h-full snap-center cursor-pointer overflow-hidden"
                onPointerDown={(e) => {
                  dragStartPos.current = { x: e.clientX, y: e.clientY };
                  isSwiping.current = false;
                }}
                onPointerMove={(e) => {
                  if (dragStartPos.current) {
                    const dist = Math.hypot(
                      e.clientX - dragStartPos.current.x,
                      e.clientY - dragStartPos.current.y,
                    );
                    if (dist > 10) {
                      isSwiping.current = true;
                    }
                  }
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!isSwiping.current) {
                    onImageClick(i);
                  }
                }}
              >
                <Image
                  src={item.url}
                  alt={`Post media ${i + 1}`}
                  fill
                  className="object-contain post-media-image"
                  sizes="(max-width: 640px) 100vw, 626px"
                  onLoad={(event) => {
                    const image = event.currentTarget;
                    if (image.naturalWidth > 0 && image.naturalHeight > 0)
                      setMediaAspects((previous) => ({
                        ...previous,
                        [item.url]: image.naturalWidth / image.naturalHeight,
                      }));
                  }}
                />
              </div>
            );
          }

          return (
            <div
              key={i}
              className="relative flex-shrink-0 w-full h-full snap-center bg-black overflow-hidden"
            >
              <video
                data-active={activeIndex === i}
                src={
                  item.url.includes("#t=") ? item.url : `${item.url}#t=0.001`
                }
                playsInline
                controls={expanded}
                disablePictureInPicture
                controlsList="nodownload noremoteplayback nopictureinpicture"
                muted={isVideoMuted}
                loop
                preload="metadata"
                poster={poster}
                className="w-full h-full object-contain post-media-image"
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  if (video.videoWidth > 0 && video.videoHeight > 0)
                    setMediaAspects((previous) => ({
                      ...previous,
                      [item.url]: video.videoWidth / video.videoHeight,
                    }));
                }}
                onPlay={(event) => {
                  document.querySelectorAll("video").forEach((video) => {
                    if (video !== event.currentTarget && !video.paused)
                      video.pause();
                  });
                }}
                onVolumeChange={(event) => {
                  if (!event.currentTarget.muted)
                    document.querySelectorAll("video").forEach((video) => {
                      if (
                        video !== event.currentTarget &&
                        !video.paused &&
                        !video.muted
                      )
                        video.pause();
                    });
                }}
                onTimeUpdate={(event) => {
                  if (activeIndex === i && setVideoProgress) {
                    const progress =
                      (event.currentTarget.currentTime /
                        event.currentTarget.duration) *
                      100;
                    setVideoProgress(progress || 0);
                  }
                }}
                onClick={expanded ? undefined : handleVideoTap}
              />

              {!expanded && (
                <button
                  type="button"
                  aria-label="Open post video"
                  className="absolute top-3 left-3 rounded-full bg-black/70 px-3 py-2 text-xs text-white"
                  onClick={(event) => {
                    event.stopPropagation();
                    onImageClick(i);
                  }}
                >
                  Open post
                </button>
              )}
              {/* Tap-to-pause overlay icon */}
              {isVideoPaused && !seekFlash && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
                  <div className="bg-black/40 rounded-full p-3">
                    <Play className="w-7 h-7 text-white fill-white" />
                  </div>
                </div>
              )}

              {/* Seek flash */}
              {seekFlash && (
                <div
                  className={`absolute inset-y-0 ${seekFlash === "back" ? "left-0" : "right-0"} w-1/3 flex items-center justify-center pointer-events-none z-10`}
                >
                  <div className="flex flex-col items-center gap-1 bg-black/50 rounded-full px-3 py-3 animate-in fade-in zoom-in duration-150">
                    {seekFlash === "back" ? (
                      <RotateCcw className="w-5 h-5 text-white" />
                    ) : (
                      <RotateCw className="w-5 h-5 text-white" />
                    )}
                    <span className="text-[0.625rem] font-medium text-white font-yrdly-body">
                      5s
                    </span>
                  </div>
                </div>
              )}

              {/* Mute / unmute */}
              {setIsVideoMuted && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsVideoMuted((prev) => !prev);
                  }}
                  aria-label={isVideoMuted ? "Unmute video" : "Mute video"}
                  className="absolute bottom-3 right-3 z-10 flex items-center justify-center bg-black/50 hover:bg-black/70 transition-colors rounded-full w-8 h-8"
                >
                  {isVideoMuted ? (
                    <VolumeX className="w-4 h-4 text-white" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-white" />
                  )}
                </button>
              )}

              {/* Video Progress Bar */}
              {videoProgress !== undefined && (
                <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20 z-10">
                  <div
                    className="h-full bg-primary transition-all duration-100"
                    style={{ width: `${videoProgress}%` }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Prev / Next Chevrons on Desktop Hover */}
      {items.length > 1 && activeIndex > 0 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            scrollToSlide(activeIndex - 1);
          }}
          className="yrdly-no-tap-scale absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-20 hover:bg-black/80"
          aria-label="Previous slide"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      )}

      {items.length > 1 && activeIndex < items.length - 1 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            scrollToSlide(activeIndex + 1);
          }}
          className="yrdly-no-tap-scale absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-20 hover:bg-black/80"
          aria-label="Next slide"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      )}

      {/* Slide Counter Badge */}
      {items.length > 1 && (
        <div className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-bold bg-black/60 text-white z-20 pointer-events-none font-yrdly-body">
          {activeIndex + 1} / {items.length}
        </div>
      )}

      {/* Dot Indicators */}
      {items.length > 1 && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/50 backdrop-blur-sm z-20 pointer-events-none">
          {items.map((_, i) => (
            <div
              key={i}
              className={cn(
                "h-1.5 rounded-full transition-all duration-200",
                i === activeIndex ? "w-4 bg-[#82DB7E]" : "w-1.5 bg-white/60",
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── swipeable media carousel for the comments modal ───────────── */
function ModalMediaCarousel({
  items,
  initialIndex,
}: {
  items: MediaItem[];
  initialIndex: number;
}) {
  const [activeIndex, setActiveIndex] = useState(
    Math.max(0, Math.min(initialIndex, items.length - 1)),
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);
  const dragStartX = useRef(0);
  const dragStartScrollLeft = useRef(0);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollLeft =
          activeIndex * scrollRef.current.clientWidth;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const handleScroll = () => {
    if (!scrollRef.current) return;
    const { scrollLeft, clientWidth } = scrollRef.current;
    if (clientWidth > 0) {
      setActiveIndex(Math.round(scrollLeft / clientWidth));
    }
  };

  const scrollToSlide = (idx: number) => {
    if (!scrollRef.current) return;
    const targetIdx = Math.max(0, Math.min(idx, items.length - 1));
    const width = scrollRef.current.clientWidth;
    scrollRef.current.scrollTo({ left: targetIdx * width, behavior: "smooth" });
    setActiveIndex(targetIdx);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    if (!scrollRef.current) return;
    isDragging.current = true;
    dragStartX.current = e.clientX;
    dragStartScrollLeft.current = scrollRef.current.scrollLeft;
    scrollRef.current.style.scrollSnapType = "none";
    scrollRef.current.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging.current || !scrollRef.current) return;
    e.preventDefault();
    const delta = e.clientX - dragStartX.current;
    scrollRef.current.scrollLeft = dragStartScrollLeft.current - delta;
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging.current || !scrollRef.current) return;
    isDragging.current = false;
    scrollRef.current.style.scrollSnapType = "";
    try {
      scrollRef.current.releasePointerCapture(e.pointerId);
    } catch {}
    const { scrollLeft, clientWidth } = scrollRef.current;
    const nearest = Math.round(scrollLeft / clientWidth);
    scrollToSlide(nearest);
  };

  return (
    <div className="relative w-full h-full overflow-hidden group">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        className={`absolute inset-0 flex w-full h-full overflow-y-hidden overscroll-x-contain snap-x snap-mandatory scrollbar-hide select-none ${items.length > 1 ? "overflow-x-auto cursor-grab active:cursor-grabbing" : "overflow-x-hidden"}`}
      >
        {items.map((item, i) => (
          <div
            key={i}
            className="relative flex-shrink-0 w-full h-full snap-center bg-black overflow-hidden"
          >
            {item.type === "image" ? (
              <Image
                src={item.url}
                alt={`Post media ${i + 1}`}
                fill
                className="object-contain pointer-events-none"
                sizes="60vw"
                draggable={false}
              />
            ) : (
              <video
                src={
                  item.url.includes("#t=") ? item.url : `${item.url}#t=0.001`
                }
                controls
                playsInline
                preload="metadata"
                className="w-full h-full object-contain"
              />
            )}
          </div>
        ))}
      </div>

      {items.length > 1 && activeIndex > 0 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            scrollToSlide(activeIndex - 1);
          }}
          className="yrdly-no-tap-scale absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10 hover:bg-black/80"
          aria-label="Previous slide"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      )}

      {items.length > 1 && activeIndex < items.length - 1 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            scrollToSlide(activeIndex + 1);
          }}
          className="yrdly-no-tap-scale absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10 hover:bg-black/80"
          aria-label="Next slide"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      )}

      {items.length > 1 && (
        <div className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-bold bg-black/60 text-white z-10 pointer-events-none font-yrdly-body">
          {activeIndex + 1} / {items.length}
        </div>
      )}

      {items.length > 1 && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/50 backdrop-blur-sm z-10 pointer-events-none">
          {items.map((_, i) => (
            <div
              key={i}
              className={cn(
                "h-1.5 rounded-full transition-all duration-200",
                i === activeIndex ? "w-4 bg-[#82DB7E]" : "w-1.5 bg-white/60",
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── engagement row ─────────────────────────────────────────── */
function EngagementRow({
  likes,
  commentCount,
  isLiked,
  onLike,
  onComment,
  onShare,
  isBookmarked,
  onBookmark,
  allowSocial = true,
}: {
  likes: number;
  commentCount: number;
  isLiked: boolean;
  onLike: () => void;
  onComment: () => void;
  onShare: () => void;
  isBookmarked: boolean;
  onBookmark: () => void;
  allowSocial?: boolean;
}) {
  const [animating, setAnimating] = useState(false);

  const handleLike = () => {
    setAnimating(true);
    setTimeout(() => setAnimating(false), 350);
    onLike();
  };

  return (
    <div className="flex items-center justify-between pt-yrdly-sm border-t border-[var(--yrdly-glass-border)]">
      <div className="flex items-center gap-1">
        {/* Likes */}
        {allowSocial && <button
          onClick={handleLike}
          className="flex min-h-[40px] items-center gap-1.5 px-3 rounded-full motion-snappy hover:bg-[var(--yrdly-glass-bg)] hover:scale-[0.97] active:scale-[0.95]"
        >
          <Heart
            className={`w-5 h-5 ${isLiked ? "text-[var(--yrdly-action)]" : "text-[var(--yrdly-label)]"} ${
              animating ? "animate-heart-pop" : ""
            }`}
            style={{
              fill: isLiked ? "#82DB7E" : "transparent",
            }}
          />
          <span className="text-[0.8125rem] font-medium text-[var(--yrdly-label)] font-yrdly-body">
            {fmt(likes)}
          </span>
        </button>}
        {/* Comments */}
        {allowSocial && <button
          onClick={onComment}
          className="flex min-h-[40px] items-center gap-1.5 px-3 rounded-full motion-snappy hover:bg-[var(--yrdly-glass-bg)] hover:scale-[0.97] active:scale-[0.95]"
        >
          <MessageCircleMore className="w-5 h-5 text-[var(--yrdly-label)]" />
          <span className="text-[0.8125rem] font-medium text-[var(--yrdly-label)] font-yrdly-body">
            {fmt(commentCount)}
          </span>
        </button>}
        {/* Share */}
        <button
          onClick={onShare}
          className="flex min-h-[40px] items-center gap-1.5 px-3 rounded-full motion-snappy hover:bg-[var(--yrdly-glass-bg)] hover:scale-[0.97] active:scale-[0.95]"
        >
          <Share2 className="w-5 h-5 text-[var(--yrdly-label)]" />
        </button>
        {/* Bookmark */}
        <button
          onClick={onBookmark}
          aria-label={isBookmarked ? "Remove bookmark" : "Bookmark post"}
          className="flex min-h-[40px] items-center gap-1.5 px-3 rounded-full motion-snappy hover:bg-[var(--yrdly-glass-bg)] hover:scale-[0.97] active:scale-[0.95]"
        >
          <Bookmark
            className={cn(
              "w-5 h-5 transition-colors",
              isBookmarked ? "text-primary" : "text-[var(--yrdly-label)]",
            )}
            style={{ fill: isBookmarked ? "currentColor" : "transparent" }}
          />
        </button>
      </div>
    </div>
  );
}

/* ─── main PostCard ─────────────────────────────────────────────── */
const POST_REPORT_REASONS = [
  "Spam",
  "Harassment or bullying",
  "Hate speech",
  "Inappropriate content",
  "Scam or fraud",
  "Other",
];

interface PostCardProps {
  post: Post;
  onDelete?: (postId: string) => void;
  onCreatePost?: (
    postData: any,
    postId?: string,
    imageFiles?: FileList,
  ) => Promise<void>;
}

function useVisualViewportKeyboard(active: boolean) {
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    if (!active || typeof window === "undefined" || !window.visualViewport) {
      setKeyboardHeight(0);
      return;
    }

    const handleViewportChange = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const kh = Math.max(
        0,
        window.innerHeight - vv.height - (vv.offsetTop || 0),
      );
      setKeyboardHeight(kh > 60 ? kh : 0);
    };

    window.visualViewport.addEventListener("resize", handleViewportChange);
    window.visualViewport.addEventListener("scroll", handleViewportChange);
    handleViewportChange();

    return () => {
      window.visualViewport?.removeEventListener(
        "resize",
        handleViewportChange,
      );
      window.visualViewport?.removeEventListener(
        "scroll",
        handleViewportChange,
      );
    };
  }, [active]);

  return keyboardHeight;
}

export function PostCard({ post, onDelete, onCreatePost }: PostCardProps) {
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const [reportOpen, setReportOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [selectedReportReason, setSelectedReportReason] = useState<
    string | null
  >(null);
  const [reportDetails, setReportDetails] = useState("");
  const router = useRouter();
  const allowSocial = supportsPostEngagement(post.category);
  const { activeFilter } = useLocation();

  const showUserLocationOnPost = !activeFilter?.lga;

  const postLocationLabel = useMemo(() => {
    if (post.ward && post.lga) return `${post.ward}, ${post.lga}`;
    if (post.lga && post.state) return `${post.lga}, ${post.state}`;
    if (post.lga) return post.lga;
    if (post.state) return post.state;
    return null;
  }, [post.ward, post.lga, post.state]);

  const [author, setAuthor] = useState<User | null>(null);
  const [loadingAuthor, setLoadingAuthor] = useState(true);
  const [likes, setLikes] = useState(post.liked_by?.length || 0);
  const [commentCount, setCommentCount] = useState(post.comment_count || 0);
  const [isLiked, setIsLiked] = useState(false);
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [isCommentsOpen, setIsCommentsOpen] = useState(false);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const keyboardHeight = useVisualViewportKeyboard(isCommentsOpen);
  const [isEventEditDialogOpen, setIsEventEditDialogOpen] = useState(false);
  const [isTextExpanded, setIsTextExpanded] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [videoProgress, setVideoProgress] = useState(0);
  const [isVideoMuted, setIsVideoMuted] = useState(true);
  const [isVideoPaused, setIsVideoPaused] = useState(false);
  const [seekFlash, setSeekFlash] = useState<"back" | "forward" | null>(null);
  const seekFlashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const videoUrls = Array.from(
    new Set([
      ...(post.video_urls || []),
      ...(post.video_url ? [post.video_url] : []),
    ]),
  );

  useEffect(() => {
    return () => {
      if (seekFlashTimeoutRef.current)
        clearTimeout(seekFlashTimeoutRef.current);
    };
  }, []);

  const handleVideoTap = (e: React.MouseEvent<HTMLVideoElement>) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const tapX = e.clientX - rect.left;
    const ratio = rect.width > 0 ? tapX / rect.width : 0.5;

    const flashSeek = (direction: "back" | "forward") => {
      if (seekFlashTimeoutRef.current)
        clearTimeout(seekFlashTimeoutRef.current);
      setSeekFlash(direction);
      seekFlashTimeoutRef.current = setTimeout(() => setSeekFlash(null), 600);
    };

    if (ratio < 0.35) {
      video.currentTime = Math.max(video.currentTime - 5, 0);
      flashSeek("back");
    } else if (ratio > 0.65) {
      video.currentTime = Math.min(
        video.currentTime + 5,
        video.duration || video.currentTime + 5,
      );
      flashSeek("forward");
    } else {
      if (video.paused) {
        video.play().catch(() => {});
        setIsVideoPaused(false);
      } else {
        video.pause();
        setIsVideoPaused(true);
      }
    }
  };

  /* ── fetch author ── */
  useEffect(() => {
    const fetch = async () => {
      if (!post.user_id) {
        setAuthor({
          id: "unknown",
          uid: "unknown",
          name: post.author_name || "Anonymous",
          avatar_url: post.author_image || undefined,
          timestamp: post.timestamp,
        });
        setLoadingAuthor(false);
        return;
      }
      try {
        setLoadingAuthor(true);
        if (post.user) {
          setAuthor({
            id: post.user_id,
            uid: post.user_id,
            name: post.user.name || post.author_name || "Anonymous",
            avatar_url:
              post.user.avatar_url ||
              post.author_image ||
              undefined,
            timestamp: (post.user as any).created_at || post.timestamp,
            verified_seller: (post.user as any).verified_seller,
            is_verified: (post.user as any).is_verified,
            phone_verified: (post.user as any).phone_verified,
          } as any);
          setLoadingAuthor(false);
        } else {
          const { data, error } = await supabase
            .from("public_profiles")
            .select(
              "id, name, avatar_url, created_at, verified_seller, phone_verified",
            )
            .eq("id", post.user_id)
            .single();
          setAuthor(
            error
              ? {
                  id: post.user_id,
                  uid: post.user_id,
                  name: post.author_name || "Anonymous",
                  avatar_url:
                    post.author_image || undefined,
                  timestamp: post.timestamp,
                }
              : ({
                  id: data.id,
                  uid: data.id,
                  name: data.name || "Anonymous",
                  avatar_url:
                    data.avatar_url || undefined,
                  timestamp: data.created_at || post.timestamp,
                  verified_seller: data.verified_seller,
                  is_verified: (data as any).is_verified || false,
                  phone_verified: data.phone_verified,
                } as any),
          );
          setLoadingAuthor(false);
        }
      } catch {
        setAuthor({
          id: post.user_id,
          uid: post.user_id,
          name: post.author_name || "Anonymous",
          avatar_url: post.author_image || undefined,
          timestamp: post.timestamp,
        });
        setLoadingAuthor(false);
      }
    };
    fetch();
  }, [
    post.user_id,
    post.user,
    post.timestamp,
    post.author_image,
    post.author_name,
  ]);

  /* ── realtime post updates & comment count sync ── */
  useEffect(() => {
    if (!post.id) return;
    if (!allowSocial) {
      setLikes(0);
      setCommentCount(0);
      setIsLiked(false);
      return;
    }
    setLikes(post.liked_by?.length || 0);
    setCommentCount(post.comment_count || 0);
    if (currentUser && post.liked_by)
      setIsLiked(post.liked_by.includes(currentUser.id));

    // Verify exact comment count from comments table on mount
    supabase
      .from("comments")
      .select("id", { count: "exact", head: true })
      .eq("post_id", post.id)
      .then(({ count, error }) => {
        if (!error && count !== null && count !== undefined) {
          setCommentCount(count);
          if (count !== post.comment_count) {
            supabase
              .from("posts")
              .update({ comment_count: count })
              .eq("id", post.id)
              .then();
          }
        }
      });

    const ch = supabase
      .channel(`post-${post.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "posts",
          filter: `id=eq.${post.id}`,
        },
        (payload) => {
          if (payload.new) {
            const p = payload.new as any;
            setLikes(p.liked_by?.length || 0);
            setCommentCount(p.comment_count || 0);
            if (currentUser && p.liked_by)
              setIsLiked(p.liked_by.includes(currentUser.id));
          }
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [allowSocial, post.id, post.liked_by, post.comment_count, currentUser]);

  useEffect(() => {
    const bookmark = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.postId === post.id) setIsBookmarked(detail.saved);
    };
    window.addEventListener("yrdly:bookmark", bookmark);
    return () => window.removeEventListener("yrdly:bookmark", bookmark);
  }, [post.id]);
  /* ── bookmark state ── */
  useEffect(() => {
    if (!currentUser || !post.id) return;
    supabase
      .from("post_bookmarks")
      .select("id")
      .eq("post_id", post.id)
      .eq("user_id", currentUser.id)
      .maybeSingle()
      .then(({ data }) => setIsBookmarked(!!data));
  }, [currentUser, post.id]);

  const handleBookmarkToggle = async () => {
    if (!currentUser || !post.id) return;
    const newBookmarked = !isBookmarked;
    setIsBookmarked(newBookmarked);

    if (newBookmarked) {
      const { error } = await supabase
        .from("post_bookmarks")
        .insert({ post_id: post.id, user_id: currentUser.id });
      if (error) {
        setIsBookmarked(false);
        if (error.code !== "23505") {
          toast({
            variant: "destructive",
            title: "Error",
            description: "Could not save post.",
          });
        }
      }
    } else {
      const { error } = await supabase
        .from("post_bookmarks")
        .delete()
        .match({ post_id: post.id, user_id: currentUser.id });
      if (error) {
        setIsBookmarked(true);
        toast({
          variant: "destructive",
          title: "Error",
          description: "Could not remove bookmark.",
        });
      }
    }
  };

  const handleLike = async () => {
    if (!allowSocial || !currentUser || !post.id) return;
    const previousIsLiked = isLiked;
    const previousLikes = likes;

    const nextIsLiked = !previousIsLiked;
    setIsLiked(nextIsLiked);
    setLikes(nextIsLiked ? previousLikes + 1 : Math.max(0, previousLikes - 1));

    try {
      const { data, error } = await supabase.rpc("toggle_post_like", {
        p_post_id: post.id,
        p_user_id: currentUser.id,
      });

      if (error) throw error;

      if (data) {
        setIsLiked(data.is_liked);
        setLikes(data.likes_count);
      }

      if (nextIsLiked) {
        try {
          const { NotificationTriggers } =
            await import("@/lib/notifications/notification-triggers");
          await NotificationTriggers.onPostLiked(post.id, currentUser.id);
        } catch {}
      } else {
        try {
          const { NotificationTriggers } =
            await import("@/lib/notifications/notification-triggers");
          await NotificationTriggers.onPostUnliked(post.id, currentUser.id);
        } catch {}
      }
    } catch {
      setIsLiked(previousIsLiked);
      setLikes(previousLikes);
      toast({
        variant: "destructive",
        title: "Error",
        description: "Failed to update like.",
      });
    }
  };

  const handleShare = async () => {
    // Share ONLY the link. Adding text/title/files makes WhatsApp send a plain
    // message or an image instead of unfurling the link into the preview card.
    const url = `${window.location.origin}/posts/${post.id}`;

    if (navigator.share) {
      try {
        await navigator.share({ url });
        if (currentUser?.id) {
          const { NotificationTriggers } =
            await import("@/lib/notifications/notification-triggers");
          await NotificationTriggers.onPostShared(post.id, currentUser.id);
        }
      } catch {}
    } else {
      try {
        await navigator.clipboard.writeText(url);
        toast({
          title: "Link copied!",
          description: "Post link copied to clipboard.",
        });
        if (currentUser?.id) {
          const { NotificationTriggers } =
            await import("@/lib/notifications/notification-triggers");
          await NotificationTriggers.onPostShared(post.id, currentUser.id);
        }
      } catch {
        toast({
          variant: "destructive",
          title: "Error",
          description: "Could not copy link.",
        });
      }
    }
  };

  const handleReportPost = async (reason: string) => {
    if (!currentUser || !post.id || reporting) return;
    setReporting(true);
    try {
      const { error: primaryErr } = await supabase.from("post_reports").insert({
        post_id: post.id,
        reporter_id: currentUser.id,
        reason,
      });

      if (primaryErr && primaryErr.code !== "23505") {
        console.warn(
          "[PostCard] post_reports insert failed, falling back to reports table:",
          primaryErr.message,
        );
        const { error: fallbackErr } = await supabase.from("reports").insert({
          reporter_id: currentUser.id,
          user_id: currentUser.id,
          category: "post_report",
          subject: `Post Report: ${reason}`,
          description: `Reported post ${post.id}. Reason: ${reason}`,
          status: "open",
        });
        if (fallbackErr) throw fallbackErr;
      }

      setReportOpen(false);
      setSelectedReportReason(null);
      setReportDetails("");
      toast({
        title:
          primaryErr && primaryErr.code === "23505"
            ? "Already reported"
            : "Post reported",
        description:
          primaryErr && primaryErr.code === "23505"
            ? "You've already reported this post."
            : "Thanks, we'll review it.",
      });
    } catch (err: any) {
      console.error("[PostCard] Report submission error:", err);
      toast({
        variant: "destructive",
        title: "Error",
        description: "Could not submit report.",
      });
    } finally {
      setReporting(false);
    }
  };

  const handleDelete = async () => {
    if (!currentUser || !post.id || currentUser.id !== post.user_id) return;
    try {
      const { error } = await supabase.from("posts").delete().eq("id", post.id);
      if (error) {
        toast({
          variant: "destructive",
          title: "Error",
          description: error.message || "Failed to delete post.",
        });
        return;
      }
      await supabase.from("comments").delete().eq("post_id", post.id);
      toast({ title: "Post deleted" });
      if (onDelete) await onDelete(post.id);
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Error",
        description: error.message || "Failed to delete post.",
      });
    }
  };

  const handleMessageSeller = async () => {
    if (!currentUser || !author || currentUser.id === author.id) return;
    const sortedIds = [currentUser.id, author.id].sort();
    try {
      if (post.category === "For Sale") {
        const { data: existing } = await supabase
          .from("conversations")
          .select("id")
          .contains("participant_ids", [currentUser.id])
          .eq("type", "marketplace")
          .eq("item_id", post.id);
        let cid: string;
        if (existing && existing.length > 0) {
          cid = existing[0].id;
        } else {
          const { data: nc } = await supabase
            .from("conversations")
            .insert({
              participant_ids: sortedIds,
              type: "marketplace",
              item_id: post.id,
              item_title: post.text || "Item",
              item_image: post.image_url || post.image_urls?.[0] || "",
              item_price: post.price || 0,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .select("id")
            .single();
          if (!nc) {
            toast({
              variant: "destructive",
              title: "Error",
              description: "Could not create conversation.",
            });
            return;
          }
          cid = nc.id;
        }
        router.push(`/messages/${cid}`);
      } else {
        const { data: all } = await supabase
          .from("conversations")
          .select("id, participant_ids")
          .contains("participant_ids", [currentUser.id]);
        const existing = all?.filter(
          (c) =>
            c.participant_ids.includes(author.id) &&
            c.participant_ids.length === 2,
        );
        let cid: string;
        if (existing && existing.length > 0) {
          cid = existing[0].id;
        } else {
          const { data: nc } = await supabase
            .from("conversations")
            .insert({
              participant_ids: sortedIds,
              created_at: new Date().toISOString(),
            })
            .select("id")
            .single();
          if (!nc) {
            toast({
              variant: "destructive",
              title: "Error",
              description: "Could not create conversation.",
            });
            return;
          }
          cid = nc.id;
        }
        router.push(`/messages/${cid}`);
      }
    } catch {
      toast({
        variant: "destructive",
        title: "Error",
        description: "Could not open conversation.",
      });
    }
  };

  const openProfile = () => {
    if (author && author.id !== currentUser?.id)
      router.push(`/profile/${author.id}`);
  };

  // Shared destination logic so tapping the post body and tapping a photo
  // always land in the same place.
  const goToPostDestination = () => {
    window.dispatchEvent(new Event("yrdly:remember-feed"));
    if (post.category === "For Sale") {
      router.push(`/marketplace/${post.id}`);
      return;
    }
    if (post.category === "Event") {
      if (post.event_link) {
        const cleanLink = post.event_link.split("?")[0];
        const parts = cleanLink.split("/");
        const eventId = parts.pop() || parts.pop();
        if (eventId) {
          router.push(`/events/${eventId}`);
          return;
        }
      }
      router.push(`/events/${post.id}`);
      return;
    }
    router.push(`/posts/${post.id}`);
  };

  const handleCardClick = (e: React.MouseEvent) => {
    if (
      (e.target as HTMLElement).closest(
        'button, a, [role="dialog"], [role="menu"]',
      )
    )
      return;
    if (window.getSelection()?.toString()) return;
    if (!isCommentsOpen) {
      goToPostDestination();
    }
  };

  const handleImageClick = (index: number) => {
    setSelectedImageIndex(index);
    goToPostDestination();
  };

  // Instagram-style: double-tap a photo to like it, with a heart burst over the image.
  // A single tap still opens the post, just after the double-tap window closes.
  const mediaTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [heartBurstKey, setHeartBurstKey] = useState(0);
  useEffect(() => () => {
    if (mediaTapTimer.current) clearTimeout(mediaTapTimer.current);
  }, []);
  const handleMediaTap = (index: number) => {
    if (!allowSocial || !currentUser) {
      handleImageClick(index);
      return;
    }
    if (mediaTapTimer.current) {
      clearTimeout(mediaTapTimer.current);
      mediaTapTimer.current = null;
      if (!isLiked) void handleLike();
      setHeartBurstKey((k) => k + 1);
      return;
    }
    mediaTapTimer.current = setTimeout(() => {
      mediaTapTimer.current = null;
      handleImageClick(index);
    }, 260);
  };
  const heartBurst = heartBurstKey > 0 ? (
    <div
      key={heartBurstKey}
      aria-hidden
      className="pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      <Heart
        className="h-24 w-24 text-white animate-heart-burst"
        style={{ fill: "#fff", filter: "drop-shadow(0 8px 28px rgba(0,0,0,0.35))" }}
      />
    </div>
  ) : null;

  const getEventDate = () => {
    if (!post.event_date) return "";
    try {
      return new Date(post.event_date).toLocaleDateString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        weekday: "short",
        month: "short",
        day: "numeric",
      });
    } catch {
      return "";
    }
  };

  const getLocation = (loc: unknown): string => {
    if (!loc || typeof loc !== "object") return "";
    const o = loc as Record<string, unknown>;
    if (typeof o.address === "string") return o.address;
    return "";
  };

  const urls = post.image_urls?.length
    ? post.image_urls
    : post.image_url
      ? [post.image_url]
      : [];
  const mediaItems: MediaItem[] = [
    ...urls.map((url) => ({ type: "image" as const, url })),
    ...videoUrls.map((url) => ({ type: "video" as const, url })),
  ];
  const showShoppablePhotoCollage =
    post.category === "For Sale" && urls.length >= 2 && videoUrls.length === 0;

  /* ── post header ── */
  const PostHeader = (
    <div className="flex items-start justify-between gap-2 px-yrdly-md pt-yrdly-md pb-yrdly-sm">
      <div className="flex items-center gap-3 min-w-0">
        {loadingAuthor ? (
          <Skeleton className="w-10 h-10 rounded-full flex-shrink-0 bg-[var(--yrdly-glass-bg)]" />
        ) : (
          <button onClick={openProfile} className="flex-shrink-0">
            <Avatar className="h-10 w-10">
              <AvatarImage src={author?.avatar_url} />
              <AvatarFallback
                className="text-xs text-primary-foreground font-yrdly-body"
                style={{ background: GREEN }}
              >
                {author?.name?.charAt(0) || "?"}
              </AvatarFallback>
            </Avatar>
          </button>
        )}
        {loadingAuthor ? (
          <div className="space-y-1">
            <Skeleton className="h-3 w-24 bg-[var(--yrdly-glass-bg)]" />
            <Skeleton className="h-2 w-16 bg-[var(--yrdly-glass-bg)]" />
          </div>
        ) : (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button onClick={openProfile} className="flex items-center gap-1">
                <span className="font-yrdly-display font-bold text-[0.875rem] text-foreground hover:underline">
                  {author?.name || "Anonymous"}
                </span>
                {(author?.verified_seller ||
                  (author as any)?.is_verified ||
                  (author as any)?.phone_verified ||
                  (post.user as any)?.verified_seller ||
                  (post.user as any)?.is_verified ||
                  (post.user as any)?.phone_verified) && (
                  <VerifiedBadge
                    size={16}
                    type={
                      author?.verified_seller ||
                      (post.user as any)?.verified_seller
                        ? "seller"
                        : "user"
                    }
                  />
                )}
              </button>
              <span className="text-[var(--yrdly-label)] text-[0.6875rem]">
                •
              </span>
              <span className="font-yrdly-body font-normal text-[0.6875rem] text-[var(--yrdly-label)]">
                {timeAgo(post.timestamp ? new Date(post.timestamp) : null)}
              </span>
              {showUserLocationOnPost && postLocationLabel && (
                <>
                  <span className="text-[var(--yrdly-label)] text-[0.6875rem]">
                    •
                  </span>
                  <span className="font-yrdly-body font-normal text-[0.6875rem] text-[var(--yrdly-label)] flex items-center gap-0.5">
                    <MapPin className="w-3 h-3 text-primary inline-block" />
                    {postLocationLabel}
                  </span>
                </>
              )}
              {post.is_edited && (
                <>
                  <span className="text-[var(--yrdly-label)] text-[0.6875rem]">
                    •
                  </span>
                  <span className="font-yrdly-body font-normal text-[0.6875rem] text-[var(--yrdly-label)]">
                    edited
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        <CategoryTag category={post.category} />
        {currentUser && currentUser.id !== post.user_id && (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  aria-label="Post options"
                  className="p-2 -m-2 rounded hover:bg-accent text-[var(--yrdly-label)] hover:text-foreground"
                >
                  <MoreHorizontal className="w-5 h-5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="bg-card border-border font-yrdly-body"
              >
                <DropdownMenuItem
                  onSelect={() => setReportOpen(true)}
                  className="text-red-400 focus:text-red-400 focus:bg-red-500/10 cursor-pointer"
                >
                  <Flag className="mr-2 h-4 w-4" /> Report
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <AlertDialog
              open={reportOpen}
              onOpenChange={(open) => {
                setReportOpen(open);
                if (!open) {
                  setSelectedReportReason(null);
                  setReportDetails("");
                }
              }}
            >
              <AlertDialogContent className="max-h-[85dvh] overflow-y-auto bg-card border-border text-foreground rounded-[24px] max-w-[400px] font-yrdly-body">
                <AlertDialogHeader className="text-center">
                  <AlertDialogTitle className="font-yrdly-display">
                    Report post
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    Why are you reporting this?
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="flex flex-col gap-2 mt-2">
                  {POST_REPORT_REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      disabled={reporting}
                      onClick={() => setSelectedReportReason(reason)}
                      aria-pressed={selectedReportReason === reason}
                      className={`w-full text-left px-4 py-3 rounded-[14px] border border-border hover:bg-accent text-sm font-medium transition-colors disabled:opacity-50 ${
                        selectedReportReason === reason ? "bg-accent" : ""
                      }`}
                    >
                      {reason}
                    </button>
                  ))}
                </div>
                {selectedReportReason && (
                  <div className="mt-3 space-y-2">
                    <label
                      htmlFor="post-report-details"
                      className="text-sm font-medium"
                    >
                      {selectedReportReason === "Other"
                        ? "Describe what you want to report"
                        : "Additional details (optional)"}
                    </label>
                    <textarea
                      id="post-report-details"
                      value={reportDetails}
                      onChange={(event) => setReportDetails(event.target.value)}
                      placeholder="Add details to help us review this report"
                      rows={3}
                      maxLength={1000}
                      disabled={reporting}
                      className="w-full resize-y rounded-[14px] border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                )}
                <AlertDialogFooter className="mt-2">
                  <button
                    type="button"
                    disabled={
                      reporting ||
                      !selectedReportReason ||
                      (selectedReportReason === "Other" &&
                        !reportDetails.trim())
                    }
                    onClick={() => {
                      if (!selectedReportReason) return;
                      const reason =
                        selectedReportReason === "Other"
                          ? reportDetails.trim()
                          : reportDetails.trim()
                            ? `${selectedReportReason}: ${reportDetails.trim()}`
                            : selectedReportReason;
                      void handleReportPost(reason);
                    }}
                    className="w-full rounded-[14px] bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {reporting ? "Submitting..." : "Submit report"}
                  </button>
                  <AlertDialogCancel className="w-full mt-0 bg-transparent hover:bg-accent text-foreground border border-border rounded-[14px] h-12 font-semibold">
                    Cancel
                  </AlertDialogCancel>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
        {currentUser?.id === post.user_id && (
          <AlertDialog>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="p-2 -m-2 rounded hover:bg-accent text-[var(--yrdly-label)] hover:text-foreground">
                  <MoreHorizontal className="w-5 h-5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="bg-card border-border font-yrdly-body"
              >
                {(() => {
                  const canEdit =
                    Date.now() -
                      new Date(
                        post.created_at || post.timestamp || Date.now(),
                      ).getTime() <=
                    15 * 60 * 1000;
                  if (!canEdit) return null;

                  if (post.category === "Event") {
                    return (
                      <DropdownMenuItem
                        onClick={() => router.push(`/events/${post.id}/manage`)}
                        className="focus:bg-accent cursor-pointer"
                      >
                        <Edit className="mr-2 h-4 w-4" /> Manage Event
                      </DropdownMenuItem>
                    );
                  }

                  if (
                    (post as any).category === "For Sale" ||
                    (post as any).category === "Giveaway"
                  ) {
                    return (
                      <DropdownMenuItem
                        onClick={() =>
                          router.push(`/marketplace/edit/${post.id}`)
                        }
                        className="focus:bg-accent cursor-pointer"
                      >
                        <Edit className="mr-2 h-4 w-4" /> Edit Listing
                      </DropdownMenuItem>
                    );
                  }

                  return null;
                })()}
                <AlertDialogTrigger asChild>
                  <DropdownMenuItem
                    onSelect={(e) => e.preventDefault()}
                    className="text-red-400 focus:text-red-400 focus:bg-red-500/10"
                  >
                    <Trash2 className="mr-2 h-4 w-4" /> Delete
                  </DropdownMenuItem>
                </AlertDialogTrigger>
              </DropdownMenuContent>
            </DropdownMenu>
            <AlertDialogContent className="bg-card border-border font-yrdly-body">
              <AlertDialogHeader>
                <AlertDialogTitle className="font-yrdly-display">
                  Delete post?
                </AlertDialogTitle>
                <AlertDialogDescription className="font-yrdly-body">
                  This will permanently delete your post and all its comments.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="bg-muted border-0 font-yrdly-body">
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDelete}
                  className="bg-red-600 hover:bg-red-700 font-yrdly-body"
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
    </div>
  );

  /* ── card content by type ── */
  let cardContent: React.ReactNode;

  if (post.category === "Event") {
    cardContent = (
      <>
        {PostHeader}
        {/* Title above image */}
        {(post.title || post.text) && (
          <p className="px-yrdly-md pb-yrdly-xs font-yrdly-display font-bold text-[1.125rem] text-foreground leading-[21px]">
            {post.title || post.text?.split("\n")[0]}
          </p>
        )}
        {/* Media Carousel */}
        {mediaItems.length > 0 && (
          <div className="relative px-yrdly-sm pb-yrdly-sm">
            <MediaCollage
              items={mediaItems}
              onImageClick={handleMediaTap}
              videoRef={videoRef}
              isVideoMuted={isVideoMuted}
              setIsVideoMuted={setIsVideoMuted}
              isVideoPaused={isVideoPaused}
              setIsVideoPaused={setIsVideoPaused}
              videoProgress={videoProgress}
              setVideoProgress={setVideoProgress}
              seekFlash={seekFlash}
              handleVideoTap={handleVideoTap}
              poster={post.video_thumbnail_url ?? undefined}
            />
            {heartBurst}
          </div>
        )}
        {/* Description text */}
        {post.text && post.title && (
          <p className="px-yrdly-md pb-yrdly-xs font-yrdly-body font-normal text-[0.8125rem] text-[var(--yrdly-label)] leading-[15px]">
            {post.text}
          </p>
        )}
        {/* Event meta */}
        <div className="px-yrdly-md pb-yrdly-sm space-y-2 font-yrdly-body">
          {post.event_date && (
            <div className="flex items-center gap-2 text-[var(--yrdly-label)]">
              <Calendar className="w-5 h-5 flex-shrink-0" />
              <span className="font-yrdly-body font-normal text-[0.8125rem]">
                {getEventDate()}
              </span>
            </div>
          )}
          {post.event_location && (
            <div className="flex items-center gap-2 text-[var(--yrdly-label)]">
              <MapPin className="w-5 h-5 flex-shrink-0" />
              <span className="font-yrdly-body font-normal text-[0.8125rem]">
                {getLocation(post.event_location)}
              </span>
            </div>
          )}
        </div>
        {/* Price + share */}
        {post.price != null && post.price > 0 && (
          <div className="flex items-center justify-between px-yrdly-md pb-yrdly-sm">
            <span className="font-yrdly-display font-bold text-[1.5rem] leading-[28px] text-primary">
              {formatPrice(post.price)}
            </span>
            <button
              onClick={handleShare}
              className="text-[var(--yrdly-label)] hover:text-foreground"
            >
              <Share2 className="w-5 h-5" />
            </button>
          </div>
        )}
      </>
    );
  } else if (post.category === "For Sale") {
    const itemTitle = post.title || post.text?.split("\n")[0] || "Item";
    const desc = post.description || (post.title ? post.text : undefined);
    cardContent = (
      <>
        {PostHeader}
        {/* Item name */}
        <p className="px-yrdly-md pb-yrdly-xs font-yrdly-display font-semibold text-[1.125rem] text-foreground leading-[21px]">
          {itemTitle}
        </p>
        {/* Photo-only marketplace posts use an adaptive collage; video retains the carousel. */}
        {showShoppablePhotoCollage && (
          <div className="px-yrdly-sm pb-yrdly-sm">
            <ShoppablePhotoCollage
              images={urls}
              title={itemTitle}
              priceLabel={post.price ? formatPrice(post.price) : "Free"}
              onOpen={handleImageClick}
            />
          </div>
        )}
        {!showShoppablePhotoCollage && mediaItems.length > 0 && (
          <div className="px-yrdly-sm pb-yrdly-sm">
            <MediaCollage
              items={mediaItems}
              onImageClick={handleImageClick}
              videoRef={videoRef}
              isVideoMuted={isVideoMuted}
              setIsVideoMuted={setIsVideoMuted}
              isVideoPaused={isVideoPaused}
              setIsVideoPaused={setIsVideoPaused}
              videoProgress={videoProgress}
              setVideoProgress={setVideoProgress}
              seekFlash={seekFlash}
              handleVideoTap={handleVideoTap}
              poster={post.video_thumbnail_url ?? undefined}
            />
          </div>
        )}
        {/* Price */}
        {!showShoppablePhotoCollage && (
          <p className="px-yrdly-md pb-1 font-yrdly-display font-bold text-[1.5rem] leading-[28px] text-primary">
            {post.price ? formatPrice(post.price) : "Free"}
          </p>
        )}
        {/* Description / subtitle */}
        {desc && (
          <p className="px-yrdly-md pb-yrdly-sm font-yrdly-body font-normal text-[0.8125rem] text-[var(--yrdly-label)] leading-[15px]">
            {desc}
          </p>
        )}
        {/* Message seller */}
        <div className="flex items-center justify-between px-yrdly-md pb-yrdly-sm gap-2">
          <div className="flex-1 flex items-center rounded-full overflow-hidden h-10 gap-2 px-4 border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] backdrop-blur-md">
            <Avatar className="h-6 w-6 flex-shrink-0">
              <AvatarImage src={author?.avatar_url} />
              <AvatarFallback
                className="text-[0.5625rem] text-primary-foreground font-yrdly-body"
                style={{ background: GREEN }}
              >
                {author?.name?.charAt(0)}
              </AvatarFallback>
            </Avatar>
            <button
              onClick={handleMessageSeller}
              className="flex-1 text-left font-yrdly-body italic font-extralight text-[0.625rem] text-[var(--yrdly-label)]"
            >
              {currentUser?.id === author?.id
                ? "Your listing"
                : "Send seller a message"}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleShare}
              className="text-[var(--yrdly-label)] hover:text-foreground"
            >
              <Share2 className="w-5 h-5" />
            </button>
          </div>
        </div>
      </>
    );
  } else {
    // General post
    const text = post.text || "";
    const maxLength = 180;
    const shouldTruncate = text.length > maxLength;
    const displayText =
      isTextExpanded || !shouldTruncate ? text : text.slice(0, maxLength) + "…";

    cardContent = (
      <>
        {PostHeader}
        <DailyPromptQuote promptId={post.daily_prompt_id} answerId={post.id} />
        <DailyChallengeQuote challengeId={post.daily_challenge_id} />
        {/* Body text */}
        {text && (
          <div className="px-yrdly-md pb-yrdly-sm">
            <p className="font-yrdly-body font-normal text-base leading-relaxed text-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
              {displayText}
              {shouldTruncate && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsTextExpanded(!isTextExpanded);
                  }}
                  className="ml-1 font-yrdly-body font-medium text-[0.75rem] text-[var(--yrdly-label)] hover:text-primary"
                >
                  {isTextExpanded ? "see less" : "see more"}
                </button>
              )}
            </p>
          </div>
        )}
        {/* Media Carousel */}
        {mediaItems.length > 0 && (
          <div className="relative px-yrdly-sm pb-yrdly-sm">
            <MediaCollage
              items={mediaItems}
              onImageClick={handleMediaTap}
              videoRef={videoRef}
              isVideoMuted={isVideoMuted}
              setIsVideoMuted={setIsVideoMuted}
              isVideoPaused={isVideoPaused}
              setIsVideoPaused={setIsVideoPaused}
              videoProgress={videoProgress}
              setVideoProgress={setVideoProgress}
              seekFlash={seekFlash}
              handleVideoTap={handleVideoTap}
              poster={post.video_thumbnail_url ?? undefined}
            />
            {heartBurst}
          </div>
        )}
        {/* Engagement */}
        <div className="px-yrdly-md pb-yrdly-md pt-yrdly-xs">
          <EngagementRow
            likes={likes}
            commentCount={commentCount}
            isLiked={isLiked}
            onLike={handleLike}
            onComment={() => setIsCommentsOpen(true)}
            onShare={handleShare}
            isBookmarked={isBookmarked}
            onBookmark={handleBookmarkToggle}
            allowSocial={allowSocial}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <GlassCard
        className="w-full mb-4 cursor-pointer motion-snappy p-0 overflow-hidden"
        onClick={handleCardClick}
      >
        {cardContent}
      </GlassCard>

      {/* Comments — Mobile Drawer / Desktop Modal */}
      {allowSocial && <Drawer
        open={isCommentsOpen}
        onOpenChange={setIsCommentsOpen}
        repositionInputs={false}
      >
        <DrawerContent
          className="p-0 border-t md:border border-[var(--yrdly-glass-border)] rounded-t-[24px] md:rounded-xl max-h-[88vh] md:max-h-[90vh] md:h-[min(90vh,700px)] md:max-w-[935px] md:mx-auto overflow-hidden"
          style={{
            transform:
              keyboardHeight > 0
                ? `translate3d(0, -${keyboardHeight}px, 0)`
                : undefined,
            transition: "transform 0.25s cubic-bezier(0.2, 0.9, 0.3, 1)",
          }}
        >
          <DrawerHeader className="sr-only">
            <DrawerTitle>Comments</DrawerTitle>
            <DrawerDescription>
              View and post comments on this post.
            </DrawerDescription>
          </DrawerHeader>

          <div className="w-full h-full flex flex-col md:flex-row bg-background overflow-hidden min-h-0 flex-1 relative">
            {/* Desktop Close Button */}
            <button
              onClick={() => setIsCommentsOpen(false)}
              className="hidden md:flex absolute top-4 right-4 z-20 items-center justify-center w-8 h-8 rounded-full text-foreground/70 hover:bg-accent transition-colors"
              aria-label="Close comments"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Left — image, video, or text-only writing (Desktop) */}
            {mediaItems.length > 0 ? (
              <div className="hidden md:block relative flex-1 min-w-0 h-full bg-black overflow-hidden">
                <ModalMediaCarousel
                  items={mediaItems}
                  initialIndex={selectedImageIndex}
                />
              </div>
            ) : (
              <div className="hidden md:flex flex-1 min-w-0 h-full bg-[var(--yrdly-glass-bg)] overflow-hidden flex-col p-10 justify-center">
                <div className="flex items-center gap-3 mb-5">
                  <Avatar className="h-11 w-11 flex-shrink-0">
                    <AvatarImage src={author?.avatar_url} />
                    <AvatarFallback className="bg-[#82DB7E] text-[#050505] font-bold">
                      {author?.name?.charAt(0) || "?"}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="font-yrdly-display font-bold text-sm text-foreground truncate">
                      {author?.name || "Anonymous"}
                    </p>
                    {post.category && (
                      <span
                        className="inline-block mt-0.5 px-2.5 py-0.5 rounded-full font-sans font-medium text-[0.6875rem] text-foreground"
                        style={{ background: "var(--c-card2)" }}
                      >
                        {post.category}
                      </span>
                    )}
                  </div>
                </div>
                <p className="font-sans text-2xl leading-snug text-foreground whitespace-pre-wrap break-words max-h-[70%] overflow-y-auto">
                  {post.text}
                </p>
              </div>
            )}

            {/* Right — header + comments + input */}
            <div className="w-full md:w-[400px] flex-shrink-0 flex flex-col min-h-0 h-full border-l-0 md:border-l border-[var(--yrdly-glass-border)] bg-background">
              {/* Desktop Author Header */}
              <div className="hidden md:flex items-center gap-3 px-4 py-3 border-b border-[var(--yrdly-glass-border)] flex-shrink-0">
                <Avatar className="h-8 w-8 flex-shrink-0">
                  <AvatarImage src={author?.avatar_url} />
                  <AvatarFallback className="bg-[#82DB7E] text-[#050505] text-xs font-bold">
                    {author?.name?.charAt(0) || "?"}
                  </AvatarFallback>
                </Avatar>
                <span className="font-yrdly-display font-bold text-sm text-foreground truncate">
                  {author?.name || "Anonymous"}
                </span>
              </div>

              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <CommentSection
                  postId={post.id}
                  post={post}
                  author={author}
                  onCommentCountChange={setCommentCount}
                  onClose={() => setIsCommentsOpen(false)}
                  hidePostPreview
                />
              </div>
            </div>
          </div>
        </DrawerContent>
      </Drawer>}
    </>
  );
}
