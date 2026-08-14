"use client";

import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Archive,
  ArrowLeft,
  Ban,
  BellOff,
  Check,
  Info,
  MoreHorizontal,
  Phone,
  Pin,
  Search,
  TimerReset,
  UsersRound,
  Video,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import type { Conversation } from "@/lib/api";

const disappearingOptions = [
  { seconds: 0, label: "Off", detail: "Messages remain" },
  { seconds: 30, label: "30 seconds", detail: "A brief exchange" },
  { seconds: 300, label: "5 minutes", detail: "A short window" },
  { seconds: 3600, label: "1 hour", detail: "A little privacy" },
  { seconds: 86400, label: "1 day", detail: "Until tomorrow" },
  { seconds: 604800, label: "1 week", detail: "A week at a time" },
];

type Props = {
  conversation: Conversation;
  searchOpen: boolean;
  blockedByMe: boolean;
  timerOpen: boolean;
  savingTimer: boolean;
  updatingState: string | null;
  onToggleSearch: () => void;
  onOpenMediaGallery: () => void;
  onOpenGroupDetails: () => void;
  onOpenProfile?: () => void;
  onStartCall?: (type: "audio" | "video") => void;
  onSetTimerOpen: (open: boolean) => void;
  onSetDisappearingTimer: (seconds: number) => void;
  onUpdateState: (payload: Partial<Pick<Conversation, "isPinned" | "isMuted" | "isArchived">>, label: string) => void;
  onToggleBlock: () => void;
};

