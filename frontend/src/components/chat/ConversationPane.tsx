"use client";

import Link from "next/link";
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { api, type ApiError, type Attachment, type Conversation, type Message, type User } from "@/lib/api";
import { type RealtimeFrame, useRealtime } from "@/components/realtime/RealtimeProvider";
import { useAudioRecorder } from "@/hooks/useAudioRecorder";
import { ConversationHeader } from "./ConversationHeader";
import { ConversationSearchBar } from "./ConversationSearchBar";
import { MessageBubble } from "./MessageBubble";
import { ConversationComposer } from "./ConversationComposer";
import { GroupDetailsDialog } from "./GroupDetailsDialog";
import { ForwardMessageDialog } from "./ForwardMessageDialog";
import { MediaGalleryDialog } from "./MediaGalleryDialog";
import { LightboxViewer, type LightboxMedia } from "./LightboxViewer";
import { ContactProfileDialog } from "./ContactProfileDialog";
import { DeleteMessageDialog } from "./DeleteMessageDialog";
import { CallRingingDialog, type IncomingCall } from "./CallRingingDialog";
import { CallRoomOverlay } from "./CallRoomOverlay";
import { PinnedMessagesBanner } from "./PinnedMessagesBanner";
import { StarredMessagesDialog } from "./StarredMessagesDialog";
import { MessageListSkeleton } from "@/components/ui/Skeleton";
import { pulseBackground } from "@/lib/motion";
import { WebRTCManager, type CallParticipant, type CallType, type WebRTCSignalData } from "@/lib/webrtcManager";
import { callSounds } from "@/lib/callSounds";

type MessagePage = { items: Message[]; hasMore: boolean; nextCursor: string | null };
type Contact = { id: string; user: User; nickname: string | null; isBlocked: boolean };

function conversationTitle(item: Conversation) {
  return item.type === "group" ? item.title ?? "Untitled group" : item.counterpart?.displayName ?? "Private conversation";
}

function dayLabel(iso: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date(iso));
}

