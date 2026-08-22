# ChitChat — Production Readiness Audit & Product Roadmap

Audit date: 2026-08-16 · Commit `88b65ce` · 22,636 lines across 221 tracked files

**Verification baseline (run by me, not assumed):**

| Check | Result |
| --- | --- |
| `pytest` | **254 passed, 1 warning** in 51s |
| `tsc --noEmit` | **clean** |
| `next build` | **succeeds**, 15 routes |
| `alembic upgrade head` on empty DB | succeeds; **18 tables, zero column drift** vs models |

The foundation is genuinely solid. The service/repository/router layering held up, visibility
scoping is still centralised, and the upload + SSRF hardening is real. What follows is what
stands between this and something shippable — every item below I reproduced myself.

---

# PART A — FINDINGS

## P0 — Ship-blockers

### A1. Production secrets are committed to git
**`backend/.env.production` is tracked.** `git ls-files` lists it. `.gitignore` covers `.env` and
`.env.*.local` but **not** `.env.production`.

```
L8:  JWT_SECRET_KEY=chitchat-super-secure-production-jwt-token-key-2026-xyz
L12: OTP_PEPPER=chitchat-production-otp-pepper-security-key-2026-abc
```

Anyone with repo read access can forge an access token for **any user**. The values are also
guessable-format strings, not CSPRNG output. This is the single worst finding.

**Fix:** `git rm --cached backend/.env.production`, add `.env.production` + `.env.*` (with a
`!.env.example` negation) to `.gitignore`, generate real secrets with
`secrets.token_urlsafe(64)`, inject via the host's secret manager. Because the secret is already
in git history, treat it as burned — rotating is mandatory, and history should be purged
(`git filter-repo`) before this repo is ever made public.

### A2. Polls are broken on every fresh deployment
Proven empirically. `alembic upgrade head` against an empty database produces:

```
messages.type CHECK -> CHECK (type IN ('text', 'image', 'file', 'voice', 'system'))
INSERT type='poll'  -> REJECTED: CHECK constraint failed: ck_messages_messagetype
```

`MessageType.POLL` exists in `app/models/enums.py:29`, but the `20260814_1200_pins_stars_polls`
migration only creates the `poll_votes` table — it never alters the enum CHECK. Your dev database
works because it predates the constraint; **a clean production DB will reject every poll.**

**Fix:** new migration using `batch_alter_table` to rebuild the constraint with `'poll'` included.
Add a test that inserts one row of every `MessageType` against a migrated DB, so enum drift can
never ship silently again.

### A3. WebSocket call signalling has no authorization at all
`backend/app/realtime/ws_router.py:99–149`. Two separate holes:

```python
# L123 — direct-to-user branch
if isinstance(to_user_id, str):
    await manager.send_to_user(to_user_id, event(event_type, ..., **payload))
    return                       # no membership check, no block check

# L136 — conversation branch
if isinstance(conversation_id, str):
    participant_ids = await ConversationRepository(db).active_participant_ids(conversation_id)
    for pid in participant_ids: ...   # sender is never verified as a participant
```

Any authenticated user can (a) ring **any** user in the system by id — bypassing blocking
entirely, which turns the block feature into decoration and creates a harassment vector; and
(b) inject fake incoming-call events into **any conversation they are not in**.

There is a third, subtler bug on the same lines: `event(event_type, fromUserId=..., **payload)`
spreads client-controlled payload into a call that already passes `fromUserId`. A client sending
`{"payload":{"fromUserId":"x"}}` triggers `TypeError: got multiple values for keyword argument`
inside the socket handler.

**Fix:** verify participation before routing; run the existing
`ContactService.assert_can_message()` for direct calls; whitelist the payload keys that may be
forwarded (`sdp`, `candidate`, `callType`, `muted`, `videoOn`) instead of spreading.

### A4. Pinned and starred lists bypass the visibility contract
`message_service.py:662` (`list_pinned`) and `:708` (`list_starred`) query their tables directly
and filter only `deleted_for_everyone`:

```python
if row.message and not row.message.deleted_for_everyone
```

They skip `not_expired()` and the `message_deletions` check. So a **disappearing message that has
expired stays readable forever if it was pinned**, and a message you deleted-for-yourself
reappears in your starred list.

