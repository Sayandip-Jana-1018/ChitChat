"use client";

import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { ChatRail } from "@/components/layout/ChatRail";
import { BottomTabBar } from "@/components/layout/BottomTabBar";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

export default function ChatsLayout({ children }: { children: React.ReactNode }) {
  const isConversation = usePathname() !== "/chats";
  return <><>{!isConversation && <div className="fixed right-7 top-7 z-[240] hidden md:block"><ThemeToggle /></div>}</><div className="relative flex h-[100dvh] gap-0 p-0 md:gap-4 md:p-4"><Suspense fallback={<aside className="liquid-sidebar h-full w-full shrink-0 md:w-[22rem]" />}><ChatRail /></Suspense><main className={`liquid-reading min-w-0 flex-1 overflow-hidden ${isConversation ? "block" : "hidden md:block"}`}>{children}</main></div>{!isConversation && <Suspense fallback={null}><BottomTabBar /></Suspense>}</>;
}
