"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Check, LoaderCircle, ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import { api, type ApiError, type User } from "@/lib/api";

type Props = {
  user: User | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReported?: () => void;
};

const REPORT_REASONS = [
  { id: "spam", title: "Spam or automated bot", description: "Sending unwanted messages, links or ads" },
  { id: "harassment", title: "Harassment or hate speech", description: "Bullying, threats or aggressive behavior" },
  { id: "impersonation", title: "Impersonation or fake account", description: "Pretending to be someone else" },
  { id: "inappropriate", title: "Inappropriate or harmful content", description: "Posting offensive, NSFW or illegal content" },
  { id: "other", title: "Other concern", description: "Something else that violates community guidelines" },
];

export function ReportUserDialog({ user, open, onOpenChange, onReported }: Props) {
  const [selectedReason, setSelectedReason] = useState(REPORT_REASONS[0].id);
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSubmitting(true);
    setError(null);

    try {
      await api(`/users/${user.id}/report`, {
        method: "POST",
        body: JSON.stringify({
          reason: selectedReason,
          details: details.trim() || null,
          block_user: alsoBlock,
        }),
      });

      setSuccess(true);
      setTimeout(() => {
        setSuccess(false);
        setDetails("");
        onReported?.();
        onOpenChange(false);
      }, 1400);
    } catch (err) {
      setError((err as ApiError).message || "Failed to submit report.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) return null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/45 backdrop-blur-md animate-in fade-in" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[301] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 outline-none animate-in zoom-in-95">
          <div className="relative overflow-hidden rounded-[2rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_94%,transparent)] p-6 shadow-[0_32px_90px_var(--glass-shadow)] backdrop-blur-3xl sm:p-8">
            
            {/* Top Right Close Button */}
            <Dialog.Close
              aria-label="Close report dialog"
              className="absolute right-5 top-5 z-20 grid size-9 place-items-center rounded-full border border-border/60 bg-[var(--surface)] text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
            >
              <X size={17} />
            </Dialog.Close>

            {/* Modal Header - Center Aligned */}
            <div className="mx-auto mb-5 max-w-sm text-center">
              <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-[color-mix(in_oklch,var(--danger)_18%,transparent)] text-[var(--danger)] shadow-[0_8px_20px_color-mix(in_oklch,var(--danger)_24%,transparent)]">
                <ShieldAlert size={24} />
              </div>
              <Dialog.Title className="text-2xl font-black tracking-tight text-foreground">
                Report {user.displayName}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-xs text-muted-fg">
                Help us keep ChitChat safe. Your report is completely confidential.
              </Dialog.Description>
            </div>

            {success ? (
              <div className="py-10 text-center animate-in fade-in zoom-in-95">
                <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--online)] text-white shadow-lg">
                  <Check size={24} strokeWidth={3} />
                </div>
                <p className="text-base font-bold text-foreground">Report Received</p>
                <p className="mt-1 text-xs text-muted-fg">Thank you for helping protect the community.</p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Reason Selection */}
                <div className="space-y-2">
                  <p className="text-center text-[11px] font-extrabold uppercase tracking-wider text-muted-fg">
                    Select a reason
                  </p>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto silent-scroll pr-1">
                    {REPORT_REASONS.map((r) => {
                      const isSelected = selectedReason === r.id;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setSelectedReason(r.id)}
                          className={`flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition duration-150 ${
                            isSelected
                              ? "border-[color-mix(in_oklch,var(--danger)_60%,var(--border))] bg-[color-mix(in_oklch,var(--danger)_10%,transparent)] text-foreground shadow-sm"
                              : "border-border/60 bg-[color-mix(in_oklch,var(--surface)_70%,transparent)] text-muted-fg hover:border-border hover:bg-[var(--surface)] hover:text-foreground"
                          }`}
                        >
                          <div
                            className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border transition ${
                              isSelected ? "border-[var(--danger)] bg-[var(--danger)] text-white" : "border-border"
                            }`}
                          >
                            {isSelected && <div className="size-1.5 rounded-full bg-white" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-foreground">{r.title}</p>
                            <p className="text-[11px] text-muted-fg">{r.description}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Optional Details */}
                <div>
                  <p className="text-center text-[11px] font-extrabold uppercase tracking-wider text-muted-fg">
                    Additional notes (optional)
                  </p>
                  <textarea
                    value={details}
                    onChange={(e) => setDetails(e.target.value)}
                    rows={2}
                    placeholder="Provide any additional context or details…"
                    className="vellum-field mt-1.5 w-full rounded-2xl p-3 text-xs outline-none placeholder:text-muted-fg"
                  />
                </div>

                {/* Auto block checkbox */}
                <label className="flex cursor-pointer items-center justify-center gap-3 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_60%,transparent)] p-3 text-xs font-bold text-foreground">
                  <input
                    type="checkbox"
                    checked={alsoBlock}
                    onChange={(e) => setAlsoBlock(e.target.checked)}
                    className="size-4 accent-accent rounded"
                  />
                  <span>Also block this user from messaging you</span>
                </label>

                {error && (
                  <p role="alert" className="rounded-xl bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-3 py-2 text-center text-xs text-[var(--danger)]">
                    {error}
                  </p>
                )}

                {/* Actions - Center Aligned Grid */}
                <div className="grid grid-cols-2 gap-3 border-t border-border/60 pt-4">
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    className="h-11 rounded-2xl border border-border/80 bg-[var(--surface)] text-xs font-bold text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[var(--danger)] text-xs font-bold text-white shadow-[0_8px_20px_color-mix(in_oklch,var(--danger)_30%,transparent)] transition hover:opacity-90 active:scale-95 disabled:opacity-50"
                  >
                    {submitting ? <LoaderCircle className="animate-spin" size={15} /> : <AlertTriangle size={15} />}
                    Submit report
                  </button>
                </div>
              </form>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
