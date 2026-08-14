"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Edit3, MessageSquare, Phone, Search, Settings2 } from "lucide-react";
import { api, type Conversation, type User } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";
import { AccountSettingsDialog } from "@/components/settings/AccountSettingsDialog";
import { NewConversationDialog } from "@/components/chat/NewConversationDialog";
import { CallsList } from "@/components/chat/CallsList";
import { type RealtimeFrame, useRealtime } from "@/components/realtime/RealtimeProvider";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

const filters = [
  { label: "All", value: "all" },
  { label: "Unread", value: "unread" },
  { label: "Groups", value: "groups" },
  { label: "Archived", value: "archived" },
];

function displayName(conversation: Conversation) {
  return conversation.type === "group"
    ? conversation.title ?? "Untitled group"
    : conversation.counterpart?.displayName ?? "Private conversation";
}

function conversationPath(conversation: Conversation) {
  return `/chats/${conversation.id}`;
}

function conversationPreview(conversation: Conversation) {
  const message = conversation.lastMessage;
  if (!message || message.isDeleted) return "No messages yet";
  if (message.body?.trim()) return message.body;
  if (message.type === "voice") return "Voice message";
  if (message.type === "image") return "Photo";
  if (message.type === "file") return message.attachments?.[0]?.originalFilename ?? "Document";
  if (message.type === "system") return message.body || "Updated conversation";
  return "Message";
}

