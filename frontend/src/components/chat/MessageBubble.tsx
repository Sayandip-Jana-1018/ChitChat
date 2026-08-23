"use client";

/* eslint-disable @next/next/no-img-element -- attachment URLs are user-uploaded local media or GIFs */

import { memo, useRef, useState } from "react";
import { AlertCircle, Check, CheckCheck, Clock, FileText, Info, Phone, PhoneMissed, Pin, Reply, RotateCcw, Star, Trash2, Video } from "lucide-react";
import { mediaUrl, type Attachment, type Message } from "@/lib/api";
import { haptic } from "@/lib/haptics";

/** Drag distance (px) past which releasing fires a reply. */
const SWIPE_REPLY_THRESHOLD = 56;
/** How far the bubble is allowed to travel, so the gesture feels rubber-banded. */
const SWIPE_MAX = 84;
import { AudioPlayer } from "./AudioPlayer";
import { MessageTools } from "./MessageTools";
import { PollCard } from "./PollCard";
import { ALL_STICKER_GLYPHS } from "./StickerPicker";

type Props = {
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
  onTogglePin?: (message: Message) => void;
  onToggleStar?: (message: Message) => void;
  onRetry?: (message: Message) => void;
  onDiscard?: (message: Message) => void;
};

function formatBytes(bytes?: number | null) {
  if (!bytes || bytes <= 0) return "File";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function MessageBubbleImpl({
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
  onTogglePin,
  onToggleStar,
  onRetry,
  onDiscard,
}: Props) {
  const [isMobileActive, setIsMobileActive] = useState(false);

  // Swipe-right-to-reply: the muscle memory every messenger user already has.
  // Touch only; a pointer with a mouse never enters this path. The gesture locks
  // to the horizontal axis on first move so it never fights the thread's vertical
  // scroll, and rubber-bands to a maximum so it feels physical.
  const [swipeX, setSwipeX] = useState(0);
  const swipe = useRef({ startX: 0, startY: 0, axis: "" as "" | "x" | "y" });

  const onTouchStart = (event: React.TouchEvent) => {
    const touch = event.touches[0];
    swipe.current = { startX: touch.clientX, startY: touch.clientY, axis: "" };
  };
  const onTouchMove = (event: React.TouchEvent) => {
    const touch = event.touches[0];
    const dx = touch.clientX - swipe.current.startX;
    const dy = touch.clientY - swipe.current.startY;
    if (!swipe.current.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      swipe.current.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    }
    if (swipe.current.axis !== "x") return; // vertical intent -> let the list scroll
    // Rightward only; resist past the max so the pull has weight.
    const eased = dx <= 0 ? 0 : dx <= SWIPE_MAX ? dx : SWIPE_MAX + (dx - SWIPE_MAX) * 0.2;
    setSwipeX(Math.min(eased, SWIPE_MAX + 12));
  };
  const onTouchEnd = () => {
    if (swipeX >= SWIPE_REPLY_THRESHOLD) {
      haptic("success");
      onReply(message);
    }
    setSwipeX(0);
    swipe.current.axis = "";
  };
  const swipeProgress = Math.min(swipeX / SWIPE_REPLY_THRESHOLD, 1);

  // If deleted, suppress completely
  if (message.isDeleted) {
    return null;
  }

  // System and Call Log Summary Pills
  if (
    message.type === "system" ||
    (message.body && (message.body.startsWith("📞") || message.body.startsWith("📹")))
  ) {
    const isVideo = message.body?.includes("📹") || message.body?.toLowerCase().includes("video");
    const isMissed = message.body?.toLowerCase().includes("missed");
    const cleanText = message.body
      ? message.body.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, "").trim()
      : "Call ended";

    return (
      <div id={`msg-${message.id}`} className="my-3 flex justify-center w-full select-none">
        <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] backdrop-blur-xl px-4 py-1.5 text-xs text-muted-fg shadow-sm transition-all hover:bg-white/[0.08] hover:border-white/20">
          <span
            className={`flex h-5 w-5 items-center justify-center rounded-full ${
              isMissed
                ? "bg-rose-500/15 text-rose-400"
                : isVideo
                ? "bg-purple-500/15 text-purple-400"
                : "bg-emerald-500/15 text-emerald-400"
            }`}
          >
            {isVideo ? (
              <Video className="h-3 w-3" />
            ) : isMissed ? (
              <PhoneMissed className="h-3 w-3" />
            ) : (
              <Phone className="h-3 w-3" />
            )}
          </span>
          <span className="font-medium text-foreground/90">{cleanText}</span>
          <span className="text-[10px] text-muted-fg/70 font-mono">
            {new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
          </span>
        </div>
      </div>
    );
  }

  const mine = message.sender?.id === viewerId;
  const sticker = message.body && ALL_STICKER_GLYPHS.has(message.body) ? message.body : null;
  const isGif = Boolean(
    message.body &&
      !message.isDeleted &&
      /^https?:\/\/[^\s]+(\.gif(\?.*)?|giphy\.com\/|tenor\.com\/)/i.test(message.body.trim())
  );
  const accentText = mine ? "text-[color-mix(in_oklch,var(--accent-fg)_72%,transparent)]" : "text-muted-fg";

  return (
    <div
      id={`msg-${message.id}`}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      className={`group animate-bubble-in relative ${groupedWithPrevious ? "mt-1" : "mt-4"} ${
        isHighlighted ? "rounded-3xl p-1 ring-2 ring-accent shadow-[0_0_24px_var(--accent)]" : ""
      }`}
    >
      {/* Reply affordance, revealed as the bubble is pulled right. Anchored to the
          row so it stays put while the content below slides over it. */}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1 top-1/2 z-10 grid size-7 place-items-center rounded-full bg-[var(--accent-soft)] text-accent"
        style={{
          opacity: swipeProgress,
          transform: `translateY(-50%) scale(${0.55 + 0.45 * swipeProgress})`,
        }}
      >
        <Reply size={15} />
      </span>
      {/* Inner row carries the swipe transform, so it never fights the entrance
          animation's transform on the outer element. */}
      <div
        style={{
          transform: swipeX ? `translateX(${swipeX}px)` : undefined,
          transition: swipeX ? "none" : "transform var(--dur-base) var(--ease-out-quart)",
        }}
        className={`flex items-end gap-1.5 ${mine ? "justify-end" : "justify-start"}`}
      >
      {!mine && (
        <div className="order-2 shrink-0">
          <MessageTools
            message={message}
            mine={false}
            visible={isMobileActive}
            onReply={onReply}
            onReact={onReact}
            onEdit={onEdit}
            onDelete={onDelete}
            onForward={onForward}
            onCopy={onCopy}
            onTogglePin={onTogglePin}
            onToggleStar={onToggleStar}
          />
        </div>
      )}

      <article
        onClick={() => setIsMobileActive((v) => !v)}
        className={`max-w-[82%] cursor-pointer select-text rounded-2xl ${
          isGif ? "p-1.5" : "px-4 py-2.5 text-sm"
        } shadow-sm transition-all active:scale-[0.99] ${
          message.deliveryState === "sending" ? "opacity-70" : ""
        } ${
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
              {message.replyTo.isDeleted ? "Original message removed" : message.replyTo.body}
            </p>
          </div>
        )}

        {/* Poll Message */}
        {message.type === "poll" || message.poll ? (
          <PollCard message={message} mine={mine} />
        ) : sticker ? (
          <p aria-label="Sticker" className="py-1 text-5xl leading-none drop-shadow-sm select-none">
            {sticker}
          </p>
        ) : isGif ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMedia({
                id: message.id,
                url: message.body!.trim(),
                originalFilename: "animation.gif",
                kind: "image",
                mimeType: "image/gif",
                sizeBytes: 0,
                waveform: null,
                durationMs: null,
              });
            }}
            className="group/gif block relative overflow-hidden rounded-xl border border-white/20 shadow-md text-left transition hover:opacity-95"
          >
            <img
              src={message.body!.trim()}
              alt="Animated GIF"
              loading="lazy"
              className="max-h-72 w-full object-cover transition duration-300 group-hover/gif:scale-[1.02]"
            />
            <span className="absolute bottom-2 left-2 rounded-md bg-black/65 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-white backdrop-blur-sm shadow-sm">
              GIF
            </span>
          </button>
        ) : (
          <p className="break-anywhere whitespace-pre-wrap leading-6">{message.body}</p>
        )}

        {/* Attachments */}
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
                  className={`flex items-center gap-3 rounded-xl border p-3 transition ${
                    mine
                      ? "border-[color-mix(in_oklch,var(--accent-fg)_35%,transparent)] bg-[color-mix(in_oklch,var(--accent-strong)_20%,transparent)]"
                      : "border-border bg-[var(--surface)]"
                  }`}
                >
                  <div className={`grid size-9 place-items-center rounded-lg ${mine ? "bg-accent-fg/20" : "bg-accent/20"}`}>
                    <FileText size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-bold">{attachment.originalFilename}</p>
                    <p className={`text-[10px] ${mine ? "text-accent-fg/80" : "text-muted-fg"}`}>
                      {formatBytes(attachment.sizeBytes)}
                    </p>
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

        <footer className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${accentText}`}>
          {message.isStarred && (
            <Star size={11} className="text-amber-400 fill-amber-400 drop-shadow-sm" />
          )}
          {message.isPinned && (
            <Pin size={11} className="text-accent fill-accent drop-shadow-sm" />
          )}
          <time className="tabular-nums">{new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
          {message.isEdited && <span>edited</span>}
          {mine &&
            (message.deliveryState === "sending" ? (
              <Clock size={12} className="opacity-70" aria-label="Sending" />
            ) : message.deliveryState === "failed" ? (
              <AlertCircle size={13} className="text-[var(--danger)]" aria-label="Not delivered" />
            ) : message.status === "read" ? (
              <CheckCheck size={13} className="text-blue-500 drop-shadow-sm" />
            ) : message.status === "delivered" ? (
              <CheckCheck size={13} />
            ) : (
              <Check size={13} />
            ))}
        </footer>

        {mine && message.deliveryState === "failed" && (
          <div className="mt-1.5 flex items-center justify-end gap-2 text-[11px]">
            <span className="font-medium text-[var(--danger)]">Not delivered</span>
            {onRetry && (
              <button
                type="button"
                onClick={() => onRetry(message)}
                className="inline-flex items-center gap-1 rounded-full border border-[color-mix(in_oklch,var(--danger)_40%,transparent)] bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-2 py-0.5 font-medium text-[var(--danger)] transition hover:bg-[color-mix(in_oklch,var(--danger)_20%,transparent)] active:scale-95"
              >
                <RotateCcw size={11} /> Retry
              </button>
            )}
            {onDiscard && (
              <button
                type="button"
                onClick={() => onDiscard(message)}
                className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
              >
                <Trash2 size={11} /> Delete
              </button>
            )}
          </div>
        )}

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
        <div className="order-1 shrink-0">
          <MessageTools
            message={message}
            mine
            visible={isMobileActive}
            onReply={onReply}
            onReact={onReact}
            onEdit={onEdit}
            onDelete={onDelete}
            onForward={onForward}
            onCopy={onCopy}
            onTogglePin={onTogglePin}
            onToggleStar={onToggleStar}
          />
        </div>
      )}
      </div>
    </div>
  );
}

