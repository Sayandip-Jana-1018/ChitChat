"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  BellOff,
  BellRing,
  Edit3,
  MessageSquare,
  MoreVertical,
  Phone,
  Pin,
  PinOff,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Dialog from "@radix-ui/react-dialog";
import { api, type Conversation, type User } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";
import { ConversationListSkeleton } from "@/components/ui/Skeleton";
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
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filter = params.get("filter") ?? "all";
  const [activeTab, setActiveTab] = useState<"chats" | "calls">("chats");
  // The phone bottom tab bar navigates with ?tab=; mirror it into the rail's tab so
  // the two controls stay in agreement. The rail's own tab buttons still set state
  // directly, which is fine -- this only re-syncs when the query actually changes.
  useEffect(() => {
    const requested = params.get("tab");
    if (requested === "calls" || requested === "chats") setActiveTab(requested);
  }, [params]);
  const [items, setItems] = useState<Conversation[]>([]);
  const [viewer, setViewer] = useState<User | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [deletingConv, setDeletingConv] = useState<Conversation | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const { status: realtimeStatus } = useRealtime();

  const loadConversations = useCallback(async () => {
    try {
      const next = await api<Conversation[]>(`/conversations?filter=${filter}`);
      setItems(next);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoaded(true);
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

  const handleTogglePin = async (conv: Conversation, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const nextPinned = !conv.isPinned;
      const updated = await api<Conversation>(`/conversations/${conv.id}/state`, {
        method: "PATCH",
        body: JSON.stringify({ isPinned: nextPinned }),
      });
      setItems((current) => {
        const nextList = current.map((c) => (c.id === conv.id ? updated : c));
        return nextList.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));
      });
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleMute = async (conv: Conversation, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const nextMuted = !conv.isMuted;
      const updated = await api<Conversation>(`/conversations/${conv.id}/state`, {
        method: "PATCH",
        body: JSON.stringify({ isMuted: nextMuted }),
      });
      setItems((current) => current.map((c) => (c.id === conv.id ? updated : c)));
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleArchive = async (conv: Conversation, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const nextArchived = !conv.isArchived;
      await api<Conversation>(`/conversations/${conv.id}/state`, {
        method: "PATCH",
        body: JSON.stringify({ isArchived: nextArchived }),
      });
      loadConversations();
    } catch (err) {
      console.error(err);
    }
  };

  const confirmDeleteConversation = async () => {
    if (!deletingConv) return;
    try {
      setActionBusy(true);
      await api(`/conversations/${deletingConv.id}`, { method: "DELETE" });
      setItems((current) => current.filter((c) => c.id !== deletingConv.id));
      if (pathname === conversationPath(deletingConv)) {
        router.replace("/chats");
      }
      setDeletingConv(null);
      window.dispatchEvent(new Event("vellum:conversationschanged"));
    } catch (err) {
      console.error(err);
    } finally {
      setActionBusy(false);
    }
  };

  const visible = items.filter((item) => displayName(item).toLowerCase().includes(query.toLowerCase()));

  return (
    <aside className={`liquid-sidebar silent-scroll flex h-full w-full shrink-0 flex-col md:w-[22rem] ${pathname !== "/chats" ? "hidden md:flex" : "flex"}`}>
      <header className="flex items-center justify-between border-b border-[color-mix(in_oklch,var(--border)_78%,transparent)] px-5 pb-4 pt-[max(1.75rem,env(safe-area-inset-top))] md:border-0 md:pt-6">
        <AccountSettingsDialog trigger={<button type="button" className="flex min-w-0 items-center gap-3 text-left" aria-label="Open your profile and settings">
          <span className="profile-orbit profile-orbit-sm"><Avatar size="md" initials={viewer?.displayName ?? viewer?.username ?? "V"} src={viewer?.avatarUrl} /></span>
          <div className="min-w-0"><p className="truncate text-base font-black leading-none tracking-tight">{viewer?.displayName ?? viewer?.username ?? "Your ChitChat"}</p><p className="mt-1 line-clamp-2 text-xs leading-4 text-muted-fg">{viewer?.about?.trim() || "Your private inbox"}</p></div>
        </button>} />
        <div className="flex shrink-0 items-center gap-1 sm:hidden">
          <AccountSettingsDialog trigger={<button type="button" aria-label="Open settings" className="tap-target grid size-8 touch-manipulation place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition active:scale-95 hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)]"><Settings2 size={17} /></button>} />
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
            className="vellum-field h-11 w-full rounded-xl pl-10 pr-16 text-sm"
          />
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("vellum:open-command"))}
            aria-label="Open command palette"
            title="Search everything (Ctrl/⌘ K)"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-border px-1.5 py-1 text-[10px] font-medium text-muted-fg tabular-nums transition-colors hover:bg-[var(--surface)] hover:text-foreground"
          >
            ⌘K
          </button>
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

          <div className="silent-scroll mt-4 flex-1 overflow-y-auto px-3 pb-24 md:px-2 md:pb-3">
            {!loaded && !error ? (
              <ConversationListSkeleton />
            ) : error ? (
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
              visible.map((item, index) => (
                <div
                  key={item.id}
                  className="group animate-rise-in relative"
                  style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
                >
                  <Link
                    href={conversationPath(item)}
                    className={`mb-2.5 flex items-center gap-3 rounded-2xl border px-3 py-3 shadow-[0_8px_22px_color-mix(in_oklch,var(--glass-shadow)_28%,transparent)] transition-all md:my-1.5 ${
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
                    <span className="min-w-0 flex-1 pr-9">
                      <span className="flex items-baseline justify-between gap-1.5">
                        <span className="flex items-center gap-1.5 truncate">
                          <strong className="truncate text-sm">{displayName(item)}</strong>
                          {item.isPinned && (
                            <Pin size={12} className="shrink-0 text-amber-400 fill-amber-400" />
                          )}
                          {item.isMuted && (
                            <BellOff size={12} className="shrink-0 text-muted-fg/70" />
                          )}
                        </span>
                        {item.lastMessage && (
                          <time className="shrink-0 text-[11px] text-muted-fg tabular-nums">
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
                          <b className="ml-auto grid size-5 shrink-0 place-items-center rounded-full bg-accent text-[10px] text-accent-fg tabular-nums">
                            {item.unreadCount > 99 ? "99+" : item.unreadCount}
                          </b>
                        )}
                      </span>
                    </span>
                  </Link>

                  {/* Sidebar 3-Dots Quick Actions Menu */}
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity z-10">
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          aria-label="Conversation options"
                          className="grid size-8 place-items-center rounded-xl bg-[color-mix(in_oklch,var(--surface-strong)_85%,transparent)] text-muted-fg shadow-sm border border-[color-mix(in_oklch,var(--border)_80%,transparent)] hover:text-foreground hover:bg-[var(--surface-strong)] transition active:scale-90 backdrop-blur-md"
                        >
                          <MoreVertical size={15} />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content
                          side="right"
                          align="start"
                          sideOffset={8}
                          className="z-[250] min-w-44 overflow-hidden rounded-2xl border border-[color-mix(in_oklch,var(--border)_85%,white)] bg-[var(--surface-strong)] p-1.5 shadow-[0_16px_40px_rgba(0,0,0,0.5)] backdrop-blur-2xl animate-in fade-in zoom-in-95 font-sans text-xs"
                        >
                          {/* Pin / Unpin */}
                          <DropdownMenu.Item
                            onSelect={(e) => handleTogglePin(item, e as any)}
                            className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 font-semibold text-foreground outline-none hover:bg-[var(--surface)] transition"
                          >
                            {item.isPinned ? <PinOff size={14} className="text-amber-400" /> : <Pin size={14} className="text-amber-400" />}
                            <span>{item.isPinned ? "Unpin from top" : "Pin to top"}</span>
                          </DropdownMenu.Item>

                          {/* Mute / Unmute */}
                          <DropdownMenu.Item
                            onSelect={(e) => handleToggleMute(item, e as any)}
                            className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 font-semibold text-foreground outline-none hover:bg-[var(--surface)] transition"
                          >
                            {item.isMuted ? <BellRing size={14} className="text-blue-400" /> : <BellOff size={14} className="text-muted-fg" />}
                            <span>{item.isMuted ? "Unmute notifications" : "Mute notifications"}</span>
                          </DropdownMenu.Item>

                          {/* Archive / Unarchive */}
                          <DropdownMenu.Item
                            onSelect={(e) => handleToggleArchive(item, e as any)}
                            className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 font-semibold text-foreground outline-none hover:bg-[var(--surface)] transition"
                          >
                            <Archive size={14} className="text-purple-400" />
                            <span>{item.isArchived ? "Unarchive chat" : "Archive chat"}</span>
                          </DropdownMenu.Item>

                          <DropdownMenu.Separator className="my-1 h-px bg-[color-mix(in_oklch,var(--border)_60%,transparent)]" />

                          {/* Delete Conversation */}
                          <DropdownMenu.Item
                            onSelect={() => setDeletingConv(item)}
                            className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 font-semibold text-rose-400 outline-none hover:bg-rose-500/15 transition"
                          >
                            <Trash2 size={14} />
                            <span>{item.type === "group" ? "Leave group" : "Delete chat"}</span>
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {/* Delete Chat Confirmation Dialog */}
      <Dialog.Root open={!!deletingConv} onOpenChange={(open) => !open && setDeletingConv(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/65 backdrop-blur-md animate-in fade-in" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[310] w-[min(calc(100vw-2rem),24rem)] -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-[var(--border)] bg-[var(--surface-strong)] p-6 shadow-[0_24px_70px_rgba(0,0,0,0.6)] backdrop-blur-2xl animate-in zoom-in-95 text-center">
            <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-rose-500/15 text-rose-400 shadow-inner">
              <Trash2 size={22} />
            </div>
            <Dialog.Title className="text-lg font-black tracking-tight text-foreground">
              {deletingConv?.type === "group" ? "Leave this group?" : "Delete conversation?"}
            </Dialog.Title>
            <Dialog.Description className="mt-1.5 text-xs leading-relaxed text-muted-fg">
              {deletingConv?.type === "group"
                ? `You will leave "${displayName(deletingConv)}" and stop receiving messages.`
                : `Are you sure you want to delete your conversation with "${deletingConv ? displayName(deletingConv) : ""}"?`}
            </Dialog.Description>
            <div className="mt-6 flex items-center justify-center gap-3">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={actionBusy}
                  className="rounded-xl px-4 py-2.5 text-xs font-bold text-muted-fg hover:bg-[var(--surface)] hover:text-foreground transition"
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                onClick={confirmDeleteConversation}
                disabled={actionBusy}
                className="rounded-xl bg-rose-500 px-5 py-2.5 text-xs font-bold text-white shadow-[0_4px_16px_rgba(244,63,94,0.35)] transition hover:bg-rose-600 active:scale-95 disabled:opacity-50"
              >
                {actionBusy ? "Deleting…" : deletingConv?.type === "group" ? "Leave Group" : "Delete Chat"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </aside>
  );
}