export function ChatRail() {
  const pathname = usePathname();
  const params = useSearchParams();
  const filter = params.get("filter") ?? "all";
  const [activeTab, setActiveTab] = useState<"chats" | "calls">("chats");
  const [items, setItems] = useState<Conversation[]>([]);
  const [viewer, setViewer] = useState<User | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState(false);
  const { status: realtimeStatus } = useRealtime();

  const loadConversations = useCallback(async () => {
    try {
      const next = await api<Conversation[]>(`/conversations?filter=${filter}`);
      setItems(next);
      setError(false);
    } catch {
      setError(true);
    }
  }, [filter]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadConversations(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadConversations]);
  useEffect(() => {
    let active = true;
    void api<User>("/auth/me").then((user) => { if (active) setViewer(user); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    function applyPeerProfile(event: Event) {
      const frame = (event as CustomEvent<RealtimeFrame>).detail;
      const updated = frame?.type === "user.updated" ? frame.payload.user as User | undefined : undefined;
      if (!updated?.id) return;
      setViewer((current) => current?.id === updated.id ? { ...current, ...updated } : current);
      setItems((current) => current.map((conversation) => conversation.counterpart?.id === updated.id
        ? { ...conversation, counterpart: { ...conversation.counterpart, ...updated } }
        : conversation));
    }
    window.addEventListener("vellum:realtime", applyPeerProfile);
    return () => window.removeEventListener("vellum:realtime", applyPeerProfile);
  }, []);
  useEffect(() => {
    function applyProfile(event: Event) {
      const updated = (event as CustomEvent<User>).detail;
      if (updated?.id) setViewer(updated);
    }
    window.addEventListener("vellum:profilechanged", applyProfile);
    return () => window.removeEventListener("vellum:profilechanged", applyProfile);
  }, []);
  useEffect(() => {
    window.addEventListener("vellum:conversationschanged", loadConversations);
    return () => window.removeEventListener("vellum:conversationschanged", loadConversations);
  }, [loadConversations]);

  // A user who was already online before this browser mounted has no new
  // transition to broadcast. Re-read REST state on socket-open so the rail is
  // still correct for a fresh/incognito session that joined late.
  useEffect(() => {
    if (realtimeStatus === "connected") void loadConversations();
  }, [loadConversations, realtimeStatus]);

  useEffect(() => {
    function applyPresence(event: Event) {
      const frame = (event as CustomEvent<RealtimeFrame>).detail;
      const userId = frame?.payload.userId;
      const isOnline = frame?.payload.isOnline;
      if (frame?.type !== "presence.update" || typeof userId !== "string" || typeof isOnline !== "boolean") return;
      setItems((current) => current.map((conversation) => (
        conversation.counterpart?.id === userId
          ? { ...conversation, counterpart: { ...conversation.counterpart, isOnline } }
          : conversation
      )));
    }
    window.addEventListener("vellum:realtime", applyPresence);
    return () => window.removeEventListener("vellum:realtime", applyPresence);
  }, []);

  const visible = items.filter((item) => displayName(item).toLowerCase().includes(query.toLowerCase()));

  return (
    <aside className={`liquid-sidebar silent-scroll flex h-full w-full shrink-0 flex-col md:w-[22rem] ${pathname !== "/chats" ? "hidden md:flex" : "flex"}`}>
      <header className="flex items-center justify-between border-b border-[color-mix(in_oklch,var(--border)_78%,transparent)] px-5 pb-4 pt-[max(1.75rem,env(safe-area-inset-top))] md:border-0 md:pt-6">
        <AccountSettingsDialog trigger={<button type="button" className="flex min-w-0 items-center gap-3 text-left" aria-label="Open your profile and settings">
          <span className="profile-orbit profile-orbit-sm"><Avatar size="md" initials={viewer?.displayName ?? viewer?.username ?? "V"} src={viewer?.avatarUrl} /></span>
          <div className="min-w-0"><p className="truncate text-base font-black leading-none tracking-tight">{viewer?.displayName ?? viewer?.username ?? "Your ChitChat"}</p><p className="mt-1 line-clamp-2 text-xs leading-4 text-muted-fg">{viewer?.about?.trim() || "Your private inbox"}</p></div>
        </button>} />
        <div className="flex shrink-0 items-center gap-1 sm:hidden">
          <AccountSettingsDialog trigger={<button type="button" aria-label="Open settings" className="grid size-8 touch-manipulation place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition active:scale-95 hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)]"><Settings2 size={17} /></button>} />
          <ThemeToggle />
        </div>
      </header>

      {/* Main Section Switcher: Chats vs Calls */}
      <div className="px-4 pt-1 pb-3">
        <div className="flex items-center rounded-2xl border border-[color-mix(in_oklch,var(--border)_85%,transparent)] bg-[color-mix(in_oklch,var(--surface-strong)_60%,transparent)] p-1 backdrop-blur-xl">
          <button
            type="button"
            onClick={() => setActiveTab("chats")}
            className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-2 text-xs font-bold transition-all ${
              activeTab === "chats"
                ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_25%,transparent)]"
                : "text-muted-fg hover:text-foreground"
            }`}
          >
            <MessageSquare size={14} /> Chats
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("calls")}
            className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-2 text-xs font-bold transition-all ${
              activeTab === "calls"
                ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_25%,transparent)]"
                : "text-muted-fg hover:text-foreground"
            }`}
          >
            <Phone size={14} /> Calls
          </button>
        </div>
      </div>

      <div className="border-b border-[color-mix(in_oklch,var(--border)_78%,transparent)] px-4 pb-3 md:border-0">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-fg" size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={activeTab === "chats" ? "Find a conversation" : "Search call history"}
            className="vellum-field h-11 w-full rounded-xl pl-10 pr-3 text-sm"
          />
        </div>
      </div>

      {activeTab === "calls" ? (
        /* Calls Tab Content */
        <div className="flex-1 overflow-hidden">
          <CallsList query={query} />
        </div>
      ) : (
        /* Chats Tab Content */
        <>
          <div className="px-4 pt-2">
            <nav aria-label="Conversation filters" className="grid grid-cols-4 gap-1 text-center md:pb-2">
              {filters.map((item) => (
                <Link
                  key={item.value}
                  href={`/chats?filter=${item.value}`}
                  className={`flex min-w-0 items-center justify-center whitespace-nowrap rounded-full px-1.5 py-1.5 text-xs font-semibold transition ${
                    filter === item.value
                      ? "bg-accent text-accent-fg"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            <NewConversationDialog
              trigger={
                <button className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-[color-mix(in_oklch,var(--accent)_35%,var(--border))] bg-[color-mix(in_oklch,var(--accent-soft)_72%,transparent)] px-4 text-sm font-bold text-accent shadow-[0_10px_28px_color-mix(in_oklch,var(--accent)_18%,transparent)] backdrop-blur-xl transition hover:bg-accent hover:text-accent-fg">
                  <Edit3 size={16} /> New conversation
                </button>
              }
            />
          </div>

          <div className="silent-scroll mt-4 flex-1 overflow-y-auto px-3 pb-5 md:px-2 md:pb-3">
            {error ? (
              <div className="px-4 py-8 text-center text-sm text-muted-fg">
                Couldn’t load conversations. Start the API and try again.
              </div>
            ) : visible.length === 0 ? (
              <div className="px-4 py-6 text-center">
                <p className="text-sm text-muted-fg">
                  {query ? "No matching conversations." : "Your inbox is ready for its first note."}
                </p>
                <NewConversationDialog
                  trigger={
                    <button className="mt-4 text-sm font-bold text-accent transition hover:opacity-75">
                      Find someone to message
                    </button>
                  }
                />
              </div>
            ) : (
              visible.map((item) => (
                <Link
                  href={conversationPath(item)}
                  key={item.id}
                  className={`mb-3 flex items-center gap-3 rounded-2xl border px-3 py-3 shadow-[0_8px_22px_color-mix(in_oklch,var(--glass-shadow)_28%,transparent)] transition md:my-2 ${
                    pathname === conversationPath(item)
                      ? "border-[color-mix(in_oklch,var(--accent)_34%,var(--border))] bg-[var(--accent-soft)] shadow-[var(--field-shadow)]"
                      : "border-[color-mix(in_oklch,var(--border)_88%,transparent)] bg-[color-mix(in_oklch,var(--surface)_34%,transparent)] hover:border-[color-mix(in_oklch,var(--accent)_20%,var(--border))] hover:bg-[var(--surface)]"
                  }`}
                >
                  <Avatar
                    initials={displayName(item)}
                    src={item.avatarUrl ?? item.counterpart?.avatarUrl}
                    size="md"
                    presence={item.counterpart?.isOnline ? "online" : null}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <strong className="truncate text-sm">{displayName(item)}</strong>
                      {item.lastMessage && (
                        <time className="shrink-0 text-[11px] text-muted-fg">
                          {new Date(item.lastMessage.createdAt).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                          })}
                        </time>
                      )}
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span className="truncate text-xs text-muted-fg">{conversationPreview(item)}</span>
                      {item.unreadCount > 0 && (
                        <b className="ml-auto grid size-5 shrink-0 place-items-center rounded-full bg-accent text-[10px] text-accent-fg">
                          {item.unreadCount > 99 ? "99+" : item.unreadCount}
                        </b>
                      )}
                    </span>
                  </span>
                </Link>
              ))
            )}
          </div>
        </>
      )}
    </aside>
  );
}