/** Compact signature of the collections whose *contents* drive a re-render. */
function volatileSignature(message: Message): string {
  const reactions = (message.reactions ?? [])
    .map((reaction) => `${reaction.emoji}:${reaction.count}:${reaction.reactedByMe ? 1 : 0}`)
    .join(",");
  const attachments = (message.attachments ?? []).map((attachment) => attachment.id).join(",");
  const previews = (message.linkPreviews ?? [])
    .map((preview) => `${preview.url}:${preview.status}`)
    .join(",");
  // Polls are small and their vote counts change in place; stringify is fine here.
  const poll = message.poll ? JSON.stringify(message.poll) : "";
  return `${reactions}|${attachments}|${previews}|${poll}`;
}

/**
 * Skip re-rendering a bubble whose visible content has not changed.
 *
 * `message` is a fresh object on every optimistic patch and every socket frame, so
 * the default shallow compare never matches and all bubbles re-render whenever the
 * pane does -- which, with draft state living in the pane, is once per keystroke.
 * This compares only the fields the bubble actually renders.
 *
 * Handler props (onReply, onReact, ...) are deliberately excluded: they are
 * recreated on every pane render but each one operates on the message passed to it
 * as an argument, not on captured state, so a stale identity is harmless. Comparing
 * them would defeat the memo entirely.
 */
