# ChitChat

A real-time, end-to-end-styled messenger for the web — one-on-one and group chat with live
presence, typing indicators, read receipts, reactions, replies, attachments, voice notes and
disappearing messages.

ChitChat deliberately keeps **Signal Messenger's** information architecture and interaction
model (two-pane layout, conversation-list filters, bubble/check-mark conventions, inline group
system messages) while replacing its visual skin with an original **Apple-style glass**
design language: frosted vibrancy panels layered over a live WebGL ambient background, a
runtime accent-colour theme engine, and Playfair Display as the sole typeface.

> Status: **in active development** — this README is filled in as the build progresses.
> See the "Feature coverage" section for what is complete.

---

## Table of contents

1. [Tech stack](#tech-stack)
2. [Quick start](#quick-start)
3. [Environment variables](#environment-variables)
4. [Architecture overview](#architecture-overview)
5. [Database schema](#database-schema)
6. [API reference](#api-reference)
7. [WebSocket event catalogue](#websocket-event-catalogue)
8. [Design system](#design-system)
9. [Feature coverage](#feature-coverage)
10. [Keyboard shortcuts](#keyboard-shortcuts)
11. [Testing](#testing)
12. [Assumptions & mocked behaviour](#assumptions--mocked-behaviour)
13. [Credits](#credits)

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 |
| Server state | TanStack Query v5 |
| UI state | Zustand |
| Backend | FastAPI · Python 3.11 |
| ORM / DB | SQLAlchemy 2.0 (async) · SQLite via aiosqlite · Alembic migrations |
| Real-time | Native FastAPI WebSockets + connection-manager fan-out |
| Auth | JWT access tokens + rotating refresh tokens (httpOnly cookie), mocked OTP |
| Background | WebGL fragment shader via OGL |

Rationale for each choice is documented in [Architecture overview](#architecture-overview).

---

## Quick start

_Filled in at Phase 15._

## Environment variables

See `backend/.env.example` and `frontend/.env.example`. Every value is self-generated —
**no third-party account, API key, or paid service is required.**

## Architecture overview

_Filled in at Phase 15._

## Database schema

_Filled in at Phase 15._

## API reference

_Filled in at Phase 15._

## WebSocket event catalogue

_Filled in at Phase 15._

## Design system

_Filled in at Phase 15._

## Feature coverage

_Filled in at Phase 15._

## Keyboard shortcuts

_Filled in at Phase 15._

## Testing

_Filled in at Phase 15._

## Assumptions & mocked behaviour

_Filled in at Phase 15._

## Credits

- The ambient WebGL background technique is adapted from
  [React Bits](https://reactbits.dev) ("Molten Metal"), restyled to derive its palette from
  ChitChat's live theme accent colour and re-tuned for low-intensity ambient use.
- Signal Messenger is the UX reference this project deliberately mirrors. ChitChat is an
  independent educational clone and is not affiliated with or endorsed by Signal.
