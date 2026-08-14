"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, Heart, LockKeyhole, Sparkles } from "lucide-react";
import { AmbientBackground } from "@/components/background/AmbientBackground";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { api, getAccessToken } from "@/lib/api";

const rise = { initial: { opacity: 0, y: 20 }, animate: { opacity: 1, y: 0 } };

export default function WelcomePage() {
  const router = useRouter();

  useEffect(() => {
    const token = getAccessToken();
    if (token) {
      api("/auth/me")
        .then(() => router.replace("/chats"))
        .catch(() => undefined);
    }
  }, [router]);
  return <main className="relative isolate h-[100dvh] overflow-hidden text-foreground">
    <AmbientBackground tier="showpiece" />
    <div className="welcome-scrim absolute inset-0 -z-10" />
    <div className="fixed left-5 top-5 z-[110] sm:left-8 sm:top-8"><Link href="/welcome" className="flex items-center gap-3 text-sm font-semibold tracking-tight"><Image src="/profile_photo.jpg" alt="Sayandip Jana" width={40} height={40} priority className="size-10 rounded-2xl border border-border object-cover shadow-[0_10px_26px_var(--glass-shadow)]" /><span className="hidden items-center gap-1.5 text-muted-fg sm:inline-flex">Made with <Heart size={13} className="fill-accent text-accent" /> by <strong className="font-black text-foreground">Sayandip Jana</strong></span></Link></div>
    <div className="fixed right-5 top-5 z-[150] sm:right-8 sm:top-8"><ThemeToggle /></div>
    <section className="relative z-10 mx-auto flex h-full max-w-5xl flex-col items-center justify-center px-5 pb-10 pt-20 text-center sm:px-8">
      <motion.p {...rise} transition={{ duration: .55 }} className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-[var(--surface)] px-4 py-2 text-xs font-semibold tracking-wide shadow-sm backdrop-blur-xl"><span className="grid size-5 place-items-center rounded-full bg-accent text-accent-fg"><Sparkles size={12} /></span> A considered space for your people</motion.p>
      <motion.p {...rise} transition={{ delay: .06, duration: .55 }} className="mb-5 text-xl font-black uppercase tracking-[.46em] text-accent drop-shadow-[0_0_18px_color-mix(in_oklch,var(--accent)_48%,transparent)] sm:text-2xl">ChitChat</motion.p>
      <motion.h1 {...rise} transition={{ delay: .08, duration: .66 }} className="hero-glow max-w-4xl text-5xl font-black leading-[.88] tracking-[-.065em] sm:text-7xl md:text-8xl">Conversations, cast in a softer light.</motion.h1>
      <motion.p {...rise} transition={{ delay: .17, duration: .64 }} className="mt-7 max-w-xl text-base leading-7 text-muted-fg sm:text-lg">A private, beautifully quiet home for messages worth keeping close.</motion.p>
      <motion.div {...rise} transition={{ delay: .26, duration: .62 }} className="mt-8 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center"><Link href="/auth/login" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-accent px-6 font-semibold text-accent-fg shadow-[0_12px_32px_color-mix(in_oklch,var(--accent)_38%,transparent)] transition hover:scale-[1.02] hover:bg-[var(--accent-strong)]">Enter ChitChat <ArrowRight size={17} /></Link><Link href="/auth/register" className="inline-flex h-12 items-center justify-center rounded-xl border border-border bg-[var(--surface)] px-6 font-semibold shadow-sm backdrop-blur-xl transition hover:scale-[1.02] hover:bg-[var(--surface-strong)]">Create an account</Link></motion.div>
      <motion.p {...rise} transition={{ delay: .36, duration: .6 }} className="mt-8 inline-flex items-center gap-2 text-xs text-muted-fg"><LockKeyhole size={14} className="text-accent" /> Private by default · encryption simulated in this demo</motion.p>
    </section>
    <footer className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap text-center text-[10px] font-medium tracking-[.14em] text-muted-fg uppercase">Choose a colour above to make it yours</footer>
  </main>;
}