`list_starred` is worse: it is cross-conversation and never re-checks participation, so **a
message you starred in a group you have since left or been removed from is still served to you.**

This is exactly the failure mode `visible_messages_for()` exists to prevent — and it is the third
read path to drift from it, which tells me the contract needs to be enforced structurally, not by
convention.

**Fix:** both methods compose `visible_messages_for(user_id)` with an `id.in_(...)` filter. Then
add a guard test that asserts every read path returns nothing for an expired/deleted/non-member
message — parameterised over pinned, starred, search, thread, and list-preview.

### A5. CORS accepts any `*.vercel.app` origin
`app/main.py:106` — `allow_origin_regex=r"^https://.*\.vercel\.app$"` combined with
`allow_credentials=True`. Anyone can deploy `evil-thing.vercel.app` and make authenticated
cross-origin requests with the victim's refresh cookie.

**Fix:** explicit origin allowlist from config. If preview deploys need it, pin the regex to your
own project prefix (`^https://chitchat-[a-z0-9-]+\.vercel\.app$`).

---

## P1 — Serious

### A6. Presence updates trigger a full conversation-list refetch, for every user
`RealtimeProvider.tsx:152` fires `vellum:conversationschanged` on `message.new`,
`message.updated`, `message.deleted`, **`presence.update`**, and every `conversation.*` event.
`ChatRail.tsx:118` listens and calls `loadConversations()` — a full `GET /conversations`.

Meanwhile `ConversationService.list_for_user()` (`conversation_service.py:144`) serialises each
conversation individually, and each `serialize()` issues separate `unread_count` and
`mention_count` queries.

Compound effect: one contact going online → every client refetches the whole list → each refetch
is `2N+1` queries. With 30 conversations and 20 contacts toggling presence during a normal
morning, this is thousands of queries and a visibly janky sidebar. **This is your #1 scaling
problem** and it will show up as lag long before user count does.

**Fix (three parts):** (1) presence should patch the existing item in state, never refetch —
`ChatRail:126` already has an `applyPresence` handler, so simply remove `presence.update` from the
refetch trigger; (2) batch unread/mention counts into one grouped query; (3) debounce the
remaining refetches (~300 ms trailing).

### A7. No client heartbeat — dead sockets look alive
`RealtimeProvider` declares `"ping"` in `ClientEventType` but never sends one. The backend answers
`ping` with `pong`; nothing ever asks. On mobile, NAT/carrier timeouts silently half-close sockets:
`readyState` stays `OPEN`, `onclose` never fires, and the user sits in a dead conversation with no
reconnect until they background and foreground the app.

**Fix:** 25 s ping interval, expect `pong` within 10 s, else force `socket.close()` to trigger the
existing backoff path.

> Note: the audit tool reported "reconnect does not reconcile" as critical. **That is wrong** —
> `RealtimeProvider.tsx:121` dispatches `vellum:realtime-reconnected` and
> `ConversationPane.tsx:320` bumps `reloadToken`, which refetches. Reconciliation works. I
> verified this before including it.

### A8. Access token in `localStorage`
`lib/api.ts:9,14`. Any XSS — including a future dependency compromise — exfiltrates a live bearer
token. The httpOnly refresh cookie you already have exists precisely so this isn't necessary.

**Fix:** hold the access token in a module variable; on boot, call `/auth/refresh` to mint one.
Cost is one request per cold load; benefit is that XSS can no longer steal a portable credential.

### A9. No rate limiting outside OTP
Uploads, message sends, poll votes, invite creation, invite joins and call signalling are all
unmetered. `POST /uploads` at 25 MB with no per-user quota is a trivial disk-fill.

**Fix:** a small dependency-injected limiter keyed by user id (in-process token bucket is fine at
this scale; Redis when you scale out). Suggested: uploads 20/min + 200 MB/day, messages 60/min,
invites 10/hour, call-start 10/min.

### A10. Message list is not virtualised
`ConversationPane.tsx:1214–1244` maps every message into the DOM. A 5,000-message thread mounts
5,000 subtrees; on mid-range Android this is seconds of jank and a probable OOM.

Compounding it: draft state lives in `ConversationPane` (`:43`), so **every keystroke re-renders
the entire thread**, and `MessageBubble` is not memoised.

**Fix:** `react-virtuoso` (handles reverse/anchored lists properly), move composer state into
`ConversationComposer`, wrap `MessageBubble` in `React.memo`.

