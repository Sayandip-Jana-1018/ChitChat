"use client";

import { ChangeEvent, FormEvent, RefObject, useEffect, useState } from "react";
import {
  BarChart2,
  FileText,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  Mic,
  Paperclip,
  Pencil,
  Plus,
  Reply,
  Send,
  Smile,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import dynamic from "next/dynamic";
import type { Attachment, Message } from "@/lib/api";
import { StickerPicker } from "./StickerPicker";
import { GifPicker } from "./GifPicker";
import { PollCreatorDialog } from "./PollCreatorDialog";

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
  const [activeMediaTab, setActiveMediaTab] = useState<"emoji" | "stickers" | "gifs">("emoji");
  const [themeMode, setThemeMode] = useState<"light" | "dark">("dark");
  const isMediaPickerOpen = showEmojiPicker || showStickerPicker || showGifPicker;

  useEffect(() => {
    const updateTheme = () => {
      const isLight = document.documentElement.getAttribute("data-theme") === "light";
      setThemeMode(isLight ? "light" : "dark");
    };
    updateTheme();
    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if ((draft.trim() || attachments.length) && !sending && !uploading && !blockedByMe) {
        onSend(e);
      }
    }
  };

  return (
    <form
      onSubmit={onSend}
      className="relative shrink-0 border-t border-[color-mix(in_oklch,var(--border)_70%,transparent)] bg-[color-mix(in_oklch,var(--surface)_75%,transparent)] px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-2xl sm:px-6 sm:py-4"
    >
      {/* Block Notice Banner */}
      {blockedByMe && (
        <div className="mx-auto mb-3 flex max-w-[760px] items-center justify-between gap-3 rounded-2xl border border-[color-mix(in_oklch,var(--danger)_26%,var(--border))] bg-[color-mix(in_oklch,var(--danger)_7%,var(--surface))] px-4 py-3 text-sm shadow-sm backdrop-blur-md">
          <span className="min-w-0 text-muted-fg">
            You blocked <strong className="text-foreground">{conversationTitle}</strong>. They cannot message you here.
          </span>
          <button
            type="button"
            onClick={onToggleBlock}
            className="shrink-0 font-bold text-accent hover:underline disabled:opacity-50"
          >
            Unblock
          </button>
        </div>
      )}

      {/* Replying or Editing Floating Pill */}
      {(replyTo || editingMessage) && (
        <div className="mx-auto mb-2.5 flex max-w-[760px] items-center gap-3 rounded-2xl border border-[color-mix(in_oklch,var(--border)_85%,transparent)] bg-[color-mix(in_oklch,var(--surface-strong)_90%,transparent)] px-4 py-2.5 shadow-sm backdrop-blur-xl animate-in fade-in slide-in-from-bottom-2">
          <div className="grid size-7 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
            {editingMessage ? <Pencil size={14} /> : <Reply size={14} />}
          </div>
          <div className="min-w-0 flex-1">
            <span className="block text-xs font-bold text-foreground">
              {editingMessage ? "Editing message" : `Replying to ${replyTo?.sender?.displayName ?? "message"}`}
            </span>
            <span className="block truncate text-xs text-muted-fg">
              {editingMessage?.body ?? replyTo?.body ?? "Attachment"}
            </span>
          </div>
          <button
            type="button"
            onClick={onCancelAction}
            aria-label="Cancel message action"
            className="grid size-7 place-items-center rounded-xl text-muted-fg hover:bg-[var(--surface)] hover:text-foreground transition"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Attached Files Strip */}
      {!!attachments.length && (
        <div className="silent-scroll mx-auto mb-2.5 flex max-w-[760px] gap-2 overflow-x-auto pb-1">
          {attachments.map((attachment) => (
            <div
              key={attachment.id}
              className="flex min-w-40 items-center gap-2.5 rounded-2xl border border-[color-mix(in_oklch,var(--border)_85%,transparent)] bg-[color-mix(in_oklch,var(--surface-strong)_90%,transparent)] px-3 py-2 shadow-sm backdrop-blur-xl animate-in zoom-in-95"
            >
              <div className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent">
                <FileText size={14} />
              </div>
              <span className="min-w-0 flex-1 truncate text-xs font-bold text-foreground">{attachment.originalFilename}</span>
              <button
                type="button"
                onClick={() => onRemoveAttachment(attachment.id)}
                aria-label={`Remove ${attachment.originalFilename}`}
                className="grid size-6 place-items-center rounded-lg text-muted-fg hover:bg-[var(--surface)] hover:text-foreground transition"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Hidden File Inputs */}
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

      {/* Main Floating Capsule */}
      <div className="relative mx-auto flex w-full max-w-[760px] items-center gap-2 rounded-[2rem] border border-[color-mix(in_oklch,var(--border)_85%,transparent)] bg-[color-mix(in_oklch,var(--surface-strong)_92%,transparent)] p-1.5 pl-2 shadow-[0_8px_32px_rgba(0,0,0,0.06)] backdrop-blur-2xl transition-all focus-within:border-[color-mix(in_oklch,var(--accent)_50%,transparent)] focus-within:shadow-[0_12px_40px_rgba(0,0,0,0.12),0_0_0_1px_color-mix(in_oklch,var(--accent)_20%,transparent)]">
        {isRecording ? (
          /* Voice Recording Mode */
          <div className="flex w-full items-center gap-3 px-2 py-1">
            <button
              type="button"
              onClick={onCancelRecording}
              aria-label="Cancel recording"
              className="grid size-10 shrink-0 place-items-center rounded-2xl text-[var(--danger)] transition hover:bg-[var(--danger)]/15 active:scale-95"
            >
              <Trash2 size={19} />
            </button>
            <div className="flex flex-1 items-center gap-3 overflow-hidden px-2">
              <div className="flex items-center gap-2 font-mono text-sm font-bold text-[var(--danger)]">
                <div className="size-2.5 animate-ping rounded-full bg-[var(--danger)]" />
                {Math.floor(duration / 60000)}:
                {(Math.floor(duration / 1000) % 60).toString().padStart(2, "0")}
              </div>
              <div className="h-7 flex-1 opacity-80">
                <svg className="size-full" preserveAspectRatio="none" viewBox="0 0 100 100">
                  <polyline
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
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
                    className="text-accent drop-shadow"
                  />
                </svg>
              </div>
            </div>
            <button
              type="button"
              onClick={onSendVoiceNote}
              disabled={sending}
              aria-label="Send voice note"
              className="grid size-10 shrink-0 place-items-center rounded-2xl bg-accent text-accent-fg shadow-[0_4px_16px_color-mix(in_oklch,var(--accent)_40%,transparent)] transition hover:brightness-110 active:scale-95 disabled:opacity-45"
            >
              {sending ? <LoaderCircle className="animate-spin" size={19} /> : <Send size={18} />}
            </button>
          </div>
        ) : (
          /* Normal Messaging Mode */
          <>
            {/* 1. Quick Attachment Menu (+) */}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  disabled={uploading || blockedByMe}
                  aria-label="Add attachments or actions"
                  title="Add attachment or poll"
                  className="group tap-target grid size-10 shrink-0 place-items-center rounded-2xl text-muted-fg transition hover:bg-[var(--surface)] hover:text-foreground active:scale-95 disabled:opacity-45"
                >
                  <Plus size={20} className="transition-transform duration-200 group-hover:rotate-90 group-data-[state=open]:rotate-45" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  side="top"
                  align="start"
                  sideOffset={14}
                  className="z-[200] min-w-52 overflow-hidden rounded-2xl border border-[color-mix(in_oklch,var(--border)_85%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_96%,transparent)] p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.4)] backdrop-blur-2xl animate-in fade-in zoom-in-95"
                >
                  {/* Photos & Videos option */}
                  <DropdownMenu.Item
                    onSelect={() => mediaInputRef.current?.click()}
                    className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-xs font-semibold text-foreground outline-none transition hover:bg-[var(--surface)]"
                  >
                    <div className="grid size-7 place-items-center rounded-lg bg-blue-500/15 text-blue-400">
                      <ImageIcon size={16} />
                    </div>
                    <span>Photo or Video</span>
                  </DropdownMenu.Item>

                  {/* Document option */}
                  <DropdownMenu.Item
                    onSelect={() => documentInputRef.current?.click()}
                    className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-xs font-semibold text-foreground outline-none transition hover:bg-[var(--surface)]"
                  >
                    <div className="grid size-7 place-items-center rounded-lg bg-emerald-500/15 text-emerald-400">
                      <Paperclip size={16} />
                    </div>
                    <span>Document or File</span>
                  </DropdownMenu.Item>

                  {/* Poll Creator option */}
                  <PollCreatorDialog
                    conversationId={conversationId}
                    trigger={
                      <div className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-xs font-semibold text-foreground outline-none transition hover:bg-[var(--surface)]">
                        <div className="grid size-7 place-items-center rounded-lg bg-purple-500/15 text-purple-400">
                          <BarChart2 size={16} />
                        </div>
                        <span>Create a Poll</span>
                      </div>
                    }
                  />
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>

            {/* 2. Unified Expressive Media Button (Emojis, Stickers, GIFs) */}
            <div className="relative flex shrink-0 items-center" ref={emojiPickerRef}>
              <button
                type="button"
                disabled={blockedByMe}
                onClick={() => {
                  if (isMediaPickerOpen) {
                    onToggleEmojiPicker();
                  } else {
                    setActiveMediaTab("emoji");
                    onToggleEmojiPicker();
                  }
                }}
                aria-label="Emojis, stickers, and GIFs"
                title="Emojis & Stickers"
                className={`tap-target grid size-10 place-items-center rounded-2xl transition hover:bg-[var(--surface)] hover:text-foreground active:scale-95 disabled:opacity-45 ${
                  isMediaPickerOpen ? "bg-[var(--surface)] text-accent shadow-inner" : "text-muted-fg"
                }`}
              >
                <Smile size={20} />
              </button>

              {/* Expressive Media Popover */}
              {isMediaPickerOpen && (
                <div className="glass-emoji-wrapper absolute bottom-[calc(100%+0.75rem)] left-0 z-50 overflow-hidden rounded-[2rem] border border-[var(--border)] bg-[var(--surface-strong)] p-3 shadow-[0_32px_90px_rgba(0,0,0,0.65)] backdrop-blur-3xl animate-in fade-in zoom-in-95">
                  {/* Tab Switcher Header */}
                  <div className="mb-2.5 flex items-center justify-between border-b border-[color-mix(in_oklch,var(--border)_50%,transparent)] px-1 pb-2.5">
                    <div className="flex items-center gap-1 rounded-2xl bg-[color-mix(in_oklch,var(--surface)_80%,transparent)] p-1 border border-[color-mix(in_oklch,var(--border)_40%,transparent)] font-sans">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveMediaTab("emoji");
                          if (!showEmojiPicker) onToggleEmojiPicker();
                        }}
                        className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition-all ${
                          activeMediaTab === "emoji" && showEmojiPicker
                            ? "bg-accent text-accent-fg shadow-[0_2px_10px_color-mix(in_oklch,var(--accent)_40%,transparent)]"
                            : "text-muted-fg hover:text-foreground"
                        }`}
                      >
                        <Smile size={14} /> Emojis
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveMediaTab("stickers");
                          if (!showStickerPicker) onToggleStickerPicker();
                        }}
                        className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition-all ${
                          activeMediaTab === "stickers" && showStickerPicker
                            ? "bg-accent text-accent-fg shadow-[0_2px_10px_color-mix(in_oklch,var(--accent)_40%,transparent)]"
                            : "text-muted-fg hover:text-foreground"
                        }`}
                      >
                        <Sparkles size={14} /> Stickers
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveMediaTab("gifs");
                          if (!showGifPicker) onToggleGifPicker();
                        }}
                        className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition-all ${
                          activeMediaTab === "gifs" && showGifPicker
                            ? "bg-accent text-accent-fg shadow-[0_2px_10px_color-mix(in_oklch,var(--accent)_40%,transparent)]"
                            : "text-muted-fg hover:text-foreground"
                        }`}
                      >
                        <Film size={14} /> GIFs
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (showEmojiPicker) onToggleEmojiPicker();
                        if (showStickerPicker) onToggleStickerPicker();
                        if (showGifPicker) onToggleGifPicker();
                      }}
                      className="grid size-8 place-items-center rounded-xl text-muted-fg hover:bg-[var(--surface)] hover:text-foreground transition active:scale-90"
                    >
                      <X size={15} />
                    </button>
                  </div>

                  {/* Tab Contents */}
                  {activeMediaTab === "emoji" && showEmojiPicker && (
                    <EmojiPicker
                      onEmojiClick={(emoji) => onSelectEmoji(emoji.emoji)}
                      autoFocusSearch={false}
                      theme={themeMode as any}
                      width={348}
                      height={400}
                      lazyLoadEmojis
                    />
                  )}
                  {activeMediaTab === "stickers" && showStickerPicker && (
                    <StickerPicker onSelect={onSelectSticker} embedded={true} />
                  )}
                  {activeMediaTab === "gifs" && showGifPicker && (
                    <GifPicker onSelect={onSelectGif} embedded={true} />
                  )}
                </div>
              )}
            </div>

            {/* 3. Textarea Input */}
            <textarea
              value={draft}
              disabled={blockedByMe}
              onChange={onDraftChange}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={
                blockedByMe
                  ? "Unblock to send messages…"
                  : editingMessage
                  ? "Update message…"
                  : attachments.length
                  ? "Add a note…"
                  : "Write a message…"
              }
              className="silent-scroll max-h-32 min-h-[38px] flex-1 resize-none self-center bg-transparent px-2.5 py-2 text-[14.5px] leading-relaxed text-foreground outline-none placeholder:text-muted-fg/80 disabled:cursor-not-allowed disabled:opacity-55"
            />

            {/* 4. Action Button (Mic / Morphing Send) */}
            {!draft.trim() && !attachments.length ? (
              <button
                type="button"
                onClick={onStartRecording}
                disabled={blockedByMe}
                aria-label="Record voice note"
                title="Hold or click to record voice"
                className="tap-target grid size-10 shrink-0 place-items-center rounded-2xl text-muted-fg transition hover:bg-[var(--surface)] hover:text-accent active:scale-90 disabled:opacity-45"
              >
                <Mic size={20} />
              </button>
            ) : (
              <button
                type="submit"
                disabled={sending || uploading || blockedByMe}
                aria-label="Send message"
                title="Send (Enter)"
                className="grid size-10 shrink-0 place-items-center rounded-2xl bg-accent text-accent-fg shadow-[0_6px_20px_color-mix(in_oklch,var(--accent)_45%,transparent)] transition-all hover:brightness-110 hover:shadow-[0_8px_24px_color-mix(in_oklch,var(--accent)_60%,transparent)] active:scale-90 disabled:opacity-45 disabled:grayscale"
              >
                {sending ? <LoaderCircle className="animate-spin" size={18} /> : <Send size={18} className="translate-x-0.5" />}
              </button>
            )}
          </>
        )}
      </div>

      {error && (
        <p role="alert" className="mx-auto mt-2 max-w-[760px] px-4 text-center text-xs font-semibold text-[var(--danger)] animate-in fade-in">
          {error}
        </p>
      )}
    </form>
  );
}
