/**
 * Haptic feedback — the most under-used premium signal on the web.
 *
 * `navigator.vibrate` is a no-op on desktop and on iOS Safari (which does not
 * expose it), so this is felt only on Android/PWA, and only after a user gesture.
 * Every call is guarded and wrapped, so it is always safe to fire from any handler.
 * Keep the durations short: a premium tap is a hint, not a buzz.
 */

type HapticPattern = "tap" | "success" | "warn";

const PATTERNS: Record<HapticPattern, number | number[]> = {
  tap: 8,
  success: [10, 40, 14],
  warn: [22, 60, 22],
};

export function haptic(pattern: HapticPattern = "tap"): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(PATTERNS[pattern]);
  } catch {
    /* Some browsers throw when called outside a user gesture; a missed buzz is fine. */
  }
}
