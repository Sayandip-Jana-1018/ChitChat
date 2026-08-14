"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Copy,
  Forward,
  MoreHorizontal,
  Pencil,
  Pin,
  Reply,
  SmilePlus,
  Star,
  Trash2,
} from "lucide-react";
import type { Message } from "@/lib/api";

type Props = {
  message: Message;
  mine: boolean;
  visible?: boolean;
  onReply: (message: Message) => void;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message, scope: "me" | "everyone") => void;
  onForward: (message: Message) => void;
  onCopy: (message: Message) => void;
  onTogglePin?: (message: Message) => void;
  onToggleStar?: (message: Message) => void;
};

const QUICK_EMOJIS = ["❤️", "👍", "😂", "😮", "😢", "🙏", "🔥", "🎉"];

export function MessageTools({
  message,
  mine,
  visible,
  onReply,
  onReact,
  onEdit,
  onDelete,
  onForward,
  onCopy,
  onTogglePin,
  onToggleStar,
}: Props) {
  return (
    <div
      className={`mb-0.5 flex items-center gap-0.5 rounded-xl border border-border/80 bg-[color-mix(in_oklch,var(--surface-strong)_90%,transparent)] p-0.5 shadow-sm backdrop-blur-xl transition-opacity duration-150 ${
        visible
          ? "opacity-100 pointer-events-auto"
          : "opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto"
      }`}
    >
      <button
        type="button"
        onClick={() => onReply(message)}
        aria-label="Reply"
        title="Reply"
        className="grid size-6 place-items-center rounded-lg text-muted-fg hover:bg-[var(--accent-soft)] hover:text-accent"
      >
        <Reply size={13} />
      </button>

      <button
        type="button"
        onClick={() => onForward(message)}
        aria-label="Forward message"
        title="Forward"
        className="grid size-6 place-items-center rounded-lg text-muted-fg hover:bg-[var(--accent-soft)] hover:text-accent"
      >
        <Forward size={13} />
      </button>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label="React"
            title="React"
            className="grid size-6 place-items-center rounded-lg text-muted-fg hover:bg-[var(--accent-soft)] hover:text-accent"
          >
            <SmilePlus size={13} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="center"
            side="top"
            sideOffset={4}
            collisionPadding={8}
            className="z-[260] flex gap-1 rounded-full border border-border/60 bg-[color-mix(in_oklch,var(--surface-strong)_92%,transparent)] p-1.5 shadow-[0_8px_32px_var(--glass-shadow)] backdrop-blur-3xl"
          >
            {QUICK_EMOJIS.map((emoji) => (
              <DropdownMenu.Item
                key={emoji}
                onSelect={() => onReact(message, emoji)}
                className="grid size-7 cursor-pointer place-items-center rounded-full text-base outline-none transition hover:scale-125 hover:bg-[var(--surface-strong)]"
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
            className="grid size-6 place-items-center rounded-lg text-muted-fg hover:bg-[var(--accent-soft)] hover:text-accent"
          >
            <MoreHorizontal size={14} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align={mine ? "end" : "start"}
            side="top"
            sideOffset={4}
            collisionPadding={8}
            className="z-[260] w-44 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface-strong)_96%,transparent)] p-1.5 shadow-[0_16px_48px_var(--glass-shadow)] backdrop-blur-3xl animate-in fade-in-50 zoom-in-95"
          >
            {message.body && (
              <DropdownMenu.Item
                onSelect={() => onCopy(message)}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <Copy size={14} className="text-muted-fg" />
                Copy text
              </DropdownMenu.Item>
            )}
            {onToggleStar && (
              <DropdownMenu.Item
                onSelect={() => onToggleStar(message)}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <Star size={14} className={message.isStarred ? "text-amber-400 fill-amber-400" : "text-muted-fg"} />
                {message.isStarred ? "Unstar message" : "Star message"}
              </DropdownMenu.Item>
            )}
            {onTogglePin && (
              <DropdownMenu.Item
                onSelect={() => onTogglePin(message)}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <Pin size={14} className={message.isPinned ? "text-accent fill-accent" : "text-muted-fg"} />
                {message.isPinned ? "Unpin from chat" : "Pin to chat"}
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item
              onSelect={() => onForward(message)}
              className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
            >
              <Forward size={14} className="text-accent" />
              Forward message
            </DropdownMenu.Item>
            {mine && message.body?.trim() && !message.isDeleted && (
              <DropdownMenu.Item
                onSelect={() => onEdit(message)}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <Pencil size={14} className="text-accent" />
                Edit message
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item
              onSelect={() => onDelete(message, "me")}
              className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold outline-none transition data-[highlighted]:bg-[var(--accent-soft)]"
            >
              <Trash2 size={14} className="text-muted-fg" />
              Delete for me
            </DropdownMenu.Item>
            {mine && !message.isDeleted && (
              <DropdownMenu.Item
                onSelect={() => onDelete(message, "everyone")}
                className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-[var(--danger)] outline-none transition data-[highlighted]:bg-[color-mix(in_oklch,var(--danger)_10%,transparent)]"
              >
                <Trash2 size={14} />
                Delete for everyone
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
