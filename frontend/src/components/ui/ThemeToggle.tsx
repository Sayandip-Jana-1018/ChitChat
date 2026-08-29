"use client";

import { Check, Film, Moon, Palette, Sparkles, Sun, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type UserSettings } from "@/lib/api";
import {
  applyAccent,
  applyBackgroundMode,
  applyReducedMotion,
  applyThemeMode,
  getStoredBackgroundMode,
  hexFromHsl,
  hslFromHex,
  resolvedTheme,
  themePresets,
  type BackgroundMode,
  type ThemeMode,
} from "@/lib/theme";

type Hsl = { hue: number; saturation: number; lightness: number };

export function ThemeToggle() {
  // Browser preferences are deliberately read after hydration. Rendering a stable
  // first icon avoids React comparing a server-side default against localStorage.
  const [themeMode, setThemeMode] = useState<ThemeMode>("system");
  const [resolvedMode, setResolvedMode] = useState<"light" | "dark">("light");
  const [bgMode, setBgMode] = useState<BackgroundMode>("metal");
  const [accent, setAccent] = useState(themePresets[0].color);
  const [custom, setCustom] = useState<Hsl>(() => hslFromHex(themePresets[0].color));
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const storedAccent = localStorage.getItem("accent_hex") ?? themePresets[0].color;
      const storedMode = localStorage.getItem("theme_mode");
      const nextMode: ThemeMode = storedMode === "light" || storedMode === "dark" || storedMode === "system" ? storedMode : "system";
      setThemeMode(nextMode);
      setResolvedMode(resolvedTheme(nextMode));
      setAccent(storedAccent);
      setCustom(hslFromHex(storedAccent));
      setBgMode(getStoredBackgroundMode());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let active = true;
    void api<UserSettings>("/users/me/settings").then((settings) => {
      if (!active) return;
      setColor(settings.accentHex, false);
      setThemeMode(settings.themeMode);
      setResolvedMode(applyThemeMode(settings.themeMode));
      applyReducedMotion(settings.reduceMotion);
    }).catch(() => undefined);
    return () => { active = false; };
  // Settings are account-owned; an unauthenticated welcome page simply falls
  // back to the instantaneous local preference until sign-in completes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function closeOnOutside(event: MouseEvent) { if (!popoverRef.current?.contains(event.target as Node)) setOpen(false); }
    document.addEventListener("pointerdown", closeOnOutside);
    return () => document.removeEventListener("pointerdown", closeOnOutside);
  }, []);

  function setColor(color: string, persist = true) {
    const valid = applyAccent(color);
    setAccent(valid);
    setCustom(hslFromHex(valid));
    if (persist) void api<UserSettings>("/users/me/settings", { method: "PATCH", body: JSON.stringify({ accentHex: valid, accentName: "Custom" }) }).catch(() => undefined);
  }

  function setChannel(channel: keyof Hsl, value: number) {
    const next = { ...custom, [channel]: value };
    setCustom(next);
    setColor(hexFromHsl(next.hue, next.saturation, next.lightness));
  }

  const themeModeRef = useRef<ThemeMode>(themeMode);
  themeModeRef.current = themeMode;

  function toggleTheme() {
    if (bgMode === "scroll") return;
    const next: ThemeMode = resolvedMode === "dark" ? "light" : "dark";
    setThemeMode(next);
    setResolvedMode(applyThemeMode(next));
    void api<UserSettings>("/users/me/settings", { method: "PATCH", body: JSON.stringify({ themeMode: next }) }).catch(() => undefined);
  }

  function handleBackgroundModeChange(mode: BackgroundMode) {
    const applied = applyBackgroundMode(mode);
    setBgMode(applied);
    if (applied === "scroll") {
      setResolvedMode("dark");
    } else {
      setResolvedMode(resolvedTheme(themeModeRef.current));
    }
  }

  useEffect(() => {
    function syncSettings(event: Event) {
      const frame = (event as CustomEvent<{ type?: string; payload?: { settings?: UserSettings } }>).detail;
      const settings = frame?.type === "settings.updated" ? frame.payload?.settings : undefined;
      if (!settings) return;
      setColor(settings.accentHex, false);
      setThemeMode(settings.themeMode);
      setResolvedMode(applyThemeMode(settings.themeMode));
      applyReducedMotion(settings.reduceMotion);
    }

    function syncBackground(event: Event) {
      const customEvent = event as CustomEvent<{ mode?: BackgroundMode }>;
      if (customEvent.detail?.mode) {
        setBgMode(customEvent.detail.mode);
        if (customEvent.detail.mode === "scroll") {
          setResolvedMode("dark");
        } else {
          setResolvedMode(resolvedTheme(themeModeRef.current));
        }
      }
    }

    window.addEventListener("vellum:realtime", syncSettings);
    window.addEventListener("vellum:backgroundchange", syncBackground);
    return () => {
      window.removeEventListener("vellum:realtime", syncSettings);
      window.removeEventListener("vellum:backgroundchange", syncBackground);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={popoverRef} className="relative z-[120] flex items-center gap-1 sm:gap-1 pointer-events-auto">
    <button type="button" onClick={() => setOpen((value) => !value)} className="grid size-8 sm:size-9 touch-manipulation place-items-center rounded-full text-foreground transition active:scale-95 border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] shadow-sm hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)]" aria-label="Choose theme colour" aria-expanded={open}><Palette size={17} /></button>
    <button
      type="button"
      onClick={toggleTheme}
      disabled={bgMode === "scroll"}
      title={bgMode === "scroll" ? "Cinematic scroll is locked to Dark mode" : "Toggle theme"}
      className={`grid size-8 sm:size-9 touch-manipulation place-items-center rounded-full text-foreground transition active:scale-95 border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] shadow-sm hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] ${
        bgMode === "scroll" ? "opacity-50 cursor-not-allowed" : ""
      }`}
      aria-label="Toggle theme"
    >
      {resolvedMode === "dark" ? <Sun size={17} /> : <Moon size={17} />}
    </button>
    {open && (
      <div className="theme-popover absolute right-0 top-[calc(100%+12px)] z-[200] w-[min(calc(100vw-2rem),22rem)] overflow-hidden p-5 text-center shadow-[0_32px_80px_var(--glass-shadow)] animate-in fade-in zoom-in-95 font-sans">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,color-mix(in_oklch,var(--accent)_10%,transparent),transparent_48%)]" />
        <div className="relative">
          <div className="mb-4">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="absolute right-0 top-0 grid size-8 touch-manipulation place-items-center rounded-lg text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground"
              aria-label="Close colour picker"
            >
              <X size={16} />
            </button>
            <span className="mx-auto grid size-10 place-items-center rounded-2xl border border-border bg-[var(--surface-strong)] text-accent shadow-[0_10px_24px_color-mix(in_oklch,var(--accent)_18%,transparent)]">
              <Palette size={18} />
            </span>
            <p className="mt-3 text-base font-black tracking-tight">Theme & Atmosphere</p>
            <p className="mx-auto mt-1 max-w-[16rem] text-xs leading-5 text-muted-fg">
              Customize your canvas backdrop and luminous accent palette.
            </p>
          </div>

          {/* Dual Toggling Center-Aligned Background Options: Metal vs Scroll */}
          <div className="mb-5 flex flex-col items-center">
            <div className="relative inline-flex w-full max-w-[16rem] items-center justify-center rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-1 shadow-[inset_0_1px_0_var(--glass-toplight)] backdrop-blur-xl">
              <button
                type="button"
                onClick={() => handleBackgroundModeChange("metal")}
                aria-pressed={bgMode === "metal"}
                className={`flex-1 relative flex items-center justify-center gap-2 rounded-xl py-2 px-3 text-xs font-black tracking-wide transition-all duration-300 active:scale-95 ${
                  bgMode === "metal"
                    ? "bg-accent text-accent-fg shadow-[0_4px_16px_color-mix(in_oklch,var(--accent)_36%,transparent)]"
                    : "text-muted-fg hover:text-foreground hover:bg-[color-mix(in_oklch,var(--surface-strong)_60%,transparent)]"
                }`}
              >
                <Sparkles size={14} className={bgMode === "metal" ? "animate-pulse" : ""} />
                <span>Metal</span>
              </button>
              <button
                type="button"
                onClick={() => handleBackgroundModeChange("scroll")}
                aria-pressed={bgMode === "scroll"}
                className={`flex-1 relative flex items-center justify-center gap-2 rounded-xl py-2 px-3 text-xs font-black tracking-wide transition-all duration-300 active:scale-95 ${
                  bgMode === "scroll"
                    ? "bg-accent text-accent-fg shadow-[0_4px_16px_color-mix(in_oklch,var(--accent)_36%,transparent)]"
                    : "text-muted-fg hover:text-foreground hover:bg-[color-mix(in_oklch,var(--surface-strong)_60%,transparent)]"
                }`}
              >
                <Film size={14} className={bgMode === "scroll" ? "animate-pulse" : ""} />
                <span>Scroll</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2.5">
            {themePresets.map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() => setColor(preset.color)}
                aria-label={`${preset.name} theme`}
                className="theme-swatch group relative grid aspect-square touch-manipulation place-items-center transition duration-200 hover:-translate-y-0.5 hover:scale-105 active:scale-95"
              >
                <span
                  className="size-8 rounded-xl shadow-[0_8px_18px_color-mix(in_oklch,var(--foreground)_20%,transparent)]"
                  style={{ background: preset.color }}
                />
                {accent === preset.color && (
                  <span className="absolute inset-0 grid place-items-center rounded-2xl bg-[color-mix(in_oklch,var(--foreground)_18%,transparent)] text-[var(--accent-fg)]">
                    <Check size={16} />
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="theme-custom mt-5 p-3 text-left">
            <div className="flex items-center gap-3">
              <span className="size-9 rounded-xl border border-border shadow-sm" style={{ background: accent }} />
              <span className="flex-1">
                <span className="block text-sm font-bold">Custom colour</span>
                <code className="mt-0.5 block text-xs font-normal text-muted-fg">{accent}</code>
              </span>
            </div>
            <div className="mt-4 space-y-3">
              <label className="block text-[11px] font-semibold uppercase tracking-[.12em] text-muted-fg">
                Hue
                <input
                  type="range"
                  min="0"
                  max="360"
                  value={custom.hue}
                  onChange={(event) => setChannel("hue", Number(event.target.value))}
                  className="vellum-range mt-1.5 w-full"
                />
              </label>
              <label className="block text-[11px] font-semibold uppercase tracking-[.12em] text-muted-fg">
                Saturation
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={custom.saturation}
                  onChange={(event) => setChannel("saturation", Number(event.target.value))}
                  className="vellum-range mt-1.5 w-full"
                />
              </label>
              <label className="block text-[11px] font-semibold uppercase tracking-[.12em] text-muted-fg">
                Light
                <input
                  type="range"
                  min="0.18"
                  max="0.82"
                  step="0.01"
                  value={custom.lightness}
                  onChange={(event) => setChannel("lightness", Number(event.target.value))}
                  className="vellum-range mt-1.5 w-full"
                />
              </label>
            </div>
          </div>
        </div>
      </div>
    )}
  </div>;
}