### A11. Object URL leak in the voice recorder
`hooks/useAudioRecorder.ts:86` calls `URL.createObjectURL(blob)` and never revokes. Every voice
note permanently retains its blob. Long sessions grow unbounded.

**Fix:** `URL.revokeObjectURL` in `cancelRecording` and after send; also on unmount.

### A12. Failed sends vanish
`ConversationPane.tsx:603` removes the optimistic bubble on error and restores the draft. The
message disappears from the thread; if the user misses the banner they believe it sent. Users
must never have to wonder whether a message went out.

**Fix:** keep the bubble in a `failed` state with a retry affordance (the idempotent
`clientNonce` already makes retry safe).

### A13. `purge()` double-deletes attachments
The one test warning: `DELETE statement on table 'attachments' expected to delete 1 row(s); 0 were
matched`. `AttachmentService.purge()` deletes attachment rows explicitly while the ORM cascade
also removes them.

**Fix:** let the cascade own it, or `expunge` before delete. Then re-enable zero-warning CI.

---

## P2 — Health & hygiene

- **`ConversationPane.tsx` is 1,298 lines** doing messaging, calls, WebRTC, search, polls and six
  dialogs. Split into `useConversationMessages`, `useConversationCall`, `MessageList`,
  `CallLayer`, `ConversationDialogs`.
- **Inline imports inside methods** throughout `message_service.py` (`from sqlalchemy import
  select, desc` inside five different functions) — move to module scope.
- **11 new tests for 5 new features.** Calls, polls, invites, pins and stars are almost untested;
  every P0 above would have been caught by a test. Target: authorization test per new endpoint.
- **8 legacy redirect route files** (`(auth)/login` → `/auth/login`, `(app)/chat` → `/chats`).
  Harmless but two public URLs per screen; delete once nothing links to them.
- **`catch {}`** swallowing errors at `ConversationPane.tsx:172,756`.
- **No `AbortController`** in `lib/api.ts`; fast conversation switching can let a stale response
  overwrite fresh state.

---

# PART B — WHY IT DOESN'T FEEL PREMIUM

The glass work is competent — `.glass-panel` has a real top-light gradient, inner highlight and
diffused shadow, and light/dark are separately authored. The problem isn't the glass. It's these
five things, in order of impact:

### B1. Playfair Display is doing a job it cannot do
`layout.tsx:6` loads Playfair for **everything**, and `globals.css:76` sets it as the body font.
Playfair is a high-contrast Didone display serif. Its thin strokes disappear below ~16px, its
x-height is small, and it has no true UI weights. Every timestamp, badge, button label, menu item
and message bubble in your app is set in a typeface engineered for magazine headlines.

This one decision accounts for most of the "not premium" feeling. Premium products pair a
**display face for brand moments** with a **neutral grotesque for the interface** — SF Pro, Inter,
Geist. WhatsApp and Telegram both use system UI faces; the polish comes from the spacing, not the
letterforms.

**Fix:** keep Playfair for the wordmark, hero, empty states and section titles. Introduce a
variable grotesque (Inter Variable or Geist) for all UI and message text. Nothing else on this
list will move the needle as much.

### B2. There is no scale — for anything
Inventory of what `globals.css` actually defines: colours, 4 elevation levels, glass border/
toplight/shadow, one field shadow. That's it.

There is **no type scale, no spacing scale, no radius scale, no shadow scale, no blur scale, no
motion tokens.** Consequently components improvise, and the improvisation is visible:

- radii: `1rem`, `1.25rem`, `1.5rem`, `1.75rem`, `2rem`, `2.25rem`, `2.5rem`
- blurs: `28px`, `42px`, `56px`, `64px` with saturation `1.25`, `1.3`, `1.42`, `1.5`
- shadows: `0 20px 52px`, `0 28px 78px`, `0 18px 48px`, `0 24px 70px`, all single-layer
- tracking: `.12em`, `.14em`, `.18em`, `.28em`, `.46em`
- sizes: `text-[10px]`, `text-[10.5px]`, `text-[11px]` alongside Tailwind's scale

`welcome/page.tsx:33` uses `tracking-[.46em]` — nearly half an em of letter-spacing — next to
`leading-[.88]`. Individually defensible; together they read as unsystematic.

