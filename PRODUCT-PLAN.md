# ChitChat — Implementation Plan

Companion to `AUDIT-AND-ROADMAP.md`. That document says **what is wrong and why**. This one says
**exactly how to fix it**, file by file, in the order it should be done.

Every file reference below was verified against commit `88b65ce`. Line numbers will drift as you
edit — treat them as "look here", not gospel.

**Ground rule for the whole plan:** everything runs through Docker. No step assumes a local venv
or local `node_modules`. See §0 for the Docker workflow that makes that true.

---

## Table of contents

- [§0 — Docker workflow (do this first)](#0)
- [§1 — P0 Security](#1)
- [§2 — P0 Correctness](#2)
- [§3 — P1 Backend hardening](#3)
- [§4 — P1 Frontend correctness](#4)
- [§5 — Design System v2](#5)
- [§6 — Mobile overhaul](#6)
- [§7 — Decompose `ConversationPane` + virtualise](#7)
- [§8 — Feature roadmap](#8)
- [§9 — Phasing, verification, definition of done](#9)

---

<a id="0"></a>
## §0 — Docker workflow (do this first)

Everything downstream depends on being able to run tests and a dev server without local tooling.

### 0.1 What to verify before touching anything

Three questions, answered by reading `docker-compose.yml`, `backend/Dockerfile`,
`frontend/Dockerfile`:

1. **Do migrations run on container start?** Look for `alembic upgrade head` in an entrypoint or
   command. If it is missing, §2.1's migration will never apply in production and polls stay
   broken. The original design had a `MIGRATE_AND_SEED_ON_BOOT` flag in `backend/.env.example` —
   check whether the entrypoint honours it.
2. **Are the SQLite file and `UPLOAD_DIR` on named volumes?** If they are on the container
   filesystem, every `docker compose up --build` wipes all accounts and uploads. You need
   something like:
   ```yaml
   volumes:
     chitchat-data:
     chitchat-uploads:
   ```
   mounted at the directory holding `chitchat.db` and at `UPLOAD_DIR`.
3. **Are secrets inline in `docker-compose.yml`?** Your history has
   `fix(docker): set production OTP_PEPPER` — so probably yes. That file is tracked, which makes
   it the same problem as §1.1.

### 0.2 Add a dev override

Create `docker-compose.dev.yml` (do not modify the production compose):

- backend service: bind-mount `./backend:/app`, command `uvicorn app.main:app --reload --host 0.0.0.0`
- frontend service: bind-mount `./frontend:/app` plus an anonymous volume for
  `/app/node_modules` (so the container's install is not shadowed by the host), command
  `pnpm dev`
- Set `WATCHPACK_POLLING=true` / `CHOKIDAR_USEPOLLING=true` on the frontend service — file
  watching across the Windows/Linux boundary is unreliable without it.

Run with `docker compose -f docker-compose.yml -f docker-compose.dev.yml up`.

Without this, every UI change in §5–§7 costs a full image rebuild, and the design work becomes
impractical.

### 0.3 Commands you will use for the rest of this plan

```
docker compose run --rm backend pytest -q
docker compose run --rm backend alembic upgrade head
docker compose run --rm backend alembic revision -m "..."
docker compose run --rm frontend pnpm tsc --noEmit
docker compose run --rm frontend pnpm build
```

Once these work, delete `backend/.venv` and `frontend/node_modules` locally. They were only ever
my audit harness.

### 0.4 Add a fresh-clone smoke test

The stated goal is "anyone clones the repo and it works". Prove it:

```
git clone <repo> /tmp/clone-test && cd /tmp/clone-test
cp backend/.env.example backend/.env      # must be sufficient to boot
docker compose up --build
```

Expected: migrations apply, seed runs on an empty DB, app reachable, login as a seeded user with
OTP `123456`. If any step needs a manual fix, that fix belongs in the repo. Re-run this at the end
of every phase — it is the single check that catches "works on my machine" regressions.

---

<a id="1"></a>
## §1 — P0 Security

### 1.1 Secrets out of git, and rotated

**Theory.** A secret committed to git is compromised permanently, because history is distributed.
Removing the file in a new commit does nothing — `git log -p` still has it. Rotation is
non-negotiable; history rewriting is what makes the repo safe to publish.

**Steps.**

1. `git rm --cached backend/.env.production` (keeps your local copy, removes it from tracking).
2. In `.gitignore`, the current block is:
   ```
   .env
   .env.local
   .env.*.local
   !.env.example
   ```
   Replace with a deny-all-then-allow pattern so no future variant slips through:
   ```
   .env
   .env.*
   !.env.example
   ```
3. Also check `docker-compose.yml` for inline `JWT_SECRET_KEY` / `OTP_PEPPER` / `DEV_FIXED_OTP`.
   Move them to `env_file: ./backend/.env` and document the required keys in
   `backend/.env.example`.
4. Generate real values:
   ```
   docker compose run --rm backend python -c "import secrets; print(secrets.token_urlsafe(64))"
   ```
   One for `JWT_SECRET_KEY`, one for `OTP_PEPPER`. The current values
   (`chitchat-super-secure-production-jwt-token-key-2026-xyz`) are human-patterned strings, not
   entropy — they would fall to a targeted guess.
5. **Rotating `JWT_SECRET_KEY` invalidates every existing session.** Expected and fine — all
   clients get a 401, hit `/auth/refresh`, fail, and are routed to login. Verify that path
   actually lands on the login screen rather than an error state.
6. **Rotating `OTP_PEPPER` invalidates in-flight OTP codes.** Harmless; they expire in 10 minutes.
7. Purge history before the repo is public: `git filter-repo --path backend/.env.production
   --invert-paths`. This rewrites every commit hash — coordinate if anyone else has a clone.
8. `settings.validate_production_safety()` in `app/core/config.py` already refuses to boot
   production on placeholder secrets. Extend `_INSECURE_DEFAULTS` with the two burned values so
   the app physically cannot start with them again.

**Verify.** `git log --all --full-history -- backend/.env.production` returns nothing.
`docker compose run --rm backend env | grep -i secret` shows the new value.

### 1.2 WebSocket call-signalling authorization

**File:** `backend/app/realtime/ws_router.py:99–149`.

**Theory.** Everything else in this backend routes through a service that performs an
authorization check first. Call signalling was wired directly into the socket router and skipped
that layer entirely. The fix is not to bolt a check onto the router — it is to make call signalling
go through a service like every other mutation, so it inherits the same discipline.

**Steps.**

1. Move the routing logic out of `ws_router.py` into `app/services/call_service.py` (which already
   exists at 134 lines) as `CallService.relay_signal(...)`.
2. At the top of that method, enforce three gates in order:
   - **Participation.** `ConversationRepository.get_participant(conversation_id, sender_id)` must
     return a row with `left_at IS NULL`. Otherwise return silently — do not error, because an
     error response confirms the conversation exists.
   - **Direct-target membership.** For the `to_user_id` branch (currently `:123–133`), the target
     must be an active participant of the same `conversation_id`. Remove the ability to address a
     bare user id with no conversation context — that is the harassment vector.
   - **Blocking.** Call `ContactService.assert_can_message(sender_id=..., recipient_id=...)` for
     direct conversations. It already exists and raises the right typed errors; for a socket,
     catch and drop rather than propagate.
3. **Stop spreading client payload.** Lines `:130` and `:146` do
   `event(event_type, fromUserId=..., fromUser=..., **payload)`. Replace with an explicit
   allowlist:
   ```python
   SIGNAL_KEYS = {"sdp", "candidate", "callType", "muted", "videoOn", "callId"}
   safe = {k: v for k, v in payload.items() if k in SIGNAL_KEYS}
   ```
   This kills two bugs at once: the spoofing surface, and the `TypeError: got multiple values for
   keyword argument 'fromUserId'` crash a client can trigger by including that key.
4. Cap SDP/candidate payload size (say 64 KB) before relaying — an unbounded relayed blob is a
   cheap amplification vector.

**Tests to add** in `backend/tests/test_calls.py`:
- non-participant sending `call.start` for a conversation → target receives nothing
- blocked user calling their blocker → nothing delivered
- payload containing `fromUserId` → no exception, and the forwarded frame carries the *server's*
  value
- a normal 1:1 call still connects end to end

### 1.3 CORS allowlist

**File:** `backend/app/main.py:106`.

Replace `allow_origin_regex=r"^https://.*\.vercel\.app$"` with the explicit list already parsed by
`settings.cors_origins`. If preview deployments genuinely need a pattern, scope it to your own
project slug: `^https://chitchat-[a-z0-9-]+-<your-org>\.vercel\.app$`.

**Theory.** `allow_credentials=True` plus a wildcard-ish origin regex means any attacker-controlled
subdomain of the allowed domain can issue authenticated cross-origin requests carrying the
victim's refresh cookie. `vercel.app` is a public-suffix domain — anyone can get a subdomain in
under a minute.

**Verify.** A request with `Origin: https://evil.vercel.app` must not receive an
`Access-Control-Allow-Origin` header.

---

<a id="2"></a>
## §2 — P0 Correctness

### 2.1 Poll enum migration

**Theory.** The models and migrations are two descriptions of one schema; when they disagree, the
migration wins in production and the model wins in dev. `str_enum()` sets
`create_constraint=True`, so the value set is a real CHECK — which means adding an enum member is
a schema change requiring a migration, not just a Python edit.

**Steps.**

1. `docker compose run --rm backend alembic revision -m "add poll to message type enum"`
2. SQLite cannot `ALTER ... DROP CONSTRAINT`, so use batch mode (already enabled via
   `render_as_batch=True` in `alembic/env.py`). The upgrade recreates the table with the new
   constraint:
   ```python
   with op.batch_alter_table("messages", schema=None) as batch_op:
       batch_op.drop_constraint("ck_messages_messagetype", type_="check")
       batch_op.create_check_constraint(
           "ck_messages_messagetype",
           "type IN ('text','image','file','voice','poll','system')",
       )
   ```
   Write the matching `downgrade()` that restores the five-value list.
3. Because batch mode rebuilds the table, **run it against a copy of a populated database first**
   and confirm row counts and foreign keys survive.

**Regression test — this is the important part.** Add to
`backend/tests/test_migration_parity.py` a test that, against a migrated-from-empty database,
inserts one row for **every** member of `MessageType` and asserts all succeed. Then enum drift can
never ship silently again. Do the same for any other `str_enum()` column that gains members later.

### 2.2 Pinned / starred visibility

**Files:** `backend/app/services/message_service.py:662` (`list_pinned`), `:708` (`list_starred`).

**Theory.** `visible_messages_for()` exists so "what may this user see" has exactly one
definition. Three read paths have now drifted from it. Convention is clearly not enough — make the
correct path the *easy* path.

**Steps.**

1. Rewrite both to compose the shared builder rather than filter by hand:
   ```python
   from app.repositories.visibility import visible_messages_for

   pinned_ids = [row.message_id for row in pinned_rows]
   stmt = visible_messages_for(user_id).where(Message.id.in_(pinned_ids))
   visible = list(await self.db.scalars(self._with_relations(stmt)))
   ```
   Preserve pin/star ordering by sorting the result against `pinned_ids` in Python.
2. `list_starred` needs one extra consideration: it is cross-conversation.
   `visible_messages_for()` already restricts to conversations the user participates in via
   `participant_conversation_ids(active_only=False)` — note `active_only=False`, which
   deliberately preserves read access to history from groups you left. Decide explicitly which
   semantic you want for stars:
   - *Keep* history access (consistent with the thread) → the shared builder is already correct;
   - *Revoke* on leaving → pass `active_only=True`. My recommendation: keep it consistent with the
     thread, i.e. leave as-is, and document it. The genuine bug is expiry and delete-for-me
     leaking, not the left-group case.
3. Move the inline `from sqlalchemy import select, desc` statements inside these methods to module
   scope while you are in there.

**Structural guard.** Add `backend/tests/test_visibility_contract.py` with a parameterised test
over every read path — thread, list preview, search, pinned, starred, media gallery — asserting
each returns nothing for: an expired disappearing message, a delete-for-me message, a
deleted-for-everyone message (except the thread, which shows a tombstone), and a message in a
conversation the caller never joined. New read paths get added to the parameter list; the test
fails until they comply.

### 2.3 `purge()` double-delete warning

**Symptom.** `SAWarning: DELETE statement on table 'attachments' expected to delete 1 row(s);
0 were matched`, raised by
`test_message_mutations.py::TestDeleteForEveryone::test_retraction_unlinks_attachment_files_from_disk`.

**Cause.** `AttachmentService.purge()` (`app/services/attachment_service.py`) explicitly
`await self.db.delete(attachment)` for each row, while the `Message.attachments` relationship
cascade also deletes them. Two deletes, one row.

**Fix.** Pick one owner. Simplest: keep the explicit delete (it is the code that also unlinks the
file, so it must iterate anyway) and prevent the cascade from double-acting by removing the
attachment from the collection first — `message.attachments.remove(attachment)` — or by expunging.
Do **not** solve it with `confirm_deleted_rows=False`; that silences the warning without fixing
the double work.

**Then restore zero-warning CI:** add `-W error` to the pytest invocation, or set
`filterwarnings = ["error"]` in `pyproject.toml` with narrow allowlist entries. A warning-free
suite is only useful if a new warning breaks the build.

---

<a id="3"></a>
## §3 — P1 Backend hardening

### 3.1 Rate limiting

**Theory.** Rate limits are an availability control. Every endpoint that writes, sends mail/SMS,
consumes disk, or fans out to other users needs one. Only OTP has one today
(`OTP_RATE_LIMIT_MAX = 5` per 15 min, in `auth_service.py`).

**Design.** New `app/core/ratelimit.py`: an in-process token bucket keyed by
`(user_id, bucket_name)`, exposed as a FastAPI dependency so it composes with existing routes:

```python
@router.post("", dependencies=[Depends(RateLimit("uploads", limit=20, window=60))])
```

On exhaustion raise the existing `TooManyRequests` from `app/core/errors.py` so the response keeps
the `{detail, code}` envelope, and set a `Retry-After` header.

**Buckets to start with:**

| Bucket | Limit | Where |
| --- | --- | --- |
| `messages:send` | 60 / min | `routers/conversations.py` send endpoint |
| `uploads` | 20 / min + 200 MB / day | `routers/uploads.py` |
| `invites:create` | 10 / hour | `routers/conversations.py` invites |
| `invites:join` | 20 / hour | join endpoint |
| `polls:vote` | 30 / min | `routers/messages.py` |
| `calls:start` | 10 / min | `CallService.relay_signal` (socket path, not HTTP) |

**Caveat to document:** in-process buckets are per-worker. With `--workers 1` (your current setup)
that is exact. When you scale out, swap the storage for Redis — keep the interface identical so
only one file changes.

**Byte quota** needs a second mechanism: sum `attachments.size_bytes` for the user over 24h before
accepting an upload. Index `attachments(uploader_id, created_at)` to keep it cheap.

### 3.2 Conversation-list N+1

**File:** `backend/app/services/conversation_service.py:144–150`.

Today: `list_for_user()` → `serialize()` per conversation → each `serialize()` calls
`unread_count()` and `mention_count()`, each a separate query. 30 conversations ≈ 61 queries.

**Steps.**

1. Add two batch methods to `ConversationRepository`:
   ```python
   async def unread_counts_for_user(self, user_id: str) -> dict[str, int]
   async def mention_counts_for_user(self, user_id: str) -> dict[str, int]
   ```
   Each one query: join `messages` to `conversation_participants` for that user, apply the same
   predicates the existing `_unread_conditions()` uses, `GROUP BY conversation_id`. Reuse
   `_unread_conditions()` so the definition of "unread" stays single-sourced — this is the same
   principle as §2.2.
2. Give `serialize()` optional `unread_map` / `mention_map` parameters. When supplied, read from
   the dict; when absent, fall back to the per-row query so single-conversation callers
   (`get_for_user`) are unaffected.
3. `list_for_user()` fetches both maps once, then passes them into each `serialize()` call.

**Also batch the last-message preview.** `serialize()` calls `latest_visible()` per conversation.
Either add a window-function query (`ROW_NUMBER() OVER (PARTITION BY conversation_id ORDER BY id
DESC)`) filtered through the visibility builder, or accept it for now and fix if profiling says so
— it is one query per row, same order as the counts.

**Verify.** Add a test that counts emitted SQL statements (SQLAlchemy `before_cursor_execute`
event) for a 20-conversation list and asserts it stays under a fixed budget. That turns a
performance property into a regression test.

### 3.3 Presence fan-out storm

**Theory.** A presence change is a *field update on one item*, not a reason to reload a
collection. Today it reloads the collection, for every connected client, on every toggle.

**Steps (frontend, but it is the backend's load that suffers).**

1. `frontend/src/components/realtime/RealtimeProvider.tsx:152` — remove `presence.update` from the
   condition that dispatches `vellum:conversationschanged`. `ChatRail.tsx:126` already has an
   `applyPresence` handler that patches `counterpart.isOnline` in place; that is sufficient and
   correct.
2. Debounce the remaining dispatch. A burst of `message.new` events currently triggers one full
   list refetch each. Wrap the dispatch in a 300 ms trailing debounce.
3. Consider the same treatment for `message.updated` — a link preview landing, or a reaction,
   should patch the affected conversation row rather than reload thirty.

**Server-side complement (optional, later).** `PresenceService._audience()` computes the audience
by iterating every conversation and its participants — O(conversations × participants) per
connect/disconnect. At your scale it is fine; if presence ever gets hot, replace it with a single
query returning distinct co-participants.

---

<a id="4"></a>
## §4 — P1 Frontend correctness

### 4.1 WebSocket heartbeat

**File:** `frontend/src/components/realtime/RealtimeProvider.tsx`.

**Theory.** TCP does not notice a silently dropped path. On mobile networks a NAT timeout leaves
`readyState === OPEN` forever; `onclose` never fires, so the existing backoff logic never runs and
the user sits in a dead conversation. Only application-level liveness detects this.

**Steps.**
1. On `socket.onopen`, start `setInterval(() => send("ping"), 25_000)`.
2. Track `lastPongAt` — set it in `onmessage` when `frame.type === "pong"` (the backend already
   answers `ping` with `pong`; nothing currently asks).
3. In the same interval, if `Date.now() - lastPongAt > 35_000`, call `socket.close()`. That routes
   into the existing `onclose` backoff at `:155–162`, so no new reconnect logic is needed.
4. Clear the interval in `onclose` and in the effect cleanup at `:183–190`.
5. While here, extend the backoff ceiling. `:160` caps at 12 s
   (`Math.min(12_000, 600 * 2 ** Math.min(retries, 4))`); with the server down that is 300
   reconnects an hour. Cap at 60 s and add jitter (`delay * (0.8 + Math.random() * 0.4)`) so a
   restarted server does not get a thundering herd.

### 4.2 `AbortController` in the API layer

**File:** `frontend/src/lib/api.ts:33–53`.

**Theory.** Without cancellation, switching conversations quickly can let an older, slower response
resolve *after* a newer one and overwrite it — the user ends up looking at conversation A's
messages under conversation B's header. It is a correctness bug, not just a warning.

**Steps.**
1. Add an optional `signal` to the `api()` signature and forward it to `fetch`.
2. On retry-after-refresh (`:41–44`), forward the same signal to the recursive call.
3. Treat `AbortError` as non-error: callers must not surface it as a failure toast.
4. Add a small `useApiEffect` hook (or just discipline) so every `useEffect` that fetches creates a
   controller and aborts on cleanup. The highest-value call sites: `ConversationPane`'s
   conversation/message loads, `ChatRail.loadConversations`, and every search input.
5. Add a request timeout: `AbortSignal.any([signal, AbortSignal.timeout(20_000)])` so a hung
   request cannot pin a loading state forever.

### 4.3 Object-URL leak

**File:** `frontend/src/hooks/useAudioRecorder.ts:86`.

`URL.createObjectURL(blob)` is never revoked. Each recording pins its blob for the page lifetime.

Revoke in three places: when a new recording starts (releasing the previous preview), in
`cancelRecording`, and after a successful send. Guard with a ref holding the current URL so you
never revoke one that is still bound to an `<audio src>`.

While in this file, audit the same pattern elsewhere — any `createObjectURL` for image previews in
`ConversationComposer` needs identical treatment.

### 4.4 Failed-send retry

**File:** `frontend/src/components/chat/ConversationPane.tsx:603–611`.

**Theory.** In a messenger, the worst possible failure mode is ambiguity about whether a message
was sent. Currently the optimistic bubble is *removed* on failure and the draft restored — so the
message visibly vanishes. If the user misses the banner, they believe it sent.

**Steps.**
1. Extend the local message shape with `deliveryState: "sending" | "sent" | "failed"`.
2. On error, mark the existing optimistic bubble `failed` instead of filtering it out.
3. Render failed bubbles with a distinct treatment (muted fill, `!` affordance) and a **Retry**
   action.
4. Retry re-POSTs with the **same `clientNonce`**. The server's
   `UNIQUE(sender_id, client_nonce)` constraint plus the `find_by_nonce` short-circuit in
   `MessageService.send()` already make this idempotent — if the original request actually landed
   and only the response was lost, retry returns the existing message instead of duplicating.
   This is exactly what that constraint was built for.
5. Add "Delete" alongside Retry so a user can abandon a failed message.

**This is also the foundation for the offline outbox in §8** — once messages have a delivery state
machine, persisting the queue to IndexedDB is a small extension.

---

<a id="5"></a>
## §5 — Design System v2

### 5.1 Typography — the single highest-leverage change

**Theory.** Playfair Display is a high-contrast Didone. Its thin strokes are engineered for
40pt headlines; at 13px they fall below the rendering threshold on a 1x display and turn muddy.
It also has a small x-height and no true UI weights. Setting it as the body font
(`globals.css:76`) means every timestamp, badge, menu item and message is set in the wrong tool.

The premium convention is a **display/UI pair**: an expressive face for brand moments, a neutral
grotesque for the interface. This does not weaken the identity — it concentrates it, because the
serif now signals "this is a moment" instead of being wallpaper.

**Steps.**

1. In `frontend/src/app/layout.tsx:6`, keep Playfair but add a variable grotesque. Inter Variable
   is the safe choice (excellent at small sizes, true tabular figures, huge weight range):
   ```ts
   const display = Playfair_Display({ variable: "--font-display", ... });
   const ui = Inter({ variable: "--font-ui", subsets: ["latin"], display: "swap" });
   ```
2. `globals.css`: `--font-sans: var(--font-ui)`, body uses `--font-ui`.
3. Add a `.font-display` utility and apply it *only* to: the wordmark, `welcome/page.tsx` hero,
   empty-state headlines (`chats/page.tsx`, the "This is the beginning" state), section titles in
   settings, and call-screen participant names. Perhaps 15 places total.
4. **Tabular numerals** for timestamps, unread badges, call durations and poll percentages:
   `font-variant-numeric: tabular-nums`. Proportional digits make a running call timer visibly
   jitter — fixing that is a detail people feel without being able to name.

### 5.2 Token layer

Add to `@theme` in `globals.css`. The principle: **if a value appears in two components, it is a
token.** Today radii, blurs, shadows and tracking are all improvised per component.

**Type scale** (UI base is 15px; message body and all inputs are 16px — see §6.3):
```
--text-2xs: .6875rem   --text-xs: .75rem    --text-sm: .8125rem
--text-base: .9375rem  --text-md: 1rem      --text-lg: 1.125rem
--text-xl: 1.375rem    --text-2xl: 1.75rem  --text-3xl: 2.25rem
--display-sm: clamp(2rem, 4.5vw, 3rem)
--display-lg: clamp(2.5rem, 6vw, 4.5rem)
```

**Tracking** — tightens as size grows, which is what makes large type look designed:
```
--tracking-display: -.03em   --tracking-heading: -.02em
--tracking-body: 0           --tracking-caption: .01em
--tracking-overline: .14em
```
Replace the ad-hoc `tracking-[.46em]` at `welcome/page.tsx:33` with `--tracking-overline`. Nearly
half an em is not a style, it is a mistake.

**Radius:** `--radius-xs .5rem` → `--radius-2xl 2rem`, plus `--radius-full`. Then audit the seven
distinct radii currently in use and map each to the nearest step.

**Shadows — layered, not single.** This is what separates real depth from a blur:
```
--shadow-1: 0 1px 2px <contact>, 0 2px 8px <ambient>;
--shadow-2: 0 2px 4px <contact>, 0 8px 24px <ambient>;
--shadow-3: 0 4px 8px <contact>, 0 16px 48px <ambient>;
--shadow-4: 0 8px 16px <contact>, 0 32px 80px <ambient>;
```
where contact is a tight, slightly darker `color-mix` of `--glass-shadow` and ambient is wide and
faint. Every current shadow is a single wide blur, which reads as fog rather than elevation.

**Motion:**
```
--ease-standard: cubic-bezier(.2, 0, 0, 1);
--ease-out-quart: cubic-bezier(.165, .84, .44, 1);
--ease-overshoot: cubic-bezier(.34, 1.56, .64, 1);
--dur-instant: 80ms; --dur-fast: 140ms; --dur-base: 220ms; --dur-slow: 360ms;
```
Plus a shared framer-motion config in `lib/motion.ts`:
```ts
export const spring = {
  surface: { type: "spring", stiffness: 420, damping: 34 },
  micro:   { type: "spring", stiffness: 600, damping: 30 },
  sheet:   { type: "spring", stiffness: 340, damping: 36 },
};
```
`framer-motion` v13 is already installed and currently unused for layout transitions.

### 5.3 Glass tiers

Today: four blur values (28/42/56/64) with four saturation values (1.25/1.3/1.42/1.5), chosen per
component. Collapse to three named tiers, each pairing blur + saturation + shadow + border with a
single elevation:

| Tier | Use | Desktop blur | Mobile blur |
| --- | --- | --- | --- |
| `--glass-1` | resting surfaces (rail, thread) | 20px | 10px |
| `--glass-2` | raised (composer, header, cards) | 32px | 16px |
| `--glass-3` | floating (dialogs, popovers, menus) | 48px | 24px |

Saturation fixed at `1.3` across all three — varying it per surface is what makes the current UI
feel slightly incoherent.

**Compensate opacity when blur drops.** Less blur means more background bleed-through, so the
mobile tiers must raise surface opacity (`--elev-*`) to hold contrast. Verify legibility of
`--muted-fg` text over the brightest part of the Molten Metal background at every tier.

### 5.4 Background as a material, not wallpaper

`AmbientBackground.tsx` already derives molten colours from the accent
(`layout.tsx:42` computes `--molten-color-1/2/3` from accent hue — this part is good), caps
DPR/FPS, honours reduced-motion and pauses off-screen. What it lacks is *reactivity*. Cheap, high-
impact additions:

- **Settle on scroll.** Drop `speed` to ~0.01 while the thread is scrolling, restore after 150 ms
  idle. Also removes shader cost during the most jank-sensitive interaction.
- **Pulse on send.** A brief `glow` bump when a message is sent — ties the background to the
  action.
- **Shift on call connect.** Slightly raise `swirl`/`brightness` while a call is active so the app
  visibly changes state.

Keep every one of these behind the reduced-motion check that already exists.

### 5.5 Skeletons and empty states

`Skeleton.tsx` exists (17 lines) and is essentially unused; loading is bare text at
`ConversationPane.tsx:1107`.

- Build `MessageListSkeleton` — alternating bubble shapes at varied widths with a glass shimmer,
  so the loading state has the *silhouette* of the real thing.
- Build `ConversationListSkeleton` for the rail.
- Empty states get the display face, a soft accent-tinted glyph, one line of copy, and one primary
  action. `chats/page.tsx` already does roughly this — make it the template for the others.

### 5.6 De-`!important` the emoji picker

`globals.css:231–354` is ~120 lines of overrides with roughly 60 `!important` declarations
fighting `emoji-picker-react`, including a hardcoded `rgba(0,0,0,0.45)` at `:237` (wrong in light
mode) and a `13px` input at `:292` (triggers iOS zoom — see §6.3).

Replace the dependency with `frimousse` (headless, unstyled, Tailwind-native) and style it with
your own tokens. This deletes the entire block, fixes both bugs, and removes a maintenance
liability that will break on the next upstream release.

---

<a id="6"></a>
## §6 — Mobile overhaul

### 6.1 Viewport units

Replace `100vh` / `min-h-screen` / `h-screen` with `100dvh` everywhere.

**Theory.** `vh` on mobile is the viewport *with browser chrome hidden* — so a `100vh` element is
taller than the visible area while the URL bar is showing, pushing content under it. `dvh` tracks
the dynamic viewport. Known sites: `(auth)/layout.tsx:6` (`min-h-screen`),
`CallRoomOverlay.tsx:148` (`h-screen w-screen`). Grep for `vh]` and `-screen` to catch the rest.

**Keep** `html, body { overflow: hidden }` at `globals.css:71` — that is correct for an app shell.
The rule that must accompany it: every flex child in the scroll chain needs `min-h-0` (and
`min-w-0` for horizontal), otherwise the child refuses to shrink and its overflow becomes
unreachable rather than scrollable.

### 6.2 Safe areas

Currently applied in exactly two places: `ConversationComposer.tsx:130` and `ChatRail.tsx:212`.

Define once:
```
--safe-t: env(safe-area-inset-top);   --safe-b: env(safe-area-inset-bottom);
--safe-l: env(safe-area-inset-left);  --safe-r: env(safe-area-inset-right);
```
Apply to: dialogs and sheets (bottom), `CallRoomOverlay` (all four — call controls currently sit
under the home indicator), toast container, and any fixed-position action.

Confirm `viewport-fit=cover` is set in the Next.js viewport export, or `env()` resolves to `0`
and none of this does anything.

### 6.3 Inputs at 16px — likely your actual bug

**Theory.** iOS Safari auto-zooms when a focused input has `font-size < 16px`, and it does not
reliably zoom back out. After one focus event every subsequent screen is rendered wider than the
viewport — which is precisely "distorted, going out of the screen".

Known offenders: `NewConversationDialog.tsx:274, 305, 441` (`text-xs` = 12px),
`GroupDetailsDialog.tsx:204, 227` (`text-sm` = 14px), `GifPicker.tsx:140`, and
`globals.css:292` (`13px !important`).

**Fix.** Add a global floor rather than chasing instances:
```css
@media (max-width: 767px) {
  input, textarea, select { font-size: 16px; }
}
```
Then fix the offenders properly so the floor is a safety net, not the mechanism.

`Input.tsx:14` already uses `text-base` — the base component was right; the ad-hoc inputs bypassed
it. Which is the real lesson: route every input through the primitive.

### 6.4 Dialogs → bottom sheets under `md`

Five dialogs stay centred modals with 2.5–3 rem margins
(`NewConversationDialog.tsx:242`, `MediaGalleryDialog.tsx:161`, `GroupDetailsDialog.tsx:155`,
`AccountSettingsDialog.tsx:118`). On a 360 px screen those margins consume ~15% of the width.

Build one `Sheet` primitive wrapping Radix Dialog that switches presentation by breakpoint:
- `< md`: anchored bottom, full width, `max-h-[85dvh]`, top corners `--radius-2xl`, internal
  scroll, `padding-bottom: var(--safe-b)`, drag-to-dismiss, and a grab handle.
- `≥ md`: today's centred modal.

Drag-to-dismiss via framer-motion `drag="y"` with `dragConstraints` and a velocity threshold — no
new dependency needed (`vaul` is an option if you want it turnkey).

Then migrate all five dialogs to it. One primitive, five call-site changes.

### 6.5 Touch targets

Minimum 44×44 px (Apple HIG) / 48 dp (Material). Current: `ChatRail.tsx:218,219` 32 px,
`ConversationHeader.tsx:94` 36 px and `:144,155` 32 px, `ConversationComposer.tsx:189` 24 px,
`Button.tsx:26` `sm` = 32 px.

**Do not simply enlarge the icons** — that ruins the visual rhythm. Expand the *hit area* with a
pseudo-element:
```css
.tap::after { content:""; position:absolute; inset:50%; width:var(--tap-min);
              height:var(--tap-min); transform:translate(-50%,-50%); }
```
with `--tap-min: 2.75rem`. Visual size unchanged; hit area compliant.

### 6.6 Overflow sweep

- `min-w-0` on flex children containing text: `NewConversationDialog.tsx:328`,
  `MediaGalleryDialog.tsx:349`, `GroupDetailsDialog.tsx:342`.
- The three-tab row at `NewConversationDialog.tsx:385,396,407` uses `whitespace-nowrap` and cannot
  fit 360 px — make it a scrollable segmented control or shorten the labels.
- `welcome/page.tsx:39` footer uses `whitespace-nowrap`.
- Message bodies need `overflow-wrap: anywhere` so a pasted long URL cannot widen the thread.

### 6.7 Performance budget

Stacked `backdrop-filter` over a live WebGL shader is the single most expensive thing a mobile
browser can be asked to do.

- Blur values drop to the mobile tier from §5.3 under `md`.
- Add a `[data-perf="low"]` root attribute set by the existing low-end heuristic in
  `AmbientBackground.tsx:16` (`hardwareConcurrency <= 4 || deviceMemory === 2`). Under it: blur → 0,
  raise `--elev-*` opacity, disable the shader entirely.
- Pause the shader during scroll (§5.4) and during an active call — the WebRTC encoder needs the
  GPU more than the wallpaper does.

**Test matrix:** 360×640 (small Android), 390×844 (iPhone 14), 430×932 (Pro Max), 768 (tablet
portrait), plus a real device if you can. Check: portrait *and* landscape, keyboard open, and the
call overlay.

---

<a id="7"></a>
## §7 — Decompose `ConversationPane` + virtualise

### 7.1 Why decompose

1,298 lines handling messaging, calls, WebRTC, search, polls and six dialogs. Concretely: draft
state lives at `:43`, so every keystroke re-renders the entire message list; `MessageBubble` is
not memoised, so all of them re-render too. The monolith is not just a maintenance problem, it is
the direct cause of typing lag.

### 7.2 Target structure

```
hooks/
  useConversationMessages.ts   fetch, paginate, optimistic send, nonce reconcile, delivery state
  useConversationRealtime.ts   subscribe to vellum:realtime, patch state
  useConversationCall.ts       WebRTC lifecycle, ringing, media state
components/chat/
  MessageList.tsx              virtualised list + day dividers + grouping
  ConversationDialogs.tsx      dialog orchestration (open/close state only)
  CallLayer.tsx                overlay + ringing
ConversationPane.tsx           ~200 lines of composition
```

**Order matters.** Extract hooks first (pure state movement, behaviour-preserving), verify, then
extract components, verify again. Do not do both in one pass — if something breaks you will not
know which move caused it.

**Move draft state into `ConversationComposer`.** It only needs to notify the parent on send. This
alone eliminates the per-keystroke thread re-render, before virtualisation is even in place.

**Memoise `MessageBubble`** with a comparator on the fields that actually affect render (id, body,
reactions length, deliveryState, isEdited, isDeleted) — a naive shallow compare will not help
because `message` is a fresh object on every patch.

### 7.3 Virtualisation

Use **`react-virtuoso`**, not `react-window`. Reverse chronological lists with
prepend-on-scroll-up are its specific competence, and getting scroll anchoring right by hand is
genuinely hard.

Key props:
- `firstItemIndex` — decrement when prepending an older page; this is what stops the viewport
  jumping when history loads above the current position.
- `followOutput="smooth"` — stick to bottom on new messages, but only when already at the bottom
  (Virtuoso handles this), which preserves the "don't yank the user reading history" behaviour.
- `startReached` — trigger the older-page fetch.
- `atBottomStateChange` — drives the scroll-to-bottom pill and read-receipt firing.

**Watch out:** day dividers and sender grouping must be computed into a **flat item array** before
handing it to Virtuoso — you cannot render group wrappers around virtualised children. Build
`type Row = { kind: "divider"; date } | { kind: "message"; message; isGroupStart; isGroupEnd }` in
a `useMemo`.

**Verify** with a seeded 5,000-message conversation: scroll from bottom to top, confirm no jump on
page load, memory stays flat, and typing stays responsive.

---

<a id="8"></a>
## §8 — Feature roadmap

Detail lives in `AUDIT-AND-ROADMAP.md` Part D. Implementation notes for the four I would build
first:

### 8.1 Threads in conversations
- Schema: `messages.thread_root_id` (self-FK, nullable, indexed) + denormalised `reply_count` and
  `last_reply_at` on the root.
- Thread replies are excluded from the main thread query — add the predicate to
  `visible_messages_for()` via a flag so the exclusion is defined once (§2.2 principle).
- UI: a "N replies" affordance under the root; the thread opens in a right panel on desktop and a
  full sheet on mobile.
- Unread: threads need their own read pointer, so `conversation_participants` gains a companion
  `thread_participants` table or a JSON pointer map. Design this before writing code — it is the
  hard part, not the UI.

### 8.2 Offline outbox + PWA
- Your `UNIQUE(sender_id, client_nonce)` constraint plus `find_by_nonce` short-circuit already
  make replay safe server-side. This is almost entirely client work.
- Persist the §4.4 delivery-state queue to IndexedDB (`idb-keyval` is enough).
- Service worker: cache the app shell, queue sends via Background Sync, flush on reconnect.
- Manifest + icons + `share_target` so the OS share sheet can send media into a chat.
- Web Push for notifications (needs VAPID keys — self-generated, no third-party service).

### 8.3 Voice-note transcription
- `faster-whisper` (`base` or `small` model) in the backend container, invoked from the existing
  `disappearing_sweeper`-style background worker so it never blocks a send.
- New nullable `attachments.transcript` column + a `transcript_status` enum
  (`pending|ok|failed|skipped`).
- Emit `message.updated` when it lands — the plumbing from link previews is identical, so copy
  that pattern.
- **Opt-in per conversation**, never default-on. Adds ~1 GB to the image; consider a separate
  worker container so the API image stays small.

### 8.4 Search operators
- Parse `from:`, `has:link`, `has:file`, `before:`, `after:`, `in:` into a structured filter object.
- Apply on top of `visible_messages_for()` — never as a parallel query path.
- SQLite FTS5 virtual table over `messages.body` with triggers to keep it synced; keep the
  visibility join outside FTS so scoping cannot be bypassed by the index.
- UI: operator chips in the search bar, result grouping by conversation, jump-to-context.

---

<a id="9"></a>
## §9 — Phasing, verification, definition of done

| Phase | Content | Gate before merging |
| --- | --- | --- |
| **0** | §0 Docker workflow | Fresh-clone smoke test passes |
| **1** | §1 + §2 (all P0) | 254 tests + new regression tests, zero warnings; migration applies to a populated DB copy |
| **2** | §5 Design system v2 | Visual pass in light + dark × 3 accents; no hardcoded colours reintroduced |
| **3** | §6 Mobile | Verified at 360/390/430/768, portrait + landscape, keyboard open |
| **4** | §3 + §4 (P1 hardening) | Query-count budget test passes; kill-the-backend reconnect drill |
| **5** | §7 Decompose + virtualise | 5,000-message conversation scrolls smoothly; no behaviour change |
| **6+** | §8 Features | Per-feature authorization tests |

### Standing rules

1. **One phase per branch.** Phase 1 is security and correctness only — no styling in that branch,
   or the review becomes impossible.
2. **Every P0 fix ships with a regression test.** Each one would have been caught by a test that
   did not exist; adding the fix without the test just resets the clock.
3. **Zero-warning CI** once §2.3 lands, enforced with `-W error`.
4. **Re-run the fresh-clone smoke test at the end of every phase.**
5. **Do not let the visibility contract drift again.** Any new read path composes
   `visible_messages_for()` and is added to the §2.2 parameterised guard test. Three paths have
   already drifted; the fourth will happen unless the test makes it impossible.

### Definition of done for "product, not project"

- Fresh clone → `docker compose up` → working, seeded app. No manual steps.
- No secret in git history. Boot refuses to start on placeholder secrets.
- Every endpoint has an authorization test.
- Zero test warnings, clean `tsc`, clean `build`.
- Usable one-handed on a 360 px phone with the keyboard open.
- 5,000-message conversation scrolls at 60 fps on mid-range Android.
- Every mutation has a rate limit.
- Every failure state has a retry path and every loading state has a skeleton.
