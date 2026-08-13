# Vellum — Build Handoff & Continuation Context

**Purpose of this file:** a complete, self-contained briefing so any AI coding agent (or human)
can pick this project up mid-build and continue in exactly the same style, with the same
standards, without re-deriving decisions or re-introducing bugs already fixed.

**Read this entire file before writing any code.** Sections 3 (Engineering Conventions) and 8
(Locked Decisions) are the ones most likely to be violated by a fresh agent.

---

## 1. What this project is

A production-grade **Signal Messenger clone** submitted as a technical assignment. It is graded
on: functionality, UI/UX fidelity to Signal, database design, API design, code quality,
modularity, and the author's ability to explain every decision in an interview.

- **Product name:** **Vellum** (a translucent writing material — ties the name to the
  glassmorphic UI and the serif typeface). Use this name everywhere.
- **Repo root:** `C:\Users\Sayan\Desktop\scalar` (monorepo: `backend/` + `frontend/`).
- **Core directive:** keep Signal's information architecture and UX patterns *exactly*
  (two-pane layout, filter chips, bubble/check-mark conventions, inline group system messages,
  modal/settings patterns). All originality lives in the **visual treatment only** — Apple-style
  frosted glass, a live accent-colour theme engine, refined motion, Playfair Display throughout.
  Do **not** redesign navigation or IA to be "original".

### Non-negotiable constraints
- No paid APIs, no SaaS, no signups, no third-party keys. SQLite + local disk only.
- Nothing may be a stub, fake fallback, or "TODO: implement later". Every feature must work
  end-to-end: persisted → real API → live over WebSocket where relevant → finished UI with
  loading, empty and error states.
- Placeholders are permitted for **exactly four** things and must look deliberate, not broken:
  voice/video calls, stories, linked devices, real cryptography.

---

## 2. Environment (verified working)

| Tool | Version | Notes |
|---|---|---|
| OS | Windows (PowerShell) | shell commands below are PowerShell |
| Python | **3.11.4** via `py -3.11` | venv at `backend/.venv`. Do **not** use 3.14 (also installed) |
| Node | 20.18.0 | |
| pnpm | 9.15.0 | chosen frontend package manager |
| git | 2.42.0 | repo initialised; **nothing is pushed to any remote** |

### Commands

```powershell
# Backend: install (already done)
cd C:\Users\Sayan\Desktop\scalar\backend
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt

# Backend: migrate + run
.\.venv\Scripts\alembic.exe upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# Backend: tests (currently 195 passing, zero warnings)
.\.venv\Scripts\python.exe -m pytest tests/ -q

# Regenerate a migration after model changes
.\.venv\Scripts\alembic.exe revision --autogenerate -m "description"
```

> **PowerShell gotcha:** alembic and pytest log to stderr, so PowerShell reports a non-zero exit
> code even on success. Read the actual output, don't trust the exit code for those two commands.

> **Dependency policy:** every pinned version was chosen to be **at least 7 days old** at pin
> time (supply-chain hygiene) and to have prebuilt cp311 wheels so `pip install` never needs a
> compiler. `sqlalchemy==2.0.51` and `alembic==1.19.0` are *deliberately not* the newest. Keep
> this policy when adding dependencies.

---

## 3. Engineering conventions (match these exactly)

This is the most important section for stylistic continuity.

### Layering — strictly enforced
```
router (HTTP only)  ->  service (ALL business rules + broadcasting)  ->  repository (queries only)
```
- **Routers** translate HTTP ↔ schemas, set cookies, delegate. No SQL, no rules, no `if` on
  permissions.
- **Services** own every rule and are the only place that commits and broadcasts. Authorization
  lives here, never in routers.
- **Repositories** contain queries only — no HTTP concepts, no business logic.
- **Serializers** (`app/services/serializers.py`, `message_serializer.py`) are the only place
  privacy rules are applied, so a forgotten branch can't leak data.

### Comments — the house style
Comments explain **why**, never **what**. Specifically, comment when:
- a non-obvious decision was made (and give the alternative that was rejected),
- a line exists to prevent a specific bug or attack,
- something would look like a mistake to a reader who lacks context.

Good (actual examples from the codebase):
```python
# SQLite ships with foreign keys OFF. Without this, every ondelete="CASCADE" in
# the models is decorative and orphan rows accumulate silently.

# 404, not 403: confirming existence would leak that these two people talk.

# Offsets are computed server-side rather than trusted from the client: a
# client-supplied offset could be made to point anywhere.
```
Never write `# increment counter` or `# loop over users`. Do not add or remove existing comments
unless the code they describe changes.

