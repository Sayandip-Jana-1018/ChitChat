"use client";

/**
 * Phone bottom tab bar — thumb-reachable primary navigation.
 *
 * Replaces the top-heavy rail tabs on phones with a fixed bottom bar, the native
 * pattern users reach for one-handed. Rendered only on the conversation-list route
 * (not inside a thread, where the composer owns the bottom edge) and only under md;
 * desktop and tablet keep the rail. It drives the rail's Chats/Calls tab through a
 * `?tab=` query param so the two stay in sync without lifting state, opens the ⌘K
 * palette for Search, and mounts the account dialog for Settings.
 *
 * Canvas (the durable per-conversation panel) will take a slot here when it lands.
 */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MessageSquare, Phone, Search, Settings2 } from "lucide-react";
import { AccountSettingsDialog } from "@/components/settings/AccountSettingsDialog";

function tabClass(active: boolean) {
  return `tap-target flex flex-1 flex-col items-center justify-center gap-1 py-1.5 text-[10px] font-medium transition-colors active:scale-95 ${
    active ? "text-accent" : "text-muted-fg hover:text-foreground"
  }`;
}

export function BottomTabBar() {
  const params = useSearchParams();
  const tab = params.get("tab") === "calls" ? "calls" : "chats";

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-[200] flex items-stretch border-t border-[color-mix(in_oklch,var(--border)_80%,transparent)] bg-[color-mix(in_oklch,var(--elev-3)_92%,transparent)] backdrop-blur-[var(--glass-blur-2)] md:hidden"
      style={{ paddingBottom: "var(--safe-b)" }}
    >
      <Link href="/chats?tab=chats" aria-current={tab === "chats"} className={tabClass(tab === "chats")}>
        <MessageSquare size={20} />
        <span>Chats</span>
      </Link>
      <Link href="/chats?tab=calls" aria-current={tab === "calls"} className={tabClass(tab === "calls")}>
        <Phone size={20} />
        <span>Calls</span>
      </Link>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event("vellum:open-command"))}
        aria-label="Search everything"
        className={tabClass(false)}
      >
        <Search size={20} />
        <span>Search</span>
      </button>
      <AccountSettingsDialog
        trigger={
          <button type="button" aria-label="Open settings" className={tabClass(false)}>
            <Settings2 size={20} />
            <span>Settings</span>
          </button>
        }
      />
    </nav>
  );
}
