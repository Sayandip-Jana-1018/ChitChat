"use client";

import { LoaderCircle, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type ApiError, type Conversation } from "@/lib/api";

export function JoinGroupInvite({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api<Conversation>(`/conversations/invites/${encodeURIComponent(token)}/join`, { method: "POST" })
      .then((conversation) => {
        if (!active) return;
        window.dispatchEvent(new Event("vellum:conversationschanged"));
        router.replace(`/chats/${conversation.id}`);
      })
      .catch((cause) => active && setError((cause as ApiError).message));
    return () => { active = false; };
  }, [router, token]);

  return <section className="relative grid h-full place-items-center overflow-hidden px-6 text-center"><div className="glass-panel relative w-full max-w-md bg-[var(--elev-3)] p-8 shadow-[0_32px_100px_var(--glass-shadow)]"><div className="mx-auto grid size-14 place-items-center rounded-2xl bg-[var(--accent-soft)] text-accent"><UsersRound size={24} /></div>{error ? <><h1 className="mt-5 text-2xl font-black tracking-tight">This link is unavailable</h1><p className="mt-3 text-sm leading-6 text-muted-fg">{error}</p><button type="button" onClick={() => router.replace("/chats")} className="mt-6 inline-flex h-11 items-center rounded-xl bg-accent px-4 text-sm font-bold text-accent-fg">Back to chats</button></> : <><h1 className="mt-5 text-2xl font-black tracking-tight">Joining your group</h1><p className="mt-3 text-sm leading-6 text-muted-fg">Checking this secure invite and adding you to the conversation.</p><LoaderCircle className="mx-auto mt-6 animate-spin text-accent" size={22} /></>}</div></section>;
}
