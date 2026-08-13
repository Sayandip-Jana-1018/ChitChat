"use client";

import { useEffect, useState, useCallback } from "react";
import { Download, Link2, Minimize2, RotateCw, X, ZoomIn, ZoomOut, ChevronLeft, ChevronRight } from "lucide-react";
import { mediaUrl } from "@/lib/api";

export type LightboxMedia = {
  url: string;
  originalFilename?: string;
  kind?: "image" | "video";
};

type Props = {
  items: LightboxMedia[];
  initialIndex?: number;
  open: boolean;
  onClose: () => void;
};

export function LightboxViewer({ items, initialIndex = 0, open, onClose }: Props) {
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setCurrentIndex(initialIndex);
      setZoom(1);
      setRotation(0);
    }
  }, [open, initialIndex]);

  const currentMedia = items[currentIndex];

  const handleNext = useCallback(() => {
    if (items.length <= 1) return;
    setCurrentIndex((prev) => (prev + 1) % items.length);
    setZoom(1);
    setRotation(0);
  }, [items.length]);

  const handlePrev = useCallback(() => {
    if (items.length <= 1) return;
    setCurrentIndex((prev) => (prev - 1 + items.length) % items.length);
    setZoom(1);
    setRotation(0);
  }, [items.length]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") handleNext();
      else if (e.key === "ArrowLeft") handlePrev();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose, handleNext, handlePrev]);

  if (!open || !currentMedia) return null;

  const resolvedUrl = mediaUrl(currentMedia.url);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(resolvedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Media Lightbox"
      className="fixed inset-0 z-[400] flex flex-col items-center justify-between bg-black/85 p-4 backdrop-blur-2xl transition-all duration-300 animate-in fade-in"
    >
      {/* Top Bar */}
      <header className="flex w-full max-w-5xl items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-5 py-3 shadow-[0_16px_40px_rgba(0,0,0,0.5)] backdrop-blur-3xl">
        <div className="min-w-0 flex-1 pr-4">
          <p className="truncate text-sm font-bold text-white/90">
            {currentMedia.originalFilename || "Media preview"}
          </p>
          {items.length > 1 && (
            <p className="text-xs font-semibold text-white/60">
              {currentIndex + 1} of {items.length}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyLink}
            aria-label="Copy media link"
            className="grid size-9 place-items-center rounded-xl border border-white/10 bg-white/5 text-white/80 transition hover:bg-white/15 hover:text-white"
          >
            <Link2 size={16} />
          </button>
          <a
            href={resolvedUrl}
            download={currentMedia.originalFilename || "download"}
            target="_blank"
            rel="noreferrer"
            aria-label="Download media"
            className="grid size-9 place-items-center rounded-xl border border-white/10 bg-white/5 text-white/80 transition hover:bg-white/15 hover:text-white"
          >
            <Download size={16} />
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close lightbox"
            className="grid size-9 place-items-center rounded-xl border border-white/15 bg-white/10 text-white transition hover:bg-white/20 active:scale-95"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      {/* Main Viewport */}
      <div className="relative flex min-h-0 w-full flex-1 items-center justify-center p-4">
        {items.length > 1 && (
          <button
            type="button"
            onClick={handlePrev}
            aria-label="Previous media"
            className="absolute left-4 z-10 grid size-12 place-items-center rounded-full border border-white/15 bg-black/40 text-white/90 shadow-xl backdrop-blur-xl transition hover:scale-110 hover:bg-black/70 hover:text-white"
          >
            <ChevronLeft size={24} />
          </button>
        )}

        <div
          className="flex size-full items-center justify-center overflow-hidden transition-transform duration-200"
          style={{
            transform: `scale(${zoom}) rotate(${rotation}deg)`,
          }}
        >
          {currentMedia.kind === "video" || currentMedia.url.endsWith(".mp4") || currentMedia.url.endsWith(".webm") ? (
            <video
              src={resolvedUrl}
              controls
              autoPlay
              className="max-h-[75vh] max-w-[85vw] rounded-2xl shadow-2xl"
            />
          ) : (
            <img
              src={resolvedUrl}
              alt={currentMedia.originalFilename || "Media item"}
              className="max-h-[75vh] max-w-[85vw] rounded-2xl object-contain shadow-2xl select-none"
            />
          )}
        </div>

        {items.length > 1 && (
          <button
            type="button"
            onClick={handleNext}
            aria-label="Next media"
            className="absolute right-4 z-10 grid size-12 place-items-center rounded-full border border-white/15 bg-black/40 text-white/90 shadow-xl backdrop-blur-xl transition hover:scale-110 hover:bg-black/70 hover:text-white"
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>

      {/* Bottom Floating Controls */}
      <footer className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/5 px-4 py-2 shadow-[0_16px_40px_rgba(0,0,0,0.5)] backdrop-blur-3xl">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
          aria-label="Zoom out"
          className="grid size-8 place-items-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white"
        >
          <ZoomOut size={16} />
        </button>
        <span className="min-w-[3.5rem] text-center text-xs font-mono text-white/70">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
          aria-label="Zoom in"
          className="grid size-8 place-items-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white"
        >
          <ZoomIn size={16} />
        </button>
        <div className="h-4 w-px bg-white/15" />
        <button
          type="button"
          onClick={() => setRotation((r) => (r + 90) % 360)}
          aria-label="Rotate"
          className="grid size-8 place-items-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white"
        >
          <RotateCw size={16} />
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setRotation(0);
          }}
          aria-label="Reset view"
          className="grid size-8 place-items-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white"
        >
          <Minimize2 size={16} />
        </button>
        {copied && (
          <span className="ml-2 rounded-lg bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-400">
            Link copied!
          </span>
        )}
      </footer>
    </div>
  );
}
