"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Toaster, toast } from "sonner";
import { api, getAccessToken, type User, type UserSettings } from "@/lib/api";

export type RealtimeEventType =
  | "ready"
  | "pong"
  | "error"
  | "message.new"
  | "message.updated"
  | "message.deleted"
  | "message.status"
  | "messages.expired"
  | "reaction.added"
  | "reaction.removed"
  | "typing.start"
  | "typing.stop"
  | "presence.update"
  | "conversation.created"
  | "conversation.updated"
  | "conversation.state"
  | "conversation.read"
  | "participant.added"
  | "participant.removed"
  | "participant.role_changed"
  | "settings.updated"
  | "user.updated"
  | "call.start"
  | "call.incoming"
  | "call.accept"
  | "call.reject"
  | "call.busy"
  | "call.signal"
  | "call.media_state"
  | "call.leave"
  | "call.end";

export type ClientEventType =
  | "ping"
  | "typing.start"
  | "typing.stop"
  | "message.delivered"
  | "call.start"
  | "call.accept"
  | "call.reject"
  | "call.busy"
  | "call.signal"
  | "call.media_state"
  | "call.leave"
  | "call.end";

export type RealtimeFrame = {
  type: RealtimeEventType;
  payload: Record<string, unknown>;
  ts: string;
};

type RealtimeContextValue = {
  status: "connecting" | "connected" | "reconnecting" | "offline";
  send: (type: ClientEventType, payload?: Record<string, unknown>) => void;
};

const RealtimeContext = createContext<RealtimeContextValue>({ status: "offline", send: () => undefined });
const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000/ws";

/** How often the client pings. Comfortably inside typical NAT idle timeouts. */
const HEARTBEAT_INTERVAL_MS = 25_000;
/** No pong within this window means the socket is dead regardless of readyState. */
const HEARTBEAT_TIMEOUT_MS = 35_000;
/** Ceiling for reconnect backoff. */
const RECONNECT_MAX_MS = 60_000;
/** Coalescing window for conversation-list reloads triggered by socket traffic. */
const LIST_REFRESH_DEBOUNCE_MS = 300;

