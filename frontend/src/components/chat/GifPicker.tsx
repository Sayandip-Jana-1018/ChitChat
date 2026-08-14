"use client";

import { useState, useEffect } from "react";
import { LoaderCircle, Search, Sparkles, X } from "lucide-react";

type Props = {
  onSelect: (url: string, title?: string) => void;
  onClose?: () => void;
  embedded?: boolean;
};

const CATEGORIES = [
  { id: "trending", label: "🔥 Trending" },
  { id: "reactions", label: "😂 Reactions" },
  { id: "love", label: "💖 Love" },
  { id: "hype", label: "🎉 Hype" },
  { id: "vibes", label: "✨ Vibes" },
  { id: "dance", label: "💃 Dance" },
  { id: "anime", label: "🌸 Anime" },
  { id: "cats", label: "🐱 Cats" },
];

const CURATED_GIFS: Record<string, Array<{ id: string; url: string; title: string }>> = {
  trending: [
    { id: "t1", url: "https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif", title: "Party celebration" },
    { id: "t2", url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif", title: "Excited dance" },
    { id: "t3", url: "https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif", title: "Mind blown" },
    { id: "t4", url: "https://media.giphy.com/media/26AHONQ79FdWZhAI0/giphy.gif", title: "Applause cheering" },
    { id: "t5", url: "https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif", title: "Cool shades" },
    { id: "t6", url: "https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif", title: "Laughing out loud" },
  ],
  reactions: [
    { id: "r1", url: "https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif", title: "Laughing" },
    { id: "r2", url: "https://media.giphy.com/media/l4pTfx2qLszoacZRS/giphy.gif", title: "Surprised" },
    { id: "r3", url: "https://media.giphy.com/media/26ufdipQqU2lhNA4g/giphy.gif", title: "Crying tears" },
    { id: "r4", url: "https://media.giphy.com/media/d3mlE7uhX8KFgEmY/giphy.gif", title: "Think smart" },
    { id: "r5", url: "https://media.giphy.com/media/3o7qDSOvfaCO9b3MlO/giphy.gif", title: "Thumbs up" },
    { id: "r6", url: "https://media.giphy.com/media/11ISwbgGL28Ehy/giphy.gif", title: "Confused look" },
  ],
  love: [
    { id: "l1", url: "https://media.giphy.com/media/26BRv0ThflsHCqDrG/giphy.gif", title: "Heart sparkles" },
    { id: "l2", url: "https://media.giphy.com/media/3o7TKoWXm3okO1kgHC/giphy.gif", title: "Sending love" },
    { id: "l3", url: "https://media.giphy.com/media/l0HlMG1W4DzbGzgNi/giphy.gif", title: "Big hug" },
    { id: "l4", url: "https://media.giphy.com/media/3oEjHV0z8S7WM4MwnK/giphy.gif", title: "Sweet kiss" },
  ],
  hype: [
    { id: "h1", url: "https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif", title: "Confetti" },
    { id: "h2", url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif", title: "Victory dance" },
    { id: "h3", url: "https://media.giphy.com/media/26AHONQ79FdWZhAI0/giphy.gif", title: "Standing ovation" },
    { id: "h4", url: "https://media.giphy.com/media/g9582DNuQppxC/giphy.gif", title: "Cheers toast" },
  ],
  vibes: [
    { id: "v1", url: "https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif", title: "Sunset vibe" },
    { id: "v2", url: "https://media.giphy.com/media/l0MYEquz8f888B2Sc/giphy.gif", title: "Chilling out" },
    { id: "v3", url: "https://media.giphy.com/media/3o7rc0qU6b5dUmpJ6M/giphy.gif", title: "Neon glow" },
  ],
  dance: [
    { id: "d1", url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif", title: "Groove" },
    { id: "d2", url: "https://media.giphy.com/media/3o7qE1YN7aBOFPRw8E/giphy.gif", title: "Disco moves" },
    { id: "d3", url: "https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif", title: "Celebration dance" },
  ],
  anime: [
    { id: "a1", url: "https://media.giphy.com/media/11ISwbgGL28Ehy/giphy.gif", title: "Anime wow" },
    { id: "a2", url: "https://media.giphy.com/media/d3mlE7uhX8KFgEmY/giphy.gif", title: "Anime sparkle" },
    { id: "a3", url: "https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif", title: "Anime laugh" },
  ],
  cats: [
    { id: "c1", url: "https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif", title: "Typing cat" },
    { id: "c2", url: "https://media.giphy.com/media/mlvseq9yvZhba/giphy.gif", title: "Cute kitten" },
    { id: "c3", url: "https://media.giphy.com/media/3o6Zt481isNVuQI1l6/giphy.gif", title: "Cat vibes" },
  ],
};

export function GifPicker({ onSelect, onClose, embedded = false }: Props) {
  const [activeCategory, setActiveCategory] = useState("trending");
  const [searchQuery, setSearchQuery] = useState("");
  const [results, setResults] = useState<Array<{ id: string; url: string; title: string }>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setResults(CURATED_GIFS[activeCategory] || CURATED_GIFS.trending);
      setLoading(false);
      return;
    }

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `https://api.giphy.com/v1/gifs/search?api_key=dc6zaTOxFJmzC&q=${encodeURIComponent(
            searchQuery
          )}&limit=16&rating=g`
        );
        if (res.ok) {
          const json = await res.json();
          const items = (json.data || []).map((item: any) => ({
            id: item.id,
            url: item.images?.fixed_height?.url || item.images?.original?.url,
            title: item.title || searchQuery,
          }));
          if (items.length > 0) {
            setResults(items);
            setLoading(false);
            return;
          }
        }
      } catch {
        // fallback
      }

      // Filter local fallback
      const q = searchQuery.toLowerCase();
      const allLocal = Object.values(CURATED_GIFS).flat();
      const matched = allLocal.filter((g) => g.title.toLowerCase().includes(q));
      setResults(matched.length ? matched : CURATED_GIFS.trending);
      setLoading(false);
    }, 280);

    return () => clearTimeout(timer);
  }, [searchQuery, activeCategory]);

  return (
    <div
      className={
        embedded
          ? "flex h-[400px] w-[348px] flex-col overflow-hidden bg-transparent p-1"
          : "flex h-[25rem] w-[23rem] flex-col overflow-hidden rounded-[2rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_94%,transparent)] p-4 shadow-[0_28px_80px_var(--glass-shadow)] backdrop-blur-[36px] sm:h-[26rem] sm:w-[26rem]"
      }
    >
      
      {/* Search Input Bar */}
      <div className="relative mb-3">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-fg" size={15} />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search all GIFs…"
          className="vellum-field h-10 w-full rounded-2xl pl-10 pr-9 text-xs font-semibold outline-none placeholder:text-muted-fg"
          autoFocus
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            className="absolute right-2.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Category Pills */}
      {!searchQuery && (
        <div className="silent-scroll mb-3 flex gap-1.5 overflow-x-auto border-b border-border/60 pb-2.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all duration-150 ${
                activeCategory === cat.id
                  ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_30%,transparent)]"
                  : "border border-border/50 bg-[var(--surface)] text-muted-fg hover:border-accent/40 hover:text-foreground"
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      )}

      {/* GIF Grid Area */}
      <div className="silent-scroll flex-1 overflow-y-auto pr-0.5">
        {loading ? (
          <div className="flex size-full flex-col items-center justify-center text-xs text-muted-fg">
            <LoaderCircle className="mb-2 animate-spin text-accent" size={24} />
            Finding GIFs…
          </div>
        ) : results.length === 0 ? (
          <div className="flex size-full flex-col items-center justify-center text-xs text-muted-fg">
            No GIFs found. Try another search.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {results.map((gif) => (
              <button
                key={gif.id}
                type="button"
                onClick={() => onSelect(gif.url, gif.title)}
                className="group relative aspect-video overflow-hidden rounded-2xl border border-border/70 bg-black/15 shadow-sm transition-all duration-200 hover:scale-[1.03] hover:border-accent hover:shadow-md active:scale-95"
              >
                <img
                  src={gif.url}
                  alt={gif.title}
                  loading="lazy"
                  className="size-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
                <span className="absolute bottom-1.5 left-2 right-2 truncate text-[10.5px] font-bold text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                  {gif.title}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
