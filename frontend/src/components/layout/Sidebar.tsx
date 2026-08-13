"use client";

import { GlassPanel } from "@/components/ui/GlassPanel";
import { Avatar } from "@/components/ui/Avatar";
import { Input } from "@/components/ui/Input";
import { ConversationListItem } from "@/components/ui/ConversationListItem";
import { Settings, Search, Edit } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "../ui/Button";

// Temporary mock data for scaffolding
const MOCK_CONVERSATIONS = [
  { id: "1", name: "Alice", lastMessage: "Are we still on for tomorrow?", timestamp: "12:30 PM", unreadCount: 2, presence: "online" as const },
  { id: "2", name: "Bob", lastMessage: "Sounds good to me.", timestamp: "Yesterday", unreadCount: 0, presence: "offline" as const },
  { id: "3", name: "Design Team", lastMessage: "I've uploaded the new assets.", timestamp: "Tuesday", unreadCount: 5, presence: null },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <GlassPanel 
      elevation="elev-1" 
      className="w-full md:w-80 lg:w-96 h-[100dvh] flex flex-col md:rounded-none md:border-y-0 md:border-l-0 shadow-[0_20px_52px_var(--glass-shadow)]"
    >
      {/* Header */}
      <div className="p-4 flex items-center justify-between border-b border-border">
        <Link href="/settings" className="flex items-center gap-3 hover:opacity-80 transition-opacity">
          <Avatar size="sm" initials="ME" presence="online" />
          <span className="font-bold tracking-wide">Chats</span>
        </Link>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" className="w-8 h-8 rounded-full">
            <Settings className="w-4 h-4 text-foreground/70" />
          </Button>
          <Button variant="ghost" size="icon" className="w-8 h-8 rounded-full">
            <Edit className="w-4 h-4 text-foreground/70" />
          </Button>
        </div>
      </div>

      {/* Search */}
      <div className="p-4 pb-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-fg" />
          <Input 
            placeholder="Search" 
            className="pl-9 h-10 rounded-full bg-[var(--surface)] border-border focus-visible:border-accent shadow-none text-sm"
          />
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1 scrollbar-thin scrollbar-thumb-white/20 scrollbar-track-transparent">
        {MOCK_CONVERSATIONS.map(c => (
          <Link key={c.id} href={`/chat/${c.id}`} className="block">
            <ConversationListItem
              id={c.id}
              name={c.name}
              lastMessage={c.lastMessage}
              timestamp={c.timestamp}
              unreadCount={c.unreadCount}
              presence={c.presence}
              isActive={pathname === `/chat/${c.id}`}
            />
          </Link>
        ))}
      </div>
    </GlassPanel>
  );
}