Real glass depth also requires **layered** shadows (a tight contact shadow + a wide ambient one).
Every surface here has exactly one, which is why they look flat-ish despite the blur.

### B3. Motion is decorative, not physical
`framer-motion` v13 is installed but there is no shared spring config; transitions are
`duration-150/200/300/500` with default easing, chosen ad hoc. Premium feel comes from *consistent
physics* — one spring for surfaces, one for micro-interactions, one for page transitions.

### B4. The background is a passive wallpaper
`AmbientBackground` correctly derives molten colours from the accent (`layout.tsx:42` writes
`--molten-color-1/2/3` from the accent hue — good), caps DPR/FPS, respects reduced-motion, and
pauses off-screen. But it never responds to anything. It doesn't settle when you scroll, brighten
on send, or shift when a call connects. It's wallpaper behind glass rather than a material the
interface sits in.

### B5. Empty and loading states are text
`"Opening conversation…"` (`ConversationPane.tsx:1107`), `"This is the beginning."` (`:1207`).
These are the moments a user judges craft, and they're bare strings. There are no glass skeletons
despite `Skeleton.tsx` existing.

---

# PART C — MOBILE

Diagnosed causes of "distorted / goes outside the screen":

| # | Cause | Where |
| --- | --- | --- |
| C1 | `html, body { overflow: hidden }` with no page-level scroll container | `globals.css:71` |
| C2 | `min-h-screen` / `h-screen` instead of `100dvh` — content sits under the URL bar and jumps when it hides | `(auth)/layout.tsx:6`, `CallRoomOverlay.tsx:148` |
| C3 | **Inputs below 16px cause iOS to auto-zoom the whole page on focus** — the classic "everything went off screen" | `NewConversationDialog.tsx:274,305,441` (`text-xs`), `GroupDetailsDialog.tsx:204,227` (`text-sm`), `GifPicker.tsx:140`, and `globals.css:292` (emoji search, `13px !important`) |
| C4 | Dialogs stay centred modals with 2.5–3rem margins; on a 360px screen that's ~15% of the width gone, and they never become bottom sheets | `NewConversationDialog.tsx:242`, `MediaGalleryDialog.tsx:161`, `GroupDetailsDialog.tsx:155`, `AccountSettingsDialog.tsx:118` |
| C5 | Safe-area insets applied only to the composer and rail header — not to dialogs, call overlay, or bottom-anchored actions | `ConversationComposer.tsx:130` ✓, `ChatRail.tsx:212` ✓, everywhere else ✗ |
| C6 | Touch targets of 24–36px against a 44px minimum | `ChatRail.tsx:218,219` (32px), `ConversationHeader.tsx:94` (36px), `:144,155` (32px), `ConversationComposer.tsx:189` (24px), `Button.tsx:26` (`sm` = 32px) |
| C7 | Missing `min-w-0` on flex children with text, so long names/URLs push containers wide | `NewConversationDialog.tsx:328`, `MediaGalleryDialog.tsx:349`, `GroupDetailsDialog.tsx:342` |
| C8 | `whitespace-nowrap` on a 3-tab row that cannot fit 360px | `NewConversationDialog.tsx:385,396,407` |
| C9 | Stacked `backdrop-filter` (28→64px) over a live WebGL shader, with no mobile blur budget | `globals.css` throughout |

C3 is very likely the specific thing you're seeing: iOS zooms on focus and never fully zooms back,
so every subsequent screen renders wider than the viewport.

---

# PART D — PRODUCT ROADMAP

You asked why someone would choose this over WhatsApp or Telegram. Honestly: **not for parity
features.** Network effects mean matching them is worthless. People switch for a *job those apps
do badly*. Three wedges are real, and they compound:

## Wedge 1 — "Nothing gets lost"
The universal complaint about group chat: important things scroll away.

1. **Threads inside conversations.** Reply-in-thread with a collapsed indicator. Telegram only has
   this in channels; WhatsApp has nothing. Single biggest quality-of-life win for busy groups.
2. **Message → Task.** Convert any message into a tracked item with assignee + due date, surfaced
   in a per-conversation "Open items" tray. Uses your existing pins/stars tables as a base.
3. **Remind me about this.** Long-press → snooze a message back to the top of your inbox later.
4. **Catch-up digest.** Open a noisy group after a day → a summarised "while you were away" card:
   decisions, questions aimed at you, links shared. (Local summarisation; see D-tech below.)
