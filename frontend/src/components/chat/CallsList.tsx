"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Trash2,
  Video,
} from "lucide-react";
import { api, type CallLogItem } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";
import { formatRelativeTime } from "@/lib/date";

export function CallsList({ query = "" }: { query?: string }) {
  const router = useRouter();
  const [filter, setFilter] = useState<"all" | "missed">("all");
  const [calls, setCalls] = useState<CallLogItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadCalls = useCallback(async () => {
    try {
      setLoading(true);
      const data = await api<CallLogItem[]>(`/calls?filter=${filter}`);
      setCalls(data);
    } catch {
      // Ignore if offline
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadCalls();
  }, [loadCalls]);

  // Listen to realtime events to refresh call logs
  useEffect(() => {
    const onConversationsChanged = () => {
      void loadCalls();
    };
    window.addEventListener("vellum:conversationschanged", onConversationsChanged);
    return () => window.removeEventListener("vellum:conversationschanged", onConversationsChanged);
  }, [loadCalls]);

  const handleDelete = async (e: React.MouseEvent, callId: string) => {
    e.stopPropagation();
    try {
      await api(`/calls/${callId}`, { method: "DELETE" });
      setCalls((prev) => prev.filter((c) => c.id !== callId));
    } catch {
      // Ignore
    }
  };

  const handleStartCall = (e: React.MouseEvent, conversationId: string, callType: "audio" | "video") => {
    e.stopPropagation();
    router.push(`/chats/${conversationId}?startCall=${callType}`);
  };

  const visibleCalls = calls.filter((c) =>
    c.conversationTitle.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[color-mix(in_oklch,var(--border)_78%,transparent)]">
        <button
          type="button"
          onClick={() => setFilter("all")}
          className={`flex-1 py-1.5 text-xs font-semibold rounded-xl transition ${
            filter === "all"
              ? "bg-accent text-accent-fg shadow-sm"
              : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
          }`}
        >
          All Calls
        </button>
        <button
          type="button"
          onClick={() => setFilter("missed")}
          className={`flex-1 py-1.5 text-xs font-semibold rounded-xl transition ${
            filter === "missed"
              ? "bg-rose-500/20 text-rose-400 font-bold shadow-sm"
              : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
          }`}
        >
          Missed Calls
        </button>
      </div>

      {/* Calls List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5 silent-scroll">
        {loading && calls.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-muted-fg">
            <div className="size-8 animate-spin rounded-full border-2 border-accent border-t-transparent mb-3" />
            <p className="text-xs">Loading calls…</p>
          </div>
        ) : visibleCalls.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-muted-fg px-4">
            <div className="grid size-12 place-items-center rounded-2xl bg-[var(--surface-strong)] text-muted-fg mb-3">
              <PhoneCall size={20} />
            </div>
            <p className="text-sm font-bold text-foreground">No call history</p>
            <p className="mt-1 text-xs text-muted-fg">
              {filter === "missed" ? "You have no missed calls." : "Voice and video calls you make or receive will appear here."}
            </p>
          </div>
        ) : (
          visibleCalls.map((call) => {
            const isVideo = call.callType === "video";
            return (
              <div
                key={call.id}
                onClick={() => router.push(`/chats/${call.conversationId}`)}
                className="group relative flex items-center justify-between gap-3 p-3 rounded-2xl border border-transparent hover:border-[color-mix(in_oklch,var(--border)_85%,transparent)] hover:bg-[var(--surface-strong)] transition-all cursor-pointer"
              >
                {/* Left: Avatar & Info */}
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative shrink-0">
                    <Avatar size="md" initials={call.conversationTitle} src={call.avatarUrl} />
                    <span
                      className={`absolute -bottom-1 -right-1 grid size-4 place-items-center rounded-full border border-black shadow-sm ${
                        call.isMissed
                          ? "bg-rose-500 text-white"
                          : isVideo
                          ? "bg-purple-500 text-white"
                          : "bg-emerald-500 text-white"
                      }`}
                    >
                      {call.isMissed ? (
                        <PhoneMissed size={9} />
                      ) : isVideo ? (
                        <Video size={9} />
                      ) : (
                        <Phone size={9} />
                      )}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className={`truncate text-sm font-bold ${call.isMissed ? "text-rose-400" : "text-foreground"}`}>
                      {call.conversationTitle}
                    </p>
                    <div className="flex items-center gap-1.5 text-xs text-muted-fg mt-0.5">
                      {call.isMissed ? (
                        <span className="flex items-center gap-1 text-rose-400 font-medium">
                          <PhoneMissed size={12} /> Missed
                        </span>
                      ) : call.isOutgoing ? (
                        <span className="flex items-center gap-1 text-emerald-400 font-medium">
                          <PhoneOutgoing size={12} /> Outgoing ({call.durationFormatted})
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-sky-400 font-medium">
                          <PhoneIncoming size={12} /> Incoming ({call.durationFormatted})
                        </span>
                      )}
                      <span>·</span>
                      <span className="text-[11px]">{formatRelativeTime(call.createdAt)}</span>
                    </div>
                  </div>
                </div>

                {/* Right: Quick Action Buttons */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => handleStartCall(e, call.conversationId, "audio")}
                    aria-label="Start voice call"
                    title="Voice Call"
                    className="grid size-8 place-items-center rounded-xl text-muted-fg hover:bg-accent/15 hover:text-accent transition active:scale-95"
                  >
                    <Phone size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => handleStartCall(e, call.conversationId, "video")}
                    aria-label="Start video call"
                    title="Video Call"
                    className="grid size-8 place-items-center rounded-xl text-muted-fg hover:bg-accent/15 hover:text-accent transition active:scale-95"
                  >
                    <Video size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => handleDelete(e, call.id)}
                    aria-label="Delete call record"
                    title="Delete record"
                    className="grid size-8 place-items-center rounded-xl text-muted-fg/40 hover:bg-rose-500/15 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition active:scale-95"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
