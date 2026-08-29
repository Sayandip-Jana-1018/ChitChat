"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, LockKeyhole, Sparkles } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, setAccessToken, type ApiError } from "@/lib/api";

type Mode = "login" | "register" | "verify" | "onboarding";
const copy = {
  login: ["Welcome back", "Enter the username you use on ChitChat."],
  register: ["Join the conversation", "Choose a username to create your account."],
  verify: ["Check your code", "Use the one-time code to securely continue."],
  onboarding: ["Make it yours", "Choose how people will see you on ChitChat."],
} as const;

/** Where the demo OTP is stashed between the request and verify screens. */
const DEV_CODE_KEY = "vellum.devcode";

export function AuthScreen({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, subtitle] = copy[mode];

  // Restore the demo code after navigating to /auth/verify. Absent in production,
  // where the server does not return one, so no banner is shown at all.
  useEffect(() => {
    if (mode === "verify") setDevCode(sessionStorage.getItem(DEV_CODE_KEY));
  }, [mode]);

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      if (mode === "login" || mode === "register") {
        // Tell the server which screen this is. Sign in and sign up are different
        // promises: signing in with an unknown username must fail with "no account
        // found" rather than quietly registering a blank account and dropping the
        // user into onboarding -- which is indistinguishable from losing a profile.
        const result = await api<{ devCode: string | null }>("/auth/request-otp", {
          method: "POST",
          body: JSON.stringify({ username: identifier, intent: mode }),
        });
        sessionStorage.setItem("vellum.identifier", identifier);
        // Carried in sessionStorage rather than a query string: a code in the URL
        // lands in history, referrer headers and any screenshot of the address bar.
        if (result.devCode) sessionStorage.setItem(DEV_CODE_KEY, result.devCode);
        else sessionStorage.removeItem(DEV_CODE_KEY);
        setDevCode(result.devCode);
        router.push("/auth/verify");
      } else if (mode === "verify") {
        const username = sessionStorage.getItem("vellum.identifier");
        if (!username) { router.replace("/auth/login"); return; }
        const result = await api<{ accessToken: string; needsProfile: boolean }>("/auth/verify-otp", { method: "POST", body: JSON.stringify({ username, code }) });
        setAccessToken(result.accessToken);
        router.replace(result.needsProfile ? "/auth/onboarding" : "/chats");
      } else {
        await api("/auth/complete-profile", { method: "POST", body: JSON.stringify({ displayName }) });
        router.replace("/chats");
      }
    } catch (cause) {
      setError((cause as ApiError).message);
    } finally { setBusy(false); }
  }

  return (
    <section className="glass-panel w-full max-w-[29rem] p-6 text-center shadow-[0_28px_80px_var(--glass-shadow)] sm:p-9">
      <Link href={mode === "verify" ? "/auth/login" : "/welcome"} className="mb-8 inline-flex items-center gap-2 text-sm text-muted-fg transition-colors hover:text-foreground">
        <ArrowLeft size={16} /> Back
      </Link>
      <div className="mb-8">
        <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-accent shadow-[0_12px_28px_color-mix(in_oklch,var(--accent)_22%,transparent)]"><LockKeyhole size={19} /></div>
        <p className="text-overline mb-2 text-xs font-semibold text-muted-fg">ChitChat secure messaging</p>
        <h1 className="font-display text-3xl font-bold sm:text-4xl">{title}</h1>
        <p className="mt-2 text-muted-fg">{subtitle}</p>
      </div>
      {/* Only shown when the server actually returned a code, i.e. the demo build
          where DEV_FIXED_OTP is configured. In production `devCode` is null and no
          banner is rendered -- previously this hard-coded "123456" as a fallback,
          which advertised a bypass that does not exist there. */}
      {mode === "verify" && devCode && <div className="mb-6 flex w-full items-center justify-center gap-2 rounded-2xl border border-border bg-[var(--accent-soft)] px-4 py-3 text-center text-sm"><Sparkles size={16} className="shrink-0 text-accent" /> <span>Demo code: <strong>{devCode}</strong></span></div>}
      <form onSubmit={submit} className="space-y-5">
        {mode === "onboarding" ? <label className="block text-sm font-medium">Display name<input autoFocus required value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="e.g. Avery Stone" className="vellum-field mt-2 h-12 w-full rounded-xl px-4 text-center" /></label> : mode === "verify" ? <label className="block text-sm font-medium">One-time code<input autoFocus required inputMode="numeric" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} placeholder="123456" className="vellum-field mt-2 h-14 w-full rounded-xl px-4 text-center text-2xl tracking-[0.35em]" /></label> : <label className="block text-sm font-medium">Username<input autoFocus required value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="your_username" className="vellum-field mt-2 h-12 w-full rounded-xl px-4 text-center" /></label>}
        {error && <p role="alert" className="rounded-xl bg-[color-mix(in_oklch,var(--danger)_13%,transparent)] px-4 py-3 text-sm text-[var(--danger)]">{error}</p>}
        <button disabled={busy || (mode === "verify" && code.length < 4)} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 font-semibold text-accent-fg transition hover:bg-[var(--accent-strong)] disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? "Working…" : mode === "onboarding" ? "Start messaging" : mode === "verify" ? "Verify securely" : "Continue"}<ArrowRight size={17} />
        </button>
      </form>
      {(mode === "login" || mode === "register") && <p className="mt-7 text-center text-sm text-muted-fg">{mode === "login" ? "New to ChitChat?" : "Already have an account?"} <Link className="font-semibold text-accent hover:underline" href={mode === "login" ? "/auth/register" : "/auth/login"}>{mode === "login" ? "Create one" : "Log in"}</Link></p>}
    </section>
  );
}