5. **Search that actually works.** Operators (`from:`, `has:link`, `has:file`, `before:`,
   `in:`), saved searches, and jump-to-context. Search is the most-used, worst-implemented feature
   in both incumbents.

## Wedge 2 — "Works when the network doesn't"
1. **True offline-first outbox.** IndexedDB queue + Service Worker; compose, react, and send
   offline, everything flushes on reconnect. Your `clientNonce` idempotency already makes this
   safe server-side — this is mostly client work, and it's the single strongest "feels native"
   signal.
2. **Installable PWA** with push notifications, app badge and share-target (share a photo from the
   OS straight into a chat).
3. **Progressive media.** Blurhash placeholders, thumbnail-first loading, tap-to-load-full on
   cellular.

## Wedge 3 — "Built for coordinating, not just chatting"
1. **Events with RSVP** — propose a time, collect yes/no/maybe, auto-post a summary. Every group
   does this badly in plain text today.
2. **Shared checklists** that live at the top of a conversation.
3. **Availability polls** (Doodle-style) as a first-class message type — you already have polls.
4. **Expense split** with running balances for trip/flatmate groups.

## Also worth doing (parity gaps that are cheap for you)
- **Voice note transcription** — huge accessibility and speed win; WhatsApp shipped it recently and
  people love it.
- **Scheduled send** and **self-destructing view-once media**.
- **Chat folders with rules** (auto-file by contact/keyword/group).
- **Multi-account + unified inbox.**
- **Edit history** (you store `is_edited`; expose the trail).
- **Full export** (JSON + readable HTML) — trust-builder and a real gap.

## Business tier (you said business-oriented)
Broadcast lists with per-recipient delivery stats, away messages, quick replies/canned responses,
contact labels and notes, and a lightweight shared inbox where several agents answer one number.
This is where money is, and it's mostly CRUD on top of what you already have.

## On AI, honestly
Summaries, smart replies and transcription are the highest-perceived-value additions here, but
they must not become "we shipped a chatbot". Two constraints I'd hold you to:
- **Local-first**: `faster-whisper` for transcription and a small local model for summarisation,
  running server-side on your own box. Optional BYO-key for a hosted model.
- **Explicitly opt-in per conversation**, never on by default, and never for E2EE-labelled chats —
  otherwise you contradict the privacy posture the product is built on.

---

# PART E — EXECUTION PLAN

**Phase 0 — Stop the bleeding (P0s).** Untrack + rotate secrets, poll enum migration, WS call
authorization, pinned/starred visibility, CORS allowlist. Regression test for each. *This must land
before any deploy.*

**Phase 1 — Design system v2.** Dual typeface; full token layer (type/space/radius/shadow/blur/
motion) in `@theme`; layered shadows; three glass tiers with a mobile blur budget; one spring
config; skeletons and real empty states. No feature work — purely the substrate.

**Phase 2 — Mobile.** `100dvh` everywhere, ≥16px inputs, safe-area insets globally, dialogs →
bottom sheets under `md`, 44px targets, `min-w-0` sweep, single-pane transitions. Verified at
360/390/430px.

**Phase 3 — Performance & robustness.** Virtualised thread, composer state isolation, memoised
bubbles, presence-patch instead of refetch, batched unread counts, heartbeat, AbortController,
failed-send retry, object-URL fix, rate limiting.

**Phase 4 — Decompose & test.** Break up `ConversationPane`; authorization tests for every new
endpoint; restore zero-warning CI.

**Phase 5+ — Features**, in wedge order: threads → search operators → offline outbox/PWA →
transcription → tasks/reminders → events/checklists → business tier.

Phases 0–3 are what turn this from a project into a product. Phases 5+ are what make people
choose it.

---

## What I need from you before I start

1. **Phase order** — I recommend 0 → 1 → 2 → 3. Say the word and I'll start at 0.
2. **Typography** — do you accept a dual-typeface system (Playfair for display, a grotesque for
   UI)? This is the highest-leverage visual change and I don't want to make it unilaterally.
3. **Feature picks** — from Part D, which 3–4 do you actually want built? I'd argue threads,
   offline outbox + PWA, voice transcription, and search operators.
4. **AI policy** — local models only, or is a BYO-key hosted option acceptable?
