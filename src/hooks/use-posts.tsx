import { reportGoogleConversion } from '@/lib/attribution/google-measurement';
import { clientFeedState } from "@/lib/activity/client-feed-state";
import { authenticatedFetch } from "@/lib/auth/authenticated-fetch";
import { useState, useEffect, useCallback, useRef } from "react";
// Removed Firebase imports - now using Supabase
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import { StorageService } from "@/lib/media/storage-service";
import { GroupService } from "@/lib/groups/group-service";
import { UserActivityService } from "@/lib/activity/user-activity-service";
import { trackWebBusinessProfileCreated } from "@/lib/telemetry/analytics";

import { Post, Business } from "@/types";
import { useToast } from "./use-toast";
import { reverseGeocode, UNMATCHED_LOCATION } from "@/lib/location/geocoding-service";

import { LocationFilter } from "@/contexts/LocationContext";
import {
  mergeFeedPage,
  toFeedEvent,
  type FeedEventRow,
} from "@/lib/feed/feed-events";

const PAGE_SIZE = 10;

export const usePosts = (filter?: LocationFilter | null) => {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);

  // Cursor for "Load more": the timestamp of the oldest post currently
  // loaded. Using a timestamp cursor instead of an offset/page number
  // keeps pagination correct even as realtime INSERTs/DELETEs change
  // the list above the cursor.
  const oldestTimestampRef = useRef<string | null>(null);

  const filterState = filter?.state;
  const filterLga = filter?.lga;
  const filterWard = filter?.ward;
  const cacheKey = JSON.stringify([filterState, filterLga, filterWard]);
  useEffect(() => {
    if (!user?.id || loading) return;
    const previous = clientFeedState.read(user.id, cacheKey);
    clientFeedState.write(user.id, cacheKey, {
      posts,
      hasMore,
      oldest: oldestTimestampRef.current,
      savedAt: Date.now(),
      scrollTop: previous?.scrollTop ?? 0,
    });
  }, [user?.id, cacheKey, posts, hasMore, loading]);
  useEffect(() => {
    const update = (event: Event) => {
      const { postId, updates } = (event as CustomEvent).detail;
      setPosts((previous) =>
        previous.map((post) =>
          post.id === postId ? { ...post, ...updates } : post,
        ),
      );
    };
    window.addEventListener("yrdly:post-update", update);
    return () => window.removeEventListener("yrdly:post-update", update);
  }, []);

  // Groups the person belongs to: their posts join the home feed wherever the
  // group is. Other groups' posts stay in the group until someone joins.
  const myGroupIdsRef = useRef<string[]>([]);
  const buildBaseQuery = useCallback(() => {
    let query = supabase.from("posts").select(`
        *,
        user:public_profiles!posts_user_id_fkey(
          id,
          name,
          avatar_url,
          created_at,
          verified_seller,
          phone_verified
        ),
        group:groups(id, name)
      `);

    const area: string[] = ["group_id.is.null"];
    for (const [field, value] of [
      ["state", filterState],
      ["lga", filterLga],
      ["ward", filterWard],
    ] as const) {
      if (value) area.push(`${field}.eq.${JSON.stringify(value)}`);
    }
    const groupIds = myGroupIdsRef.current;
    query = groupIds.length
      ? query.or(`and(${area.join(",")}),group_id.in.(${groupIds.join(",")})`)
      : query.or(`and(${area.join(",")})`);

    // Hide sold marketplace items from the feed
    query = query
      .eq("moderation_status", "approved")
      .or("category.neq.For Sale,is_sold.eq.false");

    return query;
  }, [filterState, filterLga, filterWard]);

  // Upcoming published events in the same area (online events count everywhere). They are
  // shown in the feed beside posts, as they are on the phone app.
  const blockedRef = useRef<string[]>([]);
  blockedRef.current = profile?.blocked_users ?? [];
  const fetchEvents = useCallback(
    async (before: string | null) => {
      let query = supabase
        .from("events")
        .select(
          `
          *,
          organizer:public_profiles!events_organizer_id_fkey(
            id,
            name,
            avatar_url,
            location,
            created_at,
            phone_verified
          )
        `,
        )
        .eq("status", "PUBLISHED")
        .eq("is_archived", false)
        .eq("moderation_status", "approved")
        .or(
          `end_time.gte.${new Date().toISOString()},and(end_time.is.null,start_time.gte.${new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()})`,
        );
      const clauses: string[] = [];
      for (const [field, value] of [
        ["state", filterState],
        ["lga", filterLga],
        ["ward", filterWard],
      ] as const) {
        if (value) clauses.push(`${field}.eq.${JSON.stringify(value)}`);
      }
      if (clauses.length) {
        query = query.or(`and(${clauses.join(",")}),location_online.eq.true`);
      }
      if (before) query = query.lt("created_at", before);
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .limit(PAGE_SIZE);
      // A failed events lookup must not blank the feed: show posts alone.
      if (error || !data) return { events: [] as Post[], fetched: 0 };
      const blocked = blockedRef.current;
      return {
        events: (data as FeedEventRow[])
          .filter((event) => !blocked.includes(event.organizer_id))
          .map(toFeedEvent),
        fetched: data.length,
      };
    },
    [filterState, filterLga, filterWard],
  );

  // Manually triggered — call this from a "Load more" button. Does not
  // fire on its own (no scroll listener), so nothing loads until the
  // user asks for it.
  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      let query = buildBaseQuery();
      if (oldestTimestampRef.current) {
        query = query.lt("timestamp", oldestTimestampRef.current);
      }

      const [{ data, error }, eventsPage] = await Promise.all([
        query.order("timestamp", { ascending: false }).limit(PAGE_SIZE),
        fetchEvents(oldestTimestampRef.current),
      ]);

      if (error || !data) {
        setLoadingMore(false);
        return;
      }

      const page = mergeFeedPage(
        data as Post[],
        eventsPage.events,
        PAGE_SIZE,
        data.length,
        eventsPage.fetched,
      );
      if (page.items.length > 0) {
        if (page.cursor) oldestTimestampRef.current = page.cursor;
        setPosts((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const deduped = page.items.filter((p) => !existingIds.has(p.id));
          return [...prev, ...deduped];
        });
      }

      setHasMore(page.hasMore);
    } finally {
      setLoadingMore(false);
    }
  }, [buildBaseQuery, fetchEvents, hasMore, loadingMore]);

  useEffect(() => {
    // Reset pagination whenever the filter changes (new location = new list)
    oldestTimestampRef.current = null;
    setHasMore(true);

    let active = true;
    const snapshot = user?.id ? clientFeedState.read(user.id, cacheKey) : null;
    if (snapshot) {
      setPosts(snapshot.posts);
      setHasMore(snapshot.hasMore);
      oldestTimestampRef.current = snapshot.oldest;
      setLoading(false);
    }
    const fetchPosts = async () => {
      try {
        myGroupIdsRef.current = user?.id ? await GroupService.myGroupIds(user.id) : [];
        const query = buildBaseQuery();

        const [{ data: postRows, error }, eventsPage] = await Promise.all([
          query.order("timestamp", { ascending: false }).limit(PAGE_SIZE),
          fetchEvents(null),
        ]);

        if (error) {
          setLoading(false);
          return;
        }

        if (!active) return;
        const page = mergeFeedPage(
          (postRows || []) as Post[],
          eventsPage.events,
          PAGE_SIZE,
          postRows?.length || 0,
          eventsPage.fetched,
        );
        const data = page.items;
        setPosts((previous) =>
          snapshot
            ? Array.from(
                new Map(
                  [
                    ...(data as Post[]),
                    ...previous.filter(
                      (post) =>
                        !snapshot.posts
                          .slice(0, PAGE_SIZE)
                          .some((head) => head.id === post.id),
                    ),
                  ].map((post) => [post.id, post]),
                ).values(),
              )
            : (data as Post[]),
        );
        if (!snapshot && page.cursor) oldestTimestampRef.current = page.cursor;
        if (!snapshot) setHasMore(page.hasMore);
        setLoading(false);
      } catch (error) {
        setLoading(false);
      }
    };

    fetchPosts();

    // Set up real-time subscription for all posts
    let filterString: string | undefined = undefined;
    if (filterWard) {
      filterString = `ward=eq.${filterWard}`;
    } else if (filterLga) {
      filterString = `lga=eq.${filterLga}`;
    } else if (filterState) {
      filterString = `state=eq.${filterState}`;
    }

    const channelId = `posts-all-${Math.random().toString(36).substring(2, 15)}`;
    const channel = supabase
      .channel(channelId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "posts",
          filter: filterString,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const newPost = payload.new as Post;

            // Double check filter client-side just in case
            if (filterState && newPost.state && newPost.state !== filterState)
              return;
            if (filterLga && newPost.lga && newPost.lga !== filterLga) return;
            if (filterWard && newPost.ward && newPost.ward !== filterWard)
              return;
            // Don't show sold items in the feed
            if (newPost.category === "For Sale" && newPost.is_sold) return;
            // Group posts appear only for the group's members.
            if (newPost.group_id && !myGroupIdsRef.current.includes(newPost.group_id)) return;

            // Check if post already exists in state
            setPosts((currentPosts) => {
              if (currentPosts.some((p) => p.id === newPost.id))
                return currentPosts;
              return [newPost, ...currentPosts];
            });

            // Fetch user data for the new post
            const fetchUserData = async () => {
              try {
                const { data: userData, error: userError } = await supabase
                  .from("public_profiles")
                  .select("id, name, avatar_url, created_at")
                  .eq("id", newPost.user_id)
                  .single();

                if (!userError && userData) {
                  const postWithUser = {
                    ...newPost,
                    user: userData,
                  };
                  setPosts((prevPosts) =>
                    prevPosts.map((p) =>
                      p.id === newPost.id ? postWithUser : p,
                    ),
                  );
                } else {
                  // Keep the post as is (already added)
                }
              } catch (error) {
                // Keep the post as is (already added)
              }
            };

            fetchUserData();
          } else if (payload.eventType === "UPDATE") {
            // Update existing post in the list
            const updatedPost = payload.new as Post;

            // If a For Sale post just became sold, remove it from the feed instantly
            if (updatedPost.category === "For Sale" && updatedPost.is_sold) {
              setPosts((prevPosts) =>
                prevPosts.filter((p) => p.id !== updatedPost.id),
              );
              return;
            }

            // Fetch user data for the updated post
            const fetchUserData = async () => {
              try {
                const { data: userData, error: userError } = await supabase
                  .from("public_profiles")
                  .select("id, name, avatar_url, created_at")
                  .eq("id", updatedPost.user_id)
                  .single();

                if (!userError && userData) {
                  const postWithUser = {
                    ...updatedPost,
                    user: userData,
                  };
                  setPosts((prevPosts) =>
                    prevPosts.map((post) =>
                      post.id === updatedPost.id ? postWithUser : post,
                    ),
                  );
                } else {
                  // Fallback to post without user data
                  setPosts((prevPosts) =>
                    prevPosts.map((post) =>
                      post.id === updatedPost.id ? updatedPost : post,
                    ),
                  );
                }
              } catch (error) {
                setPosts((prevPosts) =>
                  prevPosts.map((post) =>
                    post.id === updatedPost.id ? updatedPost : post,
                  ),
                );
              }
            };

            fetchUserData();
          } else if (payload.eventType === "DELETE") {
            // Remove deleted post from the list
            const deletedId = payload.old.id;
            setPosts((prevPosts) =>
              prevPosts.filter((post) => post.id !== deletedId),
            );
          }
        },
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [filterState, filterLga, filterWard, user?.id]);

  // Listen for profile changes to refresh posts with updated user data
  useEffect(() => {
    if (!user || !profile) return;

    const refreshUserPosts = async () => {
      try {
        // Update posts that belong to the current user with fresh profile data
        setPosts((prevPosts) =>
          prevPosts.map((post) => {
            if (post.user_id === user.id) {
              return {
                ...post,
                author_name: profile.name || post.author_name || "Unknown User",
                author_image: profile.avatar_url || post.author_image,
                user: {
                  id: user.id,
                  name: profile.name || post.user?.name || "Unknown User",
                  avatar_url: profile.avatar_url || post.user?.avatar_url,
                  created_at: post.user?.created_at,
                },
              };
            }
            return post;
          }),
        );
      } catch (error) {
        // Error refreshing user posts
      }
    };

    refreshUserPosts();
  }, [user, profile]);

  const uploadImages = useCallback(
    async (
      files: FileList,
      path: "posts" | "event_images" | "businesses" | "avatars",
    ): Promise<string[]> => {
      if (!user) return [];

      // Check if files is valid and has items
      if (!files || files.length === 0) {
        return [];
      }

      const uploadedUrls = await Promise.all(
        Array.from(files).map(async (file) => {
          // Additional check for individual file
          if (!file || !file.name || !file.size || !(file instanceof File)) {
            return null;
          }

          try {
            const { url, error } = await StorageService.uploadPostImage(
              user.id,
              file,
            );
            if (error) {
              return null;
            }
            return url;
          } catch (error) {
            return null;
          }
        }),
      );
      return uploadedUrls.filter((url) => url !== null) as string[];
    },
    [user],
  );

  const createPost = useCallback(
    async (
      postData: Partial<Omit<Post, "id">>,
      postIdToUpdate?: string,
      imageFiles?: FileList,
      videoFile?: File,
    ) => {
      if (!user || !profile) {
        toast({
          variant: "destructive",
          title: "Error",
          description: "You must be logged in.",
        });
        return;
      }

      try {
        if (postIdToUpdate) {
          const { data: existingPost } = await supabase
            .from("posts")
            .select("created_at, timestamp")
            .eq("id", postIdToUpdate)
            .single();
          if (existingPost) {
            const postTime = new Date(
              existingPost.created_at || existingPost.timestamp || Date.now(),
            ).getTime();
            if (Date.now() - postTime > 15 * 60 * 1000) {
              toast({
                variant: "destructive",
                title: "Edit expired",
                description:
                  "Posts can only be edited within 15 minutes of creation.",
              });
              return;
            }
          }
        }

        let imageUrls: string[] = [];

        // For editing: preserve existing images
        if (postIdToUpdate && postData.image_urls) {
          imageUrls = [...postData.image_urls];
        }

        // Add new images if any are uploaded
        if (imageFiles && imageFiles.length > 0) {
          const uploadedUrls = await uploadImages(
            imageFiles,
            postData.category === "Event" ? "event_images" : "posts",
          );
          imageUrls = [...imageUrls, ...uploadedUrls];
        }

        // Upload video if provided (new posts only)
        let videoUrl: string | null = null;
        let videoThumbnailUrl: string | null = null;
        if (videoFile && !postIdToUpdate) {
          const {
            url,
            thumbnailDataUrl,
            error: videoError,
          } = await StorageService.uploadPostVideo(user.id, videoFile);
          if (videoError) {
            const errMsg =
              typeof videoError === "string"
                ? videoError
                : "Please try a smaller or shorter clip.";
            toast({
              variant: "destructive",
              title: "Video upload failed",
              description: errMsg,
            });
            return;
          }
          videoUrl = url;
          videoThumbnailUrl = thumbnailDataUrl;
        }

        // Clean up the data to remove undefined values and exclude imageFiles and location
        const cleanedPostData = Object.fromEntries(
          Object.entries(postData).filter(
            ([key, value]) =>
              value !== undefined && key !== "imageFiles" && key !== "location",
          ),
        );

        // Auto-stamp the creator's location from their canonical home_* columns
        let resolvedState = profile.home_state || null;
        let resolvedLga = profile.home_lga || null;
        let resolvedWard = profile.home_ward || null;

        // Derive geopoint from event_location for event posts (overrides home location)
        const evtGeopoint = (postData as any).event_location?.geopoint as
          { latitude: number; longitude: number } | undefined;
        const locationGeom = evtGeopoint
          ? `POINT(${evtGeopoint.longitude} ${evtGeopoint.latitude})`
          : null;

        if (evtGeopoint) {
          const geo = await reverseGeocode(
            evtGeopoint.latitude,
            evtGeopoint.longitude,
          );
          if (geo && !("status" in geo) && "lga" in geo) {
            resolvedLga = geo.lga;
            resolvedWard = geo.ward;
            resolvedState = geo.state;
          }
        }

        const finalPostData = {
          ...cleanedPostData,
          user_id: user.id,
          author_name: profile.name || "Anonymous",
          author_image: profile.avatar_url || "",
          image_urls: imageUrls.length > 0 ? imageUrls : [],
          ...(videoUrl ? { video_url: videoUrl } : {}),
          ...(videoThumbnailUrl
            ? { video_thumbnail_url: videoThumbnailUrl }
            : {}),
          timestamp: postIdToUpdate
            ? postData.timestamp
            : new Date().toISOString(),
          category: postData.category || "General",
          // Location stamping — only set on new posts, preserve on edits
          ...(postIdToUpdate
            ? { updated_at: new Date().toISOString(), is_edited: true }
            : {
                state: resolvedState,
                lga: resolvedLga,
                ward: resolvedWard,
                author_location: {
                  state: resolvedState,
                  lga: resolvedLga,
                  ward: resolvedWard,
                },
              }),
          // Write location_geom from event_location geopoint when available
          ...(locationGeom ? { location_geom: locationGeom } : {}),
        };

        if (postIdToUpdate) {
          const { data: updatedPost, error } = await authenticatedFetch(
            "/api/posts",
            { id: postIdToUpdate, post: finalPostData },
            "PATCH",
          );

          if (error) throw error;
          if (updatedPost) {
            setPosts((prev) =>
              prev.map((p) =>
                p.id === updatedPost.id ? (updatedPost as Post) : p,
              ),
            );
          }
          toast({
            title: "Success",
            description: "Post updated successfully.",
          });
        } else {
          const { data: newPost, error } = await authenticatedFetch(
            "/api/posts",
            { post: finalPostData },
          );

          if (error) throw error;
          if (newPost) {
            setPosts((prev) => {
              if (prev.some((p) => p.id === newPost.id)) return prev;
              return [newPost as Post, ...prev];
            });
            const { NotificationTriggers } =
              await import("@/lib/notifications/notification-triggers");
            await NotificationTriggers.onMentionsInContent(
              user.id,
              newPost.id,
              postData.text || "",
            );
          }
          toast({
            title: "Success",
            description: "Post created successfully.",
          });
        }

        // Update user activity after successful post creation/update
        if (user) {
          try {
            await UserActivityService.updateUserActivity(user.id);
          } catch (activityError) {
            console.warn(
              "Business saved, but user activity could not be updated:",
              activityError,
            );
          }
        }
      } catch (error) {
        console.error("Error saving post:", error);
        toast({
          variant: "destructive",
          title: "Error",
          description: "Failed to save post.",
        });
      }
    },
    [user, profile, toast, uploadImages],
  );

  const createBusiness = useCallback(
    async (
      businessData: Omit<Business, "id" | "owner_id" | "created_at">,
      businessIdToUpdate?: string,
      imageFiles?: FileList,
      logoImageFiles?: FileList,
    ): Promise<string | undefined> => {
      if (!user) {
        toast({
          variant: "destructive",
          title: "Error",
          description: "You must be logged in.",
        });
        throw new Error("You must be logged in.");
      }

      try {
        let imageUrls: string[] = businessData.image_urls || [];
        if (imageFiles && imageFiles.length > 0) {
          const uploadedUrls = await uploadImages(imageFiles, "businesses");
          imageUrls = businessIdToUpdate
            ? [...imageUrls, ...uploadedUrls]
            : uploadedUrls;
        }

        let uploadedLogoUrl: string | undefined;
        if (logoImageFiles?.length) {
          if (logoImageFiles.length !== 1) throw new Error("Choose one business profile image.");
          [uploadedLogoUrl] = await uploadImages(logoImageFiles, "businesses");
          if (!uploadedLogoUrl) throw new Error("Your business profile image could not be uploaded. Please try again.");
        }

        // Auto-stamp the creator's location from their profile
        const bizLocation = profile?.location as
          { state?: string; lga?: string; ward?: string } | undefined;

        // Extract geopoint from the location JSONB (set by LocationInput via Google Places)
        const bizGeopoint = businessData.location?.geopoint;
        const locationGeom = bizGeopoint
          ? `POINT(${bizGeopoint.longitude} ${bizGeopoint.latitude})`
          : null;

        // Resolve canonical lga/ward from geopoint if available, fall back to profile
        let resolvedLga = bizLocation?.lga || null;
        let resolvedWard = bizLocation?.ward || null;
        let resolvedState = bizLocation?.state || null;
        if (bizGeopoint) {
          const geo = await reverseGeocode(
            bizGeopoint.latitude,
            bizGeopoint.longitude,
          );
          if (geo && !("status" in geo) && "lga" in geo) {
            resolvedLga = geo.lga;
            resolvedWard = geo.ward;
            resolvedState = geo.state;
          }
        }

        const finalBusinessData = {
          ...businessData,
          owner_id: user.id,
          is_active: true,
          image_urls: imageUrls,
          cover_image: imageUrls[0] || businessData.cover_image || null,
          ...(uploadedLogoUrl ? { logo_url: uploadedLogoUrl, logo: uploadedLogoUrl } : {}),
          lga: resolvedLga,
          ward: resolvedWard,
          ...(locationGeom ? { location_geom: locationGeom } : {}),
          // Location stamping — only set on new businesses, preserve on edits
          ...(businessIdToUpdate
            ? {}
            : {
                state: resolvedState,
                admin_location: bizLocation
                  ? {
                      state: resolvedState,
                      lga: resolvedLga,
                      ward: resolvedWard,
                    }
                  : null,
                is_active: true,
              }),
        };

        let savedBusinessId = businessIdToUpdate;
        if (businessIdToUpdate) {
          const { error } = await supabase
            .from("businesses")
            .update(finalBusinessData)
            .eq("id", businessIdToUpdate)
            .eq("owner_id", user.id)
            .select("id")
            .single();

          if (error) throw error;
          toast({
            title: "Success",
            description: "Business updated successfully.",
          });
        } else {
          const { data: createdBusiness, error } = await supabase
            .from("businesses")
            .insert({
              ...finalBusinessData,
              created_at: new Date().toISOString(),
            })
            .select("id")
            .single();

          if (error) throw error;
          if (!createdBusiness)
            throw new Error("Business was saved without returning an ID.");
          savedBusinessId = createdBusiness.id;
          reportGoogleConversion('business_created', createdBusiness.id);
          void trackWebBusinessProfileCreated(user.id);
          toast({
            title: "Success",
            description: "Business added successfully.",
          });
        }

        // Update user activity after successful business creation/update
        if (user) {
          await UserActivityService.updateUserActivity(user.id);
        }
        return savedBusinessId;
      } catch (error) {
        toast({
          variant: "destructive",
          title: "Error",
          description: "Failed to save business.",
        });
        throw error;
      }
    },
    [user, profile, toast, uploadImages],
  );

  const deletePost = useCallback(
    async (postId: string) => {
      if (!user) {
        toast({
          variant: "destructive",
          title: "Error",
          description: "You must be logged in to delete a post.",
        });
        return;
      }
      try {
        // First, get the post to retrieve image and video URLs
        const { data: postData, error: fetchError } = await supabase
          .from("posts")
          .select("image_urls, video_url")
          .eq("id", postId)
          .single();

        if (fetchError) {
          // Error fetching post for deletion
        }

        // Delete the post from database
        const { error } = await supabase
          .from("posts")
          .delete()
          .eq("id", postId);

        if (error) throw error;

        // Delete associated images from storage
        if (postData?.image_urls && postData.image_urls.length > 0) {
          const deletePromises = postData.image_urls.map(
            async (imageUrl: string) => {
              try {
                // Extract the path from the full URL
                const url = new URL(imageUrl);
                const pathParts = url.pathname.split("/");
                const bucket = pathParts[2]; // post-images
                const path = pathParts.slice(3).join("/"); // posts/userId/filename

                const { error: deleteError } = await supabase.storage
                  .from(bucket)
                  .remove([path]);

                if (deleteError) {
                  // Error deleting image
                }
              } catch (error) {
                // Error processing image deletion
              }
            },
          );

          await Promise.all(deletePromises);
        }

        // Delete associated video from storage
        if (postData?.video_url) {
          try {
            const url = new URL(postData.video_url);
            const pathParts = url.pathname.split("/");
            const path = pathParts.slice(3).join("/");
            await supabase.storage.from("post-videos").remove([path]);
          } catch {
            // Non-fatal: video cleanup failed
          }
        }

        toast({ title: "Success", description: "Post deleted successfully." });
      } catch (error) {
        toast({
          variant: "destructive",
          title: "Error",
          description:
            error instanceof Error ? error.message : "Failed to delete post.",
        });
        throw error;
      }
    },
    [user, toast],
  );

  const deleteBusiness = useCallback(
    async (businessId: string) => {
      if (!user) {
        toast({
          variant: "destructive",
          title: "Error",
          description: "You must be logged in to delete a business.",
        });
        return;
      }
      try {
        const { error } = await supabase
          .from("businesses")
          .delete()
          .eq("id", businessId);

        if (error) throw error;
        toast({
          title: "Success",
          description: "Business deleted successfully.",
        });
      } catch (error) {
        toast({
          variant: "destructive",
          title: "Error",
          description: "Failed to delete business.",
        });
      }
    },
    [user, toast],
  );

  const refreshPosts = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("posts")
        .select("*")
        .order("timestamp", { ascending: false });

      if (error) {
        return;
      }

      setPosts(data as Post[]);
    } catch (error) {
      // Error fetching posts
    }
  }, []);

  const optimisticUpdatePost = useCallback(
    (postId: string, updates: Partial<Post>) => {
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, ...updates } : p)),
      );
    },
    [],
  );

  return {
    posts,
    loading,
    loadingMore,
    hasMore,
    loadMore,
    createPost,
    createBusiness,
    deletePost,
    deleteBusiness,
    refreshPosts,
    optimisticUpdatePost,
  };
};
