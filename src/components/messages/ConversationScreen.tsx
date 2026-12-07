"use client";

import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
} from "react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import { privateMediaReference } from "@/lib/media/private-media";
import { checkActiveSession } from "@/lib/auth/session-policy";
import { StorageService } from "@/lib/media/storage-service";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  ArrowLeft,
  ImagePlus,
  VideoIcon,
  Send,
  MessageCircle,
  Loader2,
  Download,
  X,
  MoreVertical,
  Trash2,
  Edit,
  Copy,
  UsersRound,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { ActivityIndicator } from "@/components/feed/ActivityIndicator";
import { useTypingDetection } from "@/hooks/use-typing-detection";
import type { User } from "@/types/index";
import Image from "next/image";
import {
  PrivateMediaImage,
  PrivateMediaVideo,
} from "@/components/media/PrivateMedia";
import { useVideoEditor } from "@/hooks/use-video-editor";
import { resolvePrivateMediaSource } from "@/hooks/use-private-media";
import { useToast } from "@/hooks/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { GlassCard } from "@/components/ui/glass-card";
import { cn } from "@/lib/shared/utils";
import dynamic from "next/dynamic";
import {
  getGiphyMediaUrl,
  registerGiphySend,
  type GiphyGif,
} from "@/lib/messages/giphy";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { GroupChatDetailsDialog } from "@/components/messages/GroupChatDetailsDialog";

const GiphyPicker = dynamic(
  () => import("./GiphyPicker").then((module) => module.GiphyPicker),
  { ssr: false },
);

import { getConversationContextHref } from "@/lib/messages/conversation-context";

type ConversationParticipant = User & { username?: string | null };

interface ConversationRow {
  id: string;
  participant_ids: string[];
  last_message_text: string | null;
  last_message_timestamp: string | null;
  last_message_sender_id: string | null;
  created_at: string;
  updated_at: string;
  context?: any;
  type?: "friend" | "marketplace" | "briefcase" | "business" | "event" | "group";
  title?: string | null;
  description?: string | null;
  avatar_url?: string | null;
  created_by?: string | null;
  admin_ids?: string[];
  members_can_invite?: boolean;
  business_id?: string;
  item_id?: string;
  item_title?: string;
  item_image?: string;
  item_price?: number;
  business_name?: string;
}

interface ChatMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  text: string;
  content?: string;
  image_url: string | null;
  video_url?: string | null;
  media_url?: string | null;
  media_type?: string | null;
  created_at: string;
  is_read: boolean;
  read_by?: string[];
  delivered_by?: string[];
  deleted_by?: string[];
  message_type?: "user" | "system";
  system_event?: Record<string, unknown> | null;
  deleted_for_everyone_at?: string | null;
  deleted_for_everyone_by?: string | null;
  local_status?: "sending" | "sent" | "failed";
  local_gif_url?: string;
  local_image?: File;
  local_video?: File;
}

