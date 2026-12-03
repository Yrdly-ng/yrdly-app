"use client";

import React from "react";
import Image from "next/image";
import { Heart, MessageCircle, PlayCircle, Layers } from "lucide-react";
import type { Post } from "@/types/index";
import { supportsPostEngagement } from "@/lib/posts/post-engagement";

interface ProfilePostGridItemProps {
  post: Post;
  onPress: () => void;
}


function GeneratedVideoThumbnail({ src, alt }: { src: string; alt: string }) {
  const [thumbnail, setThumbnail] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";

    const cleanup = () => {
      video.removeEventListener("loadeddata", seekToFrame);
      video.removeEventListener("seeked", captureFrame);
      video.removeEventListener("error", fail);
      video.removeAttribute("src");
      video.load();
    };
    const fail = () => cleanup();
    const captureFrame = () => {
      if (!active || !video.videoWidth || !video.videoHeight) return;
      try {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) return;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.76);
        if (active) setThumbnail(dataUrl);
      } catch {
        // Cross-origin or unsupported codecs keep the video preview fallback.
      }
    };
    const seekToFrame = () => {
      try {
        const target = Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(0.5, video.duration * 0.1)
          : 0;
        if (target > 0) video.currentTime = target;
        else captureFrame();
      } catch {
        captureFrame();
      }
    };

    video.addEventListener("loadeddata", seekToFrame);
    video.addEventListener("seeked", captureFrame);
    video.addEventListener("error", fail);
    video.src = src;
    video.load();

    const timeout = window.setTimeout(() => {
      if (active && !thumbnail) cleanup();
    }, 8000);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      cleanup();
    };
  }, [src]);

  return thumbnail ? (
    <Image src={thumbnail} alt={alt} fill unoptimized className="object-cover" />
  ) : (
    <video
      src={src.includes("#t=") ? src : `${src}#t=0.001`}
      muted
      playsInline
      preload="auto"
      aria-label={alt}
      className="h-full w-full object-cover"
    />
  );
}

export function ProfilePostGridItem({ post, onPress }: ProfilePostGridItemProps) {
  const imageUrls = post.image_urls?.length
    ? post.image_urls
    : post.image_url
    ? [post.image_url]
    : [];
  const videoUrl = post.video_url || ((post as any).video_urls?.[0] as string | undefined);
  const imageUrl = imageUrls[0] || post.video_thumbnail_url || null;
  const isVideo = Boolean(videoUrl);
  const showEngagement = supportsPostEngagement(post.category);
  const likesCount = showEngagement ? post.liked_by?.length || 0 : 0;
  const commentCount = showEngagement ? post.comment_count || 0 : 0;

  return (
    <div
      onClick={onPress}
      className="group relative aspect-square w-full cursor-pointer overflow-hidden rounded-xl bg-muted border border-border/40 transition-all duration-200 hover:shadow-lg"
    >
      {/* Media or Text Content */}
      {imageUrl ? (
        <Image
          src={imageUrl}
          alt={post.text || "Post"}
          fill
          className="object-cover transition-transform duration-300 group-hover:scale-105"
        />
      ) : isVideo && videoUrl ? (
        <div className="relative h-full w-full overflow-hidden bg-emerald-950/60">
          <GeneratedVideoThumbnail src={videoUrl} alt={post.text || "Video post"} />
          <div className="absolute inset-0 flex items-center justify-center bg-black/15">
            <PlayCircle className="h-10 w-10 text-white drop-shadow-md" />
          </div>
        </div>
      ) : (
        <div className="flex h-full w-full flex-col justify-between p-3.5 bg-gradient-to-br from-card via-background to-muted text-foreground">
          <p className="line-clamp-4 text-xs font-semibold leading-relaxed">
            {post.text || "Post"}
          </p>
          <span className="text-[0.625rem] text-primary font-bold uppercase tracking-wider">
            {post.category || "Post"}
          </span>
        </div>
      )}

      {/* Video Indicator */}
      {isVideo && (
        <div className="absolute top-2 right-2 rounded-full bg-background/70 backdrop-blur-md p-1 shadow-sm">
          <PlayCircle className="h-4 w-4 text-primary" />
        </div>
      )}

      {/* Multiple Images Indicator */}
      {imageUrls.length > 1 && !isVideo && (
        <div className="absolute top-2 right-2 rounded-full bg-background/70 backdrop-blur-md p-1 shadow-sm">
          <Layers className="h-4 w-4 text-primary" />
        </div>
      )}

      {/* Hover Stats Overlay */}
      {showEngagement && <div className="absolute inset-0 flex items-center justify-center gap-6 bg-black/50 backdrop-blur-[2px] opacity-0 transition-opacity duration-200 group-hover:opacity-100">
        <div className="flex items-center gap-1.5 text-white font-bold text-sm">
          <Heart className="h-4 w-4 fill-white" />
          <span>{likesCount}</span>
        </div>
        <div className="flex items-center gap-1.5 text-white font-bold text-sm">
          <MessageCircle className="h-4 w-4 fill-white" />
          <span>{commentCount}</span>
        </div>
      </div>}
    </div>
  );
}
