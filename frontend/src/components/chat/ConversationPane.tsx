"use client";

import Link from "next/link";
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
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
  const [deletingTarget, setDeletingTarget] = useState<{ message: Message; scope: "me" | "everyone" } | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [updatingState, setUpdatingState] = useState<string | null>(null);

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
        const [nextConversation, page, me] = await Promise.all([
          api<Conversation>(`/conversations/${conversationId}`),
          api<MessagePage>(`/conversations/${conversationId}/messages`),
          api<User>("/auth/me"),
        ]);
        if (!active) return;
        setConversation(nextConversation);
        setMessages(page.items);
        setViewer(me);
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
        setMessages((current) =>
          payload.scope === "me"
            ? current.filter((item) => item.id !== payload.messageId)
            : current.map((item) => (item.id === payload.messageId ? { ...item, isDeleted: true, body: null, attachments: [] } : item))
        );
      }
      if (frame.type === "messages.expired" && Array.isArray(payload.messageIds)) {
        const expired = new Set(payload.messageIds.filter((id): id is string => typeof id === "string"));
        setMessages((current) => current.filter((item) => !expired.has(item.id)));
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
    await api(`/messages/${message.id}?scope=${scope}`, { method: "DELETE" });
    setMessages((current) =>
      scope === "me"
        ? current.filter((item) => item.id !== message.id)
        : current.map((item) => (item.id === message.id ? { ...item, isDeleted: true, body: null, attachments: [] } : item))
    );
    if (editingMessage?.id === message.id) {
      setEditingMessage(null);
      setDraft("");
    }
    window.dispatchEvent(new Event("vellum:conversationschanged"));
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

  if (loading) return <div className="grid h-full place-items-center text-sm text-muted-fg">Opening conversation…</div>;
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
        onSetTimerOpen={setTimerOpen}
        onSetDisappearingTimer={setDisappearingTimer}
        onUpdateState={updateConversationState}
        onToggleBlock={toggleBlock}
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
      <ForwardMessageDialog
        message={forwardingMessage}
        open={!!forwardingMessage}
        onOpenChange={(open) => !open && setForwardingMessage(null)}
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
