/**
 * One motion vocabulary for the whole app.
 *
 * Components used to hand-write `transition={{ duration: .55 }}` inline, so speed
 * and feel drifted from screen to screen. These presets mirror the CSS motion
 * tokens in globals.css (--ease-*, --dur-*) so the framer-motion surfaces and the
 * pure-CSS ones move in the same language.
 *
 * Guidance:
 *   spring.surface -> panels, sheets, anything that settles into place
 *   spring.micro   -> small controls, toggles, badges
 *   spring.sheet   -> bottom sheets / drawers, a touch softer so drag feels heavy
 */

import type { Transition, Variants } from "framer-motion";
import { haptic } from "@/lib/haptics";

export const spring = {
  surface: { type: "spring", stiffness: 420, damping: 34, mass: 0.9 },
  micro: { type: "spring", stiffness: 600, damping: 30 },
  sheet: { type: "spring", stiffness: 340, damping: 36 },
} satisfies Record<string, Transition>;

export const duration = {
  fast: 0.14,
  base: 0.22,
  slow: 0.36,
} as const;

export const easeOutQuart = [0.165, 0.84, 0.44, 1] as const;
export const easeStandard = [0.2, 0, 0, 1] as const;

/** Fade + rise. The default entrance for content blocks. */
export const rise: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: duration.base, ease: easeOutQuart } },
  exit: { opacity: 0, y: 8, transition: { duration: duration.fast, ease: easeStandard } },
};

/** Scale + fade, for cards, popovers and dialogs. */
export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.96 },
  show: { opacity: 1, scale: 1, transition: spring.surface },
  exit: { opacity: 0, scale: 0.97, transition: { duration: duration.fast } },
};

/** A message bubble arriving: springs up from just below with a hint of scale. */
export const bubbleIn: Variants = {
  hidden: { opacity: 0, y: 14, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1, transition: spring.surface },
};

/** Bottom sheet: slides from the bottom edge, drag-dismiss friendly. */
export const sheetUp: Variants = {
  hidden: { y: "100%" },
  show: { y: 0, transition: spring.sheet },
  exit: { y: "100%", transition: { duration: duration.base, ease: easeStandard } },
};

/**
 * Stagger container for lists (conversation rows, member lists). Children use
 * `rise`; the parent orchestrates the cascade.
 */
export const staggerContainer = (stagger = 0.04): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: stagger } },
});

/**
 * Acknowledge a send, on every channel the device offers: the ambient background
 * brightens briefly (visual) and the device taps (tactile). Fired the moment an
 * optimistic message is added. The pulse is listened for in AmbientBackground; the
 * haptic is a no-op on desktop and iOS. Both are no-ops on the server.
 */
export function pulseBackground(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("vellum:pulse"));
  haptic("tap");
}
