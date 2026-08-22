# ⚡ ChitChat — Real-Time Messenger & Collaboration Platform

<div align="center">

![ChitChat Hero Banner](screenshots/Screenshot%202026-08-14%20072233.png)

**A high-performance, glassmorphic, real-time messaging application engineered with Next.js 15, FastAPI, WebSockets, WebRTC, and SQLAlchemy.**

[![Next.js](https://img.shields.io/badge/Next.js-15.1-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?style=for-the-badge&logo=fastapi)](https://fastapi.tiangolo.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue?style=for-the-badge&logo=typescript)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.11-3776AB?style=for-the-badge&logo=python)](https://www.python.org/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?style=for-the-badge&logo=docker)](https://www.docker.com/)
[![WebRTC](https://img.shields.io/badge/WebRTC-Enabled-333333?style=for-the-badge&logo=webrtc)](https://webrtc.org/)

</div>

---

## 📖 Table of Contents

- [✨ Visual Showcase](#-visual-showcase)
- [🏛️ System Architecture](#️-system-architecture)
  - [High-Level Architecture](#1-high-level-architecture)
  - [Real-Time WebSocket Protocol Lifecycle](#2-real-time-websocket-protocol-lifecycle)
  - [WebRTC Audio & Video Calling Pipeline](#3-webrtc-audio--video-calling-pipeline)
  - [Message Delivery & Ephemeral Sweeper Engine](#4-message-delivery--ephemeral-sweeper-engine)
  - [Group Access Control & Token Invites](#5-group-access-control--token-invites)
- [🚀 Key Features](#-key-features)
- [🛠️ Technology Stack](#️-technology-stack)
- [📂 Project Structure](#-project-structure)
- [🐳 Production Docker Deployment](#-production-docker-deployment)
- [⚙️ Environment Configuration](#️-environment-configuration)
- [📡 API & WebSocket Reference](#-api--websocket-reference)
  - [REST API Endpoints](#rest-api-endpoints)
  - [WebSocket Frame Protocol](#websocket-frame-protocol)
- [🤝 Contributing & License](#-contributing--license)

---

## ✨ Visual Showcase

| Main Chat Interface & Liquid Sidebar | Media & Shared Gallery Dialog |
| :---: | :---: |
| ![Chat Interface](screenshots/Screenshot%202026-08-14%20072233.png) | ![Media Gallery](screenshots/Screenshot%202026-08-14%20072354.png) |
| *Fluid liquid sidebar with pin, mute, archive badges, and glass conversation pane.* | *Segmented tabs for Media, Docs, Links, and Audio with inline downloads.* |

| Mobile 2-Column Action Suite | Interactive Color Atmosphere Customizer |
| :---: | :---: |
| ![Quick Actions](screenshots/Screenshot%202026-08-14%20072632.png) | ![Theme Selector](screenshots/Screenshot%202026-08-14%20072716.png) |
| *Clean 2-column mobile quick actions menu eliminating header clutter.* | *Dynamic HSL color customizer and bespoke atmosphere presets.* |

| Group Roles & Membership Management | Live Polls & Interactive Reactions |
| :---: | :---: |
| ![Group Details](screenshots/Screenshot%202026-08-14%20072523.png) | ![Live Polls](screenshots/Screenshot%202026-08-14%20072428.png) |
| *Multi-tier admin roles, revokable invite links, and member management.* | *Interactive single/multi-choice polls with live voting progress bars.* |

| Audio Notes & Waveform Visualizer | Starred Messages & Search Inspector |
| :---: | :---: |
| ![Audio Player](screenshots/Screenshot%202026-08-14%20072731.png) | ![Search Dialog](screenshots/Screenshot%202026-08-14%20072803.png) |
| *Voice notes with waveform visualization, playback speed, and seeking.* | *Universal search across chats and starred message drawer.* |

---

## 🏛️ System Architecture

ChitChat follows a modern hybrid architecture combining **RESTful API** as the durable source of truth with a bidirectional **WebSocket Pub/Sub Gateway** for real-time synchronization, and **WebRTC** for peer-to-peer audio and video streaming.

### 1. High-Level Architecture

```mermaid
graph TB
    subgraph Client ["Client Tier (Next.js 15 App Router)"]
        UI["React 19 Components / Glass UI"]
        State["Zustand / React State & Optimistic UI"]
        WSC["WebSocket Realtime Client"]
        RTC["WebRTC PeerConnection Client"]
        Theme["Dynamic HSL Theme Engine"]
    end

    subgraph Gateway ["Reverse Proxy & Ingress (Traefik / Nginx / Docker)"]
        Ingress["Ingress Controller (:80 / :443)"]
    end

    subgraph Backend ["Application Tier (FastAPI + Python 3.11)"]
        API["FastAPI REST Endpoints (/api/v1)"]
        WS["WebSocket Router (/ws)"]
        ConnMgr["Connection Manager (Pub/Sub Hub)"]
        Auth["JWT & Cookie Auth Validator"]
        Sweeper["Disappearing Message Daemon"]
        MediaSec["Media Security Middleware"]
    end

    subgraph Storage ["Persistence & Object Tier"]
        DB[("SQLAlchemy Async ORM / SQLite / Postgres")]
        Uploads[("Disk Storage /uploads (Avatars, Audio, Attachments)")]
    end

    subgraph RemotePeer ["Remote Peer"]
        PeerRTC["Remote WebRTC Client"]
    end

    UI --> State
    State --> WSC
    State --> RTC
    WSC --> Ingress
    UI --> Ingress
    RTC -.->|"P2P Encrypted Media Stream (SRTP)"| PeerRTC

    Ingress -->|"HTTP /api/v1"| API
    Ingress -->|"WebSocket /ws"| WS

    WS --> ConnMgr
    API --> Auth
    API --> DB
    API --> Uploads
    ConnMgr --> DB
    Sweeper --> DB
    MediaSec --> Uploads
```

---

### 2. Real-Time WebSocket Protocol Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor UserA as Alice (Client A)
    participant WS as FastAPI WebSocket Hub
    participant DB as Database (SQLAlchemy)
    actor UserB as Bob (Client B)

    UserA->>WS: Connect /ws?token=<JWT_TOKEN>
    WS->>WS: Authenticate Token & Register Active Socket
    WS-->>UserA: connection.ready (User ID, Active Session)
    WS->>UserB: presence.update (Alice is Online)

    Note over UserA,UserB: Typing Indicator Flow
    UserA->>WS: Send frame: typing.start {conversationId}
    WS->>UserB: Broadcast: typing.start {conversationId, userId: Alice}

    Note over UserA,UserB: Optimistic Message Delivery
    UserA->>UserA: Render message bubble with temporary UUID (optimistic)
    UserA->>WS: Send frame: message.new {tempId, conversationId, body}
    WS->>DB: Persist Message & Update Conversation Last Activity
    WS-->>UserA: message.delivered {tempId, finalId, createdAt}
    WS->>UserB: message.new {id, conversationId, sender, body, attachments}
    
    UserB->>WS: Send frame: message.read {conversationId, messageId}
    WS->>UserA: message.read_receipt {conversationId, messageId, readerId: Bob}
```

---

### 3. WebRTC Audio & Video Calling Pipeline

```mermaid
sequenceDiagram
    autonumber
    actor Caller as Alice (Caller)
    participant WS as WebSocket Signaling Relay
    actor Callee as Bob (Callee)

    Caller->>Caller: Capture getUserMedia() Local Stream
    Caller->>Caller: Create RTCPeerConnection & Create Offer SDP
    Caller->>WS: Send: call.offer {toUserId: Bob, sdp: OfferSDP, callType: "video"}
    WS->>Callee: Relay: call.incoming {fromUserId: Alice, sdp: OfferSDP, callType: "video"}

    Callee->>Callee: Show Incoming Call Modal (Ringtone)
    Callee->>Callee: User clicks Accept -> Capture getUserMedia()
    Callee->>Callee: Set Remote Description (Offer) -> Create Answer SDP
    Callee->>WS: Send: call.answer {toUserId: Alice, sdp: AnswerSDP}
    WS->>Caller: Relay: call.answer {sdp: AnswerSDP}

    par ICE Candidate Exchange
        Caller->>WS: Send: call.ice_candidate {toUserId: Bob, candidate}
        WS->>Callee: Relay: call.ice_candidate {candidate}
        Callee->>WS: Send: call.ice_candidate {toUserId: Alice, candidate}
        WS->>Caller: Relay: call.ice_candidate {candidate}
    end

    Note over Caller,Callee: Direct P2P Encrypted Audio/Video Stream Established (SRTP)
    Caller->>Callee: Direct Media Stream (SRTP)
    Callee->>Caller: Direct Media Stream (SRTP)

    Caller->>WS: Send: call.hangup {conversationId}
    WS->>Callee: Relay: call.ended
    Caller->>Caller: Close RTCPeerConnection & Stop Tracks
    Callee->>Callee: Close RTCPeerConnection & Stop Tracks
```

---

### 4. Message Delivery & Ephemeral Sweeper Engine

```mermaid
stateDiagram-v2
    [*] --> Draft: User Types or Records
    Draft --> OptimisticQueued: Send Clicked
    OptimisticQueued --> Dispatched: WebSocket Frame Dispatched
    Dispatched --> Persisted: Server Commits Transaction
    Persisted --> Delivered: Recipient Online
    Delivered --> Read: Recipient Opens Chat
    
    state Persisted {
        [*] --> ActiveTimer
        ActiveTimer --> SweeperQueue: Disappearing TTL Set
        SweeperQueue --> SoftDeleted: Sweeper Daemon Fires
        SoftDeleted --> Purged: Hard Deleted for Everyone
    }
```

---

### 5. Group Access Control & Token Invites

```mermaid
flowchart TD
    A[Admin User] -->|POST /conversations/:id/invites| B[Generate Cryptographic Token]
    B --> C[Set Expiry: 7 Days & Max Uses: 100]
    C --> D[Shareable Link: /join/:token]
    
    E[New Member] -->|Navigates to /join/:token| F{Token Validation}
    F -->|Invalid or Expired| G[Display Error Banner]
    F -->|Valid & Active| H{Verify Viewer Auth}
    H -->|Not Logged In| I[Redirect to /welcome with Return URL]
    H -->|Authenticated| J[Add Participant to Group]
    J --> K[Broadcast: conversation.member_joined]
    J --> L[Redirect to /chats/:id]
```

---

## 🚀 Key Features

### 💬 Messaging & Real-Time Collaboration
- **Optimistic UI Updates**: Messages, voice notes, and reactions render instantaneously on click/send and synchronize seamlessly in the background.
- **Message Editing & Revocation**: Edit text within allowed windows; delete messages locally or for everyone with real-time UI purge.
- **Interactive Emoji Reactions**: Floating reaction picker with animated counters and multi-user reaction aggregation.
- **Message Pinning Banner**: Pin up to multiple crucial messages per conversation with click-to-scroll navigation.
- **Message Forwarding**: Forward single or multiple messages across direct and group conversations with one click.
- **Rich Embeds & Link Previews**: Automated OpenGraph scraping for links, displaying canonical titles, images, descriptions, and site badges.

### 🎙️ Audio Notes & Multimedia
- **Voice Notes with Waveform Visualizer**: In-browser audio recording with real-time waveform visualization, scrubbable progress bar, and 1x/1.5x/2x playback speeds.
- **Tenor GIF & Custom Sticker Picker**: Integrated animated GIF browser and rich categorized sticker drawer.
- **Comprehensive Media Gallery**: Dedicated dialog listing all conversation media (photos/videos with full Lightbox viewer), documents (with direct downloads), shared URLs, and voice notes.

### 📞 WebRTC Audio & Video Calling
- **Instant 1-on-1 Calling**: Crystal-clear P2P audio and video communication with zero third-party cloud audio lock-in.
- **In-Call Controls**: Instant microphone mute, camera toggle, screen sharing, and persistent Picture-in-Picture (PiP) call banner.

### 👥 Group Conversations & Role Management
- **Multi-Tier Role Hierarchy**: Creator, Admin, and Member permissions.
- **Revocable Share Links**: Generate cryptographic join links with configurable usage caps and expiration periods.
- **Group Customization**: Live avatar uploads, title renaming, and real-time membership management.

### 📊 Interactive Live Polls
- **Dynamic Polling Engine**: Single-choice and multi-choice live voting with real-time percentage bars and voter breakdown drawers.

### ⏱️ Ephemeral & Disappearing Messages
- **Configurable Lifespans**: Choose from 30 seconds, 5 minutes, 1 hour, 1 day, or 1 week. Background daemon automatically sweeps expired content.

### 🎨 Glassmorphic Theme Engine
- **Fluid HSL Color Atmosphere**: 8 curated palette presets plus real-time HSL color sliders (Hue, Saturation, Lightness).
- **Adaptive Dark / Light / System Mode**: Seamless ambient lighting with backdrop blur, glowing borders, and high-contrast accessibility.

### 📱 Responsive & Touch-Optimized Layout
- **Mobile First Architecture**: Drawer navigation, touch-friendly 3-dots menus, and a 2-column quick actions sheet.

---

## 🛠️ Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend Core** | Next.js 15 (App Router, Standalone Output), React 19, TypeScript 5 |
| **Styling & Animation** | Tailwind CSS 3.4, Vanilla OKLCH/HSL CSS variables, Framer Motion, Radix UI Primitives |
| **Icons & Media** | Lucide React, Emoji Picker React, OGL (WebGL) |
| **Backend Core** | Python 3.11, FastAPI, Uvicorn (ASGI) |
| **ORM & Database** | SQLAlchemy 2.0 (Async), Alembic (Migrations), SQLite (`aiosqlite`) / PostgreSQL (`asyncpg`) |
| **Realtime & Calling** | WebSockets (Native FastAPI Router), WebRTC (RTCPeerConnection Signaling) |
| **Security & Auth** | PyJWT (Access Tokens), HTTP-Only Cookies (Refresh Tokens), Passlib (Bcrypt), Media Security Middleware |
| **DevOps & Containers** | Docker, Multi-Stage Dockerfile (Node Alpine + Python Slim), Docker Compose |

---

## 📂 Project Structure

```
chitchat/
├── backend/                        # FastAPI Backend Application
│   ├── alembic/                    # Database migration scripts
│   ├── app/
│   │   ├── api/v1/                 # REST Routers (auth, users, conversations, messages, polls)
│   │   ├── core/                   # Security, configuration, JWT, media middleware
│   │   ├── db/                     # Async SQLAlchemy session factory & base models
│   │   ├── models/                 # Database ORM models (User, Conversation, Message, etc.)
│   │   ├── realtime/               # WebSocket connection manager & signaling router
│   │   ├── schemas/                # Pydantic v2 validation & response schemas
│   │   ├── services/               # Business logic services (messages, conversations, calls)
│   │   ├── workers/                # Background disappearing message sweeper
│   │   └── main.py                 # FastAPI application factory & lifespan hooks
│   ├── tests/                      # Pytest asynchronous test suite
│   ├── Dockerfile                  # Python 3.11 Slim production container
│   ├── pyproject.toml              # Python project configuration
│   └── requirements.txt            # Locked Python dependencies
├── frontend/                       # Next.js 15 Frontend Application
│   ├── public/                     # Static assets & screenshots
│   ├── src/
│   │   ├── app/                    # Next.js App Router (/(auth), /chats, /join, /welcome)
│   │   ├── components/
│   │   │   ├── chat/               # ConversationPane, Composer, Header, MediaGallery, Polls
│   │   │   ├── layout/             # ChatRail, CallOverlay, Navigation
│   │   │   └── ui/                 # Avatar, ThemeToggle, Modal Dialogs
│   │   ├── hooks/                  # Custom React hooks (WebRTC, AudioRecorder, Realtime)
│   │   └── lib/                    # API client, WebSocket dispatcher, Theme engine
│   ├── Dockerfile                  # Multi-stage standalone Next.js container
│   ├── next.config.ts              # Next.js configuration (output: standalone)
│   ├── package.json                # NPM package definitions & scripts
│   └── tailwind.config.ts          # Tailwind styling configuration
├── screenshots/                    # Repository visual showcases
├── docker-compose.yml              # Production Docker Compose orchestration
└── README.md                       # Master Architecture & Deployment Documentation
```

---

## 🐳 Production Docker Deployment

Deploying ChitChat in production is simple with Docker Compose:

### 1. Clone & Configure

```bash
git clone https://github.com/Sayandip-Jana-1018/ChitChat.git
cd ChitChat
```

### 2. Launch Containers

```bash
docker compose up --build -d
```

### 3. Verify Health

```bash
docker compose ps
docker compose logs -f
```

- **Frontend App**: `http://localhost:3000`
- **Backend API Docs (Swagger)**: `http://localhost:8000/docs`
- **Backend Health Check**: `http://localhost:8000/api/v1/health`

---

## ⚙️ Environment Configuration

### Backend (`backend/.env`)

```env
ENVIRONMENT=production
DATABASE_URL=sqlite+aiosqlite:////app/data/chitchat.db
JWT_SECRET_KEY=your-super-secret-jwt-key-min-32-chars-long
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=30
REFRESH_TOKEN_EXPIRE_DAYS=30
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
UPLOAD_DIR=/app/uploads
MAX_UPLOAD_SIZE_BYTES=52428800
ENABLE_DISAPPEARING_MESSAGES=true
```

### Frontend (`frontend/.env.local`)

```env
NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1
NEXT_PUBLIC_WS_URL=ws://localhost:8000/ws
```

---

## 📡 API & WebSocket Reference

### REST API Endpoints

| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `POST` | `/api/v1/auth/request-otp` | Request passwordless login OTP code | No |
| `POST` | `/api/v1/auth/verify-otp` | Verify OTP, receive access token & refresh cookie | No |
| `POST` | `/api/v1/auth/refresh` | Rotate refresh token & issue fresh access token | Yes (Cookie) |
| `GET` | `/api/v1/auth/me` | Fetch authenticated user profile | Yes |
| `GET` | `/api/v1/users/search?q={query}` | Search active platform users | Yes |
| `GET` | `/api/v1/conversations` | List user conversations with unread counts & pins | Yes |
| `POST` | `/api/v1/conversations/direct` | Start or retrieve direct 1-on-1 chat | Yes |
| `POST` | `/api/v1/conversations/group` | Create multi-user group chat | Yes |
| `GET` | `/api/v1/conversations/{id}` | Retrieve conversation metadata & participant list | Yes |
| `PATCH` | `/api/v1/conversations/{id}/state` | Toggle isPinned, isMuted, or isArchived | Yes |
| `DELETE` | `/api/v1/conversations/{id}` | Delete conversation for user or leave group | Yes |
| `GET` | `/api/v1/conversations/{id}/messages` | Paginated message history with reactions | Yes |
| `POST` | `/api/v1/conversations/{id}/messages` | Send message with attachments & links | Yes |
| `PATCH` | `/api/v1/conversations/{id}/messages/{msgId}` | Edit existing message content | Yes |
| `DELETE` | `/api/v1/conversations/{id}/messages/{msgId}` | Delete message (me or everyone) | Yes |
| `POST` | `/api/v1/conversations/{id}/invites` | Create cryptographic shareable group invite link | Yes (Admin) |
| `POST` | `/api/v1/invites/{token}/join` | Join group via invite token | Yes |
| `POST` | `/api/v1/conversations/{id}/polls` | Create live poll | Yes |
| `POST` | `/api/v1/polls/{id}/vote` | Cast vote on poll options | Yes |
| `POST` | `/api/v1/upload` | Upload media, avatar, audio, or document | Yes |

---

### WebSocket Frame Protocol

Clients connect to `ws://host/ws?token=<ACCESS_TOKEN>`.

| Frame Event `type` | Direction | Payload Description |
| :--- | :--- | :--- |
| `connection.ready` | Server -> Client | Initial handshake confirmation with authenticated user data |
| `presence.update` | Server -> Client | Real-time status update (`userId`, `isOnline`, `lastSeenAt`) |
| `typing.start` | Client <-> Server | Broadcast typing indicator to conversation participants |
| `typing.stop` | Client <-> Server | Clear typing indicator |
| `message.new` | Client <-> Server | Dispatch and broadcast new message bubble |
| `message.updated` | Server -> Client | Broadcast edited message body |
| `message.deleted` | Server -> Client | Broadcast deleted message ID |
| `message.reaction` | Client <-> Server | Add or remove emoji reaction |
| `message.read` | Client -> Server | Mark messages in conversation as read |
| `call.offer` | Client <-> Server | Relay WebRTC SDP Offer for voice/video call |
| `call.answer` | Client <-> Server | Relay WebRTC SDP Answer |
| `call.ice_candidate` | Client <-> Server | Relay ICE candidate for peer connection negotiation |
| `call.ended` | Client <-> Server | Terminate active call session |

---

## 🤝 Contributing & License

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`)
3. Commit your Changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the Branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

Distributed under the **MIT License**. See `LICENSE` for more information.

<div align="center">
  <sub>Built with ❤️ for modern real-time communication.</sub>
</div>
