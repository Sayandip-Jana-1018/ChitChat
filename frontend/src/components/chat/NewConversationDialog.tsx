"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowUpRight, BookmarkCheck, Check, ContactRound, LoaderCircle, MessageCircle, Pencil, Save, Search, Trash2, UserPlus, UsersRound, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type ApiError, type Conversation, type User } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";

type Contact = { id: string; user: User; nickname: string | null; isBlocked: boolean };
type View = "discover" | "saved";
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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const activeQuery = screen === "group" ? groupQuery : query;
    if (!open || (screen === "people" && view !== "discover") || activeQuery.trim().length === 0) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const results = await api<User[]>(`/users/search?q=${encodeURIComponent(activeQuery.trim())}`, { signal: controller.signal });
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
    return () => { active = false; };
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
      const contact = await api<Contact>("/contacts", { method: "POST", body: JSON.stringify({ userId: person.id }) });
      setSavedUserIds((current) => new Set(current).add(person.id));
      setContacts((current) => current.some((item) => item.user.id === person.id) ? current : [...current, contact]);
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
      setContacts((current) => current.map((item) => item.id === updated.id ? updated : item));
      setEditingContactId(null);
      setNickname("");
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally {
      setBusyUserId(null);
    }
  }

  async function removeContact(contact: Contact) {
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

  function toggleGroupMember(person: User) {
    setSelectedMembers((current) => current.some((item) => item.id === person.id)
      ? current.filter((item) => item.id !== person.id)
      : [...current, person]);
  }

  async function createGroup() {
    const title = groupTitle.trim();
    if (!title || selectedMembers.length === 0) {
      setError("Give the group a name and choose at least one member.");
      return;
    }
    setBusyUserId("group");
    setError(null);
    try {
      const conversation = await api<Conversation>("/conversations/group", {
        method: "POST",
        body: JSON.stringify({ title, memberIds: selectedMembers.map((person) => person.id) }),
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

  function resetWhenClosed(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      setQuery("");
      setPeople([]);
      setError(null);
      setView("discover");
      setScreen("people");
      setEditingContactId(null);
      setGroupTitle("");
      setGroupQuery("");
      setGroupPeople([]);
      setSelectedMembers([]);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={resetWhenClosed}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-[color-mix(in_oklch,var(--background)_38%,transparent)] backdrop-blur-md" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[301] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 outline-none">
          <div className="glass-panel max-h-[min(43rem,calc(100dvh-2rem))] overflow-y-auto bg-[var(--elev-3)] px-5 py-6 shadow-[0_32px_100px_var(--glass-shadow)] sm:px-8 sm:py-8">
            <Dialog.Close aria-label="Close new conversation" className="absolute right-4 top-4 grid size-10 place-items-center rounded-xl text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground">
              <X size={19} />
            </Dialog.Close>
            <div className="mx-auto grid max-w-md place-items-center text-center">
              <div className="grid size-14 place-items-center rounded-2xl bg-[var(--accent-soft)] text-accent shadow-[0_12px_28px_color-mix(in_oklch,var(--accent)_24%,transparent)]">
                {screen === "group" ? <UsersRound size={24} /> : <MessageCircle size={24} />}
              </div>
              <Dialog.Title className="mt-5 text-3xl font-black tracking-[-.045em]">{screen === "group" ? "Create a group" : "Start a conversation"}</Dialog.Title>
              <Dialog.Description className="mt-2 max-w-sm text-sm leading-6 text-muted-fg">
                {screen === "group" ? "Choose registered ChitChat accounts. You stay in control as the first group admin." : "Find a verified ChitChat account by name, username, or phone. A message opens one private, reusable direct chat."}
              </Dialog.Description>
            </div>

            {screen === "people" && <div className="mx-auto mt-6 grid max-w-sm grid-cols-2 rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_60%,transparent)] p-1">
              <button type="button" onClick={() => setView("discover")} className={`inline-flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-bold transition ${view === "discover" ? "bg-[var(--accent-soft)] text-accent shadow-[var(--field-shadow)]" : "text-muted-fg hover:text-foreground"}`}>
                <Search size={16} /> Discover
              </button>
              <button type="button" onClick={() => setView("saved")} className={`inline-flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-bold transition ${view === "saved" ? "bg-[var(--accent-soft)] text-accent shadow-[var(--field-shadow)]" : "text-muted-fg hover:text-foreground"}`}>
                <BookmarkCheck size={16} /> Saved {contacts.length ? `(${contacts.length})` : ""}
              </button>
            </div>}

            {screen === "people" && <button type="button" onClick={() => { setScreen("group"); setError(null); }} className="mx-auto mt-3 inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-accent transition hover:bg-[var(--accent-soft)]"><UsersRound size={16} /> Create a group instead</button>}

            {screen === "group" && <div className="mt-6">
              <button type="button" onClick={() => { setScreen("people"); setError(null); }} className="inline-flex items-center gap-2 text-sm font-bold text-muted-fg transition hover:text-foreground"><ArrowLeft size={16} /> Back to people</button>
              <label className="mt-4 block text-sm font-bold">Group name<input value={groupTitle} onChange={(event) => setGroupTitle(event.target.value)} maxLength={80} placeholder="Weekend plans" className="vellum-field mt-2 h-12 w-full rounded-2xl px-4 text-sm font-medium outline-none" /></label>
              {selectedMembers.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{selectedMembers.map((person) => <button key={person.id} type="button" onClick={() => toggleGroupMember(person)} className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_oklch,var(--accent)_35%,var(--border))] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-bold text-accent"><Avatar size="sm" src={person.avatarUrl} initials={person.displayName} />{person.displayName}<X size={13} /></button>)}</div>}
              <label className="relative mt-4 block"><Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-fg" size={18} /><input autoFocus value={groupQuery} onChange={(event) => setGroupQuery(event.target.value)} placeholder="Find people to add" className="vellum-field h-13 w-full rounded-2xl py-3 pl-11 pr-4 text-sm outline-none" /></label>
            </div>}

            {screen === "people" && view === "discover" && <label className="relative mt-5 block">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-fg" size={18} />
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Name, @username, or +phone number"
                className="vellum-field h-13 w-full rounded-2xl py-3 pl-11 pr-4 text-sm outline-none"
              />
            </label>}

            <div className="mt-4 min-h-36">
              {screen === "group" ? (
                !groupQuery ? <div className="rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_66%,transparent)] px-5 py-6 text-center text-sm leading-6 text-muted-fg">Search verified ChitChat accounts, select members, then create the group. You can add more people and promote admins later.</div> : searching ? <div className="grid place-items-center py-9 text-sm text-muted-fg"><LoaderCircle className="mb-3 animate-spin text-accent" size={20} />Looking for people…</div> : groupPeople.length === 0 ? <div className="rounded-2xl border border-dashed border-border px-5 py-7 text-center text-sm text-muted-fg">No ChitChat account matches “{groupQuery}”.</div> : <div className="space-y-2">{groupPeople.map((person) => { const selected = selectedMembers.some((item) => item.id === person.id); return <button key={person.id} type="button" onClick={() => toggleGroupMember(person)} className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left shadow-[var(--field-shadow)] transition ${selected ? "border-[color-mix(in_oklch,var(--accent)_45%,var(--border))] bg-[var(--accent-soft)]" : "border-border bg-[color-mix(in_oklch,var(--surface)_78%,transparent)] hover:border-accent"}`}><Avatar size="md" src={person.avatarUrl} initials={person.displayName} presence={person.isOnline ? "online" : null} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{person.displayName}</span><span className="block truncate text-xs text-muted-fg">{person.username ? `@${person.username}` : "ChitChat member"}</span></span><span className={`grid size-7 place-items-center rounded-full border ${selected ? "border-accent bg-accent text-accent-fg" : "border-border text-transparent"}`}><Check size={15} /></span></button>; })}</div>
              ) : view === "saved" ? (
                contacts.length === 0 ? <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center text-sm leading-6 text-muted-fg"><ContactRound className="mx-auto mb-3 text-accent" size={22} />No saved contacts yet. Discover a registered account, then save it here with a private local name.</div> :
                <div className="space-y-2">
                  {contacts.map((contact) => {
                    const isBusy = busyUserId === contact.user.id;
                    const editing = editingContactId === contact.id;
                    return <article key={contact.id} className="rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_78%,transparent)] p-3 shadow-[var(--field-shadow)]">
                      <div className="flex items-center gap-3">
                        <Avatar size="md" src={contact.user.avatarUrl} initials={contact.user.displayName} presence={contact.user.isOnline ? "online" : null} />
                        <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{contact.nickname || contact.user.displayName}</p><p className="truncate text-xs text-muted-fg">{contact.nickname ? contact.user.displayName : (contact.user.username ? `@${contact.user.username}` : "ChitChat member")}</p></div>
                        <div className="flex shrink-0 gap-1.5">
                          <button type="button" onClick={() => { setEditingContactId(contact.id); setNickname(contact.nickname || ""); }} aria-label={`Rename ${contact.user.displayName}`} className="grid size-9 place-items-center rounded-xl border border-border text-muted-fg transition hover:border-accent hover:text-accent"><Pencil size={15} /></button>
                          <button type="button" onClick={() => void startConversation(contact.user)} disabled={isBusy} className="grid size-9 place-items-center rounded-xl bg-accent text-accent-fg shadow-[0_9px_20px_color-mix(in_oklch,var(--accent)_28%,transparent)] transition hover:bg-[var(--accent-strong)] disabled:opacity-45"><ArrowUpRight size={16} /></button>
                        </div>
                      </div>
                      {editing && <div className="mt-3 flex gap-2"><input autoFocus value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={64} placeholder="Private local name" className="vellum-field h-10 min-w-0 flex-1 rounded-xl px-3 text-sm outline-none" /><button type="button" onClick={() => void renameContact(contact)} disabled={isBusy} className="grid size-10 place-items-center rounded-xl bg-accent text-accent-fg disabled:opacity-45"><Save size={16} /></button><button type="button" onClick={() => void removeContact(contact)} disabled={isBusy} aria-label={`Remove ${contact.user.displayName}`} className="grid size-10 place-items-center rounded-xl border border-border text-muted-fg transition hover:border-[var(--danger)] hover:text-[var(--danger)] disabled:opacity-45"><Trash2 size={16} /></button></div>}
                    </article>;
                  })}
                </div>
              ) : !query ? (
                <div className="rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_66%,transparent)] px-5 py-6 text-center text-sm leading-6 text-muted-fg">
                  Direct chats only connect verified ChitChat accounts. Search by a registered phone number, name, or username; save the account only if you want it in your private address book.
                </div>
              ) : searching ? (
                <div className="grid place-items-center py-9 text-sm text-muted-fg"><LoaderCircle className="mb-3 animate-spin text-accent" size={20} />Looking for people…</div>
              ) : people.length === 0 && !error ? (
                <div className="rounded-2xl border border-dashed border-border px-5 py-7 text-center text-sm text-muted-fg">No ChitChat account matches “{query}”.</div>
              ) : (
                <div className="space-y-2">
                  {people.map((person) => {
                    const isBusy = busyUserId === person.id;
                    const isSaved = savedUserIds.has(person.id);
                    return <article key={person.id} className="flex items-center gap-3 rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_78%,transparent)] p-3 shadow-[var(--field-shadow)]">
                      <Avatar size="md" src={person.avatarUrl} initials={person.displayName} presence={person.isOnline ? "online" : null} />
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{person.displayName}</p><p className="truncate text-xs text-muted-fg">{person.username ? `@${person.username}` : "ChitChat member"}</p></div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button onClick={() => void saveContact(person)} disabled={isBusy || isSaved} aria-label={`Save ${person.displayName} as a contact`} className="grid size-9 place-items-center rounded-xl border border-border text-muted-fg transition hover:border-accent hover:bg-[var(--accent-soft)] hover:text-accent disabled:opacity-45">
                          <UserPlus size={16} />
                        </button>
                        <button onClick={() => void startConversation(person)} disabled={isBusy} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3 text-xs font-bold text-accent-fg shadow-[0_9px_20px_color-mix(in_oklch,var(--accent)_28%,transparent)] transition hover:bg-[var(--accent-strong)] disabled:opacity-45">
                          {isBusy ? <LoaderCircle className="animate-spin" size={15} /> : <>Message <ArrowUpRight size={15} /></>}
                        </button>
                      </div>
                    </article>;
                  })}
                </div>
              )}
              {error && <p role="alert" className="mt-3 rounded-xl bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-4 py-3 text-center text-sm text-[var(--danger)]">{error}</p>}
              {screen === "group" && <button type="button" onClick={() => void createGroup()} disabled={busyUserId === "group" || !groupTitle.trim() || selectedMembers.length === 0} className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-accent px-5 text-sm font-bold text-accent-fg shadow-[0_14px_30px_color-mix(in_oklch,var(--accent)_30%,transparent)] transition hover:bg-[var(--accent-strong)] disabled:cursor-not-allowed disabled:opacity-45">{busyUserId === "group" ? <LoaderCircle className="animate-spin" size={17} /> : <><UsersRound size={17} /> Create group ({selectedMembers.length})</>}</button>}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
