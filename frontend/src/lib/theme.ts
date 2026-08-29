export type ThemePreset = {
  name: string;
  color: string;
};

export type ThemeMode = "light" | "dark" | "system";

export const themePresets: ThemePreset[] = [
  { name: "Violet", color: "#5227FF" },
  { name: "Orchid", color: "#D946EF" },
  { name: "Rose", color: "#F43F7D" },
  { name: "Tangerine", color: "#F97316" },
  { name: "Citron", color: "#B5A800" },
  { name: "Jade", color: "#10B981" },
  { name: "Tide", color: "#06B6D4" },
  { name: "Cobalt", color: "#2563EB" },
];

function clamp(value: number) { return Math.max(0, Math.min(255, Math.round(value))); }
function toHex(value: number) { return clamp(value).toString(16).padStart(2, "0"); }

export function hslFromHex(hex: string) {
  const value = hex.replace("#", "");
  const red = parseInt(value.slice(0, 2), 16) / 255;
  const green = parseInt(value.slice(2, 4), 16) / 255;
  const blue = parseInt(value.slice(4, 6), 16) / 255;
  const max = Math.max(red, green, blue); const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2; const delta = max - min;
  if (delta === 0) return { hue: 0, saturation: 0, lightness };
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue = max === red ? ((green - blue) / delta) % 6 : max === green ? (blue - red) / delta + 2 : (red - green) / delta + 4;
  hue = Math.round(hue * 60); if (hue < 0) hue += 360;
  return { hue, saturation, lightness };
}

export function hexFromHsl(hue: number, saturation: number, lightness: number) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const segment = hue / 60; const x = chroma * (1 - Math.abs((segment % 2) - 1));
  const [red, green, blue] = segment < 1 ? [chroma, x, 0] : segment < 2 ? [x, chroma, 0] : segment < 3 ? [0, chroma, x] : segment < 4 ? [0, x, chroma] : segment < 5 ? [x, 0, chroma] : [chroma, 0, x];
  const match = lightness - chroma / 2;
  return `#${toHex((red + match) * 255)}${toHex((green + match) * 255)}${toHex((blue + match) * 255)}`.toUpperCase();
}

function relativeLuminance(hex: string) {
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((channel) => parseInt(channel, 16) / 255).map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}

export function applyAccent(hex: string) {
  const valid = /^#[\dA-F]{6}$/i.test(hex) ? hex.toUpperCase() : themePresets[0].color;
  const { hue, saturation } = hslFromHex(valid);
  const root = document.documentElement.style;
  root.setProperty("--accent", valid);
  root.setProperty("--accent-fg", relativeLuminance(valid) > .38 ? "#101015" : "#FFFFFF");
  root.setProperty("--molten-color-1", valid);
  // The shader receives a single-hue triad: base, luminous tint, and bright highlight.
  // No preset colour survives this derivation when a user chooses another accent.
  root.setProperty("--molten-color-2", hexFromHsl(hue, Math.max(.22, saturation * .78), .72));
  root.setProperty("--molten-color-3", hexFromHsl(hue, Math.max(.08, saturation * .38), .94));
  localStorage.setItem("accent_hex", valid);
  window.dispatchEvent(new CustomEvent("vellum:accentchange"));
  return valid;
}

export type BackgroundMode = "metal" | "world" | "chocolate" | "headphone";

export const isVideoBackground = (mode: string | null | undefined): boolean => {
  return mode === "world" || mode === "chocolate" || mode === "headphone" || mode === "scroll";
};

export function resolvedTheme(mode: ThemeMode) {
  if (typeof window !== "undefined" && isVideoBackground(localStorage.getItem("background_mode"))) {
    return "dark";
  }
  if (mode !== "system") return mode;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyThemeMode(mode: ThemeMode) {
  const isVideoBg = typeof window !== "undefined" && isVideoBackground(localStorage.getItem("background_mode"));
  const applied = isVideoBg ? "dark" : resolvedTheme(mode);
  document.documentElement.dataset.theme = applied;
  localStorage.setItem("theme_mode", mode);
  // Keep the resolved value for the small pre-hydration script in RootLayout.
  localStorage.setItem("theme", applied);
  window.dispatchEvent(new CustomEvent("vellum:themechange", { detail: { mode, applied } }));
  return applied;
}

export function getStoredBackgroundMode(): BackgroundMode {
  if (typeof window === "undefined") return "metal";
  const stored = localStorage.getItem("background_mode");
  if (stored === "scroll") return "world";
  if (stored === "world" || stored === "chocolate" || stored === "headphone") {
    return stored;
  }
  return "metal";
}

export function applyBackgroundMode(mode: BackgroundMode): BackgroundMode {
  const applied: BackgroundMode =
    mode === "world" || mode === "chocolate" || mode === "headphone" ? mode : "metal";
  if (typeof document !== "undefined") {
    document.documentElement.dataset.backgroundMode = applied;
  }
  if (typeof window !== "undefined") {
    const wasVideo = isVideoBackground(localStorage.getItem("background_mode"));
    const isNowVideo = isVideoBackground(applied);
    localStorage.setItem("background_mode", applied);

    if (isNowVideo) {
      if (!wasVideo) {
        const currentMode = (localStorage.getItem("theme_mode") as ThemeMode) || "system";
        localStorage.setItem("saved_metal_theme_mode", currentMode);
      }
      applyThemeMode("dark");
    } else {
      const prevMode = (localStorage.getItem("saved_metal_theme_mode") as ThemeMode) || "system";
      applyThemeMode(prevMode);
    }
    window.dispatchEvent(new CustomEvent("vellum:backgroundchange", { detail: { mode: applied } }));
  }
  return applied;
}

export function applyReducedMotion(reduceMotion: boolean) {
  document.documentElement.dataset.reduceMotion = String(reduceMotion);
  localStorage.setItem("reduce_motion", String(reduceMotion));
  window.dispatchEvent(new CustomEvent("vellum:motionchange", { detail: { reduceMotion } }));
}

