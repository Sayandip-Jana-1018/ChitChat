"use client";

import { useState } from "react";
import { ChevronRight, Pin, PinOff, X } from "lucide-react";
import { api, type Message } from "@/lib/api";

type Props = {
  conversationId: string;
  pinnedMessages: Message[];
  onUnpin: (messageId: string) => void;
  onScrollToMessage: (messageId: string) => void;
};

export function PinnedMessagesBanner({
  conversationId,
  pinnedMessages,
  onUnpin,
  onScrollToMessage,
}: Props) {
  const [currentIndex, setCurrentIndex] = useState(0);

  if (pinnedMessages.length === 0) return null;

  const safeIndex = Math.min(currentIndex, pinnedMessages.length - 1);
  const currentMsg = pinnedMessages[safeIndex];

  const handleNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentIndex((prev) => (prev + 1) % pinnedMessages.length);
  };

  const handleBannerClick = () => {
    if (currentMsg) {
      onScrollToMessage(currentMsg.id);
    }
  };

  const handleUnpinClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (currentMsg) {
      onUnpin(currentMsg.id);
    }
  };

  const cleanSnippet = currentMsg?.body
    ? currentMsg.body.replace(/\n+/g, " ").slice(0, 70)
    : currentMsg?.type === "poll"
    ? "Interactive Poll"
    : "(Attachment)";

  return (
    <div className="relative z-20 flex w-full items-center justify-between border-b border-[color-mix(in_oklch,var(--border)_85%,transparent)] bg-[color-mix(in_oklch,var(--surface)_90%,transparent)] px-4 py-2 text-xs shadow-sm backdrop-blur-xl transition-all">
      {/* Clickable Banner Body */}
      <div
        onClick={handleBannerClick}
        className="flex flex-1 items-center gap-3 cursor-pointer select-none min-w-0 pr-2 group"
      >
        <div className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent group-hover:scale-105 transition">
          <Pin size={14} className="fill-accent" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-accent">
              Pinned Message {pinnedMessages.length > 1 && `(${safeIndex + 1}/${pinnedMessages.length})`}
            </span>
            <span className="text-muted-fg font-medium text-[10px]">· {currentMsg?.sender?.displayName ?? "Member"}</span>
          </div>
          <p className="truncate text-xs font-semibold text-foreground/90 group-hover:text-accent transition">
            {cleanSnippet}
          </p>
        </div>
      </div>

      {/* Action Controls */}
      <div className="flex items-center gap-1 shrink-0">
        {pinnedMessages.length > 1 && (
          <button
            type="button"
            onClick={handleNext}
            title="Next pinned message"
            className="grid size-7 place-items-center rounded-lg text-muted-fg hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95 transition"
          >
            <ChevronRight size={15} />
          </button>
        )}

        <button
          type="button"
          onClick={handleUnpinClick}
          title="Unpin message"
          className="grid size-7 place-items-center rounded-lg text-muted-fg hover:bg-rose-500/15 hover:text-rose-400 active:scale-95 transition"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
