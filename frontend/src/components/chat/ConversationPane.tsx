"use client";

/* eslint-disable @next/next/no-img-element -- attachment URLs are user-uploaded local media or GIFs, not static next image assets. */

import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  Archive,
  ArrowLeft,
  Ban,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Forward,
  Image as ImageIcon,
  Info,
  LoaderCircle,
  Mic,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Phone,
  Pin,
  Reply,
  Search,
  Send,
  Smile,
  SmilePlus,
  Sparkles,
  TimerReset,
  Trash2,
  UsersRound,
  Video,
  X,
} from "lucide-react";
import { api, mediaUrl, type ApiError, type Attachment, type Conversation, type Message, type User } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";
import { type RealtimeFrame, useRealtime } from "@/components/realtime/RealtimeProvider";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useAudioRecorder } from "@/hooks/useAudioRecorder";
import { AudioPlayer } from "./AudioPlayer";
import { GroupDetailsDialog } from "./GroupDetailsDialog";
import { ForwardMessageDialog } from "./ForwardMessageDialog";
import { MediaGalleryDialog } from "./MediaGalleryDialog";
import { LightboxViewer, type LightboxMedia } from "./LightboxViewer";
import { GifPicker } from "./GifPicker";
import { StickerPicker, ALL_STICKER_GLYPHS } from "./StickerPicker";
import dynamic from "next/dynamic";

const EmojiPicker = dynamic(() => import("emoji-picker-react"), { ssr: false });

type MessagePage = { items: Message[]; hasMore: boolean; nextCursor: string | null };
type Contact = { id: string; user: User; nickname: string | null; isBlocked: boolean };

const disappearingOptions = [
  { seconds: 0, label: "Off", detail: "Messages remain" },
  { seconds: 30, label: "30 seconds", detail: "A brief exchange" },
  { seconds: 300, label: "5 minutes", detail: "A short window" },
  { seconds: 3600, label: "1 hour", detail: "A little privacy" },
  { seconds: 86400, label: "1 day", detail: "Until tomorrow" },
  { seconds: 604800, label: "1 week", detail: "A week at a time" },
];

function conversationTitle(item: Conversation) {
  return item.type === "group" ? item.title ?? "Untitled group" : item.counterpart?.displayName ?? "Private conversation";
}

function dayLabel(iso: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date(iso));
}

