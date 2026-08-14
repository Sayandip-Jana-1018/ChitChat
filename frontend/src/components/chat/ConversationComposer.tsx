"use client";

import { ChangeEvent, FormEvent, RefObject } from "react";
import {
  BarChart2,
  FileText,
  Image as ImageIcon,
  LoaderCircle,
  Mic,
  Paperclip,
  Pencil,
  Reply,
  Send,
  Smile,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { Attachment, Message } from "@/lib/api";
import { StickerPicker } from "./StickerPicker";
import { GifPicker } from "./GifPicker";
import { PollCreatorDialog } from "./PollCreatorDialog";
import dynamic from "next/dynamic";

const EmojiPicker = dynamic(() => import("emoji-picker-react"), { ssr: false });

type Props = {
  conversationId: string;
  draft: string;
  blockedByMe: boolean;
  sending: boolean;
  uploading: boolean;
  editingMessage: Message | null;
  replyTo: Message | null;
  attachments: Attachment[];
  isRecording: boolean;
  duration: number;
  waveform: number[];
  showEmojiPicker: boolean;
  showStickerPicker: boolean;
  showGifPicker: boolean;
  emojiPickerRef: RefObject<HTMLDivElement | null>;
  mediaInputRef: RefObject<HTMLInputElement | null>;
  documentInputRef: RefObject<HTMLInputElement | null>;
  conversationTitle: string;
  error: string | null;
  onDraftChange: (e: ChangeEvent<HTMLTextAreaElement>) => void;
  onSend: (e: FormEvent) => void;
  onUploadAttachment: (e: ChangeEvent<HTMLInputElement>) => void;
  onRemoveAttachment: (id: string) => void;
  onCancelAction: () => void;
  onStartRecording: () => void;
  onCancelRecording: () => void;
  onSendVoiceNote: () => void;
  onToggleEmojiPicker: () => void;
  onToggleStickerPicker: () => void;
  onToggleGifPicker: () => void;
  onSelectEmoji: (emoji: string) => void;
  onSelectSticker: (glyph: string) => void;
  onSelectGif: (url: string) => void;
  onToggleBlock: () => void;
};

export function ConversationComposer({
  conversationId,
  draft,
  blockedByMe,
  sending,
  uploading,
  editingMessage,
  replyTo,
  attachments,
  isRecording,
  duration,
  waveform,
  showEmojiPicker,
  showStickerPicker,
  showGifPicker,
  emojiPickerRef,
  mediaInputRef,
  documentInputRef,
  conversationTitle,
  error,
  onDraftChange,
  onSend,
  onUploadAttachment,
  onRemoveAttachment,
  onCancelAction,
  onStartRecording,
  onCancelRecording,
  onSendVoiceNote,
  onToggleEmojiPicker,
  onToggleStickerPicker,
  onToggleGifPicker,
  onSelectEmoji,
  onSelectSticker,
  onSelectGif,
  onToggleBlock,
}: Props) {
  return (
    <form
      onSubmit={onSend}
      className="shrink-0 border-t border-border bg-[color-mix(in_oklch,var(--surface)_62%,transparent)] p-3 pb-[max(.75rem,env(safe-area-inset-bottom))] backdrop-blur-3xl sm:p-4"
    >
      {/* Block Notice Banner */}
      {blockedByMe && (
        <div className="mx-auto mb-2 flex max-w-[800px] items-center justify-between gap-3 rounded-2xl border border-[color-mix(in_oklch,var(--danger)_26%,var(--border))] bg-[color-mix(in_oklch,var(--danger)_7%,var(--surface))] px-4 py-3 text-sm">
          <span className="min-w-0 text-muted-fg">
            You blocked {conversationTitle}. They cannot message you here.
          </span>
          <button
            type="button"
            onClick={onToggleBlock}
            className="shrink-0 font-bold text-accent disabled:opacity-50"
          >
            Unblock
          </button>
        </div>
      )}

      {/* Replying or Editing Banner */}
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
            onClick={onCancelAction}
            aria-label="Cancel message action"
            className="grid size-8 place-items-center rounded-lg text-muted-fg hover:bg-[var(--surface-strong)]"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Attached Files Strip */}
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
                onClick={() => onRemoveAttachment(attachment.id)}
                aria-label={`Remove ${attachment.originalFilename}`}
                className="grid size-6 place-items-center rounded-md text-muted-fg hover:bg-[var(--surface)]"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Main Composer Bar */}
      <div className="mx-auto flex w-full max-w-[800px] items-center gap-1 rounded-[1.5rem] border border-border bg-[var(--surface-strong)] p-1.5 shadow-sm transition-all focus-within:border-[color-mix(in_oklch,var(--accent)_40%,transparent)] focus-within:ring-4 focus-within:ring-[color-mix(in_oklch,var(--accent)_10%,transparent)] sm:gap-2">
        {isRecording ? (
          <>
            <button
              type="button"
              onClick={onCancelRecording}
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
              onClick={onSendVoiceNote}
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
              onChange={onUploadAttachment}
              type="file"
              accept="image/*,video/*"
              className="hidden"
            />
            <input
              ref={documentInputRef}
              onChange={onUploadAttachment}
              type="file"
              accept="*/*"
              className="hidden"
            />

            {/* Photos & Videos attach */}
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

            {/* Document attach */}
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

            {/* Poll creator */}
            <PollCreatorDialog
              conversationId={conversationId}
              trigger={
                <button
                  type="button"
                  disabled={uploading || blockedByMe || !!editingMessage}
                  aria-label="Create a poll"
                  title="Create a Poll"
                  className="grid size-9 shrink-0 place-items-center rounded-[1rem] text-muted-fg transition hover:bg-[var(--surface)] hover:text-accent disabled:opacity-45 sm:size-10"
                >
                  <BarChart2 size={19} />
                </button>
              }
            />

            {/* Stickers, GIFs, Emojis Tray */}
            <div className="relative flex shrink-0 items-center" ref={emojiPickerRef}>
              {/* Stickers Button */}
              <button
                type="button"
                onClick={onToggleStickerPicker}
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
                  <StickerPicker onSelect={onSelectSticker} />
                </div>
              )}

              {/* GIF Button */}
              <button
                type="button"
                onClick={onToggleGifPicker}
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
                  <GifPicker onSelect={onSelectGif} />
                </div>
              )}

              {/* Emoji Button */}
              <button
                type="button"
                disabled={blockedByMe}
                onClick={onToggleEmojiPicker}
                aria-label="Insert emoji"
                title="Emojis"
                className={`grid size-9 place-items-center rounded-[1rem] transition hover:bg-[var(--surface)] hover:text-foreground disabled:opacity-45 sm:size-10 ${
                  showEmojiPicker ? "bg-[var(--surface)] text-foreground" : "text-muted-fg"
                }`}
              >
                <Smile size={20} />
              </button>

              {showEmojiPicker && (
                <div className="glass-emoji-wrapper absolute bottom-[115%] left-0 z-50 overflow-hidden rounded-[2rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_96%,transparent)] p-1.5 shadow-[0_32px_90px_var(--glass-shadow)] backdrop-blur-[48px] animate-in fade-in slide-in-from-bottom-3">
                  <EmojiPicker
                    onEmojiClick={(emoji) => onSelectEmoji(emoji.emoji)}
                    autoFocusSearch={false}
                    theme={"auto" as any}
                    width={350}
                    height={330}
                    lazyLoadEmojis
                  />
                </div>
              )}
            </div>

            {/* Input textarea */}
            <textarea
              value={draft}
              disabled={blockedByMe}
              onChange={onDraftChange}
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
                onClick={onStartRecording}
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
  );
}
