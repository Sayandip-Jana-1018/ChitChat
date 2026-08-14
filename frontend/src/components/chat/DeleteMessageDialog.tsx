"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { LoaderCircle, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { Message } from "@/lib/api";

type Props = {
  message: Message | null;
  scope: "me" | "everyone" | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (message: Message, scope: "me" | "everyone") => Promise<void>;
};

export function DeleteMessageDialog({ message, scope, open, onOpenChange, onConfirm }: Props) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async () => {
    if (!message || !scope) return;
    setDeleting(true);
    setError(null);
    try {
      await onConfirm(message, scope);
      onOpenChange(false);
    } catch (err: any) {
      setError(err?.message || "Failed to delete message.");
    } finally {
      setDeleting(false);
    }
  };

  if (!message || !scope) return null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[320] bg-black/50 backdrop-blur-md animate-in fade-in" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[321] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 outline-none animate-in zoom-in-95">
          <div className="relative overflow-hidden rounded-[2.25rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_95%,transparent)] p-6 shadow-[0_32px_100px_var(--glass-shadow)] backdrop-blur-3xl sm:p-8">
            
            {/* Close Button */}
            <Dialog.Close
              aria-label="Close dialog"
              className="absolute right-5 top-5 z-20 grid size-9 place-items-center rounded-full border border-border/60 bg-[var(--surface)] text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
            >
              <X size={17} />
            </Dialog.Close>

            {/* Header - Center Aligned */}
            <div className="mx-auto mb-5 max-w-xs text-center">
              <div className="mx-auto mb-3 grid size-13 place-items-center rounded-2xl bg-[color-mix(in_oklch,var(--danger)_18%,transparent)] text-[var(--danger)] shadow-[0_8px_24px_color-mix(in_oklch,var(--danger)_25%,transparent)]">
                <Trash2 size={26} />
              </div>
              <Dialog.Title className="text-2xl font-black tracking-tight text-foreground">
                {scope === "everyone" ? "Delete for everyone?" : "Delete for you?"}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-xs text-muted-fg leading-relaxed">
                {scope === "everyone"
                  ? "This message will be deleted for all participants in this conversation. This cannot be undone."
                  : "This message will be removed from your chat history on this device."}
              </Dialog.Description>
            </div>

            {/* Message snippet preview */}
            <div className="mb-6 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_70%,transparent)] p-3 text-center shadow-inner">
              <p className="line-clamp-2 text-xs font-semibold text-foreground">
                {message.body || (message.attachments?.length ? `[Attachment: ${message.attachments[0].originalFilename}]` : "Message")}
              </p>
            </div>

            {error && (
              <p role="alert" className="mb-4 rounded-xl bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-3 py-2 text-center text-xs text-[var(--danger)]">
                {error}
              </p>
            )}

            {/* Center Aligned Action Buttons */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="h-11 rounded-2xl border border-border/80 bg-[var(--surface)] text-xs font-bold text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[var(--danger)] text-xs font-bold text-white shadow-[0_8px_20px_color-mix(in_oklch,var(--danger)_30%,transparent)] transition hover:opacity-90 active:scale-95 disabled:opacity-50"
              >
                {deleting ? <LoaderCircle className="animate-spin" size={16} /> : <Trash2 size={16} />}
                Delete
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
