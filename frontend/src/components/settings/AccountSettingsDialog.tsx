"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { BellRing, Camera, Check, ChevronRight, Cookie, Globe, Headphones, LoaderCircle, LogOut, Palette, ShieldCheck, Sparkles, UserRound, X } from "lucide-react";
import { type ChangeEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { api, setAccessToken, type ApiError, type ThemeMode, type User, type UserSettings } from "@/lib/api";
import {
  applyAccent,
  applyBackgroundMode,
  applyReducedMotion,
  applyThemeMode,
  getStoredBackgroundMode,
  isVideoBackground,
  themePresets,
  type BackgroundMode,
} from "@/lib/theme";

type Section = "profile" | "appearance" | "privacy" | "notifications";

const sections: { id: Section; label: string; description: string; icon: typeof UserRound }[] = [
  { id: "profile", label: "Profile", description: "How people know you", icon: UserRound },
  { id: "appearance", label: "Appearance", description: "Colour and calm", icon: Palette },
  { id: "privacy", label: "Privacy", description: "What you share", icon: ShieldCheck },
  { id: "notifications", label: "Notifications", description: "How ChitChat gets your attention", icon: BellRing },
];

function Switch({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: (checked: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} className={`relative h-8 w-[3.25rem] shrink-0 rounded-full border p-0.5 shadow-[inset_0_1px_2px_color-mix(in_oklch,var(--foreground)_12%,transparent)] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-55 ${checked ? "border-[color-mix(in_oklch,var(--accent)_50%,transparent)] bg-accent" : "border-[color-mix(in_oklch,var(--foreground)_18%,var(--border))] bg-[color-mix(in_oklch,var(--muted)_84%,var(--surface))]"}`}><span className={`block size-6 rounded-full bg-[var(--surface-strong)] shadow-[0_2px_8px_color-mix(in_oklch,var(--foreground)_26%,transparent)] ring-1 ring-[color-mix(in_oklch,var(--foreground)_12%,transparent)] transition-transform duration-200 ${checked ? "translate-x-[1.125rem]" : "translate-x-0"}`} /></button>;
}

function SettingRow({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <div className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-[color-mix(in_oklch,var(--surface)_54%,transparent)] px-5 py-4 text-center shadow-[var(--field-shadow)]"><div><p className="text-sm font-bold">{title}</p><p className="mt-1 max-w-[26rem] text-xs leading-5 text-muted-fg">{description}</p></div>{children}</div>;
}

export function AccountSettingsDialog({ trigger }: { trigger: ReactNode }) {
  const router = useRouter();
  const avatarInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<Section>("profile");
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [about, setAbout] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function hydrate(nextUser: User, nextSettings: UserSettings) {
    setUser(nextUser);
    setSettings(nextSettings);
    setDisplayName(nextUser.displayName);
    setUsername(nextUser.username ?? "");
    setAbout(nextUser.about ?? "");
  }

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([api<User>("/auth/me"), api<UserSettings>("/users/me/settings")])
      .then(([nextUser, nextSettings]) => { if (active) hydrate(nextUser, nextSettings); })
      .catch((cause: ApiError) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open]);

  async function saveProfile() {
    if (!user) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const updated = await api<User>("/users/me", {
        method: "PATCH",
        body: JSON.stringify({ displayName: displayName.trim(), username: username.trim() || null, about: about.trim() || null }),
      });
      setUser(updated);
      window.dispatchEvent(new CustomEvent("vellum:profilechanged", { detail: updated }));
      setNotice("Profile saved");
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setSaving(false); }
  }

  async function uploadAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || !user) return;
    setUploadingAvatar(true); setError(null); setNotice(null);
    try {
      const form = new FormData(); form.set("file", file);
      const uploaded = await api<{ url: string }>("/uploads/avatar", { method: "POST", body: form });
      const updated = await api<User>("/users/me", { method: "PATCH", body: JSON.stringify({ avatarUrl: uploaded.url }) });
      setUser(updated);
      window.dispatchEvent(new CustomEvent("vellum:profilechanged", { detail: updated }));
      setNotice("Profile photo updated");
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setUploadingAvatar(false); event.target.value = ""; }
  }

  async function updateSettings(patch: Partial<UserSettings>) {
    if (!settings) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const updated = await api<UserSettings>("/users/me/settings", { method: "PATCH", body: JSON.stringify(patch) });
      setSettings(updated);
      if (patch.accentHex) applyAccent(updated.accentHex);
      if (patch.themeMode) applyThemeMode(updated.themeMode);
      if (typeof patch.reduceMotion === "boolean") applyReducedMotion(updated.reduceMotion);
      setNotice("Preference saved");
    } catch (cause) { setError((cause as ApiError).message); }
    finally { setSaving(false); }
  }

  async function logout() {
    setSaving(true);
    try { await api("/auth/logout", { method: "POST" }); }
    finally { setAccessToken(null); router.replace("/welcome"); }
  }

  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[300] bg-[color-mix(in_oklch,var(--background)_38%,transparent)] backdrop-blur-md" />
      <Dialog.Content className="sheet-panel-m fixed left-1/2 top-1/2 z-[301] flex h-[min(44rem,calc(100dvh-3rem))] w-[min(100%-1.5rem,58rem)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[2rem] border border-[var(--glass-border)] bg-[color-mix(in_oklch,var(--elev-3)_90%,transparent)] shadow-[0_36px_110px_var(--glass-shadow)] outline-none backdrop-blur-[64px] sm:h-[min(44rem,calc(100dvh-4rem))] sm:w-[min(100%-4rem,58rem)]">
        <Dialog.Close aria-label="Close settings" className="absolute right-4 top-4 z-20 grid size-9 place-items-center rounded-xl text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground"><X size={18} /></Dialog.Close>
        <aside className="relative hidden w-60 shrink-0 border-r border-border bg-[color-mix(in_oklch,var(--surface)_45%,transparent)] p-4 pt-6 md:block">
          <p className="px-3 text-xs font-black uppercase tracking-[.18em] text-accent">ChitChat</p><h2 className="px-3 pt-1 text-2xl font-black tracking-[-.04em]">Your space</h2>
          <nav className="mt-7 space-y-1" aria-label="Settings sections">{sections.map(({ id, label, description, icon: Icon }) => <button key={id} type="button" onClick={() => setSection(id)} className={`flex w-full items-center gap-3 rounded-2xl p-3 text-left transition ${section === id ? "bg-[var(--accent-soft)] text-foreground shadow-[var(--field-shadow)]" : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"}`}><span className={`grid size-9 place-items-center rounded-xl ${section === id ? "bg-accent text-accent-fg" : "bg-[var(--surface)]"}`}><Icon size={17} /></span><span><span className="block text-sm font-bold">{label}</span><span className="block text-[11px] leading-4 opacity-75">{description}</span></span></button>)}</nav>
          <div className="absolute bottom-5 left-5 right-5"><p className="mb-2 px-3 text-[11px] leading-4 text-muted-fg">Your sign-in username cannot be blank. Profile changes appear live across ChitChat.</p><button type="button" onClick={() => void logout()} disabled={saving} className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-muted-fg transition hover:bg-[color-mix(in_oklch,var(--danger)_10%,transparent)] hover:text-[var(--danger)]"><LogOut size={15} /> Sign out</button></div>
        </aside>
        <div className="silent-scroll min-w-0 flex-1 overflow-y-auto px-5 pb-10 pt-16 sm:px-8 sm:pt-16">
          <div className="px-5 text-center md:hidden"><p className="text-xs font-black uppercase tracking-[.18em] text-accent">ChitChat</p><h2 className="mt-1 text-2xl font-black tracking-[-.04em]">Your space</h2><div className="mt-6 grid grid-cols-2 gap-2">{sections.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => setSection(id)} className={`inline-flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[11px] font-bold transition ${section === id ? "bg-accent text-accent-fg shadow-[var(--field-shadow)]" : "border border-border bg-[color-mix(in_oklch,var(--surface)_68%,transparent)] text-muted-fg"}`}><Icon size={14} />{label}</button>)}</div></div>
          {notice && <div className="mt-6 flex justify-center"><p role="status" className="inline-flex items-center gap-2 rounded-full border border-[color-mix(in_oklch,var(--accent)_18%,transparent)] bg-[color-mix(in_oklch,var(--surface-strong)_76%,transparent)] px-3 py-1.5 text-xs font-bold text-accent shadow-[var(--field-shadow)] backdrop-blur-xl"><Check size={14} />{notice}</p></div>}
          <div className="mt-8 md:mt-0 md:flex md:min-h-full md:flex-col md:justify-center">{loading ? <div className="grid min-h-80 place-items-center text-sm text-muted-fg"><LoaderCircle className="mb-3 animate-spin text-accent" size={22} />Preparing your settings…</div> : <div className="mx-auto w-full max-w-xl text-center">{section === "profile" && <ProfileSection user={user} displayName={displayName} username={username} about={about} saving={saving} uploadingAvatar={uploadingAvatar} onDisplayName={setDisplayName} onUsername={setUsername} onAbout={setAbout} onAvatar={() => avatarInput.current?.click()} onSave={() => void saveProfile()} />}{section === "appearance" && <AppearanceSection settings={settings} saving={saving} onUpdate={updateSettings} />}{section === "privacy" && <PrivacySection settings={settings} saving={saving} onUpdate={updateSettings} />}{section === "notifications" && <NotificationsSection settings={settings} saving={saving} onUpdate={updateSettings} onLogout={() => void logout()} />}</div>}</div>
          {error && <p role="alert" className="mt-5 rounded-xl bg-[color-mix(in_oklch,var(--danger)_12%,transparent)] px-4 py-3 text-center text-sm text-[var(--danger)]">{error}</p>}
        </div>
        <input ref={avatarInput} onChange={uploadAvatar} className="hidden" type="file" accept=".jpg,.jpeg,.png,.gif,.webp,image/jpeg,image/png,image/gif,image/webp" />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function ProfileSection({ user, displayName, username, about, saving, uploadingAvatar, onDisplayName, onUsername, onAbout, onAvatar, onSave }: { user: User | null; displayName: string; username: string; about: string; saving: boolean; uploadingAvatar: boolean; onDisplayName: (value: string) => void; onUsername: (value: string) => void; onAbout: (value: string) => void; onAvatar: () => void; onSave: () => void }) { return <><div className="relative overflow-hidden rounded-[1.75rem] border border-border bg-[color-mix(in_oklch,var(--surface)_55%,transparent)] p-5 shadow-[var(--field-shadow)] sm:p-7"><div aria-hidden="true" className="absolute -right-12 -top-16 size-48 rounded-full bg-[color-mix(in_oklch,var(--accent)_15%,transparent)] blur-3xl" /><div className="relative flex flex-col items-center gap-5 text-center sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:text-left"><span className="profile-orbit"><Avatar size="xl" src={user?.avatarUrl} initials={user?.displayName ?? user?.username ?? "V"} /></span><div className="min-w-0"><p className="truncate text-xl font-black tracking-[-.035em]">{user?.displayName || "Your ChitChat profile"}</p><p className="mt-1.5 max-w-xs text-xs leading-5 text-muted-fg">A private identity, carried clearly through every conversation.</p></div><button type="button" disabled={uploadingAvatar} onClick={onAvatar} className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-[color-mix(in_oklch,var(--surface-strong)_88%,transparent)] px-4 text-sm font-bold shadow-sm transition hover:border-accent hover:text-accent disabled:opacity-55">{uploadingAvatar ? <LoaderCircle className="animate-spin" size={16} /> : <Camera size={16} />}{uploadingAvatar ? "Updating" : "Change photo"}</button></div></div><div className="mt-7 grid gap-4 text-center sm:grid-cols-2"><label className="block text-sm font-bold">Display name<input value={displayName} onChange={(event) => onDisplayName(event.target.value)} maxLength={64} className="vellum-field mt-2 h-11 w-full rounded-xl px-3 text-center placeholder:text-center" placeholder="How people see you" /></label><label className="block text-sm font-bold">Username<input value={username} onChange={(event) => onUsername(event.target.value.replace(/^@/, "").toLowerCase())} maxLength={32} className="vellum-field mt-2 h-11 w-full rounded-xl px-3 text-center placeholder:text-center" placeholder="your_username" /><span className="mt-1.5 block text-center text-[11px] leading-4 text-muted-fg">Letters, numbers, and underscores only.</span></label><label className="block text-sm font-bold sm:col-span-2">About<textarea value={about} onChange={(event) => onAbout(event.target.value)} maxLength={160} rows={3} className="vellum-field mt-2 w-full resize-none rounded-xl px-3 py-2.5 text-center placeholder:text-center" placeholder="A thought, a status, or nothing at all." /><span className="mt-1.5 block text-center text-xs text-muted-fg">{about.length}/160</span></label></div><div className="mt-6 flex justify-center border-t border-border pt-5"><button type="button" disabled={saving || !displayName.trim() || !username.trim()} onClick={onSave} className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-accent px-5 text-sm font-bold text-accent-fg shadow-[0_12px_28px_color-mix(in_oklch,var(--accent)_26%,transparent)] transition hover:bg-[var(--accent-strong)] disabled:opacity-55">{saving && <LoaderCircle className="animate-spin" size={16} />}Save changes <ChevronRight size={16} /></button></div></>; }