### Tests
- `pytest`, async mode auto, in-memory SQLite built from model metadata.
- Test **names are sentences** describing the guarantee:
  `test_read_pointer_never_moves_backwards`, `test_blocked_user_cannot_find_the_blocker_in_search`.
- Group tests in classes by behaviour area.
- Docstrings on non-obvious tests explain *why the test exists* / what bug it prevents.
- Prefer asserting the observable guarantee over implementation details.
- When the harness fights you, **test the logic directly with a fake** rather than writing a
  timing-dependent integration test (see `tests/test_presence.py` for the precedent).

### Naming
- API wire format is **camelCase**; Python is snake_case. `ResponseModel` auto-aliases; `AppModel`
  accepts both (`populate_by_name`) and rejects unknown fields (`extra="forbid"`) with a 422.
- Enums are `StrEnum`, persisted **by value** (lowercase) — see the trap in §9.

### Commits
Conventional-commit subject, then a body that explains **why** and calls out non-obvious
decisions and bugs fixed. Every commit ends with:
```
Generated with [Devin](https://devin.ai)

Co-Authored-By: Devin <158243242+devin-ai-integration[bot]@users.noreply.github.com>
```
Commit once per phase. **Do not push to any remote without explicit user instruction.**

---

## 4. Current status

| Phase | Status |
|---|---|
| 1. Repo scaffold, env templates, README skeleton | ✅ Done |
| 2. Schema: 15 models, async engine, Alembic migrations | ✅ Done |
| 3. Auth: OTP, JWT + rotating refresh, ws-tickets, users, settings | ✅ Done |
| 4. Conversations, messages, groups, receipts, reactions, contacts+blocking, scoped search, realtime fan-out | ✅ Done |
| 5. Uploads, link previews, disappearing sweeper | ⬜ **NEXT** |
| 6. Seed script | ⬜ |
| 7–14. Frontend | ⬜ |
| 15. README + Docker Compose + AGENTS.md | ⬜ |

**Tests: 195 passing, 0 failures, 0 warnings.** 31 REST endpoints + 1 WebSocket, verified booting
cleanly via `/openapi.json`.

Commits so far (newest first):
```
69693c2 feat(backend): messaging, groups, blocking, scoped search and realtime fan-out
df80165 feat(backend): OTP auth, rotating sessions and user settings
eb0cbb5 feat(backend): schema foundation with DB-enforced invariants
fb3769a chore: scaffold Vellum monorepo
```

---

## 5. What exists — file map

`MoltenMetal.tsx` sits at repo root, **not yet integrated**. It is the user-supplied React Bits
WebGL background (OGL-based). Phase 7 relocates it to
`frontend/src/components/background/MoltenMetal.tsx`.

### Backend (all under `backend/`)

**Config / infrastructure**
| File | Purpose |
|---|---|
| `app/core/config.py` | pydantic-settings; `validate_production_safety()` refuses to boot prod on placeholder secrets |
| `app/core/utils.py` | `new_ulid()`, `utcnow()`, `direct_conversation_key()`, `truncate()` |
| `app/core/errors.py` | `ErrorCode` StrEnum + `AppError` hierarchy → uniform `{detail, code}` envelope |
| `app/core/security.py` | JWT access tokens, WS tickets, refresh-token hashing, OTP peppered HMAC |
| `app/core/deps.py` | `DbSession`, `CurrentUser`, refresh-cookie helpers |
| `app/db/base.py` | `Base`, naming convention, `ULIDPrimaryKey`, `Timestamped` mixins |
| `app/db/types.py` | `UTCDateTime` TypeDecorator, `str_enum()` helper |
| `app/db/session.py` | async engine, `register_sqlite_pragmas()`, `SessionFactory`, `get_db()` |
| `app/main.py` | app factory, CORS, `/media` static mount, exception handlers, `/health` |

**Models** (`app/models/`) — `user.py` (User, UserSettings), `auth.py` (OtpCode, RefreshToken),
`contact.py`, `conversation.py` (Conversation, ConversationParticipant), `message.py` (Message,
MessageDeletion, MessageReceipt, MessageReaction, MessageMention), `attachment.py`,
`link_preview.py`, `enums.py`.

**Repositories** (`app/repositories/`) — `user_repo`, `auth_repo`, `contact_repo`,
`conversation_repo`, `message_repo`, and critically **`visibility.py`**.

