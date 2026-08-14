"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Check, Copy, MessageSquare, QrCode, Share2, Sparkles, X } from "lucide-react";
import { useState, useEffect } from "react";
import { Avatar } from "@/components/ui/Avatar";
import type { User } from "@/lib/api";

type Props = {
  viewer: User | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function InviteContactDialog({ viewer, open, onOpenChange }: Props) {
  const [copied, setCopied] = useState(false);
  const [inviteUrl, setInviteUrl] = useState("https://chitchat.space/welcome");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const base = window.location.origin;
      const ref = viewer?.username ? `?ref=${encodeURIComponent(viewer.username)}` : "";
      setInviteUrl(`${base}/welcome${ref}`);
    }
  }, [viewer]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Join me on ChitChat",
          text: `Hey! Chat with me on ChitChat — private, beautiful liquid glass messaging:`,
          url: inviteUrl,
        });
      } catch {
        // ignore
      }
    } else {
      handleCopy();
    }
  };

  const inviteText = encodeURIComponent(
    `Hey! Chat with me on ChitChat — private, beautiful liquid glass messaging: ${inviteUrl}`
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/45 backdrop-blur-md animate-in fade-in" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[301] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 outline-none animate-in zoom-in-95">
          <div className="relative overflow-hidden rounded-[2rem] border border-[color-mix(in_oklch,var(--border)_75%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_94%,transparent)] p-6 shadow-[0_32px_90px_var(--glass-shadow)] backdrop-blur-3xl sm:p-8">
            
            {/* Close Button */}
            <Dialog.Close
              aria-label="Close invite dialog"
              className="absolute right-5 top-5 z-20 grid size-9 place-items-center rounded-full border border-border/60 bg-[var(--surface)] text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
            >
              <X size={17} />
            </Dialog.Close>

            {/* Header - Center Aligned */}
            <div className="mx-auto mb-6 max-w-sm text-center">
              <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--accent-soft)] text-accent shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_24%,transparent)]">
                <Sparkles size={24} />
              </div>
              <Dialog.Title className="text-2xl font-black tracking-tight text-foreground">
                Invite friends to ChitChat
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-xs text-muted-fg">
                Share your personal invite link or QR code to connect instantly.
              </Dialog.Description>
            </div>

            {/* Personalized Invite Card */}
            <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-[color-mix(in_oklch,var(--surface)_75%,transparent)] p-4 text-center shadow-inner">
              <div className="mx-auto mb-2 flex justify-center">
                <Avatar
                  size="lg"
                  initials={viewer?.displayName ?? "You"}
                  src={viewer?.avatarUrl}
                />
              </div>
              <p className="text-sm font-black text-foreground">{viewer?.displayName ?? "ChitChat User"}</p>
              {viewer?.username && (
                <p className="text-xs font-semibold text-accent">@{viewer.username}</p>
              )}

              {/* QR Code Mock Preview */}
              <div className="mx-auto my-3.5 grid size-32 place-items-center rounded-2xl border border-border/60 bg-white p-2.5 shadow-sm">
                {/* SVG QR Code Illustration */}
                <svg viewBox="0 0 100 100" className="size-full fill-black">
                  <rect x="10" y="10" width="25" height="25" rx="3" />
                  <rect x="15" y="15" width="15" height="15" fill="white" />
                  <rect x="19" y="19" width="7" height="7" rx="1" />
                  
                  <rect x="65" y="10" width="25" height="25" rx="3" />
                  <rect x="70" y="15" width="15" height="15" fill="white" />
                  <rect x="74" y="19" width="7" height="7" rx="1" />

                  <rect x="10" y="65" width="25" height="25" rx="3" />
                  <rect x="15" y="70" width="15" height="15" fill="white" />
                  <rect x="19" y="74" width="7" height="7" rx="1" />

                  <rect x="42" y="15" width="15" height="6" />
                  <rect x="42" y="28" width="6" height="15" />
                  <rect x="52" y="32" width="12" height="6" />
                  <rect x="45" y="52" width="20" height="10" />
                  <rect x="70" y="55" width="18" height="6" />
                  <rect x="42" y="75" width="15" height="15" />
                  <rect x="65" y="72" width="25" height="18" />
                </svg>
              </div>

              <p className="text-[11px] text-muted-fg">Scan with camera to install and open chat</p>
            </div>

            {/* Copy Link Input */}
            <div className="mt-4 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={inviteUrl}
                className="vellum-field h-11 flex-1 truncate rounded-2xl px-3.5 text-xs font-semibold outline-none select-all"
              />
              <button
                type="button"
                onClick={handleCopy}
                className={`flex h-11 shrink-0 items-center gap-1.5 rounded-2xl px-4 text-xs font-bold transition duration-150 active:scale-95 ${
                  copied
                    ? "bg-[var(--online)] text-white shadow-md"
                    : "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_28%,transparent)] hover:bg-[var(--accent-strong)]"
                }`}
              >
                {copied ? <Check size={15} strokeWidth={2.5} /> : <Copy size={15} />}
                {copied ? "Copied!" : "Copy"}
              </button>
            </div>

            {/* Quick Social Share Buttons */}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <a
                href={`https://wa.me/?text=${inviteText}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] py-2.5 text-xs font-bold text-foreground transition hover:border-accent hover:bg-[var(--surface)]"
              >
                WhatsApp
              </a>
              <a
                href={`https://t.me/share/url?url=${encodeURIComponent(inviteUrl)}&text=${encodeURIComponent("Join me on ChitChat!")}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] py-2.5 text-xs font-bold text-foreground transition hover:border-accent hover:bg-[var(--surface)]"
              >
                Telegram
              </a>
              <button
                type="button"
                onClick={handleNativeShare}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] py-2.5 text-xs font-bold text-foreground transition hover:border-accent hover:bg-[var(--surface)]"
              >
                <Share2 size={14} /> More
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
