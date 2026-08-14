"use client";

import { useEffect, useState } from "react";
import { Star, Trash2, X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { api, type Message } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";
import { formatRelativeTime } from "@/lib/date";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function StarredMessagesDialog({ open, onOpenChange }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api<Message[]>("/messages/starred")
      .then((data) => setMessages(data))
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [open]);

  const handleUnstar = async (messageId: string) => {
    try {
      await api(`/messages/${messageId}/star`, { method: "POST" });
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
    } catch {
      // Ignore
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[250] bg-black/65 backdrop-blur-md animate-in fade-in" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[260] flex max-h-[85vh] w-[min(calc(100vw-2rem),30rem)] flex-col -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-[color-mix(in_oklch,var(--border)_80%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_96%,transparent)] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.6)] backdrop-blur-2xl animate-in zoom-in-95">
          <Dialog.Close asChild>
            <button
              type="button"
              className="absolute top-5 right-5 grid size-8 place-items-center rounded-xl text-muted-fg hover:bg-[var(--surface)] hover:text-foreground transition"
              aria-label="Close dialog"
            >
              <X size={16} />
            </button>
          </Dialog.Close>

          {/* Centered Header */}
          <div className="flex flex-col items-center text-center mb-4 pt-1">
            <div className="grid size-11 place-items-center rounded-2xl bg-amber-400/20 text-amber-400 mb-2.5 shadow-inner">
              <Star size={22} className="fill-amber-400" />
            </div>
            <Dialog.Title className="text-lg font-black tracking-tight text-foreground">
              Starred Messages
            </Dialog.Title>
            <Dialog.Description className="text-xs text-muted-fg mt-0.5">
              Important messages you saved for reference.
            </Dialog.Description>
          </div>

          {/* Starred Messages List */}
          <div className="flex-1 overflow-y-auto space-y-2 pr-1 silent-scroll max-h-96">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-10 text-muted-fg text-xs">
                <div className="size-6 animate-spin rounded-full border-2 border-accent border-t-transparent mb-2" />
                Loading saved notes…
              </div>
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center text-muted-fg px-4">
                <Star size={24} className="text-muted-fg/40 mb-2" />
                <p className="text-xs font-bold text-foreground">No starred messages</p>
                <p className="text-[11px] text-muted-fg mt-0.5">
                  Star any message in your chats to quickly access it here.
                </p>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className="group flex items-start justify-between gap-3 p-3.5 rounded-2xl border border-[color-mix(in_oklch,var(--border)_85%,transparent)] bg-[var(--surface)]"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <Avatar size="sm" initials={m.sender?.displayName ?? "U"} src={m.sender?.avatarUrl} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-xs font-bold text-foreground">
                          {m.sender?.displayName ?? "Unknown"}
                        </p>
                        <span className="text-[10px] text-muted-fg font-mono">
                          {formatRelativeTime(m.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-foreground/90 whitespace-pre-wrap break-words">
                        {m.body ?? "(Attachment)"}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleUnstar(m.id)}
                    title="Remove star"
                    className="grid size-7 place-items-center rounded-lg text-muted-fg/60 hover:bg-rose-500/15 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