export function ConversationHeader({
  conversation,
  searchOpen,
  blockedByMe,
  timerOpen,
  savingTimer,
  updatingState,
  onToggleSearch,
  onOpenMediaGallery,
  onOpenGroupDetails,
  onOpenProfile,
  onStartCall,
  onSetTimerOpen,
  onSetDisappearingTimer,
  onUpdateState,
  onToggleBlock,
}: Props) {
  const title =
    conversation.type === "group"
      ? conversation.title ?? "Untitled group"
      : conversation.counterpart?.displayName ?? "Private conversation";

  const handleHeaderClick = () => {
    if (conversation.type === "direct" && onOpenProfile) {
      onOpenProfile();
    } else {
      onOpenMediaGallery();
    }
  };

  return (
    <header className="relative z-[100] flex h-[72px] shrink-0 items-center justify-between border-b border-border bg-[color-mix(in_oklch,var(--surface)_80%,transparent)] px-3 backdrop-blur-3xl sm:h-[76px] sm:px-6">
      {/* Left side: Back Button + Avatar + Name */}
      <div className="flex min-w-0 items-center gap-2 sm:gap-4">
        <Link
          href="/chats"
          aria-label="Back to conversations"
          className="grid size-9 shrink-0 place-items-center rounded-full text-foreground transition hover:bg-[var(--surface-strong)] active:scale-95 md:hidden"
        >
          <ArrowLeft size={19} />
        </Link>
        <button
          type="button"
          onClick={handleHeaderClick}
          className="flex min-w-0 items-center gap-3 text-left transition hover:opacity-90 active:scale-[0.99]"
          aria-label="Open conversation info and media gallery"
        >
          <span className="profile-orbit origin-left scale-[0.85] sm:scale-100">
            <Avatar
              size="md"
              initials={title}
              src={conversation.avatarUrl ?? conversation.counterpart?.avatarUrl}
              presence={conversation.counterpart?.isOnline ? "online" : null}
            />
          </span>
          <div className="-ml-1 min-w-0 sm:ml-0">
            <h1 className="truncate text-base font-black tracking-tight sm:text-lg">{title}</h1>
            {conversation.counterpart?.about?.trim() ? (
              <p className="mt-0.5 line-clamp-1 max-w-[17rem] text-[11px] font-medium leading-4 text-muted-fg sm:text-xs">
                {conversation.counterpart.about}
              </p>
            ) : (
              <p
                className={`mt-0.5 flex items-center gap-1.5 truncate text-[11px] font-semibold sm:text-xs ${
                  conversation.counterpart?.isOnline ? "text-[var(--online)]" : "text-muted-fg"
                }`}
              >
                <i
                  className={`size-1.5 rounded-full ${
                    conversation.counterpart?.isOnline ? "bg-[var(--online)]" : "bg-muted-fg"
                  }`}
                />
                {conversation.counterpart?.isOnline ? "Online" : "Offline"}
              </p>
            )}
          </div>
        </button>
      </div>

      {/* Right side: Voice Call + Video Call + Search + Actions */}
      <div className="flex items-center gap-1 sm:gap-2">
        {/* Voice Call Button */}
        <button
          type="button"
          onClick={() => onStartCall?.("audio")}
          aria-label="Start voice call"
          title="Voice call"
          className="grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] hover:text-accent active:scale-95 sm:size-9"
        >
          <Phone size={15} />
        </button>

        {/* Video Call Button */}
        <button
          type="button"
          onClick={() => onStartCall?.("video")}
          aria-label="Start video call"
          title="Video call"
          className="grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] hover:text-accent active:scale-95 sm:size-9"
        >
          <Video size={15} />
        </button>

        {/* Search in chat toggle */}
        <button
          type="button"
          onClick={onToggleSearch}
          aria-label="Search messages in conversation"
          title="Search messages"
          className={`grid size-8 place-items-center rounded-full border shadow-sm transition active:scale-95 sm:size-9 ${
            searchOpen
              ? "border-accent bg-accent text-accent-fg"
              : "border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)]"
          }`}
        >
          <Search size={16} />
        </button>

        {/* Media & Shared Info Gallery */}
        <button
          type="button"
          onClick={onOpenMediaGallery}
          aria-label="Conversation media & info"
          title="Media, docs & info"
          className="grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] active:scale-95 sm:size-9"
        >
          <Info size={16} />
        </button>

        {conversation.type === "group" && (
          <button
            type="button"
            onClick={onOpenGroupDetails}
            aria-label="Group details"
            title="Group settings"
            className="grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] active:scale-95 sm:size-9"
          >
            <UsersRound size={16} />
          </button>
        )}

        {/* Disappearing Messages Trigger */}
        <DropdownMenu.Root open={timerOpen} onOpenChange={onSetTimerOpen}>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Disappearing messages"
              title="Disappearing messages timer"
              className={`grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] active:scale-95 sm:size-9 ${
                conversation.disappearingSeconds > 0
                  ? "bg-accent/20 text-accent"
                  : "bg-[var(--accent-soft)] text-foreground"
              }`}
            >
              <TimerReset size={16} />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              side="bottom"
              sideOffset={12}
              collisionPadding={12}
              className="z-[260] w-[min(19rem,calc(100vw-1.5rem))] rounded-[1.5rem] border border-border/60 bg-[color-mix(in_oklch,var(--surface)_85%,transparent)] p-2.5 shadow-[0_32px_80px_var(--glass-shadow)] backdrop-blur-3xl"
            >
              <div className="flex items-center gap-3 px-3 pb-3 pt-2">
                <span className="grid size-9 shrink-0 place-items-center rounded-2xl border border-[color-mix(in_oklch,var(--accent)_20%,transparent)] bg-[var(--accent-soft)] text-accent shadow-sm">
                  <TimerReset size={16} />
                </span>
                <span>
                  <DropdownMenu.Label className="text-[14px] font-black leading-tight tracking-tight">
                    Disappearing messages
                  </DropdownMenu.Label>
                  <p className="mt-1 text-[11.5px] font-medium leading-snug text-muted-fg">Timer begins when sent.</p>
                </span>
              </div>
              <DropdownMenu.RadioGroup
                value={String(conversation.disappearingSeconds)}
                onValueChange={(value) => void onSetDisappearingTimer(Number(value))}
                className="mt-1 flex flex-col gap-1"
              >
                {disappearingOptions.map((option) => (
                  <DropdownMenu.RadioItem
                    key={option.seconds}
                    value={String(option.seconds)}
                    disabled={savingTimer}
                    className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 outline-none transition-all duration-200 data-[disabled]:opacity-50 data-[highlighted]:scale-[0.98] data-[highlighted]:bg-[var(--accent-soft)]"
                  >
                    <span className="grid size-4 place-items-center text-accent">
                      <DropdownMenu.ItemIndicator>
                        <Check size={14} strokeWidth={3} />
                      </DropdownMenu.ItemIndicator>
                    </span>
                    <span className="flex-1">
                      <span className="block text-[13.5px] font-bold leading-tight">{option.label}</span>
                      <span className="mt-0.5 block text-[11.5px] font-medium text-muted-fg">{option.detail}</span>
                    </span>
                  </DropdownMenu.RadioItem>
                ))}
              </DropdownMenu.RadioGroup>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        {/* Conversation options menu */}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Conversation actions"
              className="grid size-8 place-items-center rounded-full border border-[color-mix(in_oklch,var(--accent)_24%,transparent)] bg-[var(--accent-soft)] text-foreground shadow-sm transition hover:bg-[color-mix(in_oklch,var(--accent)_20%,transparent)] active:scale-95 sm:size-9"
            >
              <MoreHorizontal size={18} />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              side="bottom"
              sideOffset={12}
              collisionPadding={12}
              className="z-[260] w-64 rounded-[1.35rem] border border-border/60 bg-[color-mix(in_oklch,var(--surface)_88%,transparent)] p-1.5 shadow-[0_28px_72px_var(--glass-shadow)] backdrop-blur-3xl"
            >
              <div className="px-3 pb-2 pt-2 text-[10px] font-black uppercase tracking-[.14em] text-muted-fg">
                For your inbox
              </div>
              <DropdownMenu.Item
                disabled={!!updatingState}
                onSelect={() => onUpdateState({ isPinned: !conversation.isPinned }, "pin")}
                className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[disabled]:cursor-wait data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <Pin size={16} className="text-accent" />
                {conversation.isPinned ? "Unpin conversation" : "Pin conversation"}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                disabled={!!updatingState}
                onSelect={() => onUpdateState({ isMuted: !conversation.isMuted }, "mute")}
                className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[disabled]:cursor-wait data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <BellOff size={16} className="text-accent" />
                {conversation.isMuted ? "Unmute notifications" : "Mute notifications"}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                disabled={!!updatingState}
                onSelect={() => onUpdateState({ isArchived: !conversation.isArchived }, "archive")}
                className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold outline-none transition data-[disabled]:cursor-wait data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--accent-soft)]"
              >
                <Archive size={16} className="text-accent" />
                {conversation.isArchived ? "Return to inbox" : "Archive conversation"}
              </DropdownMenu.Item>
              {conversation.type === "direct" && conversation.counterpart && (
                <>
                  <DropdownMenu.Separator className="mx-2 my-1 h-px bg-border" />
                  <DropdownMenu.Item
                    disabled={!!updatingState}
                    onSelect={onToggleBlock}
                    className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-[var(--danger)] outline-none transition data-[disabled]:cursor-wait data-[disabled]:opacity-50 data-[highlighted]:bg-[color-mix(in_oklch,var(--danger)_10%,transparent)]"
                  >
                    <Ban size={16} />
                    {blockedByMe ? `Unblock ${title}` : `Block ${title}`}
                  </DropdownMenu.Item>
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        {/* Separator on desktop */}
        <div className="mx-1 hidden h-5 w-[1px] bg-border sm:block" />

        {/* Theme Toggle */}
        <div className="hidden sm:block">
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
