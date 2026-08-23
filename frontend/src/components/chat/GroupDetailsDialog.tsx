"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Camera, Check, Copy, Crown, Link2, LoaderCircle, LogOut, Search, Shield, Trash2, UserPlus, UsersRound, X } from "lucide-react";
import { type ChangeEvent, useEffect, useMemo, useState } from "react";
import { api, type ApiError, type Conversation, type GroupInvite, type User } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";

type Props = {
  conversation: Conversation;
  viewer: User | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (conversation: Conversation) => void;
  onLeft: () => void;
};

export function GroupDetailsDialog({ conversation, viewer, open, onOpenChange, onUpdated, onLeft }: Props) {
  const [title, setTitle] = useState(conversation.title ?? "");
  const [peopleQuery, setPeopleQuery] = useState("");
  const [results, setResults] = useState<User[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invites, setInvites] = useState<GroupInvite[]>([]);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  const isAdmin = conversation.myRole === "admin";
  const activeMembers = useMemo(
    () => (conversation.participants ?? []).filter((member) => !member.leftAt),
    [conversation.participants]
  );

  useEffect(() => {
    if (!open) return;
    setTitle(conversation.title ?? "");
    setPeopleQuery("");
    setResults([]);
    setError(null);
    if (conversation.myRole === "admin") {
      void api<GroupInvite[]>(`/conversations/${conversation.id}/invites`).then(setInvites).catch((cause) => setError((cause as ApiError).message));
    }
  }, [conversation.id, conversation.myRole, conversation.title, open]);

  useEffect(() => {
    if (!open || !isAdmin || peopleQuery.trim().length === 0) {
      setResults((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const found = await api<User[]>(`/users/search?q=${encodeURIComponent(peopleQuery.trim())}`, { signal: controller.signal });
        if (!controller.signal.aborted) setResults(found.filter((person) => !activeMembers.some((member) => member.user.id === person.id)));
      } catch (cause) {
        if (!controller.signal.aborted) setError((cause as ApiError).message);
      }
    }, 180);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [activeMembers, isAdmin, open, peopleQuery]);

  async function updateConversation(payload: Record<string, unknown>, busyKey: string) {
    setBusy(busyKey); setError(null);
    try {
      const updated = await api<Conversation>(`/conversations/${conversation.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      onUpdated(updated);
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setBusy(null); }
  }

  async function uploadAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy("avatar"); setError(null);
    try {
      const form = new FormData(); form.append("file", file);
      const upload = await api<{ url: string }>("/uploads/avatar", { method: "POST", body: form });
      const updated = await api<Conversation>(`/conversations/${conversation.id}`, { method: "PATCH", body: JSON.stringify({ avatarUrl: upload.url }) });
      onUpdated(updated);
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setBusy(null); }
  }

  async function addMember(person: User) {
    setBusy(person.id); setError(null);
    try {
      const updated = await api<Conversation>(`/conversations/${conversation.id}/members`, { method: "POST", body: JSON.stringify({ userIds: [person.id] }) });
      onUpdated(updated); setPeopleQuery(""); setResults([]);
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setBusy(null); }
  }

  async function changeRole(userId: string, role: "admin" | "member") {
    setBusy(userId); setError(null);
    try {
      const updated = await api<Conversation>(`/conversations/${conversation.id}/members/${userId}`, { method: "PATCH", body: JSON.stringify({ role }) });
      onUpdated(updated);
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setBusy(null); }
  }

  async function removeMember(userId: string) {
    setBusy(userId); setError(null);
    try {
      const updated = await api<Conversation>(`/conversations/${conversation.id}/members/${userId}`, { method: "DELETE" });
      onUpdated(updated);
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setBusy(null); }
  }

  async function leaveGroup() {
    setBusy("leave"); setError(null);
    try {
      await api(`/conversations/${conversation.id}/leave`, { method: "POST" });
      onOpenChange(false); onLeft();
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setBusy(null); }
  }

  async function createInvite() {
    setBusy("invite"); setError(null);
    try {
      const invite = await api<GroupInvite>(`/conversations/${conversation.id}/invites`, { method: "POST", body: JSON.stringify({ expiresInHours: 168, maxUses: 100 }) });
      setInvites((current) => [invite, ...current]);
      await copyInvite(invite);
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setBusy(null); }
  }

  async function copyInvite(invite: GroupInvite) {
    if (!invite.token) {
      setError("For safety, a link can only be copied at the moment it is created. Create a fresh link instead.");
      return;
    }
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/join/${invite.token}`);
      setCopiedInviteId(invite.id);
      window.setTimeout(() => setCopiedInviteId((current) => current === invite.id ? null : current), 2_000);
    } catch { setError("Your browser blocked clipboard access. Copy the link after allowing clipboard permission."); }
  }

  async function revokeInvite(invite: GroupInvite) {
    setBusy(invite.id); setError(null);
    try {
      await api(`/conversations/${conversation.id}/invites/${invite.id}`, { method: "DELETE" });
      setInvites((current) => current.map((item) => item.id === invite.id ? { ...item, revoked: true } : item));
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setBusy(null); }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-md animate-in fade-in" />
        <Dialog.Content className="sheet-panel-m fixed left-1/2 top-1/2 z-[301] flex max-h-[calc(100dvh-2.5rem)] w-[min(calc(100vw-2rem),40rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[2.5rem] border border-[color-mix(in_oklch,var(--border)_85%,white)] bg-[var(--surface-strong)] shadow-[0_32px_100px_var(--glass-shadow)] backdrop-blur-3xl outline-none animate-in zoom-in-95">
          <Dialog.Close
            aria-label="Close group details"
            className="absolute right-4 top-4 z-20 grid size-10 place-items-center rounded-2xl text-muted-fg transition hover:bg-[var(--surface)] hover:text-foreground active:scale-95"
          >
            <X size={19} />
          </Dialog.Close>

          <div className="silent-scroll flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-8 sm:py-8">
            <div className="mx-auto grid max-w-lg place-items-center text-center">
              <span className="grid size-14 place-items-center rounded-2xl bg-[var(--accent-soft)] text-accent shadow-[0_12px_28px_color-mix(in_oklch,var(--accent)_24%,transparent)]">
                <UsersRound size={24} />
              </span>
              <Dialog.Title className="font-display mt-5 text-3xl font-black">
                Group details
              </Dialog.Title>
              <Dialog.Description className="mt-2 text-sm leading-6 text-muted-fg">
                A shared space, with membership and roles enforced by ChitChat's backend.
              </Dialog.Description>
            </div>

            <section className="mt-7 rounded-3xl border border-border bg-[color-mix(in_oklch,var(--surface)_58%,transparent)] p-4 sm:p-5">
              <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left">
                <Avatar size="xl" src={conversation.avatarUrl} initials={conversation.title ?? "Group"} />
                <div className="min-w-0 flex-1">
                  <p className="font-black">{conversation.title}</p>
                  <p className="mt-1 text-sm text-muted-fg">
                    {activeMembers.length} member{activeMembers.length === 1 ? "" : "s"} · {isAdmin ? "You are an admin" : "Member"}
                  </p>
                </div>
                {isAdmin && (
                  <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-border px-4 text-sm font-bold transition hover:border-accent hover:text-accent">
                    <Camera size={16} />
                    {busy === "avatar" ? "Saving…" : "Change photo"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"
                      onChange={uploadAvatar}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
              {isAdmin && (
                <div className="mt-5 flex gap-2">
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={80}
                    className="vellum-field h-11 min-w-0 flex-1 rounded-xl px-3 text-sm font-semibold outline-none"
                  />
                  <button
                    type="button"
                    disabled={!title.trim() || title.trim() === conversation.title || busy === "title"}
                    onClick={() => void updateConversation({ title: title.trim() }, "title")}
                    className="rounded-xl bg-accent px-4 text-sm font-bold text-accent-fg transition hover:bg-[var(--accent-strong)] disabled:opacity-45"
                  >
                    {busy === "title" ? <LoaderCircle className="animate-spin" size={17} /> : "Save name"}
                  </button>
                </div>
              )}
            </section>

            {isAdmin && (
              <section className="mt-5 rounded-3xl border border-border bg-[color-mix(in_oklch,var(--surface)_48%,transparent)] p-4 sm:p-5">
                <p className="font-black">Add members</p>
                <label className="relative mt-3 block">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-fg" size={16} />
                  <input
                    value={peopleQuery}
                    onChange={(event) => setPeopleQuery(event.target.value)}
                    placeholder="Name, @username, or +phone number"
                    className="vellum-field h-11 w-full rounded-xl pl-10 pr-3 text-sm outline-none"
                  />
                </label>
                {results.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {results.map((person) => (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => void addMember(person)}
                        disabled={busy === person.id}
                        className="flex w-full items-center gap-3 rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_74%,transparent)] p-2.5 text-left transition hover:border-accent"
                      >
                        <Avatar size="sm" src={person.avatarUrl} initials={person.displayName} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold">{person.displayName}</span>
                          <span className="block truncate text-xs text-muted-fg">
                            {person.username ? `@${person.username}` : "ChitChat member"}
                          </span>
                        </span>
                        <UserPlus size={17} className="text-accent" />
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}

            {isAdmin && (
              <section className="mt-5 rounded-3xl border border-border bg-[color-mix(in_oklch,var(--surface)_48%,transparent)] p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-black">Invite link</p>
                    <p className="mt-1 text-sm leading-5 text-muted-fg">
                      A revocable link expires in seven days and admits up to 100 people.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void createInvite()}
                    disabled={busy === "invite"}
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-bold text-accent-fg shadow-[0_9px_20px_color-mix(in_oklch,var(--accent)_28%,transparent)] transition hover:bg-[var(--accent-strong)] disabled:opacity-45"
                  >
                    {busy === "invite" ? <LoaderCircle className="animate-spin" size={16} /> : <Link2 size={16} />} Create link
                  </button>
                </div>
                {invites.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {invites.slice(0, 3).map((invite) => (
                      <div
                        key={invite.id}
                        className="flex items-center gap-3 rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_72%,transparent)] p-3"
                      >
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-accent">
                          <Link2 size={16} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-bold">
                            {invite.revoked ? "Revoked link" : invite.token ? "Link ready to share" : "Existing secure link"}
                          </span>
                          <span className="block text-xs text-muted-fg">
                            {invite.useCount}
                            {invite.maxUses ? `/${invite.maxUses}` : ""} uses · expires {new Date(invite.expiresAt).toLocaleDateString()}
                          </span>
                        </span>
                        {!invite.revoked && (
                          <>
                            {invite.token && (
                              <button
                                type="button"
                                onClick={() => void copyInvite(invite)}
                                aria-label="Copy invite link"
                                className="grid size-9 place-items-center rounded-xl border border-border text-muted-fg transition hover:border-accent hover:text-accent"
                              >
                                {copiedInviteId === invite.id ? <Check size={16} /> : <Copy size={16} />}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void revokeInvite(invite)}
                              disabled={busy === invite.id}
                              aria-label="Revoke invite link"
                              className="grid size-9 place-items-center rounded-xl border border-border text-muted-fg transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
                            >
                              <Trash2 size={15} />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            <section className="mt-5">
              <div className="flex items-center justify-between">
                <p className="font-black">Members</p>
                <span className="text-xs font-semibold text-muted-fg">{activeMembers.length} total</span>
              </div>
              <div className="mt-3 space-y-2">
                {activeMembers.map((member) => {
                  const isViewer = member.user.id === viewer?.id;
                  const isMemberAdmin = member.role === "admin";
                  return (
                    <article
                      key={member.user.id}
                      className="flex items-center gap-3 rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_58%,transparent)] p-3"
                    >
                      <Avatar
                        size="md"
                        src={member.user.avatarUrl}
                        initials={member.user.displayName}
                        presence={member.user.isOnline ? "online" : null}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold">
                          {member.user.displayName}
                          {isViewer ? " · You" : ""}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-fg">
                          {isMemberAdmin && <Crown size={13} className="text-accent" />}
                          {isMemberAdmin ? "Admin" : "Member"}
                        </p>
                      </div>
                      {isAdmin && !isViewer && (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => void changeRole(member.user.id, isMemberAdmin ? "member" : "admin")}
                            disabled={busy === member.user.id}
                            aria-label={isMemberAdmin ? `Remove ${member.user.displayName} as admin` : `Make ${member.user.displayName} an admin`}
                            className="grid size-9 place-items-center rounded-xl border border-border text-muted-fg transition hover:border-accent hover:text-accent"
                          >
                            <Shield size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeMember(member.user.id)}
                            disabled={busy === member.user.id}
                            aria-label={`Remove ${member.user.displayName}`}
                            className="grid size-9 place-items-center rounded-xl border border-border text-muted-fg transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>

            <div className="mt-7 flex justify-center">
              <button
                type="button"
                onClick={() => void leaveGroup()}
                disabled={busy === "leave"}
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-[color-mix(in_oklch,var(--danger)_42%,var(--border))] px-5 text-sm font-bold text-[var(--danger)] transition hover:bg-[color-mix(in_oklch,var(--danger)_10%,transparent)] disabled:opacity-45 active:scale-95"
              >
                <LogOut size={16} />
                {busy === "leave" ? "Leaving…" : "Leave group"}
              </button>
            </div>
            {error && (
              <p role="alert" className="mt-4 rounded-xl bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-4 py-3 text-center text-sm text-[var(--danger)]">
                {error}
              </p>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