**Services** (`app/services/`) — `auth_service`, `user_service`, `contact_service`,
`conversation_service`, `group_service`, `message_service`, `presence_service`, `search_service`,
`attachment_service`, `serializers`, `message_serializer`.

**Realtime** (`app/realtime/`) — `events.py` (event catalogue), `connection_manager.py`,
`presence.py` (refcount registry), `ws_router.py`.

**Routers** (`app/api/v1/routers/`) — `auth`, `users`, `contacts`, `conversations`, `messages`,
`search`.

**Empty and waiting:** `app/workers/` (disappearing sweeper), `app/seed/`.

### Tests (195)
| File | Count | Covers |
|---|---|---|
| `test_schema_integrity.py` | 16 | FK cascades, CHECK constraints, uniqueness, ULID ordering, UTC round-trip, enum storage |
| `test_migration_parity.py` | 2 | migration ≡ models; table count is 15 |
| `test_auth.py` | 29 | OTP lifecycle, rate limits, refresh rotation + reuse detection, token-type confusion |
| `test_users_settings.py` | 14 | partial settings updates, theme persistence, presence privacy gating, search |
| `test_messaging.py` | 31 | authorization, pagination, status lifecycle, unread derivation, list ordering, drafts |
| `test_groups.py` | 25 | admin authz, membership, roles, last-admin + last-member edge cases, metadata |
| `test_contacts_blocking.py` | 15 | contacts CRUD, block enforcement both directions, search hiding, forwarding |
| `test_search_scoping.py` | 11 | search access scoping + cross-read-path visibility consistency |
| `test_message_mutations.py` | 29 | edit windows, delete for me/everyone, attachment purge, reactions, mentions, forwarding |
| `test_presence.py` | 13 | refcounting, fan-out, backlogged-socket drop, last-seen persistence |
| `test_websocket.py` | 10 | handshake auth, ping/pong, forged-event rejection |

`tests/helpers.py` provides an `Actor` abstraction (`make_actor`, `open_direct`, `create_group`,
`send`, `thread`, `conversation_list`). **Use it for all new API tests.**

---

## 6. Database schema — 15 tables

All PKs are 26-char **ULID** strings (time-sortable → keyset pagination needs no sequence column).
All datetimes are tz-aware UTC via `UTCDateTime`.

| # | Table | Key columns / notes |
|---|---|---|
| 1 | `users` | `phone` uq, `username` uq, `display_name`, `about`, `avatar_url`, `last_seen_at`. CHECK: phone or username present. **No password column** — OTP-only auth |
| 2 | `user_settings` | 1:1 uq FK. `accent_hex`, `accent_name`, `theme_mode`, `reduce_motion`, `read_receipts_enabled`, `last_seen_visible`, `typing_indicators_enabled`, `notification_sound`, `notification_toasts` |
| 3 | `otp_codes` | `identifier`, `code_hash` (peppered HMAC), `purpose`, `expires_at`, `consumed_at`, `attempts` |
| 4 | `refresh_tokens` | `token_hash` uq, `expires_at`, `revoked_at`, `user_agent`, `rotated_from_id` (self-FK, rotation chain) |
| 5 | `contacts` | `owner_id`+`contact_user_id` uq, `nickname`, `is_blocked`, `blocked_at`. CHECK: no self-contact |
| 6 | `conversations` | `type` (direct/group), `title`, `avatar_url`, `created_by`, `disappearing_seconds`, `last_activity_at` (indexed), **`direct_key` uq** = sorted `"idA:idB"`. CHECK enforces direct-vs-group shape |
| 7 | `conversation_participants` | **all per-user state:** `role`, `joined_at`, `left_at`, `last_read_message_id`, `last_read_at`, `is_pinned`, `is_muted`, `muted_until`, `is_archived`, `draft_text`, `draft_updated_at`. uq(conversation, user). **No `unread_count` column — deliberately derived** |
| 8 | `messages` | `conversation_id`, `sender_id` (null ⇒ system), `type`, `body`, `reply_to_id` (SET NULL), `is_edited`, `edited_at`, `deleted_for_everyone`, `deleted_at`, `system_event`, `system_meta` (JSON), `expires_at`, `client_nonce`. uq(sender_id, client_nonce). Indexes: (conversation_id, id), (expires_at) |
| 9 | `message_deletions` | per-user "delete for me" |
| 10 | `message_receipts` | **per-recipient** `status` (sent/delivered/read) + timestamps. uq(message, user) — this is what makes group read state work |
| 11 | `message_reactions` | uq(message, user, emoji) |
| 12 | `message_mentions` | `user_id`, `offset`, `length` |
| 13 | `attachments` | `message_id` (nullable until sent), `uploader_id`, `kind`, `original_filename`, `stored_filename` uq, `storage_path`, `mime_type`, `size_bytes`, `width`, `height`, `duration_ms`, `waveform` (JSON) |
| 14 | `link_previews` | `url`, `canonical_url`, `title`, `description`, `image_url`, `site_name`, `status`, `fetched_at` |
| 15 | `group_invites` | hashed revocable invite token, expiry, use cap, creator, usage count |

