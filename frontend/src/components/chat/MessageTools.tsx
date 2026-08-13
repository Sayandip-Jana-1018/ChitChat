"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Copy, Forward, MoreHorizontal, Pencil, Reply, SmilePlus, Trash2 } from "lucide-react";
import type { Message } from "@/lib/api";

type Props = {
  message: Message;
  mine: boolean;
  onReply: (message: Message) => void;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message, scope: "me" | "everyone") => void;
  onForward: (message: Message) => void;
  onCopy: (message: Message) => void;
};

const QUICK_EMOJIS = ["❤️", "👍", "😂", "😮", "😢", "🙏", "🔥", "🎉"];

export function MessageTools({
  message,
  mine,
  onReply,
  onReact,
  onEdit,
  onDelete,
  onForward,
  onCopy,
}: Props) {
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
            {QUICK_EMOJIS.map((emoji) => (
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
