"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";

type Props = {
  onSelect: (glyph: string, label: string) => void;
};

export const STICKER_PACKS = [
  {
    id: "expressive",
    name: "✨ Expressive",
    stickers: [
      { glyph: "❤️", label: "Love" },
      { glyph: "😂", label: "Laugh" },
      { glyph: "🔥", label: "Fire" },
      { glyph: "🎉", label: "Celebrate" },
      { glyph: "✨", label: "Magic" },
      { glyph: "🌙", label: "Good night" },
      { glyph: "🤝", label: "Thanks" },
      { glyph: "🌷", label: "Thinking of you" },
      { glyph: "💫", label: "Amazing" },
      { glyph: "💎", label: "Diamond" },
      { glyph: "⚡", label: "Lightning" },
      { glyph: "💯", label: "Hundred" },
    ],
  },
  {
    id: "hype",
    name: "🚀 Hype",
    stickers: [
      { glyph: "🚀", label: "Rocket" },
      { glyph: "💥", label: "Boom" },
      { glyph: "🏆", label: "Trophy" },
      { glyph: "👑", label: "Crown" },
      { glyph: "🥳", label: "Party" },
      { glyph: "💃", label: "Dance" },
      { glyph: "🕺", label: "Groove" },
      { glyph: "🎸", label: "Guitar" },
      { glyph: "🍿", label: "Popcorn" },
      { glyph: "🎯", label: "Bullseye" },
      { glyph: "🥂", label: "Cheers" },
      { glyph: "🌟", label: "Star" },
    ],
  },
  {
    id: "mood",
    name: "🧠 Reactions",
    stickers: [
      { glyph: "🤔", label: "Thinking" },
      { glyph: "🤯", label: "Mind blown" },
      { glyph: "🥺", label: "Please" },
      { glyph: "😇", label: "Angel" },
      { glyph: "😎", label: "Cool" },
      { glyph: "🧐", label: "Curious" },
      { glyph: "🫡", label: "Salute" },
      { glyph: "😴", label: "Sleepy" },
      { glyph: "🤐", label: "Quiet" },
      { glyph: "🤩", label: "Star eyes" },
      { glyph: "😭", label: "Crying" },
      { glyph: "🫠", label: "Melting" },
    ],
  },
  {
    id: "cute",
    name: "🐱 Cute",
    stickers: [
      { glyph: "🐱", label: "Cat" },
      { glyph: "🐶", label: "Dog" },
      { glyph: "🐼", label: "Panda" },
      { glyph: "🦊", label: "Fox" },
      { glyph: "🐰", label: "Bunny" },
      { glyph: "🐨", label: "Koala" },
      { glyph: "🦄", label: "Unicorn" },
      { glyph: "🐣", label: "Chick" },
      { glyph: "🌸", label: "Flower" },
      { glyph: "🍀", label: "Clover" },
      { glyph: "🦋", label: "Butterfly" },
      { glyph: "🧸", label: "Teddy" },
    ],
  },
  {
    id: "food",
    name: "🍕 Food & Fun",
    stickers: [
      { glyph: "🍕", label: "Pizza" },
      { glyph: "🍦", label: "Ice cream" },
      { glyph: "☕", label: "Coffee" },
      { glyph: "🍩", label: "Donut" },
      { glyph: "🍔", label: "Burger" },
      { glyph: "🥑", label: "Avocado" },
      { glyph: "🌮", label: "Taco" },
      { glyph: "🍓", label: "Berry" },
      { glyph: "🍹", label: "Cocktail" },
      { glyph: "🥞", label: "Pancakes" },
      { glyph: "🎂", label: "Cake" },
      { glyph: "🥐", label: "Croissant" },
    ],
  },
];

export const ALL_STICKER_GLYPHS = new Set<string>(
  STICKER_PACKS.flatMap((pack) => pack.stickers.map((s) => s.glyph))
);

export function StickerPicker({ onSelect }: Props) {
  const [activePackId, setActivePackId] = useState(STICKER_PACKS[0].id);

  const activePack = STICKER_PACKS.find((p) => p.id === activePackId) || STICKER_PACKS[0];

  return (
    <div className="flex h-[24rem] w-[23rem] flex-col overflow-hidden rounded-[2rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_94%,transparent)] p-4 shadow-[0_28px_80px_var(--glass-shadow)] backdrop-blur-[36px] sm:h-[25rem] sm:w-[25rem]">
      
      {/* Header with Title & Live Accent Glow */}
      <div className="relative mb-3 flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span className="grid size-6 place-items-center rounded-lg bg-[var(--accent-soft)] text-accent">
            <Sparkles size={14} />
          </span>
          <p className="text-xs font-black uppercase tracking-[.18em] text-foreground">
            ChitChat stickers
          </p>
        </div>
        <span className="size-2 rounded-full bg-accent shadow-[0_0_12px_var(--accent)]" />
      </div>

      {/* Horizontal Pack Selection Tabs */}
      <div className="silent-scroll mb-3.5 flex gap-1.5 overflow-x-auto border-b border-border/60 pb-2.5">
        {STICKER_PACKS.map((pack) => (
          <button
            key={pack.id}
            type="button"
            onClick={() => setActivePackId(pack.id)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all duration-150 ${
              activePackId === pack.id
                ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_30%,transparent)]"
                : "border border-border/50 bg-[var(--surface)] text-muted-fg hover:border-accent/40 hover:text-foreground"
            }`}
          >
            {pack.name}
          </button>
        ))}
      </div>

      {/* 4-Column Spacious Sticker Grid */}
      <div className="silent-scroll flex-1 overflow-y-auto pr-0.5">
        <div className="grid grid-cols-4 gap-2.5">
          {activePack.stickers.map((sticker) => (
            <button
              key={sticker.glyph + sticker.label}
              type="button"
              title={sticker.label}
              onClick={() => onSelect(sticker.glyph, sticker.label)}
              className="group grid aspect-square place-items-center rounded-2xl border border-[color-mix(in_oklch,var(--surface)_60%,transparent)] bg-[color-mix(in_oklch,var(--surface)_75%,transparent)] text-3xl shadow-[inset_0_1px_0_color-mix(in_oklch,white_40%,transparent)] transition-all duration-200 hover:scale-110 hover:border-accent hover:bg-[var(--accent-soft)] active:scale-95"
            >
              <span className="transition-transform duration-200 group-hover:scale-115 select-none">
                {sticker.glyph}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
