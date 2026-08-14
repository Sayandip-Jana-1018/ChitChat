"use client";

import * as Dialog from "@radix-ui/react-dialog";
import {
  Ban,
  Check,
  Flag,
  LoaderCircle,
  MessageCircle,
  Pencil,
  Phone,
  Save,
  Share2,
  Sparkles,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { api, type ApiError, type Conversation, type User } from "@/lib/api";
import { ReportUserDialog } from "./ReportUserDialog";

type Contact = { id: string; user: User; nickname: string | null; isBlocked: boolean };

type Props = {
  user: User | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated?: () => void;
};

export function ContactProfileDialog({ user, open, onOpenChange, onUpdated }: Props) {
  const router = useRouter();
  const [contact, setContact] = useState<Contact | null>(null);
  const [loading, setLoading] = useState(false);
  const [editingNickname, setEditingNickname] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [savingNickname, setSavingNickname] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !user) {
      setEditingNickname(false);
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    api<Contact[]>("/contacts")
      .then((contacts) => {
        if (!active) return;
        const matched = contacts.find((c) => c.user.id === user.id);
        setContact(matched ?? null);
        setNicknameDraft(matched?.nickname ?? "");
      })
      .catch((err) => {
        if (active) setError((err as ApiError).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, user]);

  const handleStartMessage = async () => {
    if (!user) return;
    setActionBusy(true);
    try {
      const conv = await api<Conversation>("/conversations/direct", {
        method: "POST",
        body: JSON.stringify({ userId: user.id }),
      });
      window.dispatchEvent(new Event("vellum:conversationschanged"));
      onOpenChange(false);
      router.push(`/chats/${conv.id}`);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveContact = async () => {
    if (!user) return;
    setActionBusy(true);
    setError(null);
    try {
      const created = await api<Contact>("/contacts", {
        method: "POST",
        body: JSON.stringify({ userId: user.id, nickname: nicknameDraft.trim() || null }),
      });
      setContact(created);
      onUpdated?.();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateNickname = async () => {
    if (!contact) return;
    setSavingNickname(true);
    setError(null);
    try {
      const updated = await api<Contact>(`/contacts/${contact.id}`, {
        method: "PATCH",
        body: JSON.stringify({ nickname: nicknameDraft.trim() || null }),
      });
      setContact(updated);
      setEditingNickname(false);
      onUpdated?.();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSavingNickname(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!user) return;
    setActionBusy(true);
    setError(null);
    try {
      const updated = await api<Contact>(`/contacts/${user.id}/block`, {
        method: contact?.isBlocked ? "DELETE" : "POST",
      });
      setContact(updated);
      onUpdated?.();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleShareCard = async () => {
    if (!user) return;
    const shareText = `${user.displayName}${user.username ? ` (@${user.username})` : ""} on ChitChat`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: user.displayName,
          text: shareText,
          url: window.location.origin,
        });
      } else {
        await navigator.clipboard.writeText(shareText);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      // ignore
    }
  };

  if (!user) return null;

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/45 backdrop-blur-md animate-in fade-in" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[301] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 outline-none animate-in zoom-in-95">
            <div className="relative overflow-hidden rounded-[2.25rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_94%,transparent)] p-6 shadow-[0_32px_100px_var(--glass-shadow)] backdrop-blur-3xl sm:p-8">
              
              {/* Close Button */}
              <Dialog.Close
                aria-label="Close profile"
                className="absolute right-5 top-5 z-20 grid size-9 place-items-center rounded-full border border-border/60 bg-[var(--surface)] text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
              >
                <X size={17} />
              </Dialog.Close>

              {/* Avatar & Online Presence */}
              <div className="mx-auto mb-4 flex flex-col items-center text-center">
                <div className="profile-orbit mb-3 scale-110">
                  <Avatar
                    size="xl"
                    initials={user.displayName}
                    src={user.avatarUrl}
                    presence={user.isOnline ? "online" : null}
                  />
                </div>

                <Dialog.Title className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">
                  {contact?.nickname ? (
                    <span className="flex flex-col items-center">
                      <span>{contact.nickname}</span>
                      <span className="mt-0.5 text-xs font-semibold text-muted-fg">({user.displayName})</span>
                    </span>
                  ) : (
                    user.displayName
                  )}
                </Dialog.Title>

                {user.username && (
                  <p className="mt-1 text-xs font-bold text-accent">@{user.username}</p>
                )}

                <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-[var(--surface)] px-3 py-1 text-[11px] font-bold">
                  <i
                    className={`size-2 rounded-full ${
                      user.isOnline ? "bg-[var(--online)]" : "bg-muted-fg"
                    }`}
                  />
                  <span className={user.isOnline ? "text-[var(--online)]" : "text-muted-fg"}>
                    {user.isOnline ? "Online right now" : "Offline"}
                  </span>
                </div>
              </div>

              {/* Bio / About section */}
              {user.about && (
                <div className="mt-4 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_70%,transparent)] p-3.5 text-center shadow-inner">
                  <p className="text-[10px] font-extrabold uppercase tracking-widest text-muted-fg">About</p>
                  <p className="mt-1 text-xs leading-relaxed text-foreground">{user.about}</p>
                </div>
              )}

              {/* Private Nickname section */}
              <div className="mt-4 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_70%,transparent)] p-3.5 shadow-inner">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-muted-fg">
                    Private Nickname
                  </span>
                  {contact && !editingNickname && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNickname(true);
                        setNicknameDraft(contact.nickname ?? "");
                      }}
                      className="inline-flex items-center gap-1 text-xs font-bold text-accent hover:underline"
                    >
                      <Pencil size={12} /> {contact.nickname ? "Edit" : "Add nickname"}
                    </button>
                  )}
                </div>

                {editingNickname ? (
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="text"
                      value={nicknameDraft}
                      onChange={(e) => setNicknameDraft(e.target.value)}
                      placeholder="e.g. Mom, Bestie, Work contact…"
                      className="vellum-field h-9 flex-1 rounded-xl px-3 text-xs font-semibold outline-none"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleUpdateNickname}
                      disabled={savingNickname}
                      className="grid size-9 place-items-center rounded-xl bg-accent text-accent-fg shadow-sm transition hover:bg-[var(--accent-strong)] disabled:opacity-50"
                    >
                      {savingNickname ? <LoaderCircle className="animate-spin" size={15} /> : <Check size={16} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingNickname(false)}
                      className="grid size-9 place-items-center rounded-xl text-muted-fg hover:bg-[var(--surface)]"
                    >
                      <X size={15} />
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-xs font-semibold text-foreground">
                    {contact?.nickname || (
                      <span className="italic text-muted-fg">No private nickname set (only visible to you)</span>
                    )}
                  </p>
                )}
              </div>

              {/* Action Buttons Grid */}
              <div className="mt-5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleStartMessage}
                  disabled={actionBusy}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-accent px-4 text-xs font-bold text-accent-fg shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_28%,transparent)] transition hover:bg-[var(--accent-strong)] active:scale-95 disabled:opacity-50"
                >
                  <MessageCircle size={16} /> Direct Message
                </button>

                {!contact ? (
                  <button
                    type="button"
                    onClick={handleSaveContact}
                    disabled={actionBusy}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-border/80 bg-[var(--surface)] px-4 text-xs font-bold text-foreground transition hover:border-accent hover:text-accent active:scale-95 disabled:opacity-50"
                  >
                    <UserPlus size={16} /> Save Contact
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleShareCard}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-border/80 bg-[var(--surface)] px-4 text-xs font-bold text-foreground transition hover:border-accent hover:text-accent active:scale-95"
                  >
                    <Share2 size={16} /> {copied ? "Copied!" : "Share Profile"}
                  </button>
                )}
              </div>

              {/* Danger / Moderation Row */}
              <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-4 text-xs">
                <button
                  type="button"
                  onClick={handleToggleBlock}
                  disabled={actionBusy}
                  className={`inline-flex items-center gap-1.5 font-bold transition hover:underline ${
                    contact?.isBlocked ? "text-accent" : "text-[var(--danger)]"
                  }`}
                >
                  <Ban size={14} />
                  {contact?.isBlocked ? "Unblock user" : "Block user"}
                </button>

                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="inline-flex items-center gap-1.5 font-bold text-muted-fg transition hover:text-[var(--danger)] hover:underline"
                >
                  <Flag size={14} /> Report
                </button>
              </div>

              {error && (
                <p role="alert" className="mt-3 rounded-xl bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-3 py-2 text-center text-xs text-[var(--danger)]">
                  {error}
                </p>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Nested Report Modal */}
      <ReportUserDialog
        user={user}
        open={reportOpen}
        onOpenChange={setReportOpen}
        onReported={() => {
          onUpdated?.();
          onOpenChange(false);
        }}
      />
    </>
  );
}