function formatBytes(bytes?: number | null) {
  if (!bytes || bytes <= 0) return "File";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function MessageTools({
  message,
  mine,
  onReply,
  onReact,
  onEdit,
  onDelete,
  onForward,
  onCopy,
}: {
  message: Message;
  mine: boolean;
  onReply: (message: Message) => void;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message, scope: "me" | "everyone") => void;
  onForward: (message: Message) => void;
  onCopy: (message: Message) => void;
}) {
  return (
    <div className="mb-1 flex items-center gap-0.5 rounded-xl border border-border bg-[color-mix(in_oklch,var(--surface)_88%,transparent)] p-1 shadow-sm backdrop-blur-xl sm:opacity-0 sm:transition sm:group-hover:opacity-100">
      <button
        type="button"
        onClick={() => onReply(message)}
        aria-label="Reply"
        title="Reply"
        className="grid size-7 place-items-center rounded-lg text-muted-fg hover:bg-[var(--accent-soft)] hover:text-accent"
      >
        <Reply size={14} />
      </button>

      <button
        type="button"
        onClick={() => onForward(message)}
        aria-label="Forward message"
        title="Forward"
        className="grid size-7 place-items-center rounded-lg text-muted-fg hover:bg-[var(--accent-soft)] hover:text-accent"
      >
        <Forward size={14} />
      </button>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label="React"
            title="React"
            className="grid size-7 place-items-center rounded-lg text-muted-fg hover:bg-[var(--accent-soft)] hover:text-accent"
          >
            <SmilePlus size={14} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="center"
            side="top"
            sideOffset={8}
            className="z-[260] flex gap-1 rounded-full border border-border/60 bg-[color-mix(in_oklch,var(--surface)_85%,transparent)] p-1.5 shadow-[0_8px_32px_var(--glass-shadow)] backdrop-blur-3xl"
          >
            {["❤️", "👍", "😂", "😮", "😢", "🙏", "🔥", "🎉"].map((emoji) => (
              <DropdownMenu.Item
                key={emoji}
                onSelect={() => onReact(message, emoji)}
                className="grid size-8 cursor-pointer place-items-center rounded-full text-lg outline-none transition hover:scale-125 hover:bg-[var(--surface-strong)]"
              >
                {emoji}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label="Message options"
            className="grid size-7 place-items-center rounded-lg text-muted-fg hover:bg-[var(--accent-soft)] hover:text-accent"
          >
            <MoreHorizontal size={15} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align={mine ? "end" : "start"}
            side="top"
            sideOffset={8}
            className="z-[260] w-52 rounded-2xl border border-border/60 bg-[color-mix(in_oklch,var(--surface)_90%,transparent)] p-1.5 shadow-[0_18px_52px_var(--glass-shadow)] backdrop-blur-3xl"
          >
            {message.body && (
              <DropdownMenu.Item
                onSelect={() => onCopy(message)}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <Copy size={15} className="text-muted-fg" />
                Copy text
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item
              onSelect={() => onForward(message)}
              className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
            >
              <Forward size={15} className="text-accent" />
              Forward message
            </DropdownMenu.Item>
            {mine && message.body?.trim() && !message.isDeleted && (
              <DropdownMenu.Item
                onSelect={() => onEdit(message)}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <Pencil size={15} className="text-accent" />
                Edit message
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item
              onSelect={() => onDelete(message, "me")}
              className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
            >
              <Trash2 size={15} className="text-muted-fg" />
              Delete for me
            </DropdownMenu.Item>
            {mine && !message.isDeleted && (
              <DropdownMenu.Item
                onSelect={() => onDelete(message, "everyone")}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-[var(--danger)] outline-none transition data-[highlighted]:bg-[color-mix(in_oklch,var(--danger)_10%,transparent)]"
              >
                <Trash2 size={15} />
                Delete for everyone
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

function MessageBubble({
  message,
  groupedWithPrevious,
  viewerId,
  isHighlighted,
  onReply,
  onReact,
  onEdit,
  onDelete,
  onForward,
  onCopy,
  onOpenMedia,
}: {
  message: Message;
  groupedWithPrevious: boolean;
  viewerId: string | null;
  isHighlighted?: boolean;
  onReply: (message: Message) => void;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message, scope: "me" | "everyone") => void;
  onForward: (message: Message) => void;
  onCopy: (message: Message) => void;
  onOpenMedia: (attachment: Attachment) => void;
}) {
  const mine = message.sender?.id === viewerId;
  const sticker = message.body && ALL_STICKER_GLYPHS.has(message.body) ? message.body : null;
  const accentText = mine ? "text-[color-mix(in_oklch,var(--accent-fg)_72%,transparent)]" : "text-muted-fg";

  return (
    <div
      id={`msg-${message.id}`}
      className={`group flex items-end gap-2 transition-all duration-300 ${
        mine ? "justify-end" : "justify-start"
      } ${groupedWithPrevious ? "mt-1" : "mt-4"} ${
        isHighlighted ? "rounded-3xl p-1 ring-2 ring-accent shadow-[0_0_24px_var(--accent)]" : ""
      }`}
    >
      {!mine && (
        <div className="order-2">
          <MessageTools
            message={message}
            mine={false}
            onReply={onReply}
            onReact={onReact}
            onEdit={onEdit}
            onDelete={onDelete}
            onForward={onForward}
            onCopy={onCopy}
          />
        </div>
      )}

      <article
        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm shadow-sm transition-all ${
          mine
            ? "order-2 rounded-br-md bg-accent text-accent-fg"
            : "order-1 rounded-bl-md bg-[var(--surface-strong)] text-foreground"
        }`}
      >
        {message.replyTo && (
          <div
            className={`mb-2 border-l-2 pl-2 text-xs ${
              mine
                ? "border-[color-mix(in_oklch,var(--accent-fg)_56%,transparent)] text-[color-mix(in_oklch,var(--accent-fg)_75%,transparent)]"
                : "border-accent text-muted-fg"
            }`}
          >
            <p className="font-bold">{message.replyTo.senderDisplayName ?? "Message"}</p>
            <p className="mt-0.5 line-clamp-1">
              {message.replyTo.isDeleted ? "This message was deleted." : message.replyTo.body}
            </p>
          </div>
        )}

        {sticker ? (
          <p aria-label="Sticker" className="py-1 text-5xl leading-none drop-shadow-sm select-none">
            {sticker}
          </p>
        ) : (
          <p className="whitespace-pre-wrap leading-6">{message.isDeleted ? "This message was deleted." : message.body}</p>
        )}

        {/* Attachments rendering */}
        {!!message.attachments?.length && (
          <div className="mt-2 space-y-2">
            {message.attachments.map((attachment) =>
              attachment.kind === "image" ? (
                <button
                  key={attachment.id}
                  type="button"
                  onClick={() => onOpenMedia(attachment)}
                  className="group/img block overflow-hidden rounded-xl border border-border/70 text-left transition hover:opacity-95"
                >
                  <img
                    src={mediaUrl(attachment.url)}
                    alt={attachment.originalFilename}
                    className="max-h-64 w-full object-cover transition duration-300 group-hover/img:scale-[1.02]"
                  />
                </button>
              ) : attachment.kind === "video" ? (
                <div key={attachment.id} className="relative overflow-hidden rounded-xl border border-border">
                  <video
                    src={mediaUrl(attachment.url)}
                    controls
                    className="max-h-64 w-full object-cover"
                  />
                </div>
              ) : attachment.kind === "audio" ? (
                <AudioPlayer
                  key={attachment.id}
                  url={attachment.url}
                  waveform={attachment.waveform ?? null}
                  durationMs={attachment.durationMs ?? null}
                  mine={mine}
                />
              ) : (
                <a
                  key={attachment.id}
                  href={mediaUrl(attachment.url)}
                  download={attachment.originalFilename}
                  target="_blank"
                  rel="noreferrer"
                  className={`flex items-center gap-3 rounded-xl border p-2.5 transition ${
                    mine
                      ? "border-[color-mix(in_oklch,var(--accent-fg)_35%,transparent)] bg-white/10 hover:bg-white/20"
                      : "border-border bg-[var(--surface)] hover:border-accent"
                  }`}
                >
                  <div className="grid size-9 place-items-center rounded-lg bg-[var(--accent-soft)] text-accent shadow-sm">
                    <FileText size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-bold leading-tight">{attachment.originalFilename}</p>
                    <p className="mt-0.5 text-[11px] opacity-75">{formatBytes(attachment.sizeBytes)}</p>
                  </div>
                </a>
              )
            )}
          </div>
        )}

        {/* Link previews */}
        {!!message.linkPreviews?.length &&
          message.linkPreviews
            .filter((preview) => preview.status === "ok")
            .map((preview) => (
              <a
                key={preview.url}
                href={preview.canonicalUrl ?? preview.url}
                target="_blank"
                rel="noreferrer"
                className={`mt-2 flex flex-col overflow-hidden rounded-xl border transition-all hover:opacity-90 ${
                  mine
                    ? "border-[color-mix(in_oklch,var(--accent-fg)_35%,transparent)] bg-[color-mix(in_oklch,var(--accent-strong)_20%,transparent)]"
                    : "border-border bg-[var(--surface-strong)]"
                }`}
              >
                {preview.imageUrl && (
                  <div className="aspect-video w-full overflow-hidden border-b border-inherit">
                    <img
                      src={preview.imageUrl}
                      alt={preview.title ?? preview.siteName ?? ""}
                      className="size-full object-cover"
                    />
                  </div>
                )}
                <div className="flex flex-col p-3">
                  {preview.siteName && (
                    <span className={`mb-1 text-[10px] font-bold uppercase tracking-wider ${mine ? "text-accent-fg/80" : "text-muted-fg"}`}>
                      {preview.siteName}
                    </span>
                  )}
                  <span className="line-clamp-2 text-xs font-bold leading-tight">{preview.title ?? preview.url}</span>
                  {preview.description && (
                    <span className={`mt-1 line-clamp-2 text-[11px] leading-snug ${mine ? "text-accent-fg/90" : "text-muted-fg"}`}>
                      {preview.description}
                    </span>
                  )}
                </div>
              </a>
            ))}

        <footer className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${accentText}`}>
          <time>{new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
          {message.isEdited && <span>edited</span>}
          {mine &&
            (message.status === "read" ? (
              <CheckCheck size={13} className="text-blue-500 drop-shadow-sm" />
            ) : message.status === "delivered" ? (
              <CheckCheck size={13} />
            ) : (
              <Check size={13} />
            ))}
        </footer>

        {!!message.reactions?.length && (
          <div className="mt-2 flex flex-wrap gap-1">
            {message.reactions.map((reaction) => (
              <button
                key={reaction.emoji}
                type="button"
                onClick={() => onReact(message, reaction.emoji)}
                className={`rounded-full border px-2 py-0.5 text-[11px] transition hover:scale-105 active:scale-95 ${
                  reaction.reactedByMe ? "border-accent bg-[var(--accent-soft)]" : "border-border bg-[var(--surface)]"
                }`}
              >
                {reaction.emoji} {reaction.count}
              </button>
            ))}
          </div>
        )}
      </article>

      {mine && (
        <div className="order-1">
          <MessageTools
            message={message}
            mine
            onReply={onReply}
            onReact={onReact}
            onEdit={onEdit}
            onDelete={onDelete}
            onForward={onForward}
            onCopy={onCopy}
          />
        </div>
      )}
    </div>
  );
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

  // Extract all media items for LightboxViewer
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

  async function deleteMessage(message: Message, scope: "me" | "everyone") {
    if (!window.confirm(scope === "everyone" ? "Delete this message for everyone?" : "Delete this message from your view?"))
      return;
    setError(null);
    try {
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
    } catch (cause) {
      setError((cause as ApiError).message);
    }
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
        method: blockedByMe ? "DELETE" : "POST" });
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
      {/* Header */}
      <header className="relative z-[100] flex h-[72px] shrink-0 items-center justify-between border-b border-border bg-[color-mix(in_oklch,var(--surface)_80%,transparent)] px-3 backdrop-blur-3xl sm:h-[76px] sm:px-6">
        {/* Left side: Back Button + Avatar + Name */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <Link
            href="/chats"
            aria-label="Back to conversations"
            className="grid size-9 shrink-0 place-items-center rounded-full text-foreground transition hover:bg-[var(--surface-strong)] active:scale-95 md:hidden"
          >
            <ArrowLeft size={19} />
          </Link>
          <button
            type="button"
            onClick={() => setMediaGalleryOpen(true)}
            className="flex min-w-0 items-center gap-3 text-left transition hover:opacity-90 active:scale-[0.99]"
            aria-label="Open conversation info and media gallery"
          >
            <span className="profile-orbit origin-left scale-[0.85] sm:scale-100">
              <Avatar
                size="md"
                initials={conversationTitle(conversation)}
                src={conversation.avatarUrl ?? conversation.counterpart?.avatarUrl}
                presence={conversation.counterpart?.isOnline ? "online" : null}
              />
            </span>
            <div className="-ml-1 min-w-0 sm:ml-0">
              <h1 className="truncate text-base font-black tracking-tight sm:text-lg">{conversationTitle(conversation)}</h1>
              {conversation.counterpart?.about?.trim() ? (
                <p className="mt-0.5 line-clamp-1 max-w-[17rem] text-[11px] font-medium leading-4 text-muted-fg sm:text-xs">
                  {conversation.counterpart.about}
                </p>
              ) : (
                <p
                  className={`mt-0.5 flex items-center gap-1.5 truncate text-[11px] font-semibold sm:text-xs ${
                    conversation.counterpart?.isOnline ? "text-[var(--online)]" : "text-muted-fg"
                  }`}
                >
                  <i
                    className={`size-1.5 rounded-full ${
                      conversation.counterpart?.isOnline ? "bg-[var(--online)]" : "bg-muted-fg"
                    }`}
                  />
                  {conversation.counterpart?.isOnline ? "Online" : "Offline"}
                </p>
              )}
            </div>
          </button>
        </div>

        {/* Right side: Actions + Search + Theme Toggle */}
        <div className="flex items-center gap-1 sm:gap-2">
          {/* Search in chat toggle */}
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setSearchQuery("");
            }}
            aria-label="Search messages in conversation"
            title="Search messages"
            className={`grid size-8 place-items-center rounded-full border shadow-sm transition active:scale-95 sm:size-9 ${
              searchOpen
                ? "border-accent bg-accent text-accent-fg"
                : "border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)]"
            }`}
          >
            <Search size={16} />
          </button>

          {/* Media & Shared Info Gallery */}
          <button
            type="button"
            onClick={() => setMediaGalleryOpen(true)}
            aria-label="Conversation media & info"
            title="Media, docs & info"
            className="grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] active:scale-95 sm:size-9"
          >
            <Info size={16} />
          </button>

          {conversation.type === "group" && (
            <button
              type="button"
              onClick={() => setGroupDetailsOpen(true)}
              aria-label="Group details"
              title="Group settings"
              className="grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] active:scale-95 sm:size-9"
            >
              <UsersRound size={16} />
            </button>
          )}

          {/* Disappearing Messages Trigger */}
          <DropdownMenu.Root open={timerOpen} onOpenChange={setTimerOpen}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Disappearing messages"
                title="Disappearing messages timer"
                className={`grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] active:scale-95 sm:size-9 ${
                  conversation.disappearingSeconds > 0 ? "bg-accent/20 text-accent" : "bg-[var(--accent-soft)] text-foreground"
                }`}
              >
                <TimerReset size={16} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                side="bottom"
                sideOffset={12}
                collisionPadding={12}
                className="z-[260] w-[min(19rem,calc(100vw-1.5rem))] rounded-[1.5rem] border border-border/60 bg-[color-mix(in_oklch,var(--surface)_85%,transparent)] p-2.5 shadow-[0_32px_80px_var(--glass-shadow)] backdrop-blur-3xl"
              >
                <div className="flex items-center gap-3 px-3 pb-3 pt-2">
                  <span className="grid size-9 shrink-0 place-items-center rounded-2xl border border-[color-mix(in_oklch,var(--accent)_20%,transparent)] bg-[var(--accent-soft)] text-accent shadow-sm">
                    <TimerReset size={16} />
                  </span>
                  <span>
                    <DropdownMenu.Label className="text-[14px] font-black leading-tight tracking-tight">
                      Disappearing messages
                    </DropdownMenu.Label>
                    <p className="mt-1 text-[11.5px] font-medium leading-snug text-muted-fg">Timer begins when sent.</p>
                  </span>
                </div>
                <DropdownMenu.RadioGroup
                  value={String(conversation.disappearingSeconds)}
                  onValueChange={(value) => void setDisappearingTimer(Number(value))}
                  className="mt-1 flex flex-col gap-1"
                >
                  {disappearingOptions.map((option) => (
                    <DropdownMenu.RadioItem
                      key={option.seconds}
                      value={String(option.seconds)}
                      disabled={savingTimer}
                      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 outline-none transition-all duration-200 data-[disabled]:opacity-50 data-[highlighted]:scale-[0.98] data-[highlighted]:bg-[var(--accent-soft)]"
                    >
                      <span className="grid size-4 place-items-center text-accent">
                        <DropdownMenu.ItemIndicator>
                          <Check size={14} strokeWidth={3} />
                        </DropdownMenu.ItemIndicator>
                      </span>
                      <span className="flex-1">
                        <span className="block text-[13.5px] font-bold leading-tight">{option.label}</span>
                        <span className="mt-0.5 block text-[11.5px] font-medium text-muted-fg">{option.detail}</span>
                      </span>
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          {/* Conversation options menu */}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Conversation actions"
                className="grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] active:scale-95 sm:size-9"
              >
                <MoreHorizontal size={18} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                side="bottom"
                sideOffset={12}
                collisionPadding={12}
                className="z-[260] w-64 rounded-[1.35rem] border border-border/60 bg-[color-mix(in_oklch,var(--surface)_88%,transparent)] p-1.5 shadow-[0_28px_72px_var(--glass-shadow)] backdrop-blur-3xl"
              >
                <div className="px-3 pb-2 pt-2 text-[10px] font-black uppercase tracking-[.14em] text-muted-fg">
                  For your inbox
                </div>
                <DropdownMenu.Item
                  disabled={!!updatingState}
                  onSelect={() => void updateConversationState({ isPinned: !conversation.isPinned }, "pin")}
                  className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[disabled]:cursor-wait data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--accent-soft)]"
                >
                  <Pin size={16} className="text-accent" />
                  {conversation.isPinned ? "Unpin conversation" : "Pin conversation"}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  disabled={!!updatingState}
                  onSelect={() => void updateConversationState({ isMuted: !conversation.isMuted }, "mute")}
                  className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[disabled]:cursor-wait data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--accent-soft)]"
                >
                  <BellOff size={16} className="text-accent" />
                  {conversation.isMuted ? "Unmute notifications" : "Mute notifications"}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  disabled={!!updatingState}
                  onSelect={() => void updateConversationState({ isArchived: !conversation.isArchived }, "archive")}
                  className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[disabled]:cursor-wait data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--accent-soft)]"
                >
                  <Archive size={16} className="text-accent" />
                  {conversation.isArchived ? "Return to inbox" : "Archive conversation"}
                </DropdownMenu.Item>
                {conversation.type === "direct" && conversation.counterpart && (
                  <>
                    <DropdownMenu.Separator className="mx-2 my-1 h-px bg-border" />
                    <DropdownMenu.Item
                      disabled={!!updatingState}
                      onSelect={() => void toggleBlock()}
                      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-[var(--danger)] outline-none transition data-[disabled]:cursor-wait data-[disabled]:opacity-50 data-[highlighted]:bg-[color-mix(in_oklch,var(--danger)_10%,transparent)]"
                    >
                      <Ban size={16} />
                      {blockedByMe ? `Unblock ${conversationTitle(conversation)}` : `Block ${conversationTitle(conversation)}`}
                    </DropdownMenu.Item>
                  </>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          {/* Separator on desktop */}
          <div className="mx-1 hidden h-5 w-[1px] bg-border sm:block" />

          {/* Theme Toggle */}
          <div className="hidden sm:block">
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Floating In-Conversation Search Bar */}
      {searchOpen && (
        <div className="relative z-[90] flex items-center gap-2 border-b border-border bg-[color-mix(in_oklch,var(--surface)_90%,transparent)] px-4 py-2.5 shadow-md backdrop-blur-2xl animate-in slide-in-from-top-2">
          <Search size={16} className="text-accent" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentMatchIndex(0);
            }}
            placeholder="Find in conversation…"
            autoFocus
            className="vellum-field h-9 flex-1 rounded-xl px-3 text-xs font-semibold outline-none"
          />

          <span className="min-w-[4rem] text-center text-xs font-semibold text-muted-fg">
            {searchQuery ? `${searchMatches.length > 0 ? currentMatchIndex + 1 : 0} of ${searchMatches.length}` : ""}
          </span>

          <button
            type="button"
            onClick={handlePrevMatch}
            disabled={searchMatches.length <= 1}
            aria-label="Previous match"
            className="grid size-8 place-items-center rounded-lg border border-border/70 text-muted-fg hover:text-foreground disabled:opacity-30"
          >
            <ChevronUp size={16} />
          </button>
          <button
            type="button"
            onClick={handleNextMatch}
            disabled={searchMatches.length <= 1}
            aria-label="Next match"
            className="grid size-8 place-items-center rounded-lg border border-border/70 text-muted-fg hover:text-foreground disabled:opacity-30"
          >
            <ChevronDown size={16} />
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery("");
            }}
            aria-label="Close search"
            className="grid size-8 place-items-center rounded-lg text-muted-fg hover:bg-[var(--surface-strong)] hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>
      )}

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

      {/* Message Composer Footer */}
      <form
        onSubmit={send}
        className="shrink-0 border-t border-border bg-[color-mix(in_oklch,var(--surface)_62%,transparent)] p-3 pb-[max(.75rem,env(safe-area-inset-bottom))] backdrop-blur-3xl sm:p-4"
      >
        {blockedByMe && (
          <div className="mx-auto mb-2 flex max-w-[800px] items-center justify-between gap-3 rounded-2xl border border-[color-mix(in_oklch,var(--danger)_26%,var(--border))] bg-[color-mix(in_oklch,var(--danger)_7%,var(--surface))] px-4 py-3 text-sm">
            <span className="min-w-0 text-muted-fg">
              You blocked {conversationTitle(conversation)}. They cannot message you here.
            </span>
            <button
              type="button"
              onClick={() => void toggleBlock()}
              disabled={updatingState === "block"}
              className="shrink-0 font-bold text-accent disabled:opacity-50"
            >
              Unblock
            </button>
          </div>
        )}

        {(replyTo || editingMessage) && (
          <div className="mx-1 mb-2 flex items-center gap-3 rounded-xl border border-border bg-[color-mix(in_oklch,var(--surface-strong)_78%,transparent)] px-3 py-2">
            {editingMessage ? (
              <Pencil className="shrink-0 text-accent" size={16} />
            ) : (
              <Reply className="shrink-0 text-accent" size={16} />
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold">
                {editingMessage ? "Editing message" : `Replying to ${replyTo?.sender?.displayName ?? "message"}`}
              </span>
              <span className="block truncate text-xs text-muted-fg">
                {editingMessage?.body ?? replyTo?.body ?? "Attachment"}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setReplyTo(null);
                setEditingMessage(null);
                setDraft("");
              }}
              aria-label="Cancel message action"
              className="grid size-8 place-items-center rounded-lg text-muted-fg hover:bg-[var(--surface-strong)]"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {!!attachments.length && (
          <div className="silent-scroll mx-1 mb-2 flex gap-2 overflow-x-auto pb-1">
            {attachments.map((attachment) => (
              <div
                key={attachment.id}
                className="flex min-w-36 items-center gap-2 rounded-xl border border-border bg-[color-mix(in_oklch,var(--surface-strong)_78%,transparent)] p-2"
              >
                <FileText className="shrink-0 text-accent" size={17} />
                <span className="min-w-0 flex-1 truncate text-xs font-bold">{attachment.originalFilename}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((items) => items.filter((item) => item.id !== attachment.id))}
                  aria-label={`Remove ${attachment.originalFilename}`}
                  className="grid size-6 place-items-center rounded-md text-muted-fg hover:bg-[var(--surface)]"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="mx-auto flex w-full max-w-[800px] items-center gap-1 rounded-[1.5rem] border border-border bg-[var(--surface-strong)] p-1.5 shadow-sm transition-all focus-within:border-[color-mix(in_oklch,var(--accent)_40%,transparent)] focus-within:ring-4 focus-within:ring-[color-mix(in_oklch,var(--accent)_10%,transparent)] sm:gap-2">
          {isRecording ? (
            <>
              <button
                type="button"
                onClick={cancelRecording}
                aria-label="Cancel recording"
                className="grid size-9 shrink-0 place-items-center rounded-[1rem] text-[var(--danger)] transition hover:bg-[var(--danger)]/10 sm:size-10"
              >
                <Trash2 size={20} />
              </button>
              <div className="flex flex-1 items-center gap-4 overflow-hidden px-2 sm:px-4">
                <div className="flex items-center gap-2 font-mono text-sm font-semibold text-[var(--danger)]">
                  <div className="size-2 animate-pulse rounded-full bg-[var(--danger)]" />
                  {Math.floor(duration / 60000)}:
                  {(Math.floor(duration / 1000) % 60).toString().padStart(2, "0")}
                </div>
                <div className="h-8 flex-1 opacity-70">
                  <svg className="size-full" preserveAspectRatio="none" viewBox="0 0 100 100">
                    <polyline
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={
                        waveform.length
                          ? waveform
                              .map(
                                (val, i) =>
                                  `${(i / Math.max(1, waveform.length - 1)) * 100},${100 - val * 100}`
                              )
                              .join(" ")
                          : "0,50 100,50"
                      }
                      className="text-accent drop-shadow-md"
                    />
                  </svg>
                </div>
              </div>
              <button
                type="button"
                onClick={sendVoiceNote}
                disabled={sending}
                aria-label="Send voice note"
                className="grid size-9 shrink-0 place-items-center rounded-[1rem] bg-accent text-accent-fg transition hover:bg-[var(--accent-strong)] disabled:opacity-45 sm:size-10"
              >
                {sending ? <LoaderCircle className="animate-spin" size={18} /> : <Send size={18} />}
              </button>
            </>
          ) : (
            <>
              <input
                ref={mediaInputRef}
                onChange={uploadAttachment}
                type="file"
                accept="image/*,video/*"
                className="hidden"
              />
              <input
                ref={documentInputRef}
                onChange={uploadAttachment}
                type="file"
                accept="*/*"
                className="hidden"
              />

              {/* Photos & Videos upload button */}
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                disabled={uploading || blockedByMe}
                aria-label="Attach photo or video"
                title="Attach photo or video"
                className="grid size-9 shrink-0 place-items-center rounded-[1rem] text-muted-fg transition hover:bg-[var(--surface)] hover:text-foreground disabled:opacity-45 sm:size-10"
              >
                {uploading ? <LoaderCircle className="animate-spin" size={20} /> : <ImageIcon size={20} />}
              </button>

              {/* Document upload button */}
              <button
                type="button"
                onClick={() => documentInputRef.current?.click()}
                disabled={uploading || blockedByMe}
                aria-label="Attach a document"
                title="Attach a document"
                className="grid size-9 shrink-0 place-items-center rounded-[1rem] text-muted-fg transition hover:bg-[var(--surface)] hover:text-foreground disabled:opacity-45 sm:size-10"
              >
                <Paperclip size={20} />
              </button>

              {/* Media Picker Tray: Stickers, GIFs, Emojis */}
              <div className="relative flex shrink-0 items-center" ref={emojiPickerRef}>
                {/* Sticker Picker Button */}
                <button
                  type="button"
                  onClick={() => {
                    setShowStickerPicker((v) => !v);
                    setShowEmojiPicker(false);
                    setShowGifPicker(false);
                  }}
                  disabled={blockedByMe || !!editingMessage}
                  aria-label="Send a sticker"
                  title="Stickers"
                  className={`grid size-9 place-items-center rounded-[1rem] transition hover:bg-[var(--surface)] hover:text-foreground disabled:opacity-45 sm:size-10 ${
                    showStickerPicker ? "bg-[var(--surface)] text-accent" : "text-muted-fg"
                  }`}
                >
                  <Sparkles size={19} />
                </button>

                {showStickerPicker && (
                  <div className="absolute bottom-[calc(100%+1rem)] left-0 z-50 animate-in fade-in slide-in-from-bottom-2">
                    <StickerPicker onSelect={sendSticker} />
                  </div>
                )}

                {/* GIF Picker Button */}
                <button
                  type="button"
                  onClick={() => {
                    setShowGifPicker((v) => !v);
                    setShowEmojiPicker(false);
                    setShowStickerPicker(false);
                  }}
                  disabled={blockedByMe || !!editingMessage}
                  aria-label="Send a GIF"
                  title="GIFs"
                  className={`grid size-9 place-items-center rounded-[1rem] transition hover:bg-[var(--surface)] hover:text-foreground disabled:opacity-45 sm:size-10 ${
                    showGifPicker ? "bg-[var(--surface)] text-accent" : "text-muted-fg"
                  }`}
                >
                  <span className="text-[11px] font-black tracking-wider">GIF</span>
                </button>

                {showGifPicker && (
                  <div className="absolute bottom-[calc(100%+1rem)] left-0 z-50 animate-in fade-in slide-in-from-bottom-2">
                    <GifPicker onSelect={sendGif} />
                  </div>
                )}

                {/* Emoji Picker Button */}
                <button
                  type="button"
                  disabled={blockedByMe}
                  onClick={() => {
                    setShowEmojiPicker((v) => !v);
                    setShowStickerPicker(false);
                    setShowGifPicker(false);
                  }}
                  aria-label="Insert emoji"
                  title="Emojis"
                  className={`grid size-9 place-items-center rounded-[1rem] transition hover:bg-[var(--surface)] hover:text-foreground disabled:opacity-45 sm:size-10 ${
                    showEmojiPicker ? "bg-[var(--surface)] text-foreground" : "text-muted-fg"
                  }`}
                >
                  <Smile size={20} />
                </button>

                {showEmojiPicker && (
                  <div className="glass-emoji-wrapper absolute bottom-[110%] left-0 z-50 overflow-hidden rounded-[1.5rem] shadow-[0_24px_70px_var(--glass-shadow)] animate-in fade-in slide-in-from-bottom-4">
                    <EmojiPicker
                      onEmojiClick={(emoji) => {
                        setDraft((d) => d + emoji.emoji);
                        setShowEmojiPicker(false);
                      }}
                      autoFocusSearch={false}
                      theme={"auto" as any}
                      width={340}
                      height={320}
                      lazyLoadEmojis
                    />
                  </div>
                )}
              </div>

              {/* Message text area */}
              <textarea
                value={draft}
                disabled={blockedByMe}
                onChange={updateDraft}
                rows={1}
                placeholder={
                  blockedByMe
                    ? "Unblock this conversation to write"
                    : editingMessage
                    ? "Update message"
                    : attachments.length
                    ? "Add a note"
                    : "Write a message"
                }
                className="silent-scroll max-h-32 min-h-[36px] flex-1 resize-none self-center bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-muted-fg disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[40px]"
              />

              {!draft.trim() && !attachments.length ? (
                <button
                  type="button"
                  onClick={startRecording}
                  disabled={blockedByMe}
                  aria-label="Record voice note"
                  title="Record voice note"
                  className="grid size-9 shrink-0 place-items-center rounded-[1rem] text-muted-fg transition hover:bg-[var(--surface)] hover:text-foreground disabled:opacity-45 sm:size-10"
                >
                  <Mic size={20} />
                </button>
              ) : (
                <button
                  disabled={sending || uploading || blockedByMe}
                  aria-label="Send message"
                  title="Send"
                  className="grid size-9 shrink-0 place-items-center rounded-[1rem] bg-accent text-accent-fg shadow-[0_6px_16px_color-mix(in_oklch,var(--accent)_30%,transparent)] transition hover:bg-[var(--accent-strong)] disabled:opacity-45 disabled:grayscale sm:size-10"
                >
                  {sending ? <LoaderCircle className="animate-spin" size={18} /> : <Send size={18} />}
                </button>
              )}
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="mx-auto mt-2 max-w-[800px] px-4 text-center text-[13px] text-[var(--danger)]">
            {error}
          </p>
        )}
      </form>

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
