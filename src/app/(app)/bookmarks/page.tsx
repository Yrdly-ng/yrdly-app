"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Bookmark } from "@phosphor-icons/react";
import { supabase } from "@/lib/supabase/supabase";
import { useAuth } from "@/hooks/use-supabase-auth";
import { PostCard } from "@/components/posts/PostCard";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import type { Post } from "@/types";

const FONT = "var(--font-work-sans)";

export default function BookmarksPage() {
  const { user } = useAuth();
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;

    const fetchBookmarks = async () => {
      try {
        const { data, error } = await supabase
          .from("post_bookmarks")
          .select("created_at, posts(*)")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false });

        if (error) throw error;

        const bookmarkedPosts = (data || [])
          .map((row: any) => row.posts)
          .filter(Boolean) as Post[];

        setPosts(bookmarkedPosts);
      } catch (error) {
        console.error("Error fetching bookmarks:", error);
        setPosts([]);
      } finally {
        setLoading(false);
      }
    };

    fetchBookmarks();
  }, [user]);

  return (
    <div className="pb-6">
      {/* Header */}
      <div className="pt-1 pb-4">
        <h1 className="text-3xl text-foreground leading-tight" style={{ fontFamily: FONT, fontWeight: 700 }}>
          Saved Posts
        </h1>
        <p className="text-sm" style={{ color: "var(--c-text-muted)", fontFamily: FONT }}>
          Posts you bookmarked from the feed
        </p>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72 w-full rounded-[1.5rem]" style={{ background: "var(--c-card)" }} />
          ))}
        </div>
      ) : posts.length > 0 ? (
        <div className="space-y-3">
          {posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Bookmark size={26} weight="duotone" />}
          title="No saved posts yet"
          body="Tap the bookmark on any post to keep it here for later."
          action={{ label: "Browse the feed", href: "/home" }}
          className="py-20"
        />
      )}
    </div>
  );
}