function playNotificationChime() {
  try {
    const AudioContextClass = window.AudioContext
      ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const gain = context.createGain();
    const oscillator = context.createOscillator();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(660, context.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(880, context.currentTime + 0.12);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.045, context.currentTime + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.2);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.21);
    oscillator.addEventListener("ended", () => void context.close());
  } catch {
    // Browsers may block audio until a user has interacted with the page.
  }
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const reconnect = useRef<() => void>(() => undefined);
  const retries = useRef(0);
  const shouldConnect = useRef(true);
  const viewerId = useRef<string | null>(null);
  const preferences = useRef<UserSettings | null>(null);
  const heartbeatTimer = useRef<number | null>(null);
  const lastPongAt = useRef(0);
  const listRefreshTimer = useRef<number | null>(null);
  const [status, setStatus] = useState<RealtimeContextValue["status"]>("offline");

  const send = useCallback((type: Parameters<RealtimeContextValue["send"]>[0], payload: Record<string, unknown> = {}) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type, payload }));
  }, []);

  /**
   * Ask the conversation list to reload, at most once per DEBOUNCE window.
   *
   * `GET /conversations` is not cheap -- the server serialises every row and
   * derives an unread count per conversation -- so a burst of socket frames used
   * to translate into a burst of full-list reloads. Coalescing them means a busy
   * group costs one refetch instead of one per message.
   */
  const requestConversationListRefresh = useCallback(() => {
    if (listRefreshTimer.current) window.clearTimeout(listRefreshTimer.current);
    listRefreshTimer.current = window.setTimeout(() => {
      listRefreshTimer.current = null;
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    }, LIST_REFRESH_DEBOUNCE_MS);
  }, []);

  const stopHeartbeat = useCallback(() => {
    if (heartbeatTimer.current) {
      window.clearInterval(heartbeatTimer.current);
      heartbeatTimer.current = null;
    }
  }, []);

  /**
   * Application-level liveness.
   *
   * TCP does not notice a silently dropped path. On mobile networks a NAT or
   * carrier timeout leaves the socket in `readyState === OPEN` indefinitely:
   * `onclose` never fires, so the reconnect ladder below never runs, and the user
   * sits in a conversation that looks connected and receives nothing. The only
   * way to detect it is to ask.
   *
   * The backend already answers `ping` with `pong`; nothing was asking.
   */
  const startHeartbeat = useCallback((socket: WebSocket) => {
    stopHeartbeat();
    lastPongAt.current = Date.now();
    heartbeatTimer.current = window.setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastPongAt.current > HEARTBEAT_TIMEOUT_MS) {
        // Deliberately close rather than reconnect directly: closing routes into
        // the existing onclose backoff, so there is one reconnect path, not two.
        socket.close(4000, "heartbeat timeout");
        return;
      }
      socket.send(JSON.stringify({ type: "ping", payload: {} }));
    }, HEARTBEAT_INTERVAL_MS);
  }, [stopHeartbeat]);

  /**
   * Reconnect delay: exponential with jitter, capped at a minute.
   *
   * The cap used to be 12s, which meant a server that was down for an hour got
   * ~300 reconnect attempts per client -- pointless battery drain, and a
   * thundering herd the moment it came back. Jitter spreads the herd out.
   */
  const scheduleReconnect = useCallback(() => {
    retries.current += 1;
    setStatus("reconnecting");
    const backoff = Math.min(RECONNECT_MAX_MS, 600 * 2 ** Math.min(retries.current, 7));
    const jittered = Math.round(backoff * (0.8 + Math.random() * 0.4));
    reconnectTimer.current = window.setTimeout(() => reconnect.current(), jittered);
  }, []);

  const connect = useCallback(async () => {
    const socketState = socketRef.current?.readyState;
    if (socketState === WebSocket.CLOSING || socketState === WebSocket.CLOSED) socketRef.current = null;
    if (!shouldConnect.current || socketRef.current?.readyState === WebSocket.OPEN || socketRef.current?.readyState === WebSocket.CONNECTING) return;
    if (!getAccessToken()) { setStatus("offline"); return; }

    setStatus(retries.current > 0 ? "reconnecting" : "connecting");
    try {
      const { ticket } = await api<{ ticket: string }>("/auth/ws-ticket", { method: "POST" });
      if (!shouldConnect.current) return;
      const socket = new WebSocket(`${WS_URL}?ticket=${encodeURIComponent(ticket)}`);
      socketRef.current = socket;
      socket.onopen = () => {
        retries.current = 0;
        setStatus("connected");
        startHeartbeat(socket);
        // Immediate, not debounced: a reconnect is a reconciliation boundary and
        // the user is looking at possibly-stale state right now.
        window.dispatchEvent(new Event("vellum:conversationschanged"));
        window.dispatchEvent(new Event("vellum:realtime-reconnected"));
      };
      socket.onmessage = (event) => {
        try {
          const frame = JSON.parse(event.data) as RealtimeFrame;
          if (frame.type === "pong") {
            lastPongAt.current = Date.now();
            return;
          }
          if (frame.type === "settings.updated") {
            preferences.current = frame.payload.settings as UserSettings;
          }
          if (frame.type === "message.new") {
            const message = frame.payload.message as { conversationId?: string; body?: string | null; type?: string; sender?: User | null } | undefined;
            const isOwnMessage = message?.sender?.id === viewerId.current;
            const isOpen = message?.conversationId
              ? window.location.pathname === `/chats/${message.conversationId}` && document.visibilityState === "visible"
              : false;
            const isCallSummary = Boolean(
              message?.type === "system" ||
                (message?.body && (message.body.startsWith("📞") || message.body.startsWith("📹")))
            );
            if (message && !isOwnMessage && !isOpen && !isCallSummary && preferences.current) {
              if (preferences.current.notificationSound) playNotificationChime();
              if (preferences.current.notificationToasts) {
                const sender = message.sender?.displayName ?? "New message";
                const preview = message.body?.trim() || (message.type === "audio" ? "Sent a voice message" : "Sent an attachment");
                toast(sender, {
                  description: preview,
                  action: message.conversationId ? { label: "Open", onClick: () => window.location.assign(`/chats/${message.conversationId}`) } : undefined,
                });
              }
            }
          }
          // Always fan the raw frame out; individual components patch their own
          // state from it.
          if (frame?.type) window.dispatchEvent(new CustomEvent<RealtimeFrame>("vellum:realtime", { detail: frame }));

          // Only events that can change the *shape* of the conversation list --
          // its ordering, membership or unread counts -- justify reloading it.
          //
          // `presence.update` used to be in this set, which was the single most
          // expensive line in the client: one contact going online made every
          // connected browser refetch its entire conversation list, and each of
          // those refetches costs the server 2N+1 queries. Twenty contacts
          // toggling presence over a morning turned into thousands of queries and
          // a visibly stuttering sidebar. Presence is a field update on one row,
          // so ChatRail patches `counterpart.isOnline` in place from the raw frame
          // above and nothing is refetched at all.
          //
          // `message.updated` stays in the set: editing the most recent message
          // changes the list preview. It fires far less often than presence and is
          // now coalesced by the debounce, so it is no longer a storm. (Patching
          // the preview in place would be better still, and is worth doing when
          // the list moves to a proper cache.)
          if (
            frame.type.startsWith("conversation.") ||
            frame.type === "message.new" ||
            frame.type === "message.updated" ||
            frame.type === "message.deleted" ||
            frame.type === "messages.expired"
          ) {
            requestConversationListRefresh();
          }
        } catch { /* A malformed frame must never take down the inbox. */ }
      };
      socket.onclose = () => {
        socketRef.current = null;
        stopHeartbeat();
        if (!shouldConnect.current) return;
        scheduleReconnect();
      };
      socket.onerror = () => socket.close();
    } catch {
      if (!shouldConnect.current) return;
      scheduleReconnect();
    }
  }, [requestConversationListRefresh, scheduleReconnect, startHeartbeat, stopHeartbeat]);

  useEffect(() => {
    // React development mode deliberately mounts, cleans up, then mounts effects
    // again to expose unsafe cleanup. The previous cleanup marks this provider as
    // stopped, so reset the lifecycle flag here or every subsequent setup will
    // silently skip the ticket request and no browser will ever appear online.
    shouldConnect.current = true;
    reconnect.current = () => { void connect(); };
    const startupTimer = window.setTimeout(() => { void connect(); }, 0);
    const onVisible = () => { if (document.visibilityState === "visible") void connect(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      shouldConnect.current = false;
      window.clearTimeout(startupTimer);
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      if (listRefreshTimer.current) window.clearTimeout(listRefreshTimer.current);
      stopHeartbeat();
      socketRef.current?.close();
      socketRef.current = null;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [connect, stopHeartbeat]);

  useEffect(() => {
    let active = true;
    void Promise.all([api<User>("/auth/me"), api<UserSettings>("/users/me/settings")])
      .then(([viewer, settings]) => {
        if (!active) return;
        viewerId.current = viewer.id;
        preferences.current = settings;
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const value = useMemo(() => ({ status, send }), [send, status]);
  return (
    <RealtimeContext.Provider value={value}>
      {children}
      <Toaster position="top-center" closeButton toastOptions={{ classNames: { toast: "vellum-toast" } }} />
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
