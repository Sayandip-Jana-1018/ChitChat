import { ArrowUpRight, LockKeyhole, MessageCircle } from "lucide-react";
import { NewConversationDialog } from "@/components/chat/NewConversationDialog";

export default function ChatsPage() {
  return <section className="relative grid h-full place-items-center overflow-hidden px-6 text-center">
    <div aria-hidden="true" className="absolute size-[34rem] rounded-full bg-[color-mix(in_oklch,var(--accent)_16%,transparent)] blur-3xl" />
    <div className="relative mx-auto max-w-xl">
      <div className="mx-auto grid size-16 place-items-center rounded-3xl bg-[var(--accent-soft)] text-accent shadow-[0_14px_30px_color-mix(in_oklch,var(--accent)_24%,transparent)]"><MessageCircle size={28} /></div>
      <p className="mt-7 text-xs font-black uppercase tracking-[.28em] text-accent">ChitChat</p>
      <h1 className="mt-4 text-4xl font-black leading-[.96] tracking-[-.05em] sm:text-5xl">Start with someone worth hearing from.</h1>
      <p className="mx-auto mt-5 max-w-md leading-7 text-muted-fg">Search a registered ChitChat account, open a direct chat, and your conversation will live in the rail beside you.</p>
      <div className="mt-8 flex flex-col items-center gap-4"><NewConversationDialog trigger={<button className="inline-flex h-12 items-center gap-2 rounded-2xl bg-accent px-5 text-sm font-bold text-accent-fg shadow-[0_14px_30px_color-mix(in_oklch,var(--accent)_30%,transparent)] transition hover:bg-[var(--accent-strong)] active:scale-[.98]">New conversation <ArrowUpRight size={17} /></button>} /><p className="inline-flex items-center gap-2 text-xs text-muted-fg"><LockKeyhole size={14} className="text-accent" />You can message without saving a contact.</p></div>
    </div>
  </section>;
}
