"use client";

import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import type { Message } from "@/lib/api";

type Props = {
  open: boolean;
  searchQuery: string;
  searchMatches: Message[];
  currentMatchIndex: number;
  onQueryChange: (query: string) => void;
  onNextMatch: () => void;
  onPrevMatch: () => void;
  onClose: () => void;
};

export function ConversationSearchBar({
  open,
  searchQuery,
  searchMatches,
  currentMatchIndex,
  onQueryChange,
  onNextMatch,
  onPrevMatch,
  onClose,
}: Props) {
  if (!open) return null;

  return (
    <div className="relative z-[90] flex items-center gap-2 border-b border-border bg-[color-mix(in_oklch,var(--surface-strong)_94%,transparent)] px-4 py-2.5 shadow-md backdrop-blur-2xl animate-in slide-in-from-top-2">
      <Search size={16} className="text-accent" />
      <input
        type="text"
        value={searchQuery}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="Find in conversation…"
        autoFocus
        className="vellum-field h-9 flex-1 rounded-xl px-3 text-xs font-semibold outline-none"
      />

      <span className="min-w-[4.5rem] text-center text-xs font-semibold text-muted-fg">
        {searchQuery ? `${searchMatches.length > 0 ? currentMatchIndex + 1 : 0} of ${searchMatches.length}` : ""}
      </span>

      <button
        type="button"
        onClick={onPrevMatch}
        disabled={searchMatches.length <= 1}
        aria-label="Previous match"
        title="Previous match"
        className="grid size-8 place-items-center rounded-lg border border-border/70 text-muted-fg hover:text-foreground disabled:opacity-30 active:scale-95"
      >
        <ChevronUp size={16} />
      </button>
      <button
        type="button"
        onClick={onNextMatch}
        disabled={searchMatches.length <= 1}
        aria-label="Next match"
        title="Next match"
        className="grid size-8 place-items-center rounded-lg border border-border/70 text-muted-fg hover:text-foreground disabled:opacity-30 active:scale-95"
      >
        <ChevronDown size={16} />
      </button>

      <button
        type="button"
        onClick={onClose}
        aria-label="Close search"
        className="grid size-8 place-items-center rounded-lg text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
      >
        <X size={16} />
      </button>
    </div>
  );
}
