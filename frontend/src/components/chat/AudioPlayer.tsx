"use client";

import { useEffect, useRef, useState, useId } from "react";
import { Play, Pause } from "lucide-react";
import { mediaUrl } from "@/lib/api";

export function AudioPlayer({ url, waveform, durationMs, mine }: { url: string; waveform: number[] | null; durationMs: number | null; mine: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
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

  const cycleSpeed = () => {
    const nextRate = playbackRate === 1 ? 1.5 : playbackRate === 1.5 ? 2 : 1;
    setPlaybackRate(nextRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate;
    }
  };

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!audioRef.current || !audioRef.current.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audioRef.current.currentTime = clickRatio * audioRef.current.duration;
    setProgress(clickRatio);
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
    <div className={`flex w-72 items-center gap-3 rounded-2xl border px-3.5 py-2.5 ${mine ? "border-[color-mix(in_oklch,var(--accent-fg)_35%,transparent)] bg-[color-mix(in_oklch,var(--accent-strong)_20%,transparent)]" : "border-border bg-[var(--surface-strong)]"}`}>
      <audio ref={audioRef} src={mediaUrl(url)} preload="none" />
      
      <button type="button" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"} className={`grid size-9 shrink-0 place-items-center rounded-full transition-transform active:scale-95 shadow-md ${mine ? "bg-accent-fg text-accent" : "bg-accent text-accent-fg"}`}>
        {playing ? <Pause size={18} className="fill-current" /> : <Play size={18} className="fill-current ml-0.5" />}
      </button>

      <div className="flex flex-1 flex-col gap-1 overflow-hidden">
        <div
          onClick={handleWaveformClick}
          className="h-6 w-full opacity-80 relative cursor-pointer group"
          title="Click to seek"
        >
           <svg className="size-full absolute inset-0 transition-transform group-hover:scale-y-110" preserveAspectRatio="none" viewBox="0 0 100 100">
              <clipPath id={clipId}>
                 <rect x="0" y="0" width={`${progress * 100}%`} height="100" />
              </clipPath>
              <polyline
                fill="none"
                stroke={mine ? "var(--accent-fg)" : "currentColor"}
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.25}
                points={waveform?.length ? waveform.map((val, i) => `${(i / Math.max(1, waveform.length - 1)) * 100},${100 - val * 100}`).join(" ") : "0,50 100,50"}
              />
              <polyline
                fill="none"
                stroke={mine ? "var(--accent-fg)" : "currentColor"}
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                clipPath={`url(#${clipId})`}
                points={waveform?.length ? waveform.map((val, i) => `${(i / Math.max(1, waveform.length - 1)) * 100},${100 - val * 100}`).join(" ") : "0,50 100,50"}
              />
           </svg>
        </div>
        <div className="flex items-center justify-between">
          <span className={`text-[10px] font-mono font-semibold tracking-tighter ${mine ? "text-[color-mix(in_oklch,var(--accent-fg)_80%,transparent)]" : "text-muted-fg"}`}>
            {Math.floor(displaySecs / 60)}:{(displaySecs % 60).toString().padStart(2, "0")}
          </span>
          <button
            type="button"
            onClick={cycleSpeed}
            className={`rounded-md px-1.5 py-0.5 text-[9px] font-mono font-bold transition active:scale-95 ${
              mine
                ? "bg-white/20 text-white hover:bg-white/30"
                : "bg-foreground/10 text-foreground hover:bg-foreground/20"
            }`}
            title="Toggle playback speed"
          >
            {playbackRate}x
          </button>
        </div>
      </div>
    </div>
  );
}