interface ConversationScreenProps {
  conversationId: string;
  onBack?: () => void;
  isEmbedded?: boolean;
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ConversationScreen({
  conversationId,
  onBack,
  isEmbedded = false,
}: ConversationScreenProps) {
  const { user } = useAuth();
  const router = useRouter();
  const { toast } = useToast();

  const handleDeleteMessageForMe = async (msgId: string) => {
    if (!user) return;
    try {
      const { error } = await supabase.rpc("delete_message_for_me", { p_message_id: msgId });
      if (error) throw error;
      setMessages((prev) => prev.filter((message) => message.id !== msgId));
      toast({ title: "Message deleted for you" });
    } catch (error: any) {
      toast({ title: "Error deleting message", description: error?.message, variant: "destructive" });
    }
  };

  const handleDeleteMessageForEveryone = async (msgId: string) => {
    if (!user) return;
    try {
      const { error } = await supabase.rpc("delete_message_for_everyone", { p_message_id: msgId });
      if (error) throw error;
      const deletedAt = new Date().toISOString();
      setMessages((previous) => previous.map((message) => message.id === msgId ? {
        ...message,
        text: "This message was deleted",
        image_url: null,
        video_url: null,
        media_url: null,
        media_type: null,
        deleted_for_everyone_at: deletedAt,
        deleted_for_everyone_by: user.id,
      } : message));
      toast({ title: "Message deleted for everyone" });
    } catch (error: any) {
      toast({ title: "Could not delete message", description: error?.message, variant: "destructive" });
    }
  };

  const handleEditMessage = async (msgId: string, newText: string) => {
    if (!user || !newText.trim()) return;
    try {
      const { error } = await supabase.rpc("edit_message", {
        p_message_id: msgId,
        p_text: newText.trim(),
      });
      if (error) throw error;
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, text: newText.trim() } : m)),
      );
      toast({ title: "Message edited" });
    } catch (e) {
      toast({ title: "Error editing message", variant: "destructive" });
    }
  };

  const handleDeleteConversation = async () => {
    if (!user || !conversation) return;
    try {
      if (conversation.type === "group") {
        const { error } = await supabase.rpc("hide_group_conversation", { p_conversation_id: conversation.id });
        if (error) throw error;
        toast({ title: "Group chat hidden" });
      } else {
        const { data: currentData, error: readError } = await supabase
          .from("conversations").select("deleted_by").eq("id", conversation.id).single();
        if (readError) throw readError;
        const newDeletedBy = Array.from(new Set([...(currentData?.deleted_by || []), user.id]));
        const { error } = await supabase.from("conversations").update({ deleted_by: newDeletedBy }).eq("id", conversation.id);
        if (error) throw error;
        toast({ title: "Conversation deleted" });
      }
      router.push("/messages");
    } catch (error: any) {
      toast({ title: "Could not hide conversation", description: error?.message, variant: "destructive" });
    }
  };

  const [conversation, setConversation] = useState<ConversationRow | null>(
    null,
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [participants, setParticipants] = useState<Record<string, ConversationParticipant>>({});
  const [groupRole, setGroupRole] = useState<"owner" | "admin" | "member" | null>(null);
  const [showGroupDetails, setShowGroupDetails] = useState(false);
  const [newMessage, setNewMessage] = useState("");
  const mentionMatch = newMessage.match(/(?:^|\s)@([a-zA-Z0-9_.-]*)$/);
  const mentionSuggestions = conversation?.type === "group" && mentionMatch
    ? Object.values(participants)
        .filter((member) => !!member.username && member.id !== user?.id && member.username.toLowerCase().startsWith(mentionMatch[1].toLowerCase()))
        .slice(0, 6)
    : [];
  const [gifPickerVisible, setGifPickerVisible] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const { editVideo, videoEditor, isEditingVideo } = useVideoEditor();

  useEffect(() => {
    if (!videoFile) {
      setVideoPreview(null);
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setVideoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [videoFile]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const requestContext = useRef(`${user?.id || ""}:${conversationId}`);
  useLayoutEffect(() => {
    requestContext.current = `${user?.id || ""}:${conversationId}`;
  }, [user?.id, conversationId]);
  const pendingMessages = useRef(new Map<string, ChatMessage>());
  const inFlightMessages = useRef(new Set<string>());
  const requestOwner = useRef(user?.id);
  useLayoutEffect(() => {
    requestOwner.current = user?.id;
  }, [user?.id]);
  const uploadController = useRef<AbortController | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const autoScroll = useRef(true);
  const messageListRef = useRef<HTMLElement>(null);
  useEffect(() => () => uploadController.current?.abort(), []);
  useEffect(() => {
    pendingMessages.current.forEach((message) => {
      if (message.local_image && message.image_url)
        URL.revokeObjectURL(message.image_url);
      if (message.local_video && message.video_url)
        URL.revokeObjectURL(message.video_url);
    });
    uploadController.current?.abort();
    pendingMessages.current.clear();
    inFlightMessages.current.clear();
    setMessages([]);
    setConversation(null);
    setParticipants({});
    setLoading(true);
    setNewMessage("");
    setSelectedFile(null);
    setVideoFile(null);
    setImagePreview(null);
    setGifPickerVisible(false);
    autoScroll.current = true;
  }, [user?.id, conversationId]);
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageLongPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressMenuOpened = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const { otherTypingUsers, handleTyping, stopTyping } =
    useTypingDetection(conversationId);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    if (autoScroll.current) scrollToBottom();
  }, [messages, scrollToBottom]);

  /* ── Load conversation ── */
  useEffect(() => {
    if (!user) return;
    let active = true;
    const fetch = async () => {
      const { data } = await supabase
        .from("conversations")
        .select("*")
        .contains("participant_ids", [user.id])
        .eq("id", conversationId)
        .maybeSingle();
      const conv = data || null;
      if (active) {
        setConversation(conv);
        if (!conv) setLoading(false);
      }
    };
    void fetch();
    return () => {
      active = false;
    };
  }, [user?.id, conversationId]);

  /* ── Load participants ── */
  useEffect(() => {
    if (!conversation) return;
    let active = true;
    const fetch = async () => {
      const { data } = await supabase
        .from("public_profiles")
        .select(
          "id, name, username, avatar_url, created_at, last_seen, is_online, phone_verified",
        )
        .in("id", conversation.participant_ids);
      const map: Record<string, ConversationParticipant> = {};
      data?.forEach((p) => {
        map[p.id] = { ...p, uid: p.id, timestamp: p.created_at };
      });
      if (active) setParticipants(map);
    };
    void fetch();
    return () => {
      active = false;
    };
  }, [conversation?.id]);

  useEffect(() => {
    if (!user?.id || !conversation?.id || conversation.type !== "group") return;
    void supabase
      .from("notifications")
      .delete()
      .eq("user_id", user.id)
      .in("type", ["group_message", "group_mention", "group_invite"])
      .eq("related_id", conversation.id)
      .then();
  }, [user?.id, conversation?.id, conversation?.type]);

  useEffect(() => {
    if (!user?.id || conversation?.type !== "group") {
      setGroupRole(null);
      return;
    }
    void supabase.rpc("unhide_group_conversation", { p_conversation_id: conversation.id }).then(() => {});
    let active = true;
    void supabase.from("conversation_members")
      .select("role")
      .eq("conversation_id", conversation.id)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle()
      .then(({ data }) => {
        if (active) setGroupRole((data?.role as "owner" | "admin" | "member" | undefined) || null);
      });
    return () => { active = false; };
  }, [user?.id, conversation?.id, conversation?.type]);

  /* ── Load messages ── */
  useEffect(() => {
    if (!conversation) return;
    let active = true;
    const fetch = async () => {
      const [{ data }, { data: legacyData }] = await Promise.all([
        supabase
          .from("messages")
          .select("*")
          .eq("conversation_id", conversation.id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(50),
        supabase
          .from("chat_messages")
          .select("*")
          .eq("chat_id", conversation.id)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);
      if (!active) return;
      let mainMsgs: ChatMessage[] = (data || []).map((m: any) => ({
        ...m,
        text: m.text || m.content || "",
      }));

      if (legacyData && legacyData.length > 0) {
        const formattedLegacy: ChatMessage[] = legacyData.map((cm: any) => ({
          id: cm.id,
          conversation_id: conversation.id,
          sender_id: cm.sender_id,
          text: cm.content || (cm.metadata?.imageUrl ? "📷 Photo" : ""),
          content: cm.content || "",
          image_url:
            cm.metadata?.imageUrl ||
            (cm.message_type === "image" ? cm.content : null),
          created_at: cm.created_at || cm.timestamp,
          is_read: cm.metadata?.isRead || false,
        }));
        mainMsgs = [
          ...mainMsgs,
          ...formattedLegacy.filter(
            (legacy) =>
              !mainMsgs.some(
                (current) =>
                  current.sender_id === legacy.sender_id &&
                  current.text === legacy.text &&
                  Math.abs(
                    Date.parse(current.created_at) -
                      Date.parse(legacy.created_at),
                  ) < 1500,
              ),
          ),
        ];
      }

      // business_messages has no recipient/conversation key. Keep that history
      // in its business inbox; importing it here would mix unrelated buyers.

      // Deduplicate and sort by creation timestamp
      const map = new Map<string, ChatMessage>();
      mainMsgs.forEach((msg) => {
        const key =
          msg.id ||
          `${msg.sender_id}_${(msg.text || "").trim()}_${new Date(msg.created_at).getTime()}`;
        if (!map.has(key)) {
          map.set(key, msg);
        }
      });

      const sorted = Array.from(map.values()).sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );

      const visible = sorted.filter(
        (m: any) => !m.deleted_by?.includes(user?.id || ""),
      );
      setMessages((previous) =>
        Array.from(
          new Map(
            [...previous, ...visible].map((message) => [message.id, message]),
          ).values(),
        ).sort(
          (a, b) =>
            a.created_at.localeCompare(b.created_at) ||
            a.id.localeCompare(b.id),
        ),
      );
      visible.forEach((message) => pendingMessages.current.delete(message.id));
      setLoading(false);
    };
    void fetch();
    const reconnect = () => {
      if (!document.hidden) void fetch();
    };
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", reconnect);
    return () => {
      active = false;
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", reconnect);
    };
  }, [conversation?.id, user?.id]);

  useEffect(() => {
    if (!user || !conversation || document.hidden) return;
    const rows = messages.filter(
      (message) => message.sender_id !== user.id && !message.local_status,
    );
    const delivered = rows.filter(
      (message) => !message.delivered_by?.includes(user.id),
    );
    for (let offset = 0; offset < delivered.length; offset += 50)
      void supabase
        .rpc("acknowledge_messages", {
          p_message_ids: delivered
            .slice(offset, offset + 50)
            .map((message) => message.id),
          p_read: false,
        })
        .then();
    const observer = new IntersectionObserver(
      (entries) => {
        if (document.hidden) return;
        const ids = entries
          .filter((entry) => entry.isIntersecting)
          .map((entry) => (entry.target as HTMLElement).dataset.messageId)
          .filter(Boolean);
        for (let offset = 0; offset < ids.length; offset += 50)
          void supabase
            .rpc("acknowledge_messages", {
              p_message_ids: ids.slice(offset, offset + 50),
              p_read: true,
            })
            .then();
      },
      { root: messageListRef.current, threshold: 0.6 },
    );
    messageListRef.current
      ?.querySelectorAll<HTMLElement>("[data-message-id]")
      .forEach((element) => {
        const message = rows.find(
          (row) => row.id === element.dataset.messageId,
        );
        if (message && !message.read_by?.includes(user.id))
          observer.observe(element);
      });
    return () => observer.disconnect();
  }, [conversation?.id, messages, user?.id]);

  /* ── Real-time messages ── */
  useEffect(() => {
    if (!conversation || !user) return;
    const channels: any[] = [];
    const ch = supabase
      .channel(`messages-${conversation.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversation.id}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            setMessages((p) => {
              if (p.some((m) => m.id === payload.new.id))
                return p.map((message) =>
                  message.id === payload.new.id
                    ? { ...(payload.new as ChatMessage), local_status: "sent" }
                    : message,
                );
              return [
                ...p,
                {
                  ...(payload.new as ChatMessage),
                  text:
                    (payload.new as any).text ||
                    (payload.new as any).content ||
                    "",
                },
              ];
            });
            // Clear notification if a new message arrives while we are in the chat
            if (payload.new.sender_id !== user.id) {
              supabase
                .from("notifications")
                .delete()
                .eq("user_id", user.id)
                .eq("type", "message")
                .eq("related_id", conversation.id)
                .then();
            }
          } else if (payload.eventType === "UPDATE")
            setMessages((p) =>
              p.map((m) =>
                m.id === payload.new.id ? (payload.new as ChatMessage) : m,
              ),
            );
          else if (payload.eventType === "DELETE")
            setMessages((p) => p.filter((m) => m.id !== payload.old.id));
        },
      )
      .subscribe();
    channels.push(ch);

    // Subscribe to legacy chat_messages table
    const chatCh = supabase
      .channel(`chat_messages-${conversation.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "chat_messages",
          filter: `chat_id=eq.${conversation.id}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const formatted: ChatMessage = {
              id: payload.new.id,
              conversation_id: conversation.id,
              sender_id: payload.new.sender_id,
              text: payload.new.content || "",
              content: payload.new.content || "",
              image_url: payload.new.metadata?.imageUrl || null,
              created_at: payload.new.created_at || payload.new.timestamp,
              is_read: false,
            };
            setMessages((p) => {
              if (p.some((m) => m.id === formatted.id)) return p;
              return [...p, formatted];
            });
          }
        },
      )
      .subscribe();
    channels.push(chatCh);

    return () => {
      channels.forEach((c) => supabase.removeChannel(c));
    };
  }, [conversation?.id, user?.id]);

  // The protected app layout owns the shared activity heartbeat.
  const otherParticipant = conversation && conversation.type !== "group"
    ? participants[conversation.participant_ids.find((id) => id !== user?.id) || ""]
    : null;

  const deliverMessage = async (message: ChatMessage) => {
    if (!user || inFlightMessages.current.has(message.id)) return;
    const owner = user.id;
    const context = requestContext.current;
    inFlightMessages.current.add(message.id);
    setMessages((previous) =>
      previous.map((row) =>
        row.id === message.id ? { ...row, local_status: "sending" } : row,
      ),
    );
    try {
      if (
        (await checkActiveSession()) === false ||
        requestOwner.current !== owner ||
        requestContext.current !== context
      )
        throw new Error("Session ended");
      let imageUrl: string | null = message.local_gif_url || null,
        videoUrl: string | null = null;
      const attachments = [
        ["chat-images", message.local_image],
        ["chat-videos", message.local_video],
      ] as const;
      for (const [bucket, file] of attachments) {
        if (!file) continue;
        const path = `chat/${message.conversation_id}/${owner}-${message.id}.${
          file.name
            .split(".")
            .pop()
            ?.replace(/[^a-z0-9]/gi, "") ||
          (bucket === "chat-videos" ? "mp4" : "jpg")
        }`;
        const controller = new AbortController();
        uploadController.current = controller;
        setUploadProgress(0);
        try {
          const existing = await supabase.storage
            .from(bucket)
            .createSignedUrl(path, 60);
          if (!existing.data?.signedUrl) {
            const upload = await StorageService.uploadFile(bucket, path, file, {
              contentType: file.type,
              signal: controller.signal,
              onProgress: setUploadProgress,
            });
            if (upload.error) throw upload.error;
          }
          const reference = privateMediaReference(bucket, path);
          if (bucket === "chat-images") imageUrl = reference;
          else videoUrl = reference;
        } finally {
          uploadController.current = null;
          setUploadProgress(null);
        }
      }
      if (requestOwner.current !== owner || requestContext.current !== context)
        return;
      const payload = {
        id: message.id,
        conversation_id: message.conversation_id,
        sender_id: owner,
        text: message.text,
        image_url: imageUrl,
        video_url: videoUrl,
        media_url: imageUrl || videoUrl,
        media_type: videoUrl ? "video" : imageUrl ? "image" : null,
        created_at: message.created_at,
      };
      const result = await supabase
        .from("messages")
        .upsert(payload, { onConflict: "id", ignoreDuplicates: true })
        .select()
        .maybeSingle();
      if (result.error) throw result.error;
      const confirmed =
        result.data ||
        (
          await supabase
            .from("messages")
            .select("*")
            .eq("id", message.id)
            .eq("conversation_id", message.conversation_id)
            .eq("sender_id", owner)
            .single()
        ).data;
      if (!confirmed) throw new Error("Message acknowledgement unavailable");
      if (requestOwner.current !== owner || requestContext.current !== context)
        return;
      pendingMessages.current.delete(message.id);
      setMessages((previous) =>
        previous.map((row) =>
          row.id === message.id ? { ...confirmed, local_status: "sent" } : row,
        ),
      );
      if (message.local_image && message.image_url)
        URL.revokeObjectURL(message.image_url);
      if (message.local_video && message.video_url)
        URL.revokeObjectURL(message.video_url);
      if (result.data && conversation) {
        void import("@/lib/notifications/notification-triggers").then(async ({ NotificationTriggers }) => {
          if (conversation.type === "group") {
            await NotificationTriggers.onGroupMessageSent(message.conversation_id, message.id);
            return;
          }
          await Promise.all(conversation.participant_ids.filter((id) => id !== owner).map((recipient) =>
            NotificationTriggers.onMessageSent(recipient, message.conversation_id),
          ));
        }).catch((error) => console.error('[chat] Group notification delivery failed', error));
      }
    } catch {
      if (
        requestOwner.current !== owner ||
        requestContext.current !== context ||
        !pendingMessages.current.has(message.id)
      )
        return;
      setMessages((previous) =>
        previous.map((row) =>
          row.id === message.id ? { ...row, local_status: "failed" } : row,
        ),
      );
    } finally {
      inFlightMessages.current.delete(message.id);
    }
  };
  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      submitting.current ||
      isEditingVideo ||
      !user ||
      !conversation ||
      (!newMessage.trim() && !selectedFile && !videoFile)
    )
      return;
    submitting.current = true;
    setSending(true);
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      conversation_id: conversation.id,
      sender_id: user.id,
      text: newMessage.trim(),
      created_at: new Date().toISOString(),
      is_read: false,
      read_by: [],
      image_url: selectedFile ? URL.createObjectURL(selectedFile) : null,
      video_url: videoFile ? URL.createObjectURL(videoFile) : null,
      local_image: selectedFile || undefined,
      local_video: videoFile || undefined,
      local_status: "sending",
    };
    pendingMessages.current.set(message.id, message);
    autoScroll.current = true;
    setMessages((previous) => [...previous, message]);
    setNewMessage("");
    setSelectedFile(null);
    setImagePreview(null);
    setVideoFile(null);
    stopTyping();
    void deliverMessage(message);
    queueMicrotask(() => {
      submitting.current = false;
      setSending(false);
    });
  };
  const sendGif = async (gif: GiphyGif) => {
    if (!user || !conversation || submitting.current || isEditingVideo)
      throw new Error("Please wait before sending another GIF.");
    const source = getGiphyMediaUrl(gif);
    submitting.current = true;
    setSending(true);
    const context = requestContext.current;
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      conversation_id: conversation.id,
      sender_id: user.id,
      text: "",
      image_url: source,
      local_gif_url: source,
      created_at: new Date().toISOString(),
      is_read: false,
      read_by: [],
      local_status: "sending",
    };
    try {
      pendingMessages.current.set(message.id, message);
      autoScroll.current = true;
      setMessages((previous) => [...previous, message]);
      setGifPickerVisible(false);
      await deliverMessage(message);
      if (
        requestContext.current === context &&
        !pendingMessages.current.has(message.id)
      )
        registerGiphySend(gif);
    } finally {
      if (requestContext.current === context) {
        submitting.current = false;
        setSending(false);
      }
    }
  };

  const loadEarlier = async () => {
    if (loadingOlder || !conversation || !messages.length) return;
    const first = messages.find(
      (message) => !message.local_status || message.local_status === "sent",
    );
    if (!first) return;
    const context = requestContext.current;
    setLoadingOlder(true);
    autoScroll.current = false;
    const { data } = await supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", conversation.id)
      .or(
        `created_at.lt.${first.created_at},and(created_at.eq.${first.created_at},id.lt.${first.id})`,
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(50);
    if (context !== requestContext.current) return;
    if (data)
      setMessages((previous) =>
        Array.from(
          new Map(
            [...data.reverse(), ...previous].map((message) => [
              message.id,
              message,
            ]),
          ).values(),
        ).sort(
          (a, b) =>
            a.created_at.localeCompare(b.created_at) ||
            a.id.localeCompare(b.id),
        ),
      );
    setLoadingOlder(false);
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (
      !file ||
      !file.type.startsWith("image/") ||
      file.size > 10 * 1024 * 1024
    )
      return;
    setSelectedFile(file);
    const reader = new FileReader();
    reader.onload = (ev) => setImagePreview(ev.target?.result as string);
    reader.readAsDataURL(file);
  };

  const prepareVideo = async (file: File) => {
    if (sending || isEditingVideo) return;
    try {
      const edited = await editVideo(file, 15 * 1024 * 1024);
      if (edited) setVideoFile(edited);
    } catch (error) {
      toast({
        title: "Video unavailable",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleVideoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (videoInputRef.current) videoInputRef.current.value = "";
    await prepareVideo(file);
  };

  const handleDownload = async (url: string, defaultFilename: string) => {
    try {
      const response = await fetch(await resolvePrivateMediaSource(url), {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Download unavailable");
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = defaultFilename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(blobUrl);
    } catch (e) {
      toast({
        title: "Download unavailable",
        description: "Please try again.",
        variant: "destructive",
      });
    }
  };

  /* ─── Render ─── */
  if (loading) {
    return (
      <div className="flex flex-col h-full bg-[var(--yrdly-dark)] text-foreground font-yrdly-body">
        <div className="h-16 animate-pulse bg-[var(--yrdly-glass-bg)] border-b border-[var(--yrdly-glass-border)]" />
        <div className="flex-1 flex flex-col gap-4 p-4 mt-6">
          <div className="w-[70%] h-16 bg-muted/20 animate-pulse rounded-[20px] rounded-tl-sm self-start" />
          <div className="w-[60%] h-12 bg-muted/20 animate-pulse rounded-[20px] rounded-tr-sm self-end" />
          <div className="w-[85%] h-20 bg-muted/20 animate-pulse rounded-[20px] rounded-tl-sm self-start" />
        </div>
      </div>
    );
  }

  if (!conversation || (conversation.type !== "group" && !otherParticipant)) {
    return (
      <div className="flex flex-col h-full items-center justify-center bg-[var(--yrdly-dark)] text-foreground font-yrdly-body">
        <MessageCircle className="w-12 h-12 mb-4 text-primary opacity-40" />
        <p className="text-foreground mb-4 font-yrdly-body">
          Conversation not found
        </p>
        <button
          onClick={() => router.push("/messages")}
          className="rounded-full px-6 py-2 text-primary-foreground text-sm bg-primary font-yrdly-body"
        >
          Back to Messages
        </button>
      </div>
    );
  }

  const titleName = conversation.type === "group" ? conversation.title || "Group chat" : otherParticipant?.name || "Neighbour";
  const avatarSrc = conversation.type === "group" ? conversation.avatar_url || null : otherParticipant?.avatar_url || null;

  return (
    <div className="relative flex h-full min-h-0 w-full min-w-0 max-w-full flex-1 flex-col overflow-x-hidden bg-[var(--yrdly-dark)] text-foreground font-yrdly-body">
      {videoEditor}
      {gifPickerVisible && (
        <GiphyPicker
          onClose={() => setGifPickerVisible(false)}
          onSelect={sendGif}
        />
      )}
      {/* ── Top Bar ── */}
      <header className="sticky top-0 z-30 flex items-center justify-between px-[16px] py-[12px] bg-[var(--yrdly-dark)]/90 backdrop-blur-md border-b border-[var(--yrdly-glass-border)]">
        <div className="flex min-w-0 items-center gap-[12px]">
          <button
            type="button"
            aria-label="Back to messages"
            onClick={() => (onBack ? onBack() : router.push("/messages"))}
            className={cn(
              "h-[44px] w-[44px] shrink-0 rounded-xl flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] transition-colors hover:bg-white/5",
              isEmbedded && "md:hidden",
            )}
          >
            <ArrowLeft className="w-4 h-4 text-foreground" />
          </button>
          <div
            className={cn("flex min-w-0 items-center gap-[10px]", conversation.type === "group" && "cursor-pointer")}
            role={conversation.type === "group" ? "button" : undefined}
            tabIndex={conversation.type === "group" ? 0 : undefined}
            aria-label={conversation.type === "group" ? "Open group details" : undefined}
            onClick={() => conversation.type === "group" && setShowGroupDetails(true)}
            onKeyDown={(event) => { if (conversation.type === "group" && (event.key === "Enter" || event.key === " ")) setShowGroupDetails(true); }}
          >
            <div className="relative">
              <Avatar className="w-[36px] h-[36px] border border-[var(--yrdly-glass-border)]">
                {avatarSrc ? (
                  <AvatarImage src={avatarSrc} />
                ) : (
                  <AvatarFallback className="bg-primary text-primary-foreground font-bold font-yrdly-display text-xs">
                    {titleName.charAt(0).toUpperCase()}
                  </AvatarFallback>
                )}
              </Avatar>
              {otherParticipant && (
                <div className="absolute -bottom-0.5 -right-0.5">
                  <ActivityIndicator userId={otherParticipant.id} size="sm" />
                </div>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <h2 className="text-base font-bold text-foreground font-yrdly-display truncate">
                  {titleName}
                </h2>
                {(otherParticipant as any)?.phone_verified && (
                  <VerifiedBadge size={15} type="user" />
                )}
              </div>
              <p className="truncate text-xs text-foreground/75 font-yrdly-body">
                {conversation.type === "group" ? `${conversation.participant_ids.length} members · Group chat` : `@${(otherParticipant as any)?.username || otherParticipant?.name || "user"}`}
              </p>
            </div>
          </div>
        </div>

        <div className="relative shrink-0">
          <button
            aria-label="Conversation options"
            className="h-[44px] w-[44px] shrink-0 rounded-xl flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] transition-colors hover:bg-white/5"
            onClick={(e) => {
              const menu = e.currentTarget.nextElementSibling as HTMLElement;
              if (menu)
                menu.style.display =
                  menu.style.display === "block" ? "none" : "block";
            }}
          >
            <MoreVertical className="w-4 h-4 text-foreground/75" />
          </button>

          <GlassCard className="options-menu hidden absolute right-0 top-11 w-48 py-1.5 z-40 rounded-xl p-0 shadow-xl border border-[var(--yrdly-glass-border)]">
            {otherParticipant ? (
              <button
                className="w-full text-left px-4 py-2.5 text-xs text-foreground/75 hover:text-foreground hover:bg-white/5 transition-colors font-yrdly-body"
                onClick={async () => { if (confirm("Report this user?")) alert("User reported successfully."); }}
              >Report User</button>
            ) : (
              <button className="w-full text-left px-4 py-2.5 text-xs text-foreground/75 hover:text-foreground hover:bg-white/5 transition-colors font-yrdly-body" onClick={() => setShowGroupDetails(true)}>Group details</button>
            )}
            <button
              className="w-full text-left px-4 py-2.5 text-xs text-red-500 hover:bg-red-500/10 transition-colors flex items-center gap-2 font-yrdly-body"
              onClick={handleDeleteConversation}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {conversation.type === "group" ? "Hide group chat" : "Delete Conversation"}
            </button>
            {otherParticipant && (
              <button
                className="w-full text-left px-4 py-2.5 text-xs text-red-500 hover:bg-red-500/10 transition-colors font-yrdly-body"
                onClick={async () => {
                  if (confirm("Block this user?")) {
                    try {
                      const { data: profile } = await supabase
                        .from("users")
                        .select("blocked_users")
                        .eq("id", user!.id)
                        .single();
                      if (profile && otherParticipant) {
                        const blocked = profile.blocked_users || [];
                        if (!blocked.includes(otherParticipant.id)) {
                          await supabase
                            .from("users")
                            .update({
                              blocked_users: [...blocked, otherParticipant.id],
                            })
                            .eq("id", user!.id);
                        }
                        alert("User blocked successfully.");
                        router.push("/messages");
                      }
                    } catch (e) {
                      alert("Error blocking user.");
                    }
                  }
                }}
              >
                Block User
              </button>
            )}
          </GlassCard>
        </div>
      </header>

      {conversation.type === "group" && user && (
        <GroupChatDetailsDialog
          open={showGroupDetails}
          onOpenChange={setShowGroupDetails}
          conversationId={conversation.id}
          currentUserId={user.id}
          onUpdated={() => {
            void supabase.from("conversations").select("*").eq("id", conversation.id).single()
              .then(({ data }) => { if (data) setConversation(data); });
          }}
          onLeave={() => router.push("/messages")}
        />
      )}

      {/* ── Item Context Banner ── */}
      {conversation.item_title && (
        <div className="px-4 pt-3">
          <GlassCard
            onClick={() => {
              const destination = getConversationContextHref(conversation);
              if (destination) router.push(destination);
            }}
            className="flex items-center gap-3 p-3 rounded-2xl cursor-pointer hover:scale-[1.01] transition-all"
          >
            {conversation.item_image && (
              <div className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 border border-[var(--yrdly-glass-border)]">
                <Image
                  src={conversation.item_image}
                  alt={conversation.item_title || "Item"}
                  fill
                  className="object-cover"
                />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <h3 className="text-xs font-bold text-foreground truncate font-yrdly-display">
                {conversation.item_title}
              </h3>
              {typeof conversation.item_price === "number" && (
                <p className="text-xs font-bold mt-0.5 text-primary font-yrdly-display">
                  {conversation.item_price === 0
                    ? "FREE"
                    : `₦${conversation.item_price.toLocaleString()}`}
                </p>
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* ── Messages List ── */}
      <section
        aria-label="Conversation messages"
        ref={messageListRef}
        className="w-full min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-auto overscroll-x-none touch-pan-y px-[16px] py-[16px] space-y-3"
        onScroll={(event) => {
          const element = event.currentTarget;
          autoScroll.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            100;
        }}
      >
        {messages.length >= 50 && (
          <button
            disabled={loadingOlder}
            onClick={() => void loadEarlier()}
            className="block mx-auto py-2 text-primary text-sm"
          >
            {loadingOlder ? "Loading…" : "Load earlier messages"}
          </button>
        )}
        {uploadProgress !== null && (
          <div className="flex justify-between text-sm">
            <span>Uploading · {Math.round(uploadProgress * 100)}%</span>
            <button onClick={() => uploadController.current?.abort()}>
              Cancel
            </button>
          </div>
        )}
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full min-h-[300px] py-12 px-4 text-center">
            <div className="w-16 h-16 rounded-full bg-[#82DB7E]/10 border border-[#82DB7E]/20 flex items-center justify-center mb-3">
              <MessageCircle className="w-8 h-8 text-[var(--yrdly-action)]" />
            </div>
            <p className="text-foreground text-base font-bold font-yrdly-display">
              No messages yet
            </p>
            <p className="text-xs text-foreground/75 mt-1 max-w-xs font-yrdly-body">
              Say hello{" "}
              {otherParticipant?.name
                ? `to ${otherParticipant.name.split(" ")[0]}`
                : ""}{" "}
              👋
            </p>
          </div>
        ) : (
          messages.map((msg, index) => {
            const isOwn = msg.sender_id === user?.id;
            const sender = participants[msg.sender_id];
            const ageMinutes = (Date.now() - new Date(msg.created_at).getTime()) / 60000;
            const canDeleteForEveryone = !msg.deleted_for_everyone_at && (
              (isOwn && ageMinutes <= 15) ||
              (!isOwn && conversation.type === "group" && (groupRole === "owner" || groupRole === "admin") && ageMinutes <= 30)
            );

            const currentMsgDate = new Date(msg.created_at);
            const prevMsgDate =
              index > 0 ? new Date(messages[index - 1].created_at) : null;
            const needsDateHeader =
              !prevMsgDate ||
              currentMsgDate.toDateString() !== prevMsgDate.toDateString();

            let dateText = "";
            if (needsDateHeader) {
              const today = new Date();
              const yesterday = new Date(today);
              yesterday.setDate(yesterday.getDate() - 1);

              if (currentMsgDate.toDateString() === today.toDateString()) {
                dateText = "TODAY";
              } else if (
                currentMsgDate.toDateString() === yesterday.toDateString()
              ) {
                dateText = "YESTERDAY";
              } else {
                dateText = currentMsgDate
                  .toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year:
                      currentMsgDate.getFullYear() !== today.getFullYear()
                        ? "numeric"
                        : undefined,
                  })
                  .toUpperCase();
              }
            }

            if (msg.message_type === "system") {
              return (
                <div key={msg.id} className="flex flex-col items-center">
                  {needsDateHeader && <span className="my-3 rounded-full border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] px-3 py-1 text-xs font-bold text-foreground/75">{dateText}</span>}
                  <p className="max-w-[85%] rounded-full bg-[var(--yrdly-glass-bg)] px-4 py-2 text-center text-xs text-foreground/75">{msg.text}</p>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                data-message-id={msg.id}
                className="flex flex-col"
                style={{
                  contentVisibility: "auto",
                  containIntrinsicSize: "auto 80px",
                }}
              >
                {needsDateHeader && (
                  <div className="flex justify-center my-3">
                    <span className="text-xs font-bold tracking-wide rounded-full px-3 py-1 bg-[var(--yrdly-glass-bg)] border border-[var(--yrdly-glass-border)] text-foreground/75 font-yrdly-display">
                      {dateText}
                    </span>
                  </div>
                )}
                <div
                  className={`relative flex min-w-0 items-end gap-[6px] max-w-[95%] sm:max-w-[85%] group ${isOwn ? "self-end flex-row-reverse" : "self-start"}`}
                  onTouchStart={() => {
                    longPressMenuOpened.current = false;
                    if (messageLongPressTimer.current) clearTimeout(messageLongPressTimer.current);
                    messageLongPressTimer.current = setTimeout(() => {
                      longPressMenuOpened.current = true;
                      const trigger = document.querySelector<HTMLButtonElement>('[data-message-menu-trigger="' + msg.id + '"]');
                      trigger?.click();
                    }, 550);
                  }}
                  onTouchEnd={() => {
                    if (messageLongPressTimer.current) clearTimeout(messageLongPressTimer.current);
                    messageLongPressTimer.current = null;
                  }}
                  onTouchMove={() => {
                    if (messageLongPressTimer.current) clearTimeout(messageLongPressTimer.current);
                    messageLongPressTimer.current = null;
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    if (longPressMenuOpened.current) {
                      longPressMenuOpened.current = false;
                      return;
                    }
                    const trigger = document.querySelector<HTMLButtonElement>('[data-message-menu-trigger="' + msg.id + '"]');
                    trigger?.click();
                  }}
                >
                  {!isOwn && (
                    <Avatar className="w-[28px] h-[28px] flex-shrink-0">
                      <AvatarImage src={sender?.avatar_url} />
                      <AvatarFallback className="bg-primary text-primary-foreground font-bold font-yrdly-display text-[10px]">
                        {sender?.name?.charAt(0).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                  )}

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button data-message-menu-trigger={msg.id} aria-label="Message options (long press a message)" tabIndex={-1} className="absolute right-0 top-0 h-px w-px overflow-hidden opacity-0">
                        <MoreVertical className="h-px w-px" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      side="bottom"
                      sideOffset={6}
                      collisionPadding={12}
                      className="z-[100] w-48 max-w-[calc(100vw-24px)] bg-[var(--yrdly-dark)] border border-[var(--yrdly-glass-border)] text-foreground font-yrdly-body"
                    >
                      {(msg.text || msg.content) && (
                        <DropdownMenuItem
                          onClick={() => {
                            navigator.clipboard.writeText(
                              msg.text || msg.content || "",
                            );
                            toast({ title: "Copied to clipboard" });
                          }}
                          className="cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 mr-2" /> Copy text
                        </DropdownMenuItem>
                      )}
                      {isOwn && ageMinutes <= 15 && !msg.deleted_for_everyone_at && (msg.text || msg.content) && (
                        <DropdownMenuItem
                          onClick={() => {
                            const val = msg.text || msg.content || "";
                            const updated = prompt("Edit message:", val);
                            if (updated && updated.trim() !== val) {
                              handleEditMessage(msg.id, updated);
                            }
                          }}
                          className="cursor-pointer"
                        >
                          <Edit className="w-3.5 h-3.5 mr-2" /> Edit message
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem
                        onClick={() => handleDeleteMessageForMe(msg.id)}
                        className="text-red-400 focus:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 mr-2" /> Delete for me
                      </DropdownMenuItem>
                      {canDeleteForEveryone && (
                          <DropdownMenuItem
                            onClick={() =>
                              handleDeleteMessageForEveryone(msg.id)
                            }
                            className="text-red-400 focus:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 mr-2" /> Delete for
                            everyone
                          </DropdownMenuItem>
                        )}
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <div className="flex min-w-0 flex-col gap-1">
                    {conversation.type === "group" && !isOwn && sender?.name && (
                      <span className="px-1 text-[11px] font-semibold text-foreground/75">{sender.name}</span>
                    )}
                    {(msg.image_url ||
                      (msg.media_type === "image" && msg.media_url)) && (
                      <div
                        className="relative group rounded-2xl overflow-hidden border border-[var(--yrdly-glass-border)] cursor-pointer"
                        style={{ maxWidth: 280 }}
                        onClick={() =>
                          setFullscreenImage(msg.image_url || msg.media_url!)
                        }
                      >
                        <PrivateMediaImage
                          src={msg.image_url || msg.media_url!}
                          alt="Message image"
                          width={280}
                          height={280}
                          className="w-full h-auto object-cover"
                        />
                        <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <span className="bg-black/50 text-white p-2 rounded-full backdrop-blur-sm">
                            <ImagePlus className="w-5 h-5" />
                          </span>
                        </div>
                      </div>
                    )}
                    {msg.video_url && (
                      <div
                        className="rounded-2xl overflow-hidden relative group border border-[var(--yrdly-glass-border)]"
                        style={{
                          maxWidth: 280,
                          width: "100%",
                          background: "#000",
                        }}
                      >
                        <PrivateMediaVideo
                          src={msg.video_url}
                          controls
                          playsInline
                          disablePictureInPicture
                          controlsList="nodownload noremoteplayback nopictureinpicture"
                          preload="metadata"
                          className="w-full h-auto"
                          style={{ maxHeight: 360 }}
                        />
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownload(
                              msg.video_url!,
                              `video-${Date.now()}.mp4`,
                            );
                          }}
                          className="absolute top-2 right-2 p-2 bg-black/50 hover:bg-black/80 rounded-full text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity z-10"
                          title="Download Video"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                    {(msg.text || msg.content) && (
                      <div
                        className={`px-[16px] py-[10px] text-base leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] font-yrdly-body ${isOwn ? "bg-primary text-primary-foreground rounded-[20px] rounded-br-[4px] font-semibold" : "bg-[var(--yrdly-glass-bg)] border border-[var(--yrdly-glass-border)] text-foreground rounded-[20px] rounded-bl-[4px]"}`}
                      >
                        {msg.text || msg.content}
                      </div>
                    )}
                    <span
                      className={`text-xs px-1 font-yrdly-body text-foreground/75 ${isOwn ? "text-right" : "text-left"}`}
                    >
                      {formatTime(msg.created_at)}
                      {isOwn &&
                        (msg.local_status === "failed" ? (
                          <button
                            className="ml-2 text-red-500"
                            onClick={() => void deliverMessage(msg)}
                          >
                            Failed · Retry
                          </button>
                        ) : (
                          <span className="ml-2">
                            {msg.local_status === "sending"
                              ? "Sending…"
                              : msg.is_read
                                ? "Read"
                                : msg.delivered_by?.length
                                  ? "Delivered"
                                  : "Sent"}
                          </span>
                        ))}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}

        {/* Typing indicator */}
        {otherTypingUsers.length > 0 && (
          <div className="flex items-center gap-2 self-start">
            <GlassCard className="flex items-center gap-2 rounded-full px-3 py-2">
              <div className="flex gap-1">
                {[0, 150, 300].map((delay) => (
                  <div
                    key={delay}
                    className="w-1.5 h-1.5 rounded-full animate-bounce bg-primary"
                    style={{ animationDelay: `-${delay}ms` }}
                  />
                ))}
              </div>
              <span className="text-[0.65rem] text-foreground/75 font-yrdly-body">
                {otherTypingUsers[0]?.user_name} is typing...
              </span>
            </GlassCard>
          </div>
        )}

        <div ref={messagesEndRef} />
      </section>

      {/* ── Input ── */}
      <footer
        className="flex-shrink-0 p-[12px] sm:p-[16px] pb-[calc(12px+env(safe-area-inset-bottom))] backdrop-blur-xl"
        style={{
          background: "color-mix(in srgb, var(--c-card) 88%, transparent)",
          borderTop: "1px solid var(--c-border)",
          boxShadow: "0 -4px 20px rgba(0,0,0,0.10)",
        }}
      >
        {/* Image preview */}
        {imagePreview && (
          <div className="relative mb-3 inline-block">
            <Image
              src={imagePreview}
              alt="Preview"
              width={80}
              height={80}
              className="rounded-[10px] w-20 h-20 object-cover"
            />
            <button
              onClick={() => {
                setSelectedFile(null);
                setImagePreview(null);
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
              className="absolute -top-2 -right-2 w-6 h-6 rounded-full text-foreground text-xs flex items-center justify-center"
              style={{ background: "#E53935" }}
            >
              ×
            </button>
          </div>
        )}
        {/* Video preview */}
        {videoPreview && (
          <div className="relative mb-3 inline-block">
            <video
              src={
                videoPreview.includes("#t=")
                  ? videoPreview
                  : `${videoPreview}#t=0.001`
              }
              preload="metadata"
              className="rounded-[10px] w-20 h-20 object-cover"
            />
            <button
              type="button"
              disabled={sending || isEditingVideo}
              onClick={() => {
                if (videoFile) void prepareVideo(videoFile);
              }}
              className="mt-1 text-xs text-primary"
            >
              Edit video
            </button>
            <button
              onClick={() => {
                setVideoFile(null);
                setVideoPreview(null);
              }}
              className="absolute -top-2 -right-2 w-6 h-6 rounded-full text-foreground text-xs flex items-center justify-center"
              style={{ background: "#E53935" }}
            >
              ×
            </button>
          </div>
        )}
        <form onSubmit={handleSend} className="flex flex-wrap items-center gap-2 sm:gap-3">
          <button
            type="button"
            aria-label="Send a GIF"
            disabled={sending || isEditingVideo}
            onClick={() => setGifPickerVisible(true)}
            className="min-h-11 min-w-11 rounded-full bg-primary/10 px-3 py-2 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            GIF
          </button>
          <button
            type="button"
            aria-label="Attach photo"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-[44px] w-[44px] items-center justify-center rounded-full flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring text-primary"
            style={{ background: "var(--c-card2)" }}
            onMouseEnter={(e) =>
              ((e.currentTarget as HTMLElement).style.background =
                "color-mix(in srgb, var(--primary) 15%, var(--c-card2))")
            }
            onMouseLeave={(e) =>
              ((e.currentTarget as HTMLElement).style.background =
                "var(--c-card2)")
            }
          >
            <ImagePlus className="w-5 h-5" />
          </button>
          <button
            type="button"
            disabled={sending || isEditingVideo}
            aria-label="Attach video"
            onClick={() => videoInputRef.current?.click()}
            className="flex h-[44px] w-[44px] items-center justify-center rounded-full flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring text-primary"
            style={{ background: "var(--c-card2)" }}
            onMouseEnter={(e) =>
              ((e.currentTarget as HTMLElement).style.background =
                "color-mix(in srgb, var(--primary) 15%, var(--c-card2))")
            }
            onMouseLeave={(e) =>
              ((e.currentTarget as HTMLElement).style.background =
                "var(--c-card2)")
            }
          >
            <VideoIcon className="w-5 h-5" />
          </button>
          <div className="order-first basis-full min-w-0 sm:order-none sm:basis-auto sm:min-w-[8rem] sm:flex-1 relative">
            {mentionSuggestions.length > 0 && (
              <div role="listbox" aria-label="Mention a group member" className="absolute bottom-full left-0 right-0 z-50 mb-2 max-h-56 overflow-y-auto rounded-xl border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-dark)] p-1 shadow-xl">
                {mentionSuggestions.map((member) => (
                  <button
                    key={member.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    onClick={() => {
                      const tokenStart = newMessage.lastIndexOf("@");
                      if (tokenStart < 0) return;
                      setNewMessage(newMessage.slice(0, tokenStart) + "@" + member.username + " ");
                    }}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Avatar className="h-8 w-8 shrink-0">
                      <AvatarImage src={member.avatar_url || undefined} />
                      <AvatarFallback>{member.name?.charAt(0).toUpperCase() || "Y"}</AvatarFallback>
                    </Avatar>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{member.name}</span>
                    <span className="shrink-0 text-xs text-primary">@{member.username}</span>
                  </button>
                ))}
              </div>
            )}
            <input
              type="text"
              aria-label="Message"
              placeholder={conversation?.type === "group" ? "Message… use @username to mention" : "Message..."}
              value={newMessage}
              onChange={(e) => {
                setNewMessage(e.target.value);
                handleTyping();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  handleSend(e as any);
                }
              }}
              disabled={sending}
              className="w-full rounded-full px-5 py-3 text-base md:text-[0.875rem] text-foreground bg-[var(--yrdly-glass-bg)] border border-[var(--yrdly-glass-border)] font-yrdly-body outline-none focus:ring-2 focus:ring-primary/50"
            />
          </div>
          <button
            type="submit"
            aria-label="Send message"
            disabled={
              (!newMessage.trim() && !selectedFile && !videoFile) ||
              sending ||
              isEditingVideo
            }
            className="w-[48px] h-[48px] ml-auto rounded-full flex items-center justify-center flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring bg-primary text-primary-foreground transition-all duration-200 active:scale-95 hover:scale-105 disabled:opacity-50 disabled:hover:scale-100 shadow-md"
          >
            {sending ? (
              <Loader2 className="w-5 h-5 text-primary-foreground animate-spin" />
            ) : (
              <Send className="w-5 h-5 text-primary-foreground" />
            )}
          </button>
        </form>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImageSelect}
          className="hidden"
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          onChange={handleVideoSelect}
          className="hidden"
        />
      </footer>

      {/* Fullscreen Image Modal */}
      {fullscreenImage && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/95 p-4 backdrop-blur-sm"
          onClick={() => setFullscreenImage(null)}
        >
          <div className="absolute top-4 right-4 flex gap-4 z-10">
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleDownload(fullscreenImage, `image-${Date.now()}.jpg`);
              }}
              className="text-white p-3 rounded-full bg-white/10 hover:bg-white/20 transition-colors backdrop-blur-md"
              title="Download Image"
            >
              <Download className="w-6 h-6" />
            </button>
            <button
              onClick={() => setFullscreenImage(null)}
              className="text-white p-3 rounded-full bg-white/10 hover:bg-white/20 transition-colors backdrop-blur-md"
              title="Close"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
          <PrivateMediaImage
            src={fullscreenImage}
            alt="Fullscreen"
            width={1200}
            height={1200}
            className="max-w-full max-h-[90vh] object-contain rounded-md"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
