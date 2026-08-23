# ChitChat — Product & Design Plan (Phase 3+)

Written 2026-08-24 against commit `293e165`. Supersedes the forward-looking half of
`PRODUCT-PLAN.md`; the audit findings there remain the reference for anything not
yet ticked off below.

---

# PART A — WHERE THE PROJECT ACTUALLY IS

Verified, not assumed:

| Check | Result |
| --- | --- |
| `pytest` | **292 passed, 0 warnings** (up from 254, and `-W error` is now enforced) |
| `tsc --noEmit` | clean |
| `next build` | clean, 15 routes |

## Done and verified ✅

**Phase 0 — Docker.** Entrypoint runs `alembic upgrade head` before uvicorn binds;
compose split into a demo profile (works on clone) and a production overlay that
cannot boot misconfigured; named volumes; non-root container user.

**Phase 1 — P0 security & correctness.** All of it:
- `.env.production` untracked, `.gitignore` switched to deny-all-then-allow, secrets
  rotated, and `validate_production_safety()` wired back into `lifespan` — the
  auth bypass (`ENVIRONMENT=production` + `DEV_FIXED_OTP=123456` + a committed
  signing key) is closed and covered by 11 tests.
- Poll enum migration, plus a test that inserts every `MessageType` against a
  migrated DB so enum drift can't silently ship again.
- Call signalling moved into `CallService.relay_signal` with participation,
  directed-target and blocking gates plus a payload allowlist — 13 tests.
- `list_pinned` / `list_starred` funnelled through `visible_messages_for()`, with
  the left-group semantics made explicit rather than accidental.
- `purge()` double-delete fixed; warnings are now errors.
- CORS regex replaced with a config-driven allowlist.
- `create_all` and the destructive boot-time tombstone `DELETE` removed from
  `lifespan`, with `ast`-based tests that fail if either returns.

**Phase 2 — Design system v2 & mobile.** Dual typeface (Inter for UI, Playfair
promoted to a deliberate `.font-display`); radius / shadow / duration / easing /
blur / tracking token scales; glass tiers with a mobile blur budget; background
reactivity; `100dvh` everywhere (`h-screen` count is now zero); safe-area insets;
bottom sheets under 768px; 44px tap targets; a global 16px input floor.

## Not started ❌

**Phase 3 — P1 hardening.** Grepped for every marker; none present:

| Item | Status |
| --- | --- |
| WebSocket heartbeat (`lastPong`) | absent |
| `AbortController` in fetch effects | absent |
| `revokeObjectURL` (voice-note leak) | absent |
| Failed-send retry (`deliveryState`) | absent |
| Message list virtualisation | absent |
| `React.memo` on `MessageBubble` | absent |
| Rate limiting | absent |
| Batched unread counts (N+1) | absent |
| Presence fan-out storm | **still live** — `RealtimeProvider.tsx:152` still refetches the whole conversation list on every `presence.update` |

**Two token scales missing from Phase 2:** `--text-*` and `--space-*` are still at
zero. Radii, shadows and motion got scales; type and spacing did not — so font
sizes and padding are still improvised per component. That's the largest remaining
source of visual inconsistency, and Part C fixes it first.

**Also:** `.claude/` is untracked and should be added to `.gitignore`.

## The uncomfortable point

**Phase 3 is not optional decoration — it is a prerequisite for "premium".**

