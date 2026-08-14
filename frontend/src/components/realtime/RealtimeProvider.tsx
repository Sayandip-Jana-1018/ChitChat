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
  const [status, setStatus] = useState<RealtimeContextValue["status"]>("offline");

  const send = useCallback((type: Parameters<RealtimeContextValue["send"]>[0], payload: Record<string, unknown> = {}) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type, payload }));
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
        window.dispatchEvent(new Event("vellum:conversationschanged"));
        window.dispatchEvent(new Event("vellum:realtime-reconnected"));
      };
      socket.onmessage = (event) => {
        try {
          const frame = JSON.parse(event.data) as RealtimeFrame;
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
          if (frame?.type) window.dispatchEvent(new CustomEvent<RealtimeFrame>("vellum:realtime", { detail: frame }));
          if (frame.type.startsWith("conversation.") || frame.type === "message.new" || frame.type === "message.updated" || frame.type === "message.deleted" || frame.type === "presence.update") window.dispatchEvent(new Event("vellum:conversationschanged"));
        } catch { /* A malformed frame must never take down the inbox. */ }
      };
      socket.onclose = () => {
        socketRef.current = null;
        if (!shouldConnect.current) return;
        retries.current += 1;
        setStatus("reconnecting");
        const delay = Math.min(12_000, 600 * 2 ** Math.min(retries.current, 4));
        reconnectTimer.current = window.setTimeout(() => reconnect.current(), delay);
      };
      socket.onerror = () => socket.close();
    } catch {
      if (!shouldConnect.current) return;
      retries.current += 1;
      setStatus("reconnecting");
      const delay = Math.min(12_000, 600 * 2 ** Math.min(retries.current, 4));
      reconnectTimer.current = window.setTimeout(() => reconnect.current(), delay);
    }
  }, []);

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
      socketRef.current?.close();
      socketRef.current = null;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [connect]);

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
