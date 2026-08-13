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
      { glyph: "💎", label: "Gem" },
    ],
  },
  {
    id: "hype",
    name: "🚀 Hype & Energy",
    stickers: [
      { glyph: "🚀", label: "Rocket to moon" },
      { glyph: "⚡", label: "Lightning" },
      { glyph: "💥", label: "Boom" },
      { glyph: "🏆", label: "Winner" },
      { glyph: "👑", label: "Royalty" },
      { glyph: "🥳", label: "Party face" },
      { glyph: "💃", label: "Dance" },
      { glyph: "🕺", label: "Groove" },
      { glyph: "🎸", label: "Rock on" },
      { glyph: "💯", label: "Hundred" },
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
    ],
  },
  {
    id: "cute",
    name: "🐱 Cute & Friends",
    stickers: [
      { glyph: "🐱", label: "Cat" },
      { glyph: "🐶", label: "Doggo" },
      { glyph: "🐼", label: "Panda" },
      { glyph: "🦊", label: "Fox" },
      { glyph: "🐰", label: "Bunny" },
      { glyph: "🐨", label: "Koala" },
      { glyph: "🦄", label: "Unicorn" },
      { glyph: "🐣", label: "Chirp" },
      { glyph: "🌸", label: "Cherry blossom" },
      { glyph: "🍀", label: "Lucky clover" },
    ],
  },
  {
    id: "food",
    name: "🍕 Food & Fun",
    stickers: [
      { glyph: "🍕", label: "Pizza" },
      { glyph: "🍦", label: "Ice cream" },
      { glyph: "☕", label: "Coffee time" },
      { glyph: "🍩", label: "Donut" },
      { glyph: "🍔", label: "Burger" },
      { glyph: "🥑", label: "Avocado" },
      { glyph: "🌮", label: "Taco" },
      { glyph: "🍓", label: "Strawberry" },
      { glyph: "🍹", label: "Cocktail" },
      { glyph: "🍿", label: "Popcorn" },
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
    <div className="flex h-80 w-72 flex-col overflow-hidden rounded-[1.65rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface)_70%,transparent)] p-3.5 shadow-[0_24px_70px_color-mix(in_oklch,var(--glass-shadow)_85%,transparent)] ring-1 ring-[color-mix(in_oklch,var(--surface)_50%,transparent)] backdrop-blur-[32px]">
      <div className="relative mb-2 flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <Sparkles size={14} className="text-accent" />
          <p className="text-[11px] font-black uppercase tracking-[.18em] text-foreground">
            ChitChat stickers
          </p>
        </div>
        <span className="size-1.5 rounded-full bg-accent shadow-[0_0_12px_var(--accent)]" />
      </div>

      {/* Pack Selection Tabs */}
      <div className="silent-scroll mb-3 flex gap-1 overflow-x-auto border-b border-border/60 pb-2">
        {STICKER_PACKS.map((pack) => (
          <button
            key={pack.id}
            type="button"
            onClick={() => setActivePackId(pack.id)}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold transition ${
              activePackId === pack.id
                ? "bg-accent text-accent-fg shadow-sm"
                : "bg-[var(--surface)] text-muted-fg hover:text-foreground"
            }`}
          >
            {pack.name}
          </button>
        ))}
      </div>

      {/* Stickers Grid */}
      <div className="silent-scroll flex-1 overflow-y-auto">
        <div className="grid grid-cols-3 gap-2">
          {activePack.stickers.map((sticker) => (
            <button
              key={sticker.glyph + sticker.label}
              type="button"
              title={sticker.label}
              onClick={() => onSelect(sticker.glyph, sticker.label)}
              className="group grid aspect-square place-items-center rounded-2xl border border-[color-mix(in_oklch,var(--surface)_56%,transparent)] bg-[color-mix(in_oklch,var(--surface-strong)_50%,transparent)] text-3xl shadow-[inset_0_1px_0_color-mix(in_oklch,white_35%,transparent)] transition-all duration-200 hover:scale-110 hover:border-accent hover:bg-[var(--accent-soft)] active:scale-95"
            >
              <span className="transition-transform group-hover:scale-110">{sticker.glyph}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