A $50k interface that drops frames is a cheap interface. Right now, typing in the
composer re-renders every message bubble (draft state lives in the 1,298-line
`ConversationPane`, and `MessageBubble` isn't memoised), a long thread mounts every
message into the DOM, and one contact coming online makes every connected client
refetch its entire conversation list at 2N+1 queries. On a mid-range Android that
is visible, and no amount of glass fixes it.

**My recommendation: Phase 3 lands first, or interleaved with Part C.** It is
roughly a week of work and everything after it feels better for it.

---

# PART B — WHAT ACTUALLY MAKES SOMEONE SWITCH

An honest starting position: **nobody switches messenger for a feature list.**
WhatsApp's moat is that everyone you know is already on it. Telegram's is speed plus
communities. Competing head-on loses.

What does work, historically:

1. **A group migrates together** for a *specific purpose* — a team, a class, a club,
   a family trip. The unit of adoption is the group, not the person.
2. **You become the second app** used alongside WhatsApp for that purpose, and the
   purpose grows.
3. **You do one job so obviously better** that leaving it costs something.

So the strategy is not "match WhatsApp". It is: **be the best app in the world for a
group of people trying to get something done together** — and let ordinary chat be
excellent as table stakes.

## The wedge: groups where nothing gets lost

The universal, specific failure of WhatsApp groups: *information dies in the
scroll.* Decisions, dates, links, files, who's bringing what, who agreed to what.
Everyone has scrolled up hunting for an address someone sent last Tuesday.

### B1. Conversation Canvas — the one feature to build

Every conversation gets a persistent side panel (desktop), tab (tablet), or
pull-up sheet (phone) containing the conversation's *durable state*:

- **Decisions** — promote any message to a decision with one tap; it lives at the top forever
- **Tasks** — assignee + due date, with an open-items count in the header
- **Files & links** — auto-collected from the thread, searchable, never re-scrolled-for
- **Dates** — events created from the thread, with RSVP
- **Notes** — a shared scratchpad per conversation

This is the difference between a chat app and a place where a group's work lives.
Neither WhatsApp nor Telegram has anything like it, and it's the reason a group
would move and *stay* moved — because after two weeks their canvas is worth more
than their message history.

It also builds cleanly on what exists: pins, stars and polls are already modelled;
the canvas is largely a new read surface plus two small tables.

### B2. Supporting cast (in build order)

1. **Threads** — reply-in-thread with a collapsed indicator. The single biggest
   quality-of-life win for a busy group, and a prerequisite for the canvas staying
   uncluttered.
2. **Catch-up** — open a noisy group after a day and get a summarised card:
   decisions made, questions aimed at you, links shared, what you missed. Local
   summarisation, opt-in per conversation, never on for chats labelled E2EE.
3. **Search with operators** — `from:`, `has:link`, `has:file`, `before:`, `in:`,
   saved searches, jump-to-context. Search is the most-used and worst-implemented
   feature in both incumbents.
4. **Voice-note transcription** — `faster-whisper` server-side, opt-in. High
   perceived magic, genuine accessibility win.
5. **Scheduled send, snooze, and "remind me about this"** — turning a message into a
   future obligation is something neither incumbent does well.
6. **Events + RSVP + availability polls** — every group does this badly in plain
   text today.

### B3. Trust as a product feature

- **Per-chat lock** via WebAuthn (Face ID / Touch ID / Windows Hello) — a locked
  conversation behind biometrics in a *web app* reads as genuinely premium and is
  entirely doable.
- **View-once media**, and per-chat auto-delete after N days (you already have
  disappearing).
- **Full export** — JSON plus readable HTML. A real gap in both incumbents, and it
  signals "your data is yours", which is the whole brand.

---

# PART C — PWA REALITY CHECK

You asked for PWA-first. It can be excellent, but be clear-eyed about the ceiling,
because it determines which features are worth building.

| Capability | Android / Desktop | iOS (installed to Home Screen) |
| --- | --- | --- |
| Install / standalone | Full | Full, 16.4+ |
| Web Push notifications | Full | **Only when installed**, user must add manually |
| Background Sync (send queued while closed) | Yes | **No** |
| Background audio / call keep-alive | Partial | **No** |
| Storage | Generous | ~50 MB–1 GB, evictable |
| Share target (share a photo into a chat) | Yes | No |

**Consequences for the plan:**

1. **Do not bet the product on calls.** A PWA cannot hold a call in the background
   on iOS. Keep calls as an in-app, foreground feature and stop there.
2. **Do bet on the outbox.** Compose offline, queue in IndexedDB, flush on
   reconnect. On iOS the flush happens on next foreground rather than in the
   background — still dramatically better than a failed send, and your
   `UNIQUE(sender_id, client_nonce)` constraint already makes replay safe.
3. **Installation is a funnel, not a checkbox.** An iOS user who doesn't install
   gets no notifications at all. Design a genuine, well-timed install prompt
   (after first successful conversation, not on page load) with a short
   "Add to Home Screen" walkthrough for iOS.
4. **Be honest in the UI** about what notifications will and won't do per platform.

The PWA work itself: manifest, maskable icons, service worker (app-shell cache +
offline fallback), Web Push with self-generated VAPID keys, badge API for unread,
and `share_target` on Android.

---

# PART D — WHAT "$50,000 UI" ACTUALLY MEANS

Not more effects. Expensive-looking interfaces are *consistent, fast, and
considerate*. Concretely, in priority order:

## D1. Finish the token layer (the missing half)

**Fluid type scale** using `clamp()` so one scale serves phone→desktop without
breakpoint soup:

```
--text-2xs … --text-3xl, plus --display-sm / --display-lg
```
paired with the tracking scale that already exists (tighter as size grows). Then
sweep the arbitrary values — `text-[10px]`, `text-[10.5px]`, `text-[11px]` — onto
the scale.

**Spacing scale** on a 4px base, and the same sweep for `p-2.5` / `gap-1.5` /
`px-3.5`. Rhythm is what the eye reads as "designed" even when it can't name why.

**Tabular numerals** wherever digits change in place: timestamps, call duration,
unread badges, poll percentages. Inter has them; without `font-variant-numeric:
tabular-nums` a running call timer visibly jitters.

## D2. Motion choreography

Tokens exist; a *system* doesn't. Define three intents and use only those:

- **Enter/exit** — sheets and dialogs, spring, 340/36
- **Micro** — buttons, toggles, reactions, 600/30, ≤140ms
- **Transition** — route and pane changes, shared-element where possible

Add: staggered list entrance (30ms apart, first paint only), a spring on message
send, skeleton→content crossfade rather than a swap, and **haptics on mobile** via
`navigator.vibrate` for send / long-press / swipe-commit. Haptics are the single
most under-used premium signal on the web.

## D3. Gestures (phone)

- **Swipe right on a bubble → reply** (the WhatsApp muscle memory)
- **Swipe left on a conversation row → archive / mute**
- **Long-press → contextual action sheet** with haptic
- **Pull-to-refresh** on the conversation list
- **Pinch-zoom** in the lightbox
- **Edge-swipe back** from a thread

## D4. Craft details that read as expensive

- Focus rings on `:focus-visible` only (currently `:focus`, so mouse clicks flash a ring)
- Optical alignment of icons inside buttons (icons sit ~0.5px high against text)
- Real bubble tails on the last message of a group, none on the rest
- Avatar presence ring rather than a corner dot
- Hover-reveal message toolbar on desktop, long-press sheet on mobile — never both
- Empty states with a purpose-drawn glyph, a display-face line, and exactly one action
- Skeletons shaped like the content they replace (alternating bubble widths)
- A density toggle (comfortable / compact) in Appearance
- `content-visibility: auto` on off-screen message groups

## D5. Command palette (⌘K)

Fuzzy jump to conversations, people, settings and actions. It is the clearest
possible signal that an app is built for people who use it all day, and it costs
very little — `cmdk` plus your existing search endpoint.

---

# PART E — THREE FORM FACTORS

The current app is desktop two-pane, collapsing to single-pane on phone. That's
correct as far as it goes, but tablet is unaddressed and phone lacks native-feeling
navigation.

### Phone (< 768px) — primary
- **Bottom tab bar**: Chats · Calls · Canvas · Settings. Thumb-reachable; replaces
  the top-heavy rail. This is the single biggest phone-feel change available.
- Single pane with slide transitions and edge-swipe back
- Composer pinned above the safe area, growing to ~5 lines then scrolling
- Sheets for everything modal (done)
- FAB for new conversation
- Long-press + swipe as primary interactions

### Tablet (768–1279px)
- **Two pane**: list (320px) + thread, both always visible in landscape
- Portrait: list collapses to an overlay drawer
- Sheets become **centred dialogs or popovers** — a bottom sheet on a 1024px screen
  looks like a phone app stretched
- Canvas opens as a right-side overlay panel

### Desktop (≥ 1280px)
- **Three pane**: nav rail (72px) + conversation list (340px) + thread, with the
  Canvas as an optional fourth panel
- Keyboard-first: ⌘K palette, `⌘↑/↓` conversation switching, `/` to search,
  `Esc` to close, `↑` to edit last message
- Hover states, tooltips with shortcut hints, multi-select with shift-click
- Drag-and-drop file upload with a full-pane drop target

Implementation note: express these as **three layout shells** driven by a single
`useBreakpoint` hook, not as scattered `md:` utilities. The current approach will
not survive a third layout.

---

# PART F — PROPOSED SEQUENCE

| Phase | Content | Why here |
| --- | --- | --- |
| **3** | P1 hardening: presence storm, batched counts, heartbeat, AbortController, object-URL leak, failed-send retry, rate limiting | Premium requires fast. Cheapest wins available. |
| **4** | Decompose `ConversationPane`; virtualise the thread; memoise bubbles; composer state isolation | Unblocks everything after it; kills typing lag |
| **5** | Token layer completion (type + spacing), motion choreography, craft pass (D4), command palette | The visual step-change |
| **6** | Three-shell responsive rebuild + gestures + haptics | The phone-feel step-change |
| **7** | PWA: manifest, service worker, offline outbox, Web Push, install funnel | Makes it an app, not a website |
| **8** | Threads → Conversation Canvas → Catch-up → search operators | The reason to switch |
| **9** | Transcription, scheduled send, per-chat lock, export | Depth and trust |

Phases 3–4 are correctness and speed. 5–6 are what you can *see*. 7 makes it
installable. 8 is the product thesis. If time is short, 3 → 4 → 5 → 8 is the
highest-value path, and 6 can be folded into 5.

---

## Decisions I need from you

1. **Do you accept Phase 3 first?** I'd rather not paint a room with a hole in the
   floor, but it's your call and I'll build in whatever order you want.
2. **Is the Conversation Canvas the thesis?** It's the one idea here I'd genuinely
   stake the product on. If it doesn't excite you, say so and I'll propose
   alternatives before we invest in it.
3. **Bottom tab bar on phone** — it's a visible departure from Signal's layout, and
   your original brief said keep Signal's IA. That brief is superseded, but I want
   explicit agreement before restructuring navigation.
4. **AI scope** — Catch-up and transcription both want a local model
   (`faster-whisper` + a small summariser, ~1–2GB in the image). Acceptable, or
   should I design for BYO-key hosted models instead?