function areMessagePropsEqual(previous: Props, next: Props): boolean {
  if (previous.viewerId !== next.viewerId) return false;
  if (previous.isHighlighted !== next.isHighlighted) return false;
  if (previous.groupedWithPrevious !== next.groupedWithPrevious) return false;

  const a = previous.message;
  const b = next.message;
  if (a === b) return true;

  return (
    a.id === b.id &&
    a.body === b.body &&
    a.type === b.type &&
    a.createdAt === b.createdAt &&
    a.isDeleted === b.isDeleted &&
    (a.isEdited ?? false) === (b.isEdited ?? false) &&
    (a.isPinned ?? false) === (b.isPinned ?? false) &&
    (a.isStarred ?? false) === (b.isStarred ?? false) &&
    a.deliveryState === b.deliveryState &&
    a.failureReason === b.failureReason &&
    a.status === b.status &&
    a.sender?.id === b.sender?.id &&
    a.sender?.displayName === b.sender?.displayName &&
    a.sender?.avatarUrl === b.sender?.avatarUrl &&
    (a.replyTo?.id ?? null) === (b.replyTo?.id ?? null) &&
    (a.replyTo?.body ?? null) === (b.replyTo?.body ?? null) &&
    (a.replyTo?.isDeleted ?? null) === (b.replyTo?.isDeleted ?? null) &&
    volatileSignature(a) === volatileSignature(b)
  );
}

export const MessageBubble = memo(MessageBubbleImpl, areMessagePropsEqual);
