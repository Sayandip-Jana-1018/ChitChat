const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000/api/v1";
const ACCESS_TOKEN_KEY = "vellum.access-token";

export type ApiError = Error & { code?: string; status?: number };

let refreshPromise: Promise<string | null> | null = null;

export function getAccessToken() {
  return typeof window === "undefined" ? null : localStorage.getItem(ACCESS_TOKEN_KEY);
}

export function setAccessToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token) localStorage.setItem(ACCESS_TOKEN_KEY, token);
  else localStorage.removeItem(ACCESS_TOKEN_KEY);
}

async function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = fetch(`${API_BASE_URL}/auth/refresh`, { method: "POST", credentials: "include" })
      .then(async (response) => {
        if (!response.ok) return null;
        const session = (await response.json()) as { accessToken: string };
        setAccessToken(session.accessToken);
        return session.accessToken;
      })
      .catch(() => null)
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

/** Requests that hang longer than this are aborted rather than pinning a spinner. */
const REQUEST_TIMEOUT_MS = 20_000;

/** True when a rejection is a cancellation rather than a real failure. */
export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  // FormData carries its own boundary. Setting JSON here corrupts uploads before
  // they reach FastAPI, so only JSON-encode ordinary request bodies.
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const token = getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  // Every request is cancellable and every request times out.
  //
  // Without a signal, switching conversations quickly lets a slow response for
  // the previous conversation resolve *after* the new one and overwrite it -- the
  // user ends up reading conversation A's messages under conversation B's header.
  // That is a correctness bug, not just a stray React warning. The caller's own
  // signal (from an effect cleanup) is combined with a timeout so a hung request
  // cannot hold a loading state open forever either.
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = init.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal;

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers, credentials: "include", signal });
  if (response.status === 401 && retry && !path.startsWith("/auth/")) {
    const nextToken = await refreshAccessToken();
    // Forward the original init (including the caller's signal) so the retry is
    // cancelled alongside the request that spawned it.
    if (nextToken) return api<T>(path, init, false);
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { detail?: string; code?: string } | null;
    const error = new Error(payload?.detail ?? "Something went wrong. Please try again.") as ApiError;
    error.code = payload?.code;
    error.status = response.status;
    throw error;
  }
  // 204 has no body; calling .json() on it throws.
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export type User = {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  about?: string | null;
  isOnline?: boolean;
  lastSeenAt?: string | null;
  createdAt?: string;
};
export type ThemeMode = "light" | "dark" | "system";
export type UserSettings = {
  accentHex: string;
  accentName: string;
  themeMode: ThemeMode;
  reduceMotion: boolean;
  readReceiptsEnabled: boolean;
  lastSeenVisible: boolean;
  typingIndicatorsEnabled: boolean;
  notificationSound: boolean;
  notificationToasts: boolean;
};
export type Conversation = {
  id: string; type: "direct" | "group"; title: string | null; avatarUrl: string | null; counterpart: User | null;
  unreadCount: number; isPinned: boolean; isMuted: boolean; isArchived?: boolean; mutedUntil?: string | null; lastActivityAt: string;
  disappearingSeconds: number;
  draftText?: string | null;
  lastMessage: {
    body: string | null;
    createdAt: string;
    sender: User | null;
    type: Message["type"];
    isDeleted: boolean;
    attachments: Attachment[];
  } | null;
  participants?: Array<{ user: User; role: "admin" | "member"; joinedAt: string; leftAt: string | null }>;
  participantCount?: number;
  myRole?: "admin" | "member";
};
export type GroupInvite = {
  id: string;
  conversationId: string;
  expiresAt: string;
  maxUses: number | null;
  useCount: number;
  revoked: boolean;
  createdAt: string;
  token: string | null;
};
export type PollOption = {
  index: number;
  text: string;
  votes: number;
  votedByMe: boolean;
  percentage: number;
};

export type PollData = {
  question: string;
  options: PollOption[];
  totalVotes: number;
};

/**
 * Client-side delivery state for an optimistic message.
 *
 * Distinct from the server's `status` ("sent" | "delivered" | "read"), which is
 * about the *recipient*. This is about whether our own POST succeeded. Absent on
 * messages that came from the server, which are by definition delivered.
 */
export type DeliveryState = "sending" | "sent" | "failed";

/** The request body needed to re-send a message that failed. */
export type SendPayload = {
  body: string | null;
  clientNonce: string;
  attachmentIds?: string[];
  replyToId?: string | null;
  type?: string;
};

export type Message = {
  id: string;
  conversationId: string;
  body: string | null;
  createdAt: string;
  type: string;
  sender: User | null;
  status: "sent" | "delivered" | "read" | null;
  isDeleted: boolean;
  clientNonce?: string | null;
  deliveryState?: DeliveryState;
  failureReason?: string | null;
  /** Retained on failure so Retry can re-POST the identical request. */
  sendPayload?: SendPayload | null;
  isEdited?: boolean;
  isPinned?: boolean;
  isStarred?: boolean;
  poll?: PollData | null;
  replyTo?: { id: string; senderDisplayName: string | null; body: string | null; isDeleted: boolean } | null;
  attachments?: Attachment[];
  reactions?: ReactionSummary[];
  linkPreviews?: LinkPreview[];
};
export type Attachment = { id: string; kind: "image" | "video" | "audio" | "file"; url: string; originalFilename: string; mimeType: string; sizeBytes: number; width?: number | null; height?: number | null; durationMs?: number | null; waveform?: number[] | null };
export type ReactionSummary = { emoji: string; count: number; reactedByMe: boolean; users: User[] };
export type LinkPreview = { url: string; canonicalUrl?: string | null; title?: string | null; description?: string | null; imageUrl?: string | null; siteName?: string | null; status: "ok" | "failed" };

export type CallLogItem = {
  id: string;
  conversationId: string;
  conversationTitle: string;
  conversationType: "direct" | "group";
  avatarUrl: string | null;
  caller: User | null;
  callType: "audio" | "video";
  isMissed: boolean;
  isOutgoing: boolean;
  durationFormatted: string;
  durationSeconds: number;
  createdAt: string;
};

export const mediaUrl = (path: string) => path.startsWith("http") ? path : `${API_BASE_URL.replace(/\/api\/v1$/, "")}${path}`;