function AppearanceSection({ settings, saving, onUpdate }: { settings: UserSettings | null; saving: boolean; onUpdate: (patch: Partial<UserSettings>) => Promise<void> }) {
  const selected = settings?.accentHex ?? themePresets[0].color;
  const [bgMode, setBgMode] = useState<BackgroundMode>("metal");

  useEffect(() => {
    setBgMode(getStoredBackgroundMode());
    const onBgChange = (event: Event) => {
      const customEvent = event as CustomEvent<{ mode?: BackgroundMode }>;
      if (customEvent.detail?.mode) setBgMode(customEvent.detail.mode);
    };
    window.addEventListener("vellum:backgroundchange", onBgChange);
    return () => window.removeEventListener("vellum:backgroundchange", onBgChange);
  }, []);

  const selectBgMode = (mode: BackgroundMode) => {
    const applied = applyBackgroundMode(mode);
    setBgMode(applied);
  };

  return (
    <>
      <div className="grid grid-cols-4 gap-3 sm:grid-cols-8">
        {themePresets.map((preset) => (
          <button
            key={preset.name}
            disabled={saving}
            onClick={() => void onUpdate({ accentHex: preset.color, accentName: preset.name })}
            aria-label={`Use ${preset.name}`}
            className={`group relative grid aspect-square place-items-center rounded-2xl border transition hover:-translate-y-0.5 disabled:opacity-55 ${
              selected === preset.color
                ? "border-accent bg-[var(--accent-soft)]"
                : "border-border bg-[color-mix(in_oklch,var(--surface)_58%,transparent)]"
            }`}
          >
            <span
              className="size-8 rounded-xl shadow-[0_8px_18px_color-mix(in_oklch,var(--foreground)_18%,transparent)]"
              style={{ background: preset.color }}
            />
            {selected === preset.color && <Check className="absolute text-accent-fg" size={16} />}
          </button>
        ))}
      </div>
      <p className="mx-auto mt-4 max-w-md text-xs leading-5 text-muted-fg">
        For a custom hue, use the colour button at the upper-right of the app. It is saved to this account too.
      </p>

      {/* Background Canvas Mode Switcher */}
      <div className="mt-8">
        <p className="mb-3 text-sm font-bold">Atmosphere Backdrop</p>
        <div className="grid grid-cols-2 gap-2 max-w-[16rem] mx-auto rounded-[22px] border border-border bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-2 shadow-[inset_0_1px_0_var(--glass-toplight)] backdrop-blur-2xl">
          {[
            { id: "metal", label: "Metal", icon: Sparkles },
            { id: "world", label: "World", icon: Globe },
            { id: "chocolate", label: "Chocolate", icon: Cookie },
            { id: "headphone", label: "Headphone", icon: Headphones },
          ].map(({ id, label, icon: Icon }) => {
            const isActive = bgMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => selectBgMode(id as BackgroundMode)}
                aria-label={label}
                title={label}
                className={`relative flex h-11 w-full items-center justify-center rounded-full transition-all duration-300 active:scale-95 ${
                  isActive
                    ? "bg-accent text-accent-fg shadow-[0_6px_20px_color-mix(in_oklch,var(--accent)_45%,transparent)] border border-[color-mix(in_oklch,var(--foreground)_18%,transparent)]"
                    : "bg-[color-mix(in_oklch,var(--surface-strong)_45%,transparent)] border border-[color-mix(in_oklch,var(--border)_50%,transparent)] text-muted-fg hover:text-foreground hover:bg-[color-mix(in_oklch,var(--surface-strong)_85%,transparent)] hover:border-border"
                }`}
              >
                <Icon size={19} className={isActive ? "animate-pulse" : "transition-transform group-hover:scale-110"} />
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-8">
        <div className="flex items-center justify-between mb-3">
          <p className="text-sm font-bold">Interface mode</p>
          {isVideoBackground(bgMode) && (
            <span className="text-[11px] font-bold text-accent">Locked to Dark for Wallpaper</span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(["light", "dark", "system"] as ThemeMode[]).map((mode) => (
            <button
              key={mode}
              disabled={saving || isVideoBackground(bgMode)}
              onClick={() => void onUpdate({ themeMode: mode })}
              className={`rounded-xl border px-3 py-3 text-sm font-bold capitalize transition ${
                (isVideoBackground(bgMode) ? mode === "dark" : settings?.themeMode === mode)
                  ? "border-accent bg-[var(--accent-soft)] text-accent"
                  : "border-border bg-[var(--surface)] text-muted-fg hover:text-foreground"
              } ${isVideoBackground(bgMode) && mode !== "dark" ? "opacity-40 cursor-not-allowed" : ""}`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-6">
        <SettingRow
          title="Reduce motion"
          description="Stops the animated backdrop and keeps decorative transitions minimal. Messaging and all controls work exactly the same."
        >
          <Switch
            label="Reduce motion"
            checked={settings?.reduceMotion ?? false}
            disabled={saving}
            onChange={(reduceMotion) => void onUpdate({ reduceMotion })}
          />
        </SettingRow>
      </div>
    </>
  );
}

function PrivacySection({ settings, saving, onUpdate }: { settings: UserSettings | null; saving: boolean; onUpdate: (patch: Partial<UserSettings>) => Promise<void> }) { return <div className="space-y-3"><SettingRow title="Read receipts" description="Let people know when you have seen messages. Your own unread state remains accurate when this is off."><Switch label="Read receipts" checked={settings?.readReceiptsEnabled ?? true} disabled={saving} onChange={(readReceiptsEnabled) => void onUpdate({ readReceiptsEnabled })} /></SettingRow><SettingRow title="Last seen & online" description="Allow other people to see whether you are online and when you were last active."><Switch label="Last seen visibility" checked={settings?.lastSeenVisible ?? true} disabled={saving} onChange={(lastSeenVisible) => void onUpdate({ lastSeenVisible })} /></SettingRow><SettingRow title="Typing indicators" description="Show a quiet signal when you are composing a message in a conversation."><Switch label="Typing indicators" checked={settings?.typingIndicatorsEnabled ?? true} disabled={saving} onChange={(typingIndicatorsEnabled) => void onUpdate({ typingIndicatorsEnabled })} /></SettingRow></div>; }

function NotificationsSection({ settings, saving, onUpdate, onLogout }: { settings: UserSettings | null; saving: boolean; onUpdate: (patch: Partial<UserSettings>) => Promise<void>; onLogout: () => void }) { return <><div className="space-y-3"><SettingRow title="In-app sound" description="Play a gentle notification sound for eligible new messages."><Switch label="Notification sound" checked={settings?.notificationSound ?? true} disabled={saving} onChange={(notificationSound) => void onUpdate({ notificationSound })} /></SettingRow><SettingRow title="Message toasts" description="Show a small in-app notice when a conversation is not currently open."><Switch label="Notification toasts" checked={settings?.notificationToasts ?? true} disabled={saving} onChange={(notificationToasts) => void onUpdate({ notificationToasts })} /></SettingRow></div><div className="mt-8 text-center"><button type="button" onClick={onLogout} disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-xl border border-[color-mix(in_oklch,var(--danger)_26%,var(--border))] px-4 text-sm font-bold text-[var(--danger)] transition hover:bg-[color-mix(in_oklch,var(--danger)_9%,transparent)]"><LogOut size={16} />Sign out of ChitChat</button></div></>; }
