"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Check, FileText, Forward, LoaderCircle, Search, Sparkles, UsersRound, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type ApiError, type Conversation, type Message } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";

type Props = {
  message: Message | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onForwarded?: () => void;
};

export function ForwardMessageDialog({ message, open, onOpenChange, onForwarded }: Props) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedIds(new Set());
      setSearchQuery("");
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    api<Conversation[]>("/conversations?filter=all")
      .then((data) => {
        if (active) setConversations(data);
      })
      .catch((err) => {
        if (active) setError((err as ApiError).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleForward = async () => {
    if (!message || selectedIds.size === 0) return;
    setSending(true);
    setError(null);

    try {
      await api("/messages/forward", {
        method: "POST",
        body: JSON.stringify({
          message_ids: [message.id],
          conversation_ids: Array.from(selectedIds),
        }),
      });

      window.dispatchEvent(new Event("vellum:conversationschanged"));
      onForwarded?.();
      onOpenChange(false);
    } catch (err) {
      setError((err as ApiError).message || "Failed to forward message.");
    } finally {
      setSending(false);
    }
  };

  const getConversationTitle = (c: Conversation) =>
    c.type === "group" ? c.title ?? "Untitled group" : c.counterpart?.displayName ?? "Direct chat";

  const filteredConversations = conversations.filter((c) =>
    getConversationTitle(c).toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-[color-mix(in_oklch,var(--background)_45%,transparent)] backdrop-blur-md" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[301] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 outline-none">
          <div className="glass-panel max-h-[min(44rem,calc(100dvh-2rem))] overflow-y-auto bg-[var(--elev-3)] p-5 shadow-[0_32px_100px_var(--glass-shadow)] sm:p-7">
            <Dialog.Close
              aria-label="Close forward dialog"
              className="absolute right-4 top-4 grid size-9 place-items-center rounded-xl text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground"
            >
              <X size={18} />
            </Dialog.Close>

            <div className="flex items-center gap-3">
              <div className="grid size-11 place-items-center rounded-2xl bg-[var(--accent-soft)] text-accent shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_20%,transparent)]">
                <Forward size={20} />
              </div>
              <div>
                <Dialog.Title className="text-xl font-black tracking-tight">Forward message</Dialog.Title>
                <Dialog.Description className="text-xs text-muted-fg">
                  Share this message with other people or groups.
                </Dialog.Description>
              </div>
            </div>

            {/* Message preview snippet */}
            {message && (
              <div className="mt-4 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_55%,transparent)] p-3 shadow-inner">
                <p className="text-[11px] font-bold uppercase tracking-wider text-accent">
                  Original from {message.sender?.displayName ?? "Someone"}
                </p>
                <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-foreground">
                  {message.body || (message.attachments?.length ? `[Attachment: ${message.attachments[0].originalFilename}]` : "Message")}
                </p>
              </div>
            )}

            {/* Search Input */}
            <div className="relative mt-4">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-fg" size={16} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats to forward to…"
                className="vellum-field h-11 w-full rounded-xl pl-10 pr-3 text-xs font-semibold outline-none"
              />
            </div>

            {/* Conversation List */}
            <div className="silent-scroll mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-1">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-10 text-xs text-muted-fg">
                  <LoaderCircle className="mb-2 animate-spin text-accent" size={20} />
                  Loading your chats…
                </div>
              ) : filteredConversations.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-fg">
                  {searchQuery ? "No matching conversations found." : "No active chats available."}
                </div>
              ) : (
                filteredConversations.map((c) => {
                  const isSelected = selectedIds.has(c.id);
                  const title = getConversationTitle(c);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleSelect(c.id)}
                      className={`flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition ${
                        isSelected
                          ? "border-[color-mix(in_oklch,var(--accent)_45%,var(--border))] bg-[var(--accent-soft)] text-foreground"
                          : "border-border bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] text-muted-fg hover:border-accent/50 hover:bg-[var(--surface)] hover:text-foreground"
                      }`}
                    >
                      <Avatar
                        size="md"
                        initials={title}
                        src={c.avatarUrl ?? c.counterpart?.avatarUrl}
                        presence={c.counterpart?.isOnline ? "online" : null}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-foreground">{title}</p>
                        <p className="truncate text-[11px] text-muted-fg">
                          {c.type === "group" ? `${c.participantCount ?? "Group"} members` : c.counterpart?.username ? `@${c.counterpart.username}` : "Direct message"}
                        </p>
                      </div>
                      <div
                        className={`grid size-6 place-items-center rounded-lg border transition ${
                          isSelected
                            ? "border-accent bg-accent text-accent-fg"
                            : "border-border bg-[var(--surface-strong)] text-transparent"
                        }`}
                      >
                        <Check size={14} />
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {error && (
              <p role="alert" className="mt-3 rounded-xl bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-3 py-2 text-center text-xs text-[var(--danger)]">
                {error}
              </p>
            )}

            {/* Actions */}
            <div className="mt-5 flex items-center justify-end gap-2 border-t border-border/60 pt-4">
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="h-10 rounded-xl px-4 text-xs font-bold text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0 || sending}
                onClick={handleForward}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-xs font-bold text-accent-fg shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_28%,transparent)] transition hover:bg-[var(--accent-strong)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sending ? <LoaderCircle className="animate-spin" size={15} /> : <Forward size={15} />}
                Forward {selectedIds.size > 0 ? `(${selectedIds.size})` : ""}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