export function ConversationPane() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const searchParams = useSearchParams();
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [viewer, setViewer] = useState<User | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [otherIsTyping, setOtherIsTyping] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [timerOpen, setTimerOpen] = useState(false);
  const [savingTimer, setSavingTimer] = useState(false);
  const [groupDetailsOpen, setGroupDetailsOpen] = useState(false);
  const [mediaGalleryOpen, setMediaGalleryOpen] = useState(false);
  const [contactProfileOpen, setContactProfileOpen] = useState(false);
  const [starredMessagesOpen, setStarredMessagesOpen] = useState(false);
  const [pinnedMessages, setPinnedMessages] = useState<Message[]>([]);
  const [deletingTarget, setDeletingTarget] = useState<{ message: Message; scope: "me" | "everyone" } | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [updatingState, setUpdatingState] = useState<string | null>(null);

  // Calling state
  const [activeCall, setActiveCall] = useState<{
    callId: string;
    callType: CallType;
    isInitiator: boolean;
    isConnected: boolean;
  } | null>(null);
  const activeCallRef = useRef<typeof activeCall>(null);
  activeCallRef.current = activeCall;
  const callStartTimeRef = useRef<number | null>(null);
  const joinedParticipantsRef = useRef<Set<string>>(new Set());
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteParticipants, setRemoteParticipants] = useState<CallParticipant[]>([]);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const webrtcManagerRef = useRef<WebRTCManager | null>(null);

  // In-conversation search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);

  // Lightbox state
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxInitialIndex, setLightboxInitialIndex] = useState(0);

  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<number | null>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const { send: sendRealtime, status: realtimeStatus } = useRealtime();
  const { isRecording, duration, waveform, startRecording, stopRecording, cancelRecording } = useAudioRecorder();

  // Search matches
  const searchMatches = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase();
    return messages.filter((m) => m.body && m.body.toLowerCase().includes(q) && !m.isDeleted);
  }, [messages, searchQuery]);

  useEffect(() => {
    if (searchMatches.length > 0) {
      const match = searchMatches[currentMatchIndex % searchMatches.length];
      if (match) {
        const el = document.getElementById(`msg-${match.id}`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
    }
  }, [currentMatchIndex, searchMatches]);

  const handleNextMatch = () => {
    if (searchMatches.length <= 1) return;
    setCurrentMatchIndex((prev) => (prev + 1) % searchMatches.length);
  };

  const handlePrevMatch = () => {
    if (searchMatches.length <= 1) return;
    setCurrentMatchIndex((prev) => (prev - 1 + searchMatches.length) % searchMatches.length);
  };

  const allMediaInConversation = useMemo(() => {
    const list: LightboxMedia[] = [];
    for (const msg of messages) {
      if (msg.attachments) {
        for (const att of msg.attachments) {
          if (att.kind === "image" || att.kind === "video") {
            list.push({
              url: att.url,
              originalFilename: att.originalFilename,
              kind: att.kind,
            });
          }
        }
      }
      if (
        msg.body &&
        !msg.isDeleted &&
        /^https?:\/\/[^\s]+(\.gif(\?.*)?|giphy\.com\/|tenor\.com\/)/i.test(msg.body.trim())
      ) {
        list.push({
          url: msg.body.trim(),
          originalFilename: "animation.gif",
          kind: "image",
        });
      }
    }
    return list;
  }, [messages]);

  const handleOpenMedia = (attachment: Attachment) => {
    const idx = allMediaInConversation.findIndex((m) => m.url === attachment.url);
    setLightboxInitialIndex(idx >= 0 ? idx : 0);
    setLightboxOpen(true);
  };

  const handleCopyMessage = async (msg: Message) => {
    if (!msg.body) return;
    try {
      await navigator.clipboard.writeText(msg.body);
    } catch {
      // ignore
    }
  };

  const handleTogglePin = async (msg: Message) => {
    try {
      if (msg.isPinned) {
        await api(`/conversations/${conversationId}/pin/${msg.id}`, { method: "DELETE" });
        setPinnedMessages((prev) => prev.filter((m) => m.id !== msg.id));
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, isPinned: false } : m)));
      } else {
        const updated = await api<Message>(`/conversations/${conversationId}/pin/${msg.id}`, { method: "POST" });
        setPinnedMessages((prev) => [updated, ...prev.filter((m) => m.id !== msg.id)]);
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, isPinned: true } : m)));
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleStar = async (msg: Message) => {
    try {
      const res = await api<{ starred: boolean; messageId: string }>(`/messages/${msg.id}/star`, { method: "POST" });
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, isStarred: res.starred } : m)));
    } catch (e) {
      console.error(e);
    }
  };

  const handleScrollToMessage = (messageId: string) => {
    const el = document.getElementById(`msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  async function sendVoiceNote() {
    const resultPromise = stopRecording();
    if (!resultPromise) return;

    setSending(true);
    try {
      const { blob, waveform, durationMs } = await resultPromise;
      const form = new FormData();
      form.append("file", blob, "voice_note.webm");
      form.append("duration_ms", durationMs.toString());
      form.append("waveform", JSON.stringify(waveform));

      const attachment = await api<Attachment>("/uploads", { method: "POST", body: form });

      const clientNonce = crypto.randomUUID();
      const optimistic: Message = {
        id: clientNonce,
        conversationId,
        body: null,
        createdAt: new Date().toISOString(),
        type: "voice",
        sender: viewer ?? { id: "me", displayName: "You", username: null, avatarUrl: null },
        status: "sent",
        isDeleted: false,
        clientNonce,
        attachments: [attachment],
        replyTo: replyTo
          ? {
              id: replyTo.id,
              senderDisplayName: replyTo.sender?.displayName ?? null,
              body: replyTo.body,
              isDeleted: replyTo.isDeleted,
            }
          : null,
      };
      setMessages((current) => [...current, optimistic]);
      pulseBackground();
      setReplyTo(null);

      const sent = await api<Message>(`/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          body: null,
          clientNonce,
          attachmentIds: [attachment.id],
          replyToId: replyTo?.id ?? null,
          type: "voice",
        }),
      });
      setMessages((current) => current.map((message) => (message.id === clientNonce ? sent : message)));
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    let active = true;
    async function loadConversation() {
      setLoading(true);
      try {
        const [nextConversation, page, me, pinned] = await Promise.all([
          api<Conversation>(`/conversations/${conversationId}`),
          api<MessagePage>(`/conversations/${conversationId}/messages`),
          api<User>("/auth/me"),
          api<Message[]>(`/conversations/${conversationId}/pinned`).catch(() => []),
        ]);
        if (!active) return;
        setConversation(nextConversation);
        setMessages((page.items || []).filter((m) => !m.isDeleted));
        setViewer(me);
        setPinnedMessages(pinned || []);
        setDraft(nextConversation.draftText ?? "");
        setError(null);
        api(`/conversations/${conversationId}/read`, { method: "POST" })
          .then(() => {
            window.dispatchEvent(new Event("vellum:conversationschanged"));
          })
          .catch(console.error);
      } catch (cause) {
        if (active) setError((cause as ApiError).message);
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadConversation();
    return () => {
      active = false;
    };
  }, [conversationId, reloadToken]);

  useEffect(() => {
    const counterpartId = conversation?.counterpart?.id;
    if (!counterpartId) {
      setBlockedByMe(false);
      return;
    }
    let active = true;
    void api<Contact[]>("/contacts")
      .then((contacts) => {
        if (!active) return;
        setBlockedByMe(contacts.some((contact) => contact.user.id === counterpartId && contact.isBlocked));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [conversation?.counterpart?.id]);

  useEffect(() => {
    const refreshAfterReconnect = () => setReloadToken((value) => value + 1);
    window.addEventListener("vellum:realtime-reconnected", refreshAfterReconnect);
    return () => window.removeEventListener("vellum:realtime-reconnected", refreshAfterReconnect);
  }, []);

  useEffect(() => {
    if (realtimeStatus !== "connected") return;
    let active = true;
    void api<Conversation>(`/conversations/${conversationId}`)
      .then((next) => {
        if (active) setConversation(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [conversationId, realtimeStatus]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        (showEmojiPicker || showStickerPicker || showGifPicker) &&
        emojiPickerRef.current &&
        !emojiPickerRef.current.contains(event.target as Node)
      ) {
        setTimeout(() => {
          setShowEmojiPicker(false);
          setShowStickerPicker(false);
          setShowGifPicker(false);
        }, 0);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showEmojiPicker, showStickerPicker, showGifPicker]);

  useEffect(() => {
    function handleRealtime(event: Event) {
      const frame = (event as CustomEvent<RealtimeFrame>).detail;
      const payload = frame.payload;
      const message = payload.message as Message | undefined;
      const frameConversationId = typeof payload.conversationId === "string" ? payload.conversationId : message?.conversationId;
      const stateConversation = payload.conversation as Conversation | undefined;
      if (
        frameConversationId !== conversationId &&
        stateConversation?.id !== conversationId &&
        frame.type !== "presence.update" &&
        frame.type !== "settings.updated"
      )
        return;

      if ((frame.type === "message.new" || frame.type === "message.updated") && message) {
        setMessages((current) => {
          const matched = current.findIndex(
            (item) => item.id === message.id || (message.clientNonce && item.clientNonce === message.clientNonce)
          );
          if (matched === -1) return [...current, message].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          return current.map((item, index) => (index === matched ? message : item));
        });
        if (frame.type === "message.new" && message.sender?.id !== viewer?.id) {
          api(`/conversations/${conversationId}/read`, { method: "POST" })
            .then(() => {
              window.dispatchEvent(new Event("vellum:conversationschanged"));
            })
            .catch(console.error);
        }
      }
      if (frame.type === "message.deleted" && typeof payload.messageId === "string") {
        const targetId = payload.messageId;
        setMessages((current) => current.filter((item) => item.id !== targetId));
        window.dispatchEvent(new Event("vellum:conversationschanged"));
      }
      if (frame.type === "messages.expired" && Array.isArray(payload.messageIds)) {
        const expired = new Set(payload.messageIds.filter((id): id is string => typeof id === "string"));
        setMessages((current) => current.filter((item) => !expired.has(item.id)));
        window.dispatchEvent(new Event("vellum:conversationschanged"));
      }
      if (frame.type === "message.status" && Array.isArray(payload.messageIds) && typeof payload.status === "string") {
        const ids = new Set(payload.messageIds.filter((id): id is string => typeof id === "string"));
        setMessages((current) =>
          current.map((item) => (ids.has(item.id) ? { ...item, status: payload.status as Message["status"] } : item))
        );
      }
      if (
        (frame.type === "reaction.added" || frame.type === "reaction.removed") &&
        typeof payload.messageId === "string" &&
        Array.isArray(payload.reactions)
      ) {
        setMessages((current) =>
          current.map((item) =>
            item.id === payload.messageId ? { ...item, reactions: payload.reactions as Message["reactions"] } : item
          )
        );
      }
      if ((frame.type === "typing.start" || frame.type === "typing.stop") && payload.userId !== viewer?.id) {
        setOtherIsTyping(frame.type === "typing.start");
        if (typingTimer.current) window.clearTimeout(typingTimer.current);
        if (frame.type === "typing.start") typingTimer.current = window.setTimeout(() => setOtherIsTyping(false), 4_000);
      }
      const isOnline = payload.isOnline;
      if (frame.type === "presence.update" && payload.userId === conversation?.counterpart?.id && typeof isOnline === "boolean") {
        setConversation((current) =>
          current?.counterpart ? { ...current, counterpart: { ...current.counterpart, isOnline } } : current
        );
      }
      if (frame.type === "conversation.state" && stateConversation?.id === conversationId) {
        setConversation(stateConversation);
        window.dispatchEvent(new Event("vellum:conversationschanged"));
      }
      const updatedUser = frame.type === "user.updated" ? (payload.user as User | undefined) : undefined;
      if (updatedUser?.id === conversation?.counterpart?.id) {
        setConversation((current) =>
          current?.counterpart ? { ...current, counterpart: { ...current.counterpart, ...updatedUser } } : current
        );
      }

      // --- Calling & WebRTC Signaling Events ---
      if (frame.type === "call.start" && payload.fromUser && payload.fromUserId !== viewer?.id) {
        if (activeCallRef.current) {
          sendRealtime("call.busy", {
            callId: payload.callId,
            conversationId: payload.conversationId || conversationId,
            toUserId: payload.fromUserId,
          });
          return;
        }
        setIncomingCall({
          callId: payload.callId as string,
          conversationId: (payload.conversationId as string) || conversationId,
          callType: (payload.callType as CallType) || "audio",
          fromUser: payload.fromUser as IncomingCall["fromUser"],
        });
      }

      if (frame.type === "call.accept" && activeCallRef.current) {
        callSounds.stopAllCallSounds();
        if (!callStartTimeRef.current) callStartTimeRef.current = Date.now();
        if (viewer?.displayName) joinedParticipantsRef.current.add(viewer.displayName);
        const fromName = (payload.fromUser as any)?.displayName || conversation?.counterpart?.displayName;
        if (fromName) joinedParticipantsRef.current.add(fromName);

        setActiveCall((curr) => (curr ? { ...curr, isConnected: true } : null));
        if (webrtcManagerRef.current && typeof payload.fromUserId === "string") {
          webrtcManagerRef.current.createPeer(payload.fromUserId, true);
        }
      }

      if (frame.type === "call.reject" || frame.type === "call.busy") {
        if (activeCallRef.current) {
          endCall(false);
        }
      }

      if (frame.type === "call.end") {
        if (activeCallRef.current) {
          // Direct 1:1 calls cut on both sides; group calls only cut if whole room ended
          if (conversation?.type !== "group" || payload.isAllEnded) {
            endCall(false);
          }
        }
      }

      if (frame.type === "call.leave") {
        const leavingUserId = payload.userId || payload.fromUserId;
        if (typeof leavingUserId === "string") {
          setRemoteParticipants((current) => current.filter((p) => p.userId !== leavingUserId));
        }
      }

      if (frame.type === "call.signal" && webrtcManagerRef.current && typeof payload.fromUserId === "string") {
        void webrtcManagerRef.current.handleSignal(payload.fromUserId, payload.signal as WebRTCSignalData);
      }

      if (frame.type === "call.media_state" && typeof payload.fromUserId === "string") {
        setRemoteParticipants((current) =>
          current.map((p) =>
            p.userId === payload.fromUserId
              ? {
                  ...p,
                  isMuted: typeof payload.isMuted === "boolean" ? payload.isMuted : p.isMuted,
                  isCameraOff: typeof payload.isCameraOff === "boolean" ? payload.isCameraOff : p.isCameraOff,
                  isScreenSharing:
                    typeof payload.isScreenSharing === "boolean" ? payload.isScreenSharing : p.isScreenSharing,
                }
              : p
          )
        );
      }
    }

    window.addEventListener("vellum:realtime", handleRealtime);
    return () => {
      window.removeEventListener("vellum:realtime", handleRealtime);
      if (typingTimer.current) window.clearTimeout(typingTimer.current);
    };
  }, [conversation?.counterpart?.id, conversationId, viewer?.id]);

  useEffect(() => {
    const receivedMessageIds = messages
      .filter((message) => message.sender?.id && message.sender.id !== viewer?.id && !message.isDeleted)
      .map((message) => message.id);
    if (receivedMessageIds.length) sendRealtime("message.delivered", { messageIds: receivedMessageIds });
  }, [messages, sendRealtime, viewer?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  const groups = useMemo(() => {
    return messages.reduce<{ label: string; messages: Message[] }[]>((all, message) => {
      const label = dayLabel(message.createdAt);
      const last = all[all.length - 1];
      if (!last || last.label !== label) all.push({ label, messages: [message] });
      else last.messages.push(message);
      return all;
    }, []);
  }, [messages]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (blockedByMe || (!body && !attachments.length) || sending || uploading) return;

    if (editingMessage) {
      setSending(true);
      setError(null);
      try {
        const updated = await api<Message>(`/messages/${editingMessage.id}`, {
          method: "PATCH",
          body: JSON.stringify({ body }),
        });
        setMessages((current) => current.map((message) => (message.id === updated.id ? updated : message)));
        setDraft("");
        setEditingMessage(null);
        window.dispatchEvent(new Event("vellum:conversationschanged"));
      } catch (cause) {
        setError((cause as ApiError).message);
      } finally {
        setSending(false);
      }
      return;
    }

    const clientNonce = crypto.randomUUID();
    const optimistic: Message = {
      id: clientNonce,
      conversationId,
      body: body || null,
      createdAt: new Date().toISOString(),
      type: "text",
      sender: viewer ?? { id: "me", displayName: "You", username: null, avatarUrl: null },
      status: "sent",
      isDeleted: false,
      clientNonce,
      attachments,
      replyTo: replyTo
        ? {
            id: replyTo.id,
            senderDisplayName: replyTo.sender?.displayName ?? null,
            body: replyTo.body,
            isDeleted: replyTo.isDeleted,
          }
        : null,
    };
    setSending(true);
    setError(null);
    setMessages((current) => [...current, optimistic]);
    pulseBackground();
    setDraft("");
    setAttachments([]);
    setReplyTo(null);

    try {
      const sent = await api<Message>(`/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          body: body || null,
          clientNonce,
          attachmentIds: attachments.map((attachment) => attachment.id),
          replyToId: replyTo?.id ?? null,
        }),
      });
      setMessages((current) => current.map((message) => (message.id === clientNonce ? sent : message)));
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    } catch (cause) {
      setMessages((current) => current.filter((message) => message.id !== clientNonce));
      setDraft(body);
      setAttachments(attachments);
      setReplyTo(replyTo);
      setError((cause as ApiError).message);
    } finally {
      setSending(false);
    }
  }

  async function uploadAttachment(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const attachment = await api<Attachment>("/uploads", { method: "POST", body: form });
      setAttachments((current) => [...current, attachment]);
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setUploading(false);
    }
  }

  async function toggleReaction(message: Message, emoji: string) {
    try {
      const current = message.reactions?.find((reaction) => reaction.emoji === emoji);
      const updated = current?.reactedByMe
        ? await api<Message>(`/messages/${message.id}/reactions/${encodeURIComponent(emoji)}`, { method: "DELETE" })
        : await api<Message>(`/messages/${message.id}/reactions`, { method: "POST", body: JSON.stringify({ emoji }) });
      setMessages((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    } catch (cause) {
      setError((cause as ApiError).message);
    }
  }

  async function sendSticker(glyph: string) {
    if (blockedByMe || sending || uploading || editingMessage) return;
    const clientNonce = crypto.randomUUID();
    const optimistic: Message = {
      id: clientNonce,
      conversationId,
      body: glyph,
      createdAt: new Date().toISOString(),
      type: "text",
      sender: viewer ?? { id: "me", displayName: "You", username: null, avatarUrl: null },
      status: "sent",
      isDeleted: false,
      clientNonce,
      attachments: [],
      replyTo: null,
    };
    setSending(true);
    setError(null);
    setShowStickerPicker(false);
    setMessages((current) => [...current, optimistic]);
    try {
      const sent = await api<Message>(`/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ body: glyph, clientNonce }),
      });
      setMessages((current) => current.map((message) => (message.id === clientNonce ? sent : message)));
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    } catch (cause) {
      setMessages((current) => current.filter((message) => message.id !== clientNonce));
      setError((cause as ApiError).message);
    } finally {
      setSending(false);
    }
  }

  async function sendGif(gifUrl: string) {
    if (blockedByMe || sending || uploading || editingMessage) return;
    setShowGifPicker(false);
    setSending(true);
    setError(null);

    const clientNonce = crypto.randomUUID();
    const optimistic: Message = {
      id: clientNonce,
      conversationId,
      body: gifUrl,
      createdAt: new Date().toISOString(),
      type: "text",
      sender: viewer ?? { id: "me", displayName: "You", username: null, avatarUrl: null },
      status: "sent",
      isDeleted: false,
      clientNonce,
      attachments: [],
      replyTo: null,
    };
    setMessages((current) => [...current, optimistic]);

    try {
      const sent = await api<Message>(`/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ body: gifUrl, clientNonce }),
      });
      setMessages((current) => current.map((message) => (message.id === clientNonce ? sent : message)));
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    } catch (cause) {
      setMessages((current) => current.filter((message) => message.id !== clientNonce));
      setError((cause as ApiError).message);
    } finally {
      setSending(false);
    }
  }

  function beginEdit(message: Message) {
    if (!message.body?.trim()) return;
    setEditingMessage(message);
    setReplyTo(null);
    setAttachments([]);
    setDraft(message.body);
  }

  function deleteMessage(message: Message, scope: "me" | "everyone") {
    setDeletingTarget({ message, scope });
  }

  async function confirmDeleteMessage(message: Message, scope: "me" | "everyone") {
    setError(null);
    const targetId = message.id;
    setMessages((current) => current.filter((item) => item.id !== targetId));

    if (editingMessage?.id === targetId) {
      setEditingMessage(null);
      setDraft("");
    }
    window.dispatchEvent(new Event("vellum:conversationschanged"));

    try {
      await api(`/messages/${targetId}?scope=${scope}`, { method: "DELETE" });
    } catch (cause) {
      setError((cause as ApiError).message);
    }
  }

  async function postCallSummary(summary: string) {
    try {
      await api(`/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          body: summary,
          type: "text",
        }),
      });
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    } catch {
      // Ignored
    }
  }

  // --- Voice & Video Calling Handlers ---
  async function startCall(type: CallType) {
    if (blockedByMe || activeCallRef.current) return;
    const callId = crypto.randomUUID();

    callSounds.playOutgoingDialTone();
    callStartTimeRef.current = null;
    joinedParticipantsRef.current = new Set([viewer?.displayName || "You"]);

    const manager = new WebRTCManager({
      sendSignal: (toUserId, signalData) => {
        sendRealtime("call.signal", {
          conversationId,
          toUserId,
          signal: signalData,
        });
      },
      onRemoteStream: (userId, stream) => {
        setRemoteParticipants((current) => {
          const exists = current.find((p) => p.userId === userId);
          if (exists) {
            return current.map((p) => (p.userId === userId ? { ...p, stream } : p));
          }
          return [
            ...current,
            {
              userId,
              displayName: conversation?.counterpart?.displayName ?? "Participant",
              avatarUrl: conversation?.counterpart?.avatarUrl,
              stream,
              isMuted: false,
              isCameraOff: false,
              isScreenSharing: false,
              isSpeaking: false,
            },
          ];
        });
      },
      onSpeakingChange: (userId, isSpeaking) => {
        setRemoteParticipants((current) =>
          current.map((p) => (p.userId === userId ? { ...p, isSpeaking } : p))
        );
      },
    });
    webrtcManagerRef.current = manager;

    try {
      const stream = await manager.startLocalStream(type);
      setLocalStream(stream);
      setIsCameraOff(type === "audio");
      setIsMuted(false);
      setIsScreenSharing(false);

      setActiveCall({
        callId,
        callType: type,
        isInitiator: true,
        isConnected: false,
      });

      sendRealtime("call.start", {
        callId,
        conversationId,
        callType: type,
      });
    } catch (err) {
      callSounds.stopAllCallSounds();
      manager.destroy();
      webrtcManagerRef.current = null;
      setError("Unable to access camera or microphone.");
    }
  }

  async function acceptCall(call: IncomingCall) {
    callSounds.stopAllCallSounds();
    setIncomingCall(null);
    callStartTimeRef.current = Date.now();
    joinedParticipantsRef.current = new Set([
      viewer?.displayName || "You",
      call.fromUser.displayName || "Participant",
    ]);

    const manager = new WebRTCManager({
      sendSignal: (toUserId, signalData) => {
        sendRealtime("call.signal", {
          conversationId: call.conversationId,
          toUserId,
          signal: signalData,
        });
      },
      onRemoteStream: (userId, stream) => {
        setRemoteParticipants((current) => {
          const exists = current.find((p) => p.userId === userId);
          if (exists) {
            return current.map((p) => (p.userId === userId ? { ...p, stream } : p));
          }
          return [
            ...current,
            {
              userId,
              displayName: call.fromUser.displayName,
              avatarUrl: call.fromUser.avatarUrl,
              stream,
              isMuted: false,
              isCameraOff: false,
              isScreenSharing: false,
              isSpeaking: false,
            },
          ];
        });
      },
      onSpeakingChange: (userId, isSpeaking) => {
        setRemoteParticipants((current) =>
          current.map((p) => (p.userId === userId ? { ...p, isSpeaking } : p))
        );
      },
    });
    webrtcManagerRef.current = manager;

    try {
      const stream = await manager.startLocalStream(call.callType);
      setLocalStream(stream);
      setIsCameraOff(call.callType === "audio");
      setIsMuted(false);
      setIsScreenSharing(false);

      setActiveCall({
        callId: call.callId,
        callType: call.callType,
        isInitiator: false,
        isConnected: true,
      });

      sendRealtime("call.accept", {
        callId: call.callId,
        conversationId: call.conversationId,
        toUserId: call.fromUser.id,
      });
    } catch (err) {
      manager.destroy();
      webrtcManagerRef.current = null;
      setError("Unable to access camera or microphone.");
    }
  }

  // Auto-join incoming call if redirected from global listener
  useEffect(() => {
    const autoJoinId = searchParams.get("autoJoinCall");
    const callType = (searchParams.get("callType") as CallType) || "audio";
    const callerId = searchParams.get("callerId");
    if (autoJoinId && callerId && !activeCallRef.current && conversation) {
      void acceptCall({
        callId: autoJoinId,
        conversationId,
        callType,
        fromUser: {
          id: callerId,
          displayName: conversation.counterpart?.displayName ?? "Caller",
          avatarUrl: conversation.counterpart?.avatarUrl,
        },
      });
    }
  }, [conversation, searchParams]);

  function declineCall(call: IncomingCall) {
    callSounds.stopAllCallSounds();
    setIncomingCall(null);
    sendRealtime("call.reject", {
      callId: call.callId,
      conversationId: call.conversationId,
      toUserId: call.fromUser.id,
    });
  }

  function endCall(broadcast = true) {
    callSounds.stopAllCallSounds();
    callSounds.playCallEndSound();
    const currentCall = activeCallRef.current;

    if (broadcast && currentCall) {
      if (conversation?.type === "group") {
        sendRealtime("call.leave", {
          callId: currentCall.callId,
          conversationId,
          userId: viewer?.id,
        });
      } else {
        sendRealtime("call.end", {
          callId: currentCall.callId,
          conversationId,
        });
      }
    }

    if (currentCall) {
      const isGroup = conversation?.type === "group";
      const callTypeLabel = currentCall.callType === "video" ? "Video call" : "Voice call";
      const icon = currentCall.callType === "video" ? "📹" : "📞";

      let durationStr = "00:00";
      let connectedSeconds = 0;
      if (callStartTimeRef.current) {
        connectedSeconds = Math.floor((Date.now() - callStartTimeRef.current) / 1000);
        const mins = Math.floor(connectedSeconds / 60);
        const secs = connectedSeconds % 60;
        durationStr = `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
      }

      if (broadcast && (currentCall.isInitiator || connectedSeconds > 0)) {
        if (isGroup) {
          const membersList = Array.from(joinedParticipantsRef.current);
          const membersStr = membersList.length > 0 ? ` · Joined: ${membersList.join(", ")}` : "";
          const summary = `${icon} Group ${callTypeLabel.toLowerCase()} ended · ${durationStr}${membersStr}`;
          void postCallSummary(summary);
        } else {
          if (connectedSeconds > 0) {
            const summary = `${icon} ${callTypeLabel} ended · ${durationStr}`;
            void postCallSummary(summary);
          } else {
            const summary = `${icon} Missed ${callTypeLabel.toLowerCase()}`;
            void postCallSummary(summary);
          }
        }
      }
    }

    if (webrtcManagerRef.current) {
      webrtcManagerRef.current.destroy();
      webrtcManagerRef.current = null;
    }
    callStartTimeRef.current = null;
    joinedParticipantsRef.current.clear();
    setLocalStream(null);
    setRemoteParticipants([]);
    setActiveCall(null);
  }

  function toggleCallMute() {
    if (!webrtcManagerRef.current) return;
    const muted = webrtcManagerRef.current.toggleMute();
    setIsMuted(muted);
    sendRealtime("call.media_state", {
      conversationId,
      isMuted: muted,
    });
  }

  async function toggleCallCamera() {
    if (!webrtcManagerRef.current) return;
    const off = await webrtcManagerRef.current.toggleCamera();
    setIsCameraOff(off);
    sendRealtime("call.media_state", {
      conversationId,
      isCameraOff: off,
    });
  }

  async function toggleCallScreenShare() {
    if (!webrtcManagerRef.current) return;
    const sharing = await webrtcManagerRef.current.toggleScreenShare();
    setIsScreenSharing(sharing);
    sendRealtime("call.media_state", {
      conversationId,
      isScreenSharing: sharing,
    });
  }

  async function setDisappearingTimer(seconds: number) {
    setSavingTimer(true);
    setError(null);
    try {
      const updated = await api<Conversation>(`/conversations/${conversationId}`, {
        method: "PATCH",
        body: JSON.stringify({ disappearingSeconds: seconds }),
      });
      setConversation(updated);
      setTimerOpen(false);
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setSavingTimer(false);
    }
  }

  async function updateConversationState(
    payload: Partial<Pick<Conversation, "isPinned" | "isMuted" | "isArchived">>,
    label: string
  ) {
    if (!conversation) return;
    setUpdatingState(label);
    setError(null);
    try {
      const updated = await api<Conversation>(`/conversations/${conversationId}/state`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setConversation(updated);
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setUpdatingState(null);
    }
  }

  async function toggleBlock() {
    const counterpart = conversation?.counterpart;
    if (!counterpart) return;
    setUpdatingState("block");
    setError(null);
    try {
      const updated = await api<Contact>(`/contacts/${counterpart.id}/block`, {
        method: blockedByMe ? "DELETE" : "POST",
      });
      setBlockedByMe(updated.isBlocked);
      if (updated.isBlocked) {
        setDraft("");
        setAttachments([]);
        setReplyTo(null);
      }
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setUpdatingState(null);
    }
  }

  function applyGroupUpdate(updated: Conversation) {
    setConversation(updated);
    window.dispatchEvent(new Event("vellum:conversationschanged"));
  }

  function updateDraft(event: ChangeEvent<HTMLTextAreaElement>) {
    const next = event.target.value;
    setDraft(next);
    if (!next.trim()) {
      sendRealtime("typing.stop", { conversationId });
      if (typingTimer.current) window.clearTimeout(typingTimer.current);
      return;
    }
    sendRealtime("typing.start", { conversationId });
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => sendRealtime("typing.stop", { conversationId }), 1_800);
  }

  if (loading) return <div className="h-full overflow-hidden"><MessageListSkeleton /></div>;
  if (error && !conversation)
    return (
      <div className="grid h-full place-items-center px-6 text-center">
        <div>
          <p className="font-bold">This conversation isn’t available.</p>
          <p className="mt-2 text-sm text-muted-fg">{error}</p>
          <Link href="/chats" className="mt-5 inline-block text-sm font-semibold text-accent">
            Back to conversations
          </Link>
        </div>
      </div>
    );
  const handleLeaveGroup = async () => {
    if (!conversation) return;
    if (!window.confirm(`Leave "${conversation.title ?? "this group"}"?`)) return;
    try {
      await api(`/conversations/${conversation.id}/leave`, { method: "POST" });
      window.dispatchEvent(new Event("vellum:conversationschanged"));
      window.location.assign("/chats");
    } catch (cause) {
      setError((cause as ApiError).message);
    }
  };

  const handleDeleteChat = async () => {
    if (!conversation) return;
    const isGroup = conversation.type === "group";
    const name = conversation.title ?? conversation.counterpart?.displayName ?? "this chat";
    if (!window.confirm(`Delete ${isGroup ? "and leave group" : "chat with"} "${name}"? This cannot be undone.`)) return;
    try {
      await api(`/conversations/${conversation.id}`, { method: "DELETE" });
      window.dispatchEvent(new Event("vellum:conversationschanged"));
      window.location.assign("/chats");
    } catch (cause) {
      setError((cause as ApiError).message);
    }
  };

  if (!conversation) return null;

  return (
    <section className="relative flex h-full flex-col bg-[color-mix(in_oklch,var(--background)_36%,transparent)]">
      {/* Modularized Top Bar */}
      <ConversationHeader
        conversation={conversation}
        searchOpen={searchOpen}
        blockedByMe={blockedByMe}
        timerOpen={timerOpen}
        savingTimer={savingTimer}
        updatingState={updatingState}
        onToggleSearch={() => {
          setSearchOpen((v) => !v);
          if (searchOpen) setSearchQuery("");
        }}
        onOpenMediaGallery={() => setMediaGalleryOpen(true)}
        onOpenGroupDetails={() => setGroupDetailsOpen(true)}
        onOpenProfile={() => setContactProfileOpen(true)}
        onStartCall={startCall}
        onSetTimerOpen={setTimerOpen}
        onSetDisappearingTimer={setDisappearingTimer}
        onUpdateState={updateConversationState}
        onToggleBlock={toggleBlock}
        onLeaveGroup={handleLeaveGroup}
        onDeleteChat={handleDeleteChat}
      />

      {/* Pinned Messages Banner */}
      <PinnedMessagesBanner
        conversationId={conversationId}
        pinnedMessages={pinnedMessages}
        onUnpin={async (messageId) => {
          await api(`/conversations/${conversationId}/pin/${messageId}`, { method: "DELETE" });
          setPinnedMessages((prev) => prev.filter((m) => m.id !== messageId));
          setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, isPinned: false } : m)));
        }}
        onScrollToMessage={handleScrollToMessage}
      />

      {/* Modularized In-Conversation Search Bar */}
      <ConversationSearchBar
        open={searchOpen}
        searchQuery={searchQuery}
        searchMatches={searchMatches}
        currentMatchIndex={currentMatchIndex}
        onQueryChange={(q) => {
          setSearchQuery(q);
          setCurrentMatchIndex(0);
        }}
        onNextMatch={handleNextMatch}
        onPrevMatch={handlePrevMatch}
        onClose={() => {
          setSearchOpen(false);
          setSearchQuery("");
        }}
      />

      {/* Messages Scroll Area */}
      <div className="silent-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        {groups.length === 0 ? (
          <div className="grid h-full place-items-center text-center">
            <div className="max-w-xs">
              <p className="font-bold">This is the beginning.</p>
              <p className="mt-2 text-sm leading-6 text-muted-fg">Say hello and make the space yours.</p>
            </div>
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.label}>
              <div className="my-6 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[.16em] text-muted-fg">
                <span className="h-px flex-1 bg-border" />
                {group.label}
                <span className="h-px flex-1 bg-border" />
              </div>
              {group.messages.map((message, index) => {
                const isCurrentMatch =
                  searchMatches.length > 0 && searchMatches[currentMatchIndex]?.id === message.id;
                return (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    viewerId={viewer?.id ?? null}
                    isHighlighted={isCurrentMatch}
                    onReply={setReplyTo}
                    onReact={(target, emoji) => void toggleReaction(target, emoji)}
                    onEdit={beginEdit}
                    onDelete={(target, scope) => void deleteMessage(target, scope)}
                    onForward={setForwardingMessage}
                    onCopy={handleCopyMessage}
                    onOpenMedia={handleOpenMedia}
                    onTogglePin={handleTogglePin}
                    onToggleStar={handleToggleStar}
                    groupedWithPrevious={group.messages[index - 1]?.sender?.id === message.sender?.id}
                  />
                );
              })}
            </div>
          ))
        )}
        {otherIsTyping && (
          <p className="mt-4 text-xs italic text-muted-fg">{conversationTitle(conversation)} is typing…</p>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Modularized Message Composer */}
      <ConversationComposer
        conversationId={conversationId}
        draft={draft}
        blockedByMe={blockedByMe}
        sending={sending}
        uploading={uploading}
        editingMessage={editingMessage}
        replyTo={replyTo}
        attachments={attachments}
        isRecording={isRecording}
        duration={duration}
        waveform={waveform}
        showEmojiPicker={showEmojiPicker}
        showStickerPicker={showStickerPicker}
        showGifPicker={showGifPicker}
        emojiPickerRef={emojiPickerRef}
        mediaInputRef={mediaInputRef}
        documentInputRef={documentInputRef}
        conversationTitle={conversationTitle(conversation)}
        error={error}
        onDraftChange={updateDraft}
        onSend={send}
        onUploadAttachment={uploadAttachment}
        onRemoveAttachment={(id) => setAttachments((items) => items.filter((item) => item.id !== id))}
        onCancelAction={() => {
          setReplyTo(null);
          setEditingMessage(null);
          setDraft("");
        }}
        onStartRecording={startRecording}
        onCancelRecording={cancelRecording}
        onSendVoiceNote={sendVoiceNote}
        onToggleEmojiPicker={() => {
          setShowEmojiPicker((v) => !v);
          setShowStickerPicker(false);
          setShowGifPicker(false);
        }}
        onToggleStickerPicker={() => {
          setShowStickerPicker((v) => !v);
          setShowEmojiPicker(false);
          setShowGifPicker(false);
        }}
        onToggleGifPicker={() => {
          setShowGifPicker((v) => !v);
          setShowEmojiPicker(false);
          setShowStickerPicker(false);
        }}
        onSelectEmoji={(emoji) => {
          setDraft((d) => d + emoji);
          setShowEmojiPicker(false);
        }}
        onSelectSticker={sendSticker}
        onSelectGif={sendGif}
        onToggleBlock={toggleBlock}
      />

      {/* Group Details Dialog */}
      {conversation.type === "group" && (
        <GroupDetailsDialog
          conversation={conversation}
          viewer={viewer}
          open={groupDetailsOpen}
          onOpenChange={setGroupDetailsOpen}
          onUpdated={applyGroupUpdate}
          onLeft={() => {
            window.dispatchEvent(new Event("vellum:conversationschanged"));
            window.location.assign("/chats");
          }}
        />
      )}

      {/* Media & Shared Gallery Dialog */}
      <MediaGalleryDialog
        conversation={conversation}
        messages={messages}
        open={mediaGalleryOpen}
        onOpenChange={setMediaGalleryOpen}
      />

      {/* Message Forwarding Dialog */}
      {forwardingMessage && (
        <ForwardMessageDialog
          message={forwardingMessage}
          open={!!forwardingMessage}
          onOpenChange={(open) => !open && setForwardingMessage(null)}
        />
      )}

      {/* Starred Messages Drawer Dialog */}
      <StarredMessagesDialog
        open={starredMessagesOpen}
        onOpenChange={setStarredMessagesOpen}
      />

      {/* Contact Profile Dialog */}
      <ContactProfileDialog
        user={conversation.type === "direct" ? conversation.counterpart ?? null : null}
        open={contactProfileOpen}
        onOpenChange={setContactProfileOpen}
        onUpdated={() => {
          window.dispatchEvent(new Event("vellum:conversationschanged"));
        }}
      />

      {/* Delete Message Confirmation Dialog */}
      <DeleteMessageDialog
        message={deletingTarget?.message ?? null}
        scope={deletingTarget?.scope ?? null}
        open={!!deletingTarget}
        onOpenChange={(op) => !op && setDeletingTarget(null)}
        onConfirm={confirmDeleteMessage}
      />

      {/* Incoming Call Ringing Dialog */}
      <CallRingingDialog
        incomingCall={incomingCall}
        onAccept={acceptCall}
        onDecline={declineCall}
      />

      {/* Active Call Room & Video Overlay */}
      {activeCall && (
        <CallRoomOverlay
          callType={activeCall.callType}
          conversationTitle={conversationTitle(conversation)}
          isInitiator={activeCall.isInitiator}
          isConnected={activeCall.isConnected}
          localStream={localStream}
          remoteParticipants={remoteParticipants}
          isMuted={isMuted}
          isCameraOff={isCameraOff}
          isScreenSharing={isScreenSharing}
          onToggleMute={toggleCallMute}
          onToggleCamera={toggleCallCamera}
          onToggleScreenShare={toggleCallScreenShare}
          onEndCall={endCall}
        />
      )}

      {/* Fullscreen Media Lightbox Viewer */}
      <LightboxViewer
        items={allMediaInConversation}
        initialIndex={lightboxInitialIndex}
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
      />
    </section>
  );
}
