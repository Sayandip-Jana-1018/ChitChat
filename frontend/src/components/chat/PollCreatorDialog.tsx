"use client";

import { useState } from "react";
import { BarChart2, Plus, Trash2, X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { api, type Message } from "@/lib/api";

type Props = {
  conversationId: string;
  trigger: React.ReactNode;
  onPollCreated?: (message: Message) => void;
};

export function PollCreatorDialog({ conversationId, trigger, onPollCreated }: Props) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAddOption = () => {
    if (options.length < 8) {
      setOptions([...options, ""]);
    }
  };

  const handleRemoveOption = (index: number) => {
    if (options.length > 2) {
      setOptions(options.filter((_, i) => i !== index));
    }
  };

  const handleOptionChange = (index: number, value: string) => {
    const next = [...options];
    next[index] = value;
    setOptions(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanQuestion = question.trim();
    const validOptions = options.map((o) => o.trim()).filter((o) => o.length > 0);

    if (!cleanQuestion) {
      setError("Please enter a question.");
      return;
    }
    if (validOptions.length < 2) {
      setError("Please provide at least two valid options.");
      return;
    }

    try {
      setSubmitting(true);
      setError(null);
      const message = await api<Message>(`/conversations/${conversationId}/poll`, {
        method: "POST",
        body: JSON.stringify({
          question: cleanQuestion,
          options: validOptions,
        }),
      });
      setOpen(false);
      setQuestion("");
      setOptions(["", ""]);
      onPollCreated?.(message);
    } catch (err: any) {
      setError(err?.message || "Failed to create poll. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[250] bg-black/65 backdrop-blur-md animate-in fade-in" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[260] w-[min(calc(100vw-2rem),30rem)] -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-[color-mix(in_oklch,var(--border)_80%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_96%,transparent)] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.6)] backdrop-blur-2xl animate-in zoom-in-95">
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-2xl bg-accent/20 text-accent">
                <BarChart2 size={20} />
              </div>
              <div>
                <Dialog.Title className="text-lg font-black tracking-tight text-foreground">
                  Create a Poll
                </Dialog.Title>
                <Dialog.Description className="text-xs text-muted-fg">
                  Ask a question and let participants vote in real time.
                </Dialog.Description>
              </div>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                className="grid size-8 place-items-center rounded-xl text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
              >
                <X size={16} />
              </button>
            </Dialog.Close>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Question input */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-muted-fg mb-1.5">
                Question
              </label>
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="e.g., What time is best for the team sync?"
                className="vellum-field h-11 w-full rounded-xl px-3.5 text-sm"
                autoFocus
              />
            </div>

            {/* Options list */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-muted-fg mb-1.5">
                Options
              </label>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1 silent-scroll">
                {options.map((option, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={option}
                      onChange={(e) => handleOptionChange(idx, e.target.value)}
                      placeholder={`Option ${idx + 1}`}
                      className="vellum-field h-10 flex-1 rounded-xl px-3 text-sm"
                    />
                    {options.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveOption(idx)}
                        className="grid size-10 place-items-center rounded-xl text-muted-fg/60 hover:bg-rose-500/15 hover:text-rose-400 transition"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {options.length < 8 && (
                <button
                  type="button"
                  onClick={handleAddOption}
                  className="mt-2.5 flex items-center gap-1.5 text-xs font-bold text-accent hover:opacity-80 transition"
                >
                  <Plus size={14} /> Add Option
                </button>
              )}
            </div>

            {error && <p className="text-xs font-semibold text-rose-400">{error}</p>}

            {/* Actions */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[color-mix(in_oklch,var(--border)_80%,transparent)]">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="rounded-xl px-4 py-2 text-xs font-bold text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-accent px-5 py-2.5 text-xs font-bold text-accent-fg shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_30%,transparent)] transition hover:brightness-110 active:scale-95 disabled:opacity-50"
              >
                {submitting ? "Creating…" : "Send Poll"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