**Deliberately not a table:** `conversation_events`. Group/system events are `messages` rows with
`type='system'` so they paginate, sort and day-divide with the thread — exactly as Signal renders
them. Mention this in the README so it reads as intentional.

---

## 7. API surface (31 endpoints, all under `/api/v1`)

**auth** — `POST /auth/request-otp`, `POST /auth/verify-otp`, `POST /auth/refresh`,
`POST /auth/logout`, `POST /auth/complete-profile`, `POST /auth/ws-ticket`, `GET /auth/me`

**users** — `GET|PATCH /users/me`, `GET|PATCH /users/me/settings`, `GET /users/search?q=`,
`GET /users/{user_id}`

**contacts** — `GET|POST /contacts`, `DELETE /contacts/{contact_id}`,
`POST|DELETE /contacts/{user_id}/block`

**conversations** — `GET /conversations?filter=all|unread|groups|archived`,
`POST /conversations/direct`, `POST /conversations/group`,
`GET|PATCH /conversations/{id}`, `PATCH /conversations/{id}/state`,
`PUT /conversations/{id}/draft`, `POST /conversations/{id}/read`,
`GET|POST /conversations/{id}/messages`,
`POST /conversations/{id}/members`, `DELETE|PATCH /conversations/{id}/members/{member_id}`,
`POST /conversations/{id}/leave`

**messages** — `POST /messages/forward` *(declared before `/{id}` — see §9)*,
`GET|PATCH|DELETE /messages/{id}`, `POST /messages/{id}/reactions`,
`DELETE /messages/{id}/reactions/{emoji}`

**search** — `GET /search?q=`

**other** — `GET /health`, `GET /docs`, `GET /openapi.json`, `/media/*` static, `GET /ws?ticket=`

### WebSocket events (`app/realtime/events.py`)
Envelope: `{ type, payload, ts }`.

*Client → server (only these four are accepted; anything else returns an `error` frame):*
`ping`, `typing.start`, `typing.stop`, `message.delivered`

*Server → client:* `ready`, `pong`, `error`, `message.new`, `message.updated`, `message.deleted`,
`message.status`, `messages.expired`, `reaction.added`, `reaction.removed`, `typing.start`,
`typing.stop`, `presence.update`, `conversation.created`, `conversation.updated`,
`conversation.state`, `conversation.read`, `participant.added`, `participant.removed`,
`participant.role_changed`, `settings.updated`

**Phase 7+ must mirror this as a discriminated TypeScript union** so the compiler catches
unhandled cases.

---

## 8. Locked decisions — do not reverse these

Each of these was chosen deliberately and is defended in the README/interview. A fresh agent
"simplifying" any of them would be a regression.

1. **REST is the source of truth; WebSockets carry deltas only.** A cold page load hydrates
   entirely from REST. The UI must remain *correct* if every socket frame were dropped — the user
   would just need to refresh. Never move a mutation into the socket.
2. **Broadcast only after commit.** Emitting before the transaction lands lets a recipient fetch a
   message that doesn't exist yet.
3. **Unread counts are derived, never stored.** `COUNT(messages WHERE id > last_read_message_id
   AND sender_id != me ...)`. A stored counter drifts permanently the first time a path is missed.
4. **Visibility is defined once** in `app/repositories/visibility.py::visible_messages_for()`, used
   by the thread, the conversation-list preview, and search. Three hand-written WHERE clauses
   would eventually disagree, and the disagreement would be a *privacy leak*, not a display bug.
   **Any new message read path must compose this function.**
5. **`direct_key` uniqueness** makes "one DM per pair" a database guarantee; the service catches
   `IntegrityError` and re-reads rather than failing, so a double-click race is safe.
6. **`client_nonce` uniqueness** makes sends idempotent and is the key the frontend uses to
   reconcile its optimistic bubble with the server row. Frontend must always send one.
