"use client";

import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowLeft,
  ArrowUpRight,
  BookmarkCheck,
  Check,
  ContactRound,
  Copy,
  Info,
  LoaderCircle,
  MessageCircle,
  Pencil,
  Phone,
  QrCode,
  Save,
  Search,
  Share2,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  UsersRound,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type ApiError, type Conversation, type User } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";
import { ContactProfileDialog } from "./ContactProfileDialog";

type Contact = { id: string; user: User; nickname: string | null; isBlocked: boolean };
type View = "discover" | "saved" | "invite";
type Screen = "people" | "group";

export function NewConversationDialog({ trigger }: { trigger: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<User[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [savedUserIds, setSavedUserIds] = useState<Set<string>>(new Set());
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [view, setView] = useState<View>("discover");
  const [screen, setScreen] = useState<Screen>("people");
  const [groupTitle, setGroupTitle] = useState("");
  const [groupQuery, setGroupQuery] = useState("");
  const [groupPeople, setGroupPeople] = useState<User[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<User[]>([]);
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [nickname, setNickname] = useState("");
  const [viewer, setViewer] = useState<User | null>(null);
  const [inspectedUser, setInspectedUser] = useState<User | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api<User>("/auth/me")
      .then(setViewer)
      .catch(() => undefined);
  }, [open]);

  useEffect(() => {
    const activeQuery = screen === "group" ? groupQuery : query;
    if (!open || (screen === "people" && view !== "discover") || activeQuery.trim().length === 0) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const results = await api<User[]>(
          `/users/search?q=${encodeURIComponent(activeQuery.trim())}`,
          { signal: controller.signal }
        );
        if (!controller.signal.aborted) {
          if (screen === "group") setGroupPeople(results);
          else setPeople(results);
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError((cause as ApiError).message);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 180);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query, groupQuery, screen, view]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void api<Contact[]>("/contacts")
      .then((items) => {
        if (!active) return;
        setContacts(items.filter((item) => !item.isBlocked));
        setSavedUserIds(new Set(items.filter((item) => !item.isBlocked).map((item) => item.user.id)));
      })
      .catch((cause) => active && setError((cause as ApiError).message));
    return () => {
      active = false;
    };
  }, [open]);

  async function startConversation(person: User) {
    setBusyUserId(person.id);
    setError(null);
    try {
      const conversation = await api<Conversation>("/conversations/direct", {
        method: "POST",
        body: JSON.stringify({ userId: person.id }),
      });
      window.dispatchEvent(new Event("vellum:conversationschanged"));
      setOpen(false);
      router.push(`/chats/${conversation.id}`);
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setBusyUserId(null);
    }
  }

  async function saveContact(person: User) {
    setBusyUserId(person.id);
    setError(null);
    try {
      const contact = await api<Contact>("/contacts", {
        method: "POST",
        body: JSON.stringify({ userId: person.id }),
      });
      setSavedUserIds((current) => new Set(current).add(person.id));
      setContacts((current) => (current.some((item) => item.user.id === person.id) ? current : [...current, contact]));
    } catch (cause) {
      const apiError = cause as ApiError;
      if (apiError.code === "CONTACT_EXISTS") setSavedUserIds((current) => new Set(current).add(person.id));
      else setError(apiError.message);
    } finally {
      setBusyUserId(null);
    }
  }

  async function renameContact(contact: Contact) {
    setBusyUserId(contact.user.id);
    setError(null);
    try {
      const updated = await api<Contact>(`/contacts/${contact.id}`, {
        method: "PATCH",
        body: JSON.stringify({ nickname }),
      });
      setContacts((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setEditingContactId(null);
      setNickname("");
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setBusyUserId(null);
    }
  }

  async function removeContact(contact: Contact) {
    if (!window.confirm(`Remove ${contact.nickname ?? contact.user.displayName} from your saved contacts?`)) return;
    setBusyUserId(contact.user.id);
    setError(null);
    try {
      await api(`/contacts/${contact.id}`, { method: "DELETE" });
      setContacts((current) => current.filter((item) => item.id !== contact.id));
      setSavedUserIds((current) => {
        const next = new Set(current);
        next.delete(contact.user.id);
        return next;
      });
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setBusyUserId(null);
    }
  }

  async function createGroup() {
    if (!groupTitle.trim()) {
      setError("Please provide a group name.");
      return;
    }
    setBusyUserId("group-create");
    setError(null);
    try {
      const conversation = await api<Conversation>("/conversations/group", {
        method: "POST",
        body: JSON.stringify({
          title: groupTitle.trim(),
          memberUserIds: selectedMembers.map((m) => m.id),
        }),
      });
      window.dispatchEvent(new Event("vellum:conversationschanged"));
      setOpen(false);
      setScreen("people");
      setGroupTitle("");
      setSelectedMembers([]);
      router.push(`/chats/${conversation.id}`);
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setBusyUserId(null);
    }
  }

  const inviteUrl = typeof window !== "undefined" ? `${window.location.origin}/welcome?ref=${viewer?.username || ""}` : "";

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      // ignore
    }
  };

  const filteredContacts = useMemo(() => {
    if (!query.trim()) return contacts;
    const q = query.toLowerCase();
    return contacts.filter(
      (c) =>
        c.user.displayName.toLowerCase().includes(q) ||
        (c.user.username && c.user.username.toLowerCase().includes(q)) ||
        (c.nickname && c.nickname.toLowerCase().includes(q))
    );
  }, [contacts, query]);

  return (
    <>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[250] bg-black/45 backdrop-blur-md animate-in fade-in" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[251] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 outline-none animate-in zoom-in-95">
            <div className="relative flex max-h-[min(48rem,calc(100dvh-2.5rem))] flex-col overflow-hidden rounded-[2.25rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_94%,transparent)] p-6 shadow-[0_32px_100px_var(--glass-shadow)] backdrop-blur-3xl sm:p-8">
              
              {/* Close Button */}
              <Dialog.Close
                aria-label="Close dialog"
                className="absolute right-6 top-6 z-20 grid size-9 place-items-center rounded-full border border-border/60 bg-[var(--surface)] text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
              >
                <X size={17} />
              </Dialog.Close>

              {screen === "group" ? (
                /* Group Creation Screen */
                <div>
                  <div className="mx-auto mb-6 max-w-sm text-center">
                    <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--accent-soft)] text-accent shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_24%,transparent)]">
                      <UsersRound size={24} />
                    </div>
                    <Dialog.Title className="text-2xl font-black tracking-tight text-foreground">
                      New ChitChat group
                    </Dialog.Title>
                    <Dialog.Description className="mt-1 text-xs text-muted-fg">
                      Create a conversation with up to 100 people.
                    </Dialog.Description>
                  </div>

                  <div className="space-y-3">
                    <input
                      type="text"
                      value={groupTitle}
                      onChange={(e) => setGroupTitle(e.target.value)}
                      placeholder="Group name…"
                      className="vellum-field h-11 w-full rounded-2xl px-4 text-xs font-semibold outline-none placeholder:text-muted-fg"
                      autoFocus
                    />

                    {selectedMembers.length > 0 && (
                      <div className="silent-scroll flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                        {selectedMembers.map((m) => (
                          <span
                            key={m.id}
                            className="inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-[var(--accent-soft)] py-1 pl-2.5 pr-1.5 text-xs font-bold text-foreground"
                          >
                            {m.displayName}
                            <button
                              type="button"
                              onClick={() => setSelectedMembers((cur) => cur.filter((x) => x.id !== m.id))}
                              className="grid size-4 place-items-center rounded-full hover:bg-[var(--surface)]"
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="relative">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-fg" size={15} />
                      <input
                        type="text"
                        value={groupQuery}
                        onChange={(e) => setGroupQuery(e.target.value)}
                        placeholder="Search members by name or @username…"
                        className="vellum-field h-10 w-full rounded-2xl pl-10 pr-4 text-xs outline-none placeholder:text-muted-fg"
                      />
                    </div>

                    <div className="silent-scroll max-h-48 space-y-1.5 overflow-y-auto pr-1">
                      {groupPeople.map((person) => {
                        const isSelected = selectedMembers.some((m) => m.id === person.id);
                        return (
                          <button
                            key={person.id}
                            type="button"
                            onClick={() => {
                              setSelectedMembers((cur) =>
                                isSelected ? cur.filter((x) => x.id !== person.id) : [...cur, person]
                              );
                            }}
                            className={`flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition ${
                              isSelected
                                ? "border-accent bg-[var(--accent-soft)] text-foreground"
                                : "border-border/60 bg-[var(--surface)] text-muted-fg hover:border-accent/40 hover:text-foreground"
                            }`}
                          >
                            <Avatar size="sm" initials={person.displayName} src={person.avatarUrl} />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-foreground">{person.displayName}</p>
                              {person.username && <p className="text-[10.5px] text-muted-fg">@{person.username}</p>}
                            </div>
                            <div
                              className={`grid size-5 place-items-center rounded-lg border ${
                                isSelected ? "border-accent bg-accent text-accent-fg" : "border-border"
                              }`}
                            >
                              {isSelected && <Check size={12} strokeWidth={3} />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-6 flex items-center justify-between border-t border-border/60 pt-4">
                    <button
                      type="button"
                      onClick={() => setScreen("people")}
                      className="inline-flex items-center gap-1 text-xs font-bold text-muted-fg hover:text-foreground"
                    >
                      <ArrowLeft size={14} /> Back
                    </button>
                    <button
                      type="button"
                      onClick={createGroup}
                      disabled={!groupTitle.trim() || busyUserId === "group-create"}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-xs font-bold text-accent-fg shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_28%,transparent)] transition hover:bg-[var(--accent-strong)] active:scale-95 disabled:opacity-50"
                    >
                      {busyUserId === "group-create" ? <LoaderCircle className="animate-spin" size={15} /> : <UsersRound size={15} />}
                      Create Group ({selectedMembers.length})
                    </button>
                  </div>
                </div>
              ) : (
                /* Main Contacts & Discovery View */
                <div>
                  {/* Center Aligned Header */}
                  <div className="mx-auto mb-5 max-w-sm text-center">
                    <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--accent-soft)] text-accent shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_24%,transparent)]">
                      <ContactRound size={24} />
                    </div>
                    <Dialog.Title className="text-2xl font-black tracking-tight text-foreground">
                      Contacts & Discovery
                    </Dialog.Title>
                    <Dialog.Description className="mt-1 text-xs text-muted-fg">
                      Connect with people on ChitChat or start a new group.
                    </Dialog.Description>
                  </div>

                  {/* 3-Segmented Navigation Tabs - Wide Single Line */}
                  <div className="mx-auto mb-4 grid w-full max-w-lg grid-cols-3 gap-1.5 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-1.5 shadow-inner">
                    <button
                      type="button"
                      onClick={() => setView("discover")}
                      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl py-2.5 px-2 text-xs font-bold transition duration-150 ${
                        view === "discover"
                          ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_28%,transparent)]"
                          : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                      }`}
                    >
                      <Search size={14} /> Discover
                    </button>
                    <button
                      type="button"
                      onClick={() => setView("saved")}
                      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl py-2.5 px-2 text-xs font-bold transition duration-150 ${
                        view === "saved"
                          ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_28%,transparent)]"
                          : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                      }`}
                    >
                      <BookmarkCheck size={14} /> Address Book ({contacts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setView("invite")}
                      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl py-2.5 px-2 text-xs font-bold transition duration-150 ${
                        view === "invite"
                          ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_28%,transparent)]"
                          : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                      }`}
                    >
                      <Sparkles size={14} /> Invite
                    </button>
                  </div>

                  {/* New Group CTA Pill - Center Aligned */}
                  <div className="mb-4 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setScreen("group")}
                      className="inline-flex items-center gap-2 rounded-full border border-border/80 bg-[var(--surface)] px-4 py-1.5 text-xs font-bold text-accent shadow-sm transition hover:border-accent hover:bg-[var(--accent-soft)] active:scale-95"
                    >
                      <UsersRound size={14} /> + Create New Group
                    </button>
                  </div>

                  {/* Search Bar for Discover & Saved */}
                  {view !== "invite" && (
                    <div className="relative mb-3">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-fg" size={15} />
                      <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={
                          view === "discover"
                            ? "Search by name, @username or +phone…"
                            : "Filter saved contacts by name or nickname…"
                        }
                        className="vellum-field h-11 w-full rounded-2xl pl-10 pr-4 text-xs font-semibold outline-none placeholder:text-muted-fg"
                        autoFocus
                      />
                    </div>
                  )}

                  {/* Tab 1: Discover People */}
                  {view === "discover" && (
                    <div className="silent-scroll min-h-[14rem] max-h-64 space-y-2 overflow-y-auto pr-1">
                      {searching ? (
                        <div className="flex flex-col items-center justify-center py-10 text-xs text-muted-fg">
                          <LoaderCircle className="mb-2 animate-spin text-accent" size={20} />
                          Searching registered ChitChat users…
                        </div>
                      ) : !query.trim() ? (
                        <div className="py-10 text-center text-xs text-muted-fg">
                          Type a name, <span className="font-semibold text-accent">@username</span> or <span className="font-semibold text-accent">+phone</span> to discover someone.
                        </div>
                      ) : people.length === 0 ? (
                        <div className="py-10 text-center text-xs text-muted-fg">
                          No users found matching “{query}”.
                        </div>
                      ) : (
                        people.map((person) => {
                          const isSaved = savedUserIds.has(person.id);
                          return (
                            <div
                              key={person.id}
                              className="flex items-center gap-3 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_70%,transparent)] p-3 shadow-sm transition hover:border-accent/40"
                            >
                              <button
                                type="button"
                                onClick={() => setInspectedUser(person)}
                                title="View profile"
                                className="group relative"
                              >
                                <Avatar size="md" initials={person.displayName} src={person.avatarUrl} presence={person.isOnline ? "online" : null} />
                              </button>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <p className="truncate text-xs font-bold text-foreground sm:text-sm">{person.displayName}</p>
                                  {isSaved && (
                                    <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[9.5px] font-bold text-accent">
                                      Saved
                                    </span>
                                  )}
                                </div>
                                <p className="truncate text-[11px] text-muted-fg">
                                  {person.username ? `@${person.username}` : "ChitChat member"}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setInspectedUser(person)}
                                  aria-label="View info"
                                  title="View info"
                                  className="grid size-8 place-items-center rounded-xl border border-border/70 bg-[var(--surface)] text-muted-fg transition hover:text-foreground"
                                >
                                  <Info size={14} />
                                </button>
                                {!isSaved && (
                                  <button
                                    type="button"
                                    onClick={() => saveContact(person)}
                                    disabled={busyUserId === person.id}
                                    aria-label="Save to contacts"
                                    title="Save to contacts"
                                    className="grid size-8 place-items-center rounded-xl border border-border/70 bg-[var(--surface)] text-muted-fg transition hover:border-accent hover:text-accent"
                                  >
                                    <UserPlus size={14} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => startConversation(person)}
                                  disabled={busyUserId === person.id}
                                  className="inline-flex h-8 items-center gap-1 rounded-xl bg-accent px-3 text-xs font-bold text-accent-fg shadow-sm transition hover:bg-[var(--accent-strong)]"
                                >
                                  <MessageCircle size={13} /> Chat
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* Tab 2: Address Book (Saved Contacts) */}
                  {view === "saved" && (
                    <div className="silent-scroll min-h-[14rem] max-h-64 space-y-2 overflow-y-auto pr-1">
                      {filteredContacts.length === 0 ? (
                        <div className="py-10 text-center text-xs text-muted-fg">
                          {query ? "No contacts matching filter." : "No contacts saved yet. Discover someone to add."}
                        </div>
                      ) : (
                        filteredContacts.map((contact) => (
                          <div
                            key={contact.id}
                            className="flex items-center gap-3 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_70%,transparent)] p-3 shadow-sm transition hover:border-accent/40"
                          >
                            <button
                              type="button"
                              onClick={() => setInspectedUser(contact.user)}
                              title="View profile"
                            >
                              <Avatar size="md" initials={contact.user.displayName} src={contact.user.avatarUrl} presence={contact.user.isOnline ? "online" : null} />
                            </button>
                            <div className="min-w-0 flex-1">
                              {editingContactId === contact.id ? (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={nickname}
                                    onChange={(e) => setNickname(e.target.value)}
                                    placeholder="Nickname…"
                                    className="vellum-field h-8 w-36 rounded-lg px-2 text-xs font-semibold outline-none"
                                    autoFocus
                                  />
                                  <button
                                    type="button"
                                    onClick={() => renameContact(contact)}
                                    className="grid size-8 place-items-center rounded-lg bg-accent text-accent-fg"
                                  >
                                    <Save size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingContactId(null)}
                                    className="grid size-8 place-items-center rounded-lg text-muted-fg"
                                  >
                                    <X size={13} />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <p className="truncate text-xs font-bold text-foreground sm:text-sm">
                                    {contact.nickname ? `${contact.nickname} (${contact.user.displayName})` : contact.user.displayName}
                                  </p>
                                  <p className="truncate text-[11px] text-muted-fg">
                                    {contact.user.username ? `@${contact.user.username}` : "Saved contact"}
                                  </p>
                                </>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingContactId(contact.id);
                                  setNickname(contact.nickname ?? "");
                                }}
                                aria-label="Edit nickname"
                                title="Edit nickname"
                                className="grid size-8 place-items-center rounded-xl border border-border/70 bg-[var(--surface)] text-muted-fg transition hover:text-accent"
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeContact(contact)}
                                aria-label="Remove contact"
                                title="Remove contact"
                                className="grid size-8 place-items-center rounded-xl border border-border/70 bg-[var(--surface)] text-muted-fg transition hover:text-[var(--danger)]"
                              >
                                <Trash2 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => startConversation(contact.user)}
                                className="inline-flex h-8 items-center gap-1 rounded-xl bg-accent px-3 text-xs font-bold text-accent-fg shadow-sm transition hover:bg-[var(--accent-strong)]"
                              >
                                <MessageCircle size={13} /> Chat
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {/* Tab 3: Invite Friends */}
                  {view === "invite" && (
                    <div className="rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_70%,transparent)] p-4 text-center">
                      <div className="mx-auto mb-2 grid size-10 place-items-center rounded-xl bg-[var(--accent-soft)] text-accent">
                        <Sparkles size={20} />
                      </div>
                      <p className="text-xs font-black text-foreground">Personal ChitChat Invite</p>
                      <p className="mt-0.5 text-[11px] text-muted-fg">Share your link to connect seamlessly.</p>
                      
                      <div className="mt-3 flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={inviteUrl}
                          className="vellum-field h-10 flex-1 truncate rounded-xl px-3 text-xs outline-none select-all"
                        />
                        <button
                          type="button"
                          onClick={handleCopyInvite}
                          className={`flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition ${
                            copiedInvite ? "bg-[var(--online)] text-white" : "bg-accent text-accent-fg hover:bg-[var(--accent-strong)]"
                          }`}
                        >
                          {copiedInvite ? <Check size={14} /> : <Copy size={14} />}
                          {copiedInvite ? "Copied!" : "Copy"}
                        </button>
                      </div>
                    </div>
                  )}

                  {error && (
                    <p role="alert" className="mt-3 rounded-xl bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-3 py-2 text-center text-xs text-[var(--danger)]">
                      {error}
                    </p>
                  )}
                </div>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Inspected Contact Profile Modal */}
      <ContactProfileDialog
        user={inspectedUser}
        open={!!inspectedUser}
        onOpenChange={(op) => !op && setInspectedUser(null)}
        onUpdated={() => {
          api<Contact[]>("/contacts").then(setContacts).catch(() => undefined);
        }}
      />
    </>
  );
}
