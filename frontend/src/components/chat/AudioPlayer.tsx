"use client";

import { useEffect, useRef, useState, useId } from "react";
import { Play, Pause } from "lucide-react";
import { mediaUrl } from "@/lib/api";

export function AudioPlayer({ url, waveform, durationMs, mine }: { url: string; waveform: number[] | null; durationMs: number | null; mine: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const animationRef = useRef<number | null>(null);
  const clipId = useId();

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (playing) {
      audioRef.current.pause();
    } else {
      audioRef.current.play().catch(console.error);
    }
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnded = () => {
      setPlaying(false);
      setProgress(0);
    };

    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);

    return () => {
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
    };
  }, []);

  useEffect(() => {
    const updateProgress = () => {
      if (audioRef.current && playing) {
        setProgress(audioRef.current.currentTime / (audioRef.current.duration || 1));
        animationRef.current = requestAnimationFrame(updateProgress);
      }
    };
    if (playing) {
      animationRef.current = requestAnimationFrame(updateProgress);
    } else if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
    }
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [playing]);

  const fallbackDuration = durationMs ? durationMs : 0;
  const displaySecs = playing && audioRef.current ? Math.floor(audioRef.current.currentTime) : Math.floor(fallbackDuration / 1000);

  return (
    <div className={`flex w-64 items-center gap-3 rounded-2xl border px-3 py-2 ${mine ? "border-[color-mix(in_oklch,var(--accent-fg)_35%,transparent)] bg-[color-mix(in_oklch,var(--accent-strong)_20%,transparent)]" : "border-border bg-[var(--surface-strong)]"}`}>
      <audio ref={audioRef} src={mediaUrl(url)} preload="none" />
      
      <button type="button" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"} className={`grid size-9 shrink-0 place-items-center rounded-full transition-transform active:scale-95 ${mine ? "bg-accent-fg text-accent" : "bg-accent text-accent-fg"}`}>
        {playing ? <Pause size={18} className="fill-current" /> : <Play size={18} className="fill-current ml-0.5" />}
      </button>

      <div className="flex flex-1 flex-col gap-1 overflow-hidden">
        <div className="h-6 w-full opacity-80 relative">
           <svg className="size-full absolute inset-0" preserveAspectRatio="none" viewBox="0 0 100 100">
              <clipPath id={clipId}>
                 <rect x="0" y="0" width={`${progress * 100}%`} height="100" />
              </clipPath>
              <polyline
                fill="none"
                stroke={mine ? "var(--accent-fg)" : "currentColor"}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.3}
                points={waveform?.length ? waveform.map((val, i) => `${(i / Math.max(1, waveform.length - 1)) * 100},${100 - val * 100}`).join(" ") : "0,50 100,50"}
              />
              <polyline
                fill="none"
                stroke={mine ? "var(--accent-fg)" : "currentColor"}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                clipPath={`url(#${clipId})`}
                points={waveform?.length ? waveform.map((val, i) => `${(i / Math.max(1, waveform.length - 1)) * 100},${100 - val * 100}`).join(" ") : "0,50 100,50"}
              />
           </svg>
        </div>
        <span className={`text-[10px] font-mono font-semibold tracking-tighter ${mine ? "text-[color-mix(in_oklch,var(--accent-fg)_80%,transparent)]" : "text-muted-fg"}`}>
          {Math.floor(displaySecs / 60)}:{(displaySecs % 60).toString().padStart(2, "0")}
        </span>
      </div>
    </div>
  );
}
