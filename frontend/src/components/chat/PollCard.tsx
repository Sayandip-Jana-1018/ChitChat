"use client";

import { useState } from "react";
import { BarChart2, Check } from "lucide-react";
import { api, type Message, type PollData } from "@/lib/api";

type Props = {
  message: Message;
  mine: boolean;
};

export function PollCard({ message, mine }: Props) {
  const [poll, setPoll] = useState<PollData | null>(() => {
    if (message.poll) return message.poll;
    if (message.body) {
      try {
        const parsed = JSON.parse(message.body);
        if (parsed.question && Array.isArray(parsed.options)) {
          return {
            question: parsed.question,
            options: parsed.options.map((opt: string, idx: number) => ({
              index: idx,
              text: opt,
              votes: 0,
              votedByMe: false,
              percentage: 0,
            })),
            totalVotes: 0,
          };
        }
      } catch {
        return null;
      }
    }
    return null;
  });
  const [voting, setVoting] = useState(false);

  if (!poll) return null;

  const handleVote = async (optionIndex: number) => {
    try {
      setVoting(true);
      const updated = await api<Message>(`/messages/${message.id}/poll/vote`, {
        method: "POST",
        body: JSON.stringify({ option_index: optionIndex }),
      });
      if (updated.poll) {
        setPoll(updated.poll);
      }
    } catch {
      // Ignore
    } finally {
      setVoting(false);
    }
  };

  return (
    <div className={`w-72 sm:w-80 rounded-2xl p-4 select-none ${mine ? "text-accent-fg" : "text-foreground"}`}>
      {/* Poll Header */}
      <div className="flex items-center gap-2 mb-3">
        <div className={`grid size-7 place-items-center rounded-lg ${mine ? "bg-white/20 text-white" : "bg-accent/20 text-accent"}`}>
          <BarChart2 size={16} />
        </div>
        <p className="text-sm font-bold tracking-tight leading-snug line-clamp-2">
          {poll.question}
        </p>
      </div>

      {/* Options */}
      <div className="space-y-2">
        {poll.options.map((option) => {
          const isSelected = option.votedByMe;
          return (
            <button
              key={option.index}
              type="button"
              disabled={voting}
              onClick={() => handleVote(option.index)}
              className={`group/opt relative w-full overflow-hidden rounded-xl border p-2.5 text-left transition-all active:scale-[0.99] ${
                isSelected
                  ? mine
                    ? "border-white/50 bg-white/20"
                    : "border-accent/60 bg-accent/15"
                  : mine
                  ? "border-white/20 bg-white/10 hover:bg-white/15"
                  : "border-border/60 bg-[var(--surface)] hover:bg-[var(--surface-strong)]"
              }`}
            >
              {/* Animated Progress Bar Fill */}
              <div
                className={`absolute inset-0 transition-all duration-500 pointer-events-none ${
                  isSelected
                    ? mine
                      ? "bg-white/25"
                      : "bg-accent/25"
                    : mine
                    ? "bg-white/10"
                    : "bg-foreground/5"
                }`}
                style={{ width: `${option.percentage}%` }}
              />

              <div className="relative z-10 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className={`grid size-4 shrink-0 place-items-center rounded-full border transition ${
                      isSelected
                        ? mine
                          ? "bg-white border-white text-accent"
                          : "bg-accent border-accent text-accent-fg"
                        : mine
                        ? "border-white/40"
                        : "border-muted-fg/40"
                    }`}
                  >
                    {isSelected && <Check size={10} strokeWidth={3} />}
                  </div>
                  <span className="truncate text-xs font-semibold">{option.text}</span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono font-bold opacity-85">
                  <span className="tabular-nums">{option.percentage}%</span>
                  <span className="text-[9px] opacity-70">({option.votes})</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Footer */}
      <div className="mt-3 flex items-center justify-between text-[10px] opacity-75 font-mono">
        <span>
          {poll.totalVotes} {poll.totalVotes === 1 ? "vote" : "votes"}
        </span>
        <span>Tap an option to vote</span>
      </div>
    </div>
  );
}