7. **WS auth via single-use ticket**, not the access token in a query string. `decode_token`
   enforces the `type` claim so a ticket can't be replayed as an API credential.
8. **Refresh tokens are opaque + hashed at rest, rotated every use.** Presenting an
   already-rotated token ⇒ theft ⇒ revoke *all* the user's sessions.
9. **404 not 403** for conversations/messages the caller isn't a participant of. 403 (with
   `NOT_A_PARTICIPANT`) is only for someone who *left* — for them, existence is already known.
10. **Privacy settings are enforced server-side during serialization.** `last_seen_visible=false`
    strips both `lastSeenAt` **and** `isOnline`, and suppresses presence broadcasts at the source.
    `read_receipts_enabled=false` still advances the read pointer (so the reader's own badge
    clears) but does not promote receipts to READ or notify the sender.
11. **Group status is the weakest receipt across recipients** — double-grey only when everyone has
    it, accent-coloured only when everyone has read it. Matches Signal's semantics.
12. **Receipts are rank-ordered and only move forward.** Sockets deliver out of order; a late
    `delivered` must not downgrade a `read`.
13. **Blocking:** enforced in every send path including forwarding, in both directions with
    *different* codes — `YOU_BLOCKED_RECIPIENT` (409, drives an "Unblock to send" composer banner)
    vs `BLOCKED_BY_RECIPIENT` (403, deliberately vague so it doesn't confirm the other party's
    action). Blocked users are hidden from search. **Groups are unaffected**, matching Signal.
14. **One purge path for content destruction:** `AttachmentService.purge()`. Called by
    delete-for-everyone, and (Phase 5) by the disappearing sweeper and conversation teardown. It
    refuses paths outside `UPLOAD_DIR`. Never write a second file-deletion routine.
15. **Deleted messages become tombstones**, not deleted rows — body/attachments/previews/mentions/
    reactions destroyed, row retained so the thread renders "This message was deleted".
