"use client";

import { useEffect, useState } from "react";
import { Check, Forward, Search, X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { api, type Conversation, type Message } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";

type Props = {
  message: Message;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onForwarded?: () => void;
};

export function ForwardMessageDialog({ message, open, onOpenChange, onForwarded }: Props) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setSelectedIds([]);
      setQuery("");
      return;
    }
    api<Conversation[]>("/conversations?filter=all")
      .then((data) => setConversations(data))
      .catch(() => undefined);
  }, [open]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleForward = async () => {
    if (selectedIds.length === 0) return;
    try {
      setSubmitting(true);
      await api("/messages/forward", {
        method: "POST",
        body: JSON.stringify({
          message_ids: [message.id],
          conversation_ids: selectedIds,
        }),
      });
      onOpenChange(false);
      onForwarded?.();
    } catch {
      // Ignore
    } finally {
      setSubmitting(false);
    }
  };

  const visibleConversations = conversations.filter((c) => {
    const title = c.type === "group" ? c.title : c.counterpart?.displayName;
    return title?.toLowerCase().includes(query.toLowerCase());
  });

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[250] bg-black/65 backdrop-blur-md animate-in fade-in" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[260] flex max-h-[85vh] w-[min(calc(100vw-2rem),28rem)] flex-col -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-[color-mix(in_oklch,var(--border)_80%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_96%,transparent)] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.6)] backdrop-blur-2xl animate-in zoom-in-95">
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
            <div className="grid size-11 place-items-center rounded-2xl bg-accent/20 text-accent mb-2.5 shadow-inner">
              <Forward size={22} />
            </div>
            <Dialog.Title className="text-lg font-black tracking-tight text-foreground">
              Forward Message
            </Dialog.Title>
            <Dialog.Description className="text-xs text-muted-fg mt-0.5">
              Select one or more chats to send this message.
            </Dialog.Description>
          </div>

          {/* Search box */}
          <div className="relative mb-3">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-fg" size={15} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats…"
              className="vellum-field h-10 w-full rounded-xl pl-9 pr-3 text-xs"
            />
          </div>

          {/* Destination Conversations */}
          <div className="flex-1 overflow-y-auto space-y-1 pr-1 silent-scroll max-h-64">
            {visibleConversations.map((c) => {
              const isSelected = selectedIds.includes(c.id);
              const title = c.type === "group" ? c.title ?? "Group" : c.counterpart?.displayName ?? "Direct";
              return (
                <div
                  key={c.id}
                  onClick={() => toggleSelect(c.id)}
                  className={`flex items-center justify-between gap-3 p-2.5 rounded-2xl cursor-pointer transition ${
                    isSelected
                      ? "bg-accent/15 border border-accent/30"
                      : "hover:bg-[var(--surface)] border border-transparent"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar size="sm" initials={title} src={c.avatarUrl ?? c.counterpart?.avatarUrl} />
                    <span className="truncate text-xs font-bold text-foreground">{title}</span>
                  </div>
                  <div
                    className={`grid size-5 place-items-center rounded-lg border transition ${
                      isSelected
                        ? "bg-accent border-accent text-accent-fg"
                        : "border-white/20 bg-black/20"
                    }`}
                  >
                    {isSelected && <Check size={12} />}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Actions */}
          <div className="flex items-center justify-between pt-3 mt-3 border-t border-[color-mix(in_oklch,var(--border)_80%,transparent)]">
            <span className="text-xs text-muted-fg font-medium">
              {selectedIds.length} {selectedIds.length === 1 ? "chat" : "chats"} selected
            </span>
            <div className="flex items-center gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="rounded-xl px-3 py-1.5 text-xs font-bold text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={selectedIds.length === 0 || submitting}
                onClick={handleForward}
                className="rounded-xl bg-accent px-4 py-2 text-xs font-bold text-accent-fg shadow-[0_6px_16px_color-mix(in_oklch,var(--accent)_30%,transparent)] transition hover:brightness-110 active:scale-95 disabled:opacity-40"
              >
                {submitting ? "Forwarding…" : "Forward"}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