16. **Disappearing timers start at send** (simpler and defensible vs Signal's start-on-read) and
    **read paths filter `expires_at` independently of the sweeper**, so correctness never depends
    on sweep timing.
17. **Group edge cases:** last admin leaving auto-promotes the earliest-joined member; the last
    member leaving leaves an inert conversation row (no delete, no error), invisible to all lists
    because every list query filters on active participation.
18. **Disappearing timer is not admin-gated** (any participant can change it, including in a DM) —
    matches Signal. Group title/avatar *are* admin-only.
19. **Errors always return `{detail, code}`.** The frontend switches on `code`, never on prose.
20. **Presence is in-memory and refcounted per user** (multi-tab). It is intentionally not
    persisted — that would leave everyone "online" forever after a crash. `users.last_seen_at` is
    written only when the *last* socket closes.

---

## 9. Traps already hit — do not re-introduce

These cost debugging time. Each has a regression test.

1. **SQLAlchemy `Enum` stores the member *name*, not its value.** `ConversationType.DIRECT` was
   being written as `'DIRECT'`, silently breaking every `CHECK (type = 'direct')`. Fixed by
   `app/db/types.py::str_enum()` with `values_callable`. Also sets `create_constraint=True`,
   which is **not** the 2.0 default — without it the value set is documentation only and the
   column would accept `'banana'`. **Always use `str_enum()` for enum columns.**
2. **SQLite ignores foreign keys by default.** `register_sqlite_pragmas()` enables them
   per-connection and is shared with the test engine — otherwise cascade tests would pass against
   a DB that ignores cascades.
3. **`expire_on_commit=False` ⇒ stale collections on re-read.** Re-reading a conversation after
   adding a member returned the old participant list (`participantCount` was 2 instead of 3).
   Fixed with `.execution_options(populate_existing=True)` in `ConversationRepository.get()` and
   `MessageRepository.get()`. **Any new "re-read after mutation" query needs this.**
4. **Async lazy loads raise, they don't just get slow.** Use the `_with_relations()` eager-load
   helpers in the repositories; a missing `selectinload` becomes `MissingGreenlet` at runtime.
5. **`session.expire_all()` + `session.get()` uses SQLAlchemy's *synchronous* expired-attribute
   loader** → `MissingGreenlet`. In tests use `expunge_all()` (which also makes the test a genuine
   DB round-trip).
6. **Alembic renders custom types with a bare module path** (`app.db.types.UTCDateTime()`) and
   doesn't import it → `NameError`. Fixed by a `render_item` hook in `alembic/env.py` that emits
   `sa.DateTime()`. Migrations must never import `app.*` — they are permanent historical snapshots.
7. **`render_as_batch=True` is mandatory for SQLite** — it cannot ALTER columns/constraints, so
   Alembic emulates via rebuild-and-swap. Without it, any future schema change simply fails.
8. **Route order matters:** literal paths must be declared *before* parameterised ones.
   `/messages/forward` after `/messages/{id}` only worked by accident of HTTP method.
9. **aiosqlite connections have event-loop affinity.** Tests that use Starlette's `TestClient`
   (which runs its own loop in a portal) need `poolclass=NullPool`, or you get
   `OperationalError: no active connection`.
10. **`TestClient` does not run a WebSocket endpoint's `finally` block until its portal shuts
    down.** Don't write disconnect assertions through it — test the `ConnectionManager` directly
    (see `tests/test_presence.py`).
11. **PowerShell quoting**: prefer single quotes inside `python -c "..."`, and remember alembic/
    pytest write to stderr so `$?` lies.

---

## 10. What remains

### Phase 5 — Uploads, link previews, disappearing sweeper ← **START HERE**

**Uploads** (`app/services/attachment_service.py` extend; new `app/api/v1/routers/uploads.py`)
- `POST /api/v1/uploads` multipart. Validate MIME allow-list and `MAX_UPLOAD_SIZE_MB`
  (**stream and enforce the cap while reading — do not trust `content-length`**). Generate a
  random `stored_filename` (never trust the client's), write under `UPLOAD_DIR` via `aiofiles`,
  probe images with Pillow for `width`/`height`, accept optional `duration_ms` + `waveform` JSON
  for voice notes. Return `AttachmentRead` (schema already exists in `app/schemas/message.py`).
- Attachment rows are created with `message_id = NULL` and claimed on send —
  `AttachmentService.get_owned()` already enforces uploader ownership + unclaimed state.
- Also add avatar upload (used by onboarding and group creation).
- Tests: size rejection, MIME rejection, path-traversal filename, cannot attach someone else's
  upload, cannot re-attach an already-sent attachment, image dimensions probed.

**Link previews** (`app/services/link_preview_service.py`)
- Extract URLs from `message.body` on send; fetch Open Graph tags with `httpx` +
  `BeautifulSoup`. Enforce `LINK_PREVIEW_TIMEOUT_SECONDS` and `LINK_PREVIEW_MAX_BYTES`
  (already in config).
- **SSRF guard:** resolve the hostname and reject private/loopback/link-local/reserved ranges
  before connecting; only allow http/https; cap redirects. This is a deliberate talking point.
- Failures are recorded as `status='failed'`, never raised — a site blocking scrapers must degrade
  to a plain link.
- Run it *after* the message is committed and broadcast (don't make send latency depend on a
  third-party fetch), then emit `message.updated` when the preview lands.
- Tests: OG parsing, private-IP rejection, timeout → `failed`, oversized response truncated.

**Disappearing sweeper** (`app/workers/disappearing_sweeper.py`)
- `asyncio` task started in `app/main.py`'s `lifespan`, ticking every
  `DISAPPEARING_SWEEP_INTERVAL_SECONDS`. Use `MessageRepository.due_for_expiry()` (already
  written), call `AttachmentService.purge()` (already written), mark
  `deleted_for_everyone`/`deleted_at`, broadcast `messages.expired`.
- Must be cancellation-safe and must not die on a single bad row (log and continue).
- Tests: an expired message is purged from disk + hidden from thread/list/search; a live one
  survives; the sweeper survives an error on one row.

### Phase 6 — Seed script (`app/seed/seed.py`, `python -m app.seed.seed`)
10 users with Pillow-generated gradient-monogram avatars; realistic contact graph; 6 direct
conversations with 15–40 messages spread across today/yesterday/last week/last month (so day
dividers, smart timestamps and last-seen are all visibly exercised); 2 groups (5 and 4 members)
with admin/member roles and system messages; reactions; reply chains; one image attachment; one
voice note with real waveform data; one conversation with a 5-minute disappearing timer; varied
read/delivered states; one unread-heavy conversation. Idempotent (skip if users exist).
Login = username + OTP `123456`. The login screen must list seeded usernames in a dev panel so
grading needs zero setup.

### Phase 7 — Frontend scaffold
`pnpm create next-app` (TypeScript, App Router, `src/`, Tailwind v4, ESLint) in `frontend/`.
- Playfair Display via `next/font/google`, weights 400/500/600/700/900 + italics, as the **only**
  typeface. Compensate for it being a display serif: heavy weight + tight tracking for display
  sizes; 400–500 with `line-height: 1.55` and `letter-spacing: 0.01em` for bubbles; 500 /
  `0.02em` for timestamps.
- **Theme engine:** `globals.css` defines all tokens; Tailwind v4 `@theme` maps `--color-accent:
  var(--accent)` etc. so `bg-accent` resolves to a CSS variable and the picker repaints with zero
  re-render. Accent derivation via **OKLCH** (`culori`) so tints/shades/contrast are perceptually
  even at any hue; include a WCAG contrast check that auto-picks bubble text colour.
  **Hardcode no colours anywhere.**
- 4 elevation levels (`--elev-0..3`), each with its own glass opacity, `backdrop-filter: blur()
  saturate()`, hairline border, top-light gradient (`::before` white→transparent) and soft
  diffused shadow. Light and dark are separately authored palettes under `[data-theme]` — never an
  inverted filter.
- Inline `<script>` in `<head>` reads localStorage synchronously to avoid a theme flash; reconcile
  with `GET /users/me/settings` after auth; debounce PATCHes; follow `settings.updated` across tabs.
- **MoltenMetal:** move to `frontend/src/components/background/MoltenMetal.tsx`; add
  `'use client'`; **remove all mouse-interaction code/uniforms** (user's explicit instruction);
  replace the module-level `WeakMap` with a `useRef`; add `paused`/`fpsCap`/`dprCap` props; keep
  the IntersectionObserver + visibilitychange pausing; load via
  `dynamic(..., { ssr: false })`. Keep the React Bits attribution comment.
- `<AmbientBackground intensity>` wrapper with theme-derived colours and three tiers:
  `showpiece` (auth + "no conversation selected": full speed/glow — the hero moment),
  `ambient` (in-chat: speed ~0.06, opacity ~0.3, `detail 2`, `dprCap 1`, `fpsCap 24`, behind a
  scrim), `static` (CSS gradient, **no WebGL context at all**) for `prefers-reduced-motion`, the
  Appearance "reduce background animation" toggle, or a low-end heuristic
  (`hardwareConcurrency`/`deviceMemory`). A GPU shader under stacked `backdrop-filter` will wreck
  typing/scroll performance if this tiering is skipped.

### Phase 8 — Design system + auth screens
Primitives, all token-driven: `GlassPanel`, `Button` (primary/secondary/ghost/danger),
`IconButton`, `Input`, `Textarea`, `Switch`, `Avatar` (+presence ring), `Badge`, `Tooltip`,
`Modal`/`Sheet` (Radix, focus-trapped), `DropdownMenu`, `ContextMenu`, `Skeleton` (glass shimmer),
`Toast` (sonner, restyled), `Lightbox`, `SegmentedControl`, `ColorSwatch`. Motion via `motion`
with one shared spring (`stiffness 420 / damping 34`), respecting `prefers-reduced-motion`.
Icons: **Lucide only**, one stroke weight.
Screens: `/welcome`, `/auth/login`, `/auth/register`, `/auth/verify` (dev OTP banner from
`devCode`), `/auth/onboarding` (display name + real avatar upload + generated default avatars).
Include the mocked-E2EE indicator: lock icon, "keys exchanged" flourish on first contact, tooltip
honestly stating it's simulated.

### Phase 9 — App shell
Routes `/chats` and `/chats/[conversationId]`; overlays via search params
(`?settings=appearance`, `?modal=new-group`, `?palette=1`) so everything is deep-linkable.
Left rail persists in `(app)/chats/layout.tsx` on desktop; on mobile it is hidden when a
conversation route is active → true single-pane push/back. Signal-faithful: avatar,
All/Unread/Groups/Archived chips, search, sorted list, compose FAB, settings + theme buttons →
right pane header (avatar/presence/call icons/menu), day-divided grouped thread, composer.
Bubble grouping: consecutive same-sender messages collapse spacing, only the last shows
tail/status. `lib/api` = typed fetch wrapper that attaches the access token and transparently
retries once through `POST /auth/refresh` on 401, deduping concurrent refreshes.

### Phase 10 — Realtime client
`WebSocketProvider`: fetch ticket → connect → exponential-backoff reconnect → event bus.
`useRealtimeSync()` maps each event to precise React Query cache patches (thread append, list
re-sort, unread recount, status flip, typing map, presence map).
**Reconnect reconciliation (required):** on every re-open after a disconnect — invalidate the
conversation list, refetch the active conversation's latest page via REST and merge by id (ULID
ordering makes this trivial; `client_nonce` dedupes in-flight optimistic sends), re-emit
`message.delivered` for anything new, and clear stale typing/presence maps. Also run it on
`visibilitychange → visible`, because mobile freezes backgrounded sockets. Show a quiet
"Reconnecting…" glass pill rather than letting the UI silently lie.
Read receipts: IntersectionObserver on the thread, batched, only when the window is focused.
Optimistic send: insert with `sending` status + `clientNonce`, reconcile on `message.new`.

### Phase 11 — Bonus features (all real)
Attachments (drag-drop + picker, progress, image lightbox, file cards); reactions with
aggregation + who-reacted on hover; reply/quote with scroll-to-and-highlight; voice notes
(MediaRecorder + client-computed waveform peaks + canvas playback); @mentions with autocomplete
and highlight; link preview cards; disappearing-messages UI (timer menu + countdown affordance).

### Phase 12 — Differentiators
`Cmd/Ctrl+K` command palette (cmdk); message editing with "edited" tag; delete for me / delete for
everyone; pin/mute/archive; per-conversation drafts; unread count in tab title + canvas-drawn
favicon badge; shortcuts help sheet. Shortcuts: `Cmd/Ctrl+K`, `Cmd/Ctrl+N`, `Esc`, `↑` to edit
last message, `Enter` send / `Shift+Enter` newline.

### Phase 13 — Settings + placeholders
Settings: Profile, Appearance (theme engine), Privacy (read receipts + last seen — these already
gate real behaviour server-side), Notifications (sound/toast, real). Placeholders that look
deliberate: calls "Coming soon", stories, linked devices (static mock QR).

### Phase 14 — Polish
Skeleton shimmer (glass, not spinners); empty states with Playfair-led copy; error states with
retry affordances (failed send must be retryable, never silent); responsive at all breakpoints;
keyboard-navigable modals/menus; contrast checked through the blur in light **and** dark at 3+
accents; **zero console errors/warnings**.

### Phase 15 — Docs + deploy
Root `README.md`: setup/run (incl. seeding), stack + rationale, architecture overview with
REST-vs-WebSocket responsibility split, full schema (state **15 tables**), API table, feature
list mapped to the assignment's must-have/bonus/placeholder lists, and an **Assumptions** section
covering how OTP and encryption are mocked, how presence is derived, and how disappearing
messages are enforced. Credit React Bits for the background technique.
Deployment: Dockerfile per service + root `docker-compose.yml` with a named volume covering both
the SQLite file and `UPLOAD_DIR`; README notes for Vercel (frontend) + Railway/Render (backend
with a persistent volume) and a `MIGRATE_AND_SEED_ON_BOOT` entrypoint flag. **If the chosen tier
has no persistent volume, state plainly in Assumptions that the DB and uploads reset on cold
start** — an honest documented trade-off, not a surprise mid-demo.
Also create `AGENTS.md` with the verification commands.

---

## 11. Definition of done

- Every must-have and bonus feature is real, persisted, and demoable from seeded data with zero
  setup.
- No feature falls back to hardcoded data. Placeholders exist only for the four allowed items.
- UI is legible and polished in light **and** dark, at every breakpoint, in at least three accent
  colours.
- App runs from a fresh clone following only the README.
- `pytest`, `pnpm tsc --noEmit`, `pnpm lint`, `pnpm build` all clean.
- Manual: two browser profiles side by side for live send/typing/presence/read receipts/group
  admin; plus the **kill-the-backend → send from the other profile → restart → confirm reconnect
  reconciliation surfaces the missed message** drill.

---

## 12. Quick orientation for a new agent

1. Read §3 (conventions), §8 (locked decisions), §9 (traps).
2. `cd backend; .\.venv\Scripts\python.exe -m pytest tests/ -q` → expect **195 passed**.
3. Start the server and browse `http://localhost:8000/docs` to see the whole API.
4. Read these four files to absorb the style: `app/repositories/visibility.py` (the shared
   visibility contract), `app/services/message_service.py` (the richest service),
   `app/realtime/connection_manager.py` (fan-out design), `tests/test_search_scoping.py` (how
   tests are written and why).
5. Begin Phase 5. Add tests alongside, keep the suite green, commit with the message format in §3.
