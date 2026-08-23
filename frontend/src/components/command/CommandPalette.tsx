"use client";

/**
 * ⌘K / Ctrl-K command palette.
 *
 * The clearest signal that an app is built for people who live in it: jump to any
 * conversation, person or message, and run the common actions, without touching the
 * mouse. It reuses the existing `/search` endpoint, which is already scoped through
 * `visible_messages_for()`, so the palette can never surface a message the user
 * could not open in the thread.
 *
 * Mounted once in the app layout. Opens on ⌘K/Ctrl-K from anywhere; closes on Esc or
 * outside click (Radix). Navigation is entirely keyboard-driven: ↑/↓ move, Enter
 * selects, and the active row scrolls itself into view.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { CornerDownLeft, MessageSquare, Plus, Search, Sparkles, User as UserIcon, Users } from "lucide-react";
import { api, mediaUrl, isAbortError, type Conversation, type Message, type User } from "@/lib/api";

type SearchResponse = { conversations: Conversation[]; users: User[]; messages: Message[] };

type Item = {
  key: string;
  section: string;
  title: string;
  subtitle?: string | null;
  glyph: React.ReactNode;
  onSelect: () => void | Promise<void>;
};

function Initials({ name, url }: { name: string; url: string | null }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- local uploaded media
    return <img src={mediaUrl(url)} alt="" className="size-8 rounded-full object-cover" />;
  }
  return (
    <span className="grid size-8 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--text-xs)] font-semibold text-foreground">
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Global shortcut. metaKey covers macOS ⌘, ctrlKey covers Windows/Linux. A custom
  // event opens it too, so any button (e.g. the rail's search affordance) can raise
  // the palette without importing it or lifting its state.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onEvent = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("vellum:open-command", onEvent);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("vellum:open-command", onEvent);
    };
  }, []);

  // Reset transient state each time it opens, and prime the empty state with the
  // user's conversations so ⌘K is instantly useful before a single keystroke.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults(null);
    setActive(0);
    const controller = new AbortController();
    api<Conversation[]>("/conversations", { signal: controller.signal })
      .then(setConversations)
      .catch((error) => {
        if (!isAbortError(error)) setConversations([]);
      });
    return () => controller.abort();
  }, [open]);

  // Debounced search. The AbortController makes a superseded query drop rather than
  // race the newer one to completion.
  useEffect(() => {
    const term = query.trim();
    if (!term) {
      setResults(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<SearchResponse>(`/search?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        .then((data) => {
          setResults(data);
          setActive(0);
        })
        .catch((error) => {
          if (!isAbortError(error)) setResults({ conversations: [], users: [], messages: [] });
        });
    }, 160);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  const close = useCallback(() => setOpen(false), []);

  const go = useCallback(
    (path: string) => {
      router.push(path);
      close();
    },
    [router, close],
  );

  const openDirect = useCallback(
    async (userId: string) => {
      try {
        const conversation = await api<Conversation>("/conversations/direct", {
          method: "POST",
          body: JSON.stringify({ userId }),
        });
        go(`/chats/${conversation.id}`);
      } catch {
        go("/chats");
      }
    },
    [go],
  );

  const conversationName = (conversation: Conversation) =>
    conversation.title ?? conversation.counterpart?.displayName ?? "Conversation";

  // One flat, ordered list drives both rendering and keyboard navigation.
  const items = useMemo<Item[]>(() => {
    const term = query.trim().toLowerCase();
    const list: Item[] = [];

    const actions: Item[] = [
      {
        key: "action-new",
        section: "Actions",
        title: "New conversation",
        glyph: <Plus size={16} />,
        onSelect: () => go("/chats"),
      },
      {
        key: "action-chats",
        section: "Actions",
        title: "Go to all chats",
        glyph: <MessageSquare size={16} />,
        onSelect: () => go("/chats"),
      },
    ];
    for (const action of actions) {
      if (!term || action.title.toLowerCase().includes(term)) list.push(action);
    }

    const source = results ?? { conversations, users: [], messages: [] };

    for (const conversation of source.conversations.slice(0, 8)) {
      list.push({
        key: `conv-${conversation.id}`,
        section: "Conversations",
        title: conversationName(conversation),
        subtitle: conversation.type === "group" ? "Group" : conversation.counterpart?.username ?? undefined,
        glyph:
          conversation.type === "group" ? (
            <Users size={16} />
          ) : (
            <Initials name={conversationName(conversation)} url={conversation.counterpart?.avatarUrl ?? null} />
          ),
        onSelect: () => go(`/chats/${conversation.id}`),
      });
    }

    for (const person of source.users.slice(0, 6)) {
      list.push({
        key: `user-${person.id}`,
        section: "People",
        title: person.displayName,
        subtitle: person.username ? `@${person.username}` : undefined,
        glyph: <Initials name={person.displayName} url={person.avatarUrl} />,
        onSelect: () => openDirect(person.id),
      });
    }

    for (const message of source.messages.slice(0, 8)) {
      list.push({
        key: `msg-${message.id}`,
        section: "Messages",
        title: message.body ?? "Attachment",
        subtitle: message.sender?.displayName ?? undefined,
        glyph: <Search size={16} />,
        onSelect: () => go(`/chats/${message.conversationId}`),
      });
    }

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, results, conversations, go, openDirect]);

  useEffect(() => {
    if (active >= items.length) setActive(items.length ? items.length - 1 : 0);
  }, [items.length, active]);

  // Keep the highlighted row visible as the selection moves past the fold.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onInputKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, items.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      void items[active]?.onSelect();
    }
  };

  // Group the flat list back into sections for rendering, preserving the flat index.
  let flatIndex = -1;
  const sections: { name: string; entries: { item: Item; index: number }[] }[] = [];
  for (const item of items) {
    flatIndex += 1;
    const bucket = sections.find((section) => section.name === item.section);
    const entry = { item, index: flatIndex };
    if (bucket) bucket.entries.push(entry);
    else sections.push({ name: item.section, entries: [entry] });
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[500] bg-[color-mix(in_oklch,var(--background)_42%,transparent)] backdrop-blur-md data-[state=open]:animate-in data-[state=open]:fade-in" />
        <Dialog.Content
          aria-label="Command palette"
          className="fixed left-1/2 top-[12vh] z-[501] w-[min(calc(100vw-2rem),40rem)] -translate-x-1/2 overflow-hidden rounded-[var(--radius-xl)] border border-[var(--glass-border)] bg-[color-mix(in_oklch,var(--elev-3)_92%,transparent)] shadow-[var(--shadow-4)] outline-none backdrop-blur-[var(--glass-blur-3)] data-[state=open]:animate-in data-[state=open]:fade-in data-[state=open]:zoom-in-95"
        >
          <Dialog.Title className="sr-only">Search and commands</Dialog.Title>
          <div className="flex items-center gap-3 border-b border-border/70 px-4 py-3">
            <Search size={18} className="shrink-0 text-muted-fg" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onInputKeyDown}
              placeholder="Search people, chats and messages…"
              className="w-full bg-transparent text-[var(--text-md)] text-foreground outline-none placeholder:text-muted-fg/70"
            />
            <kbd className="hidden shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[var(--text-2xs)] text-muted-fg sm:block">
              esc
            </kbd>
          </div>

          <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2 silent-scroll">
            {items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-12 text-center">
                <Sparkles size={22} className="text-muted-fg/60" />
                <p className="text-[var(--text-sm)] text-muted-fg">
                  {query.trim() ? "Nothing matches that yet." : "Start typing to search."}
                </p>
              </div>
            ) : (
              sections.map((section) => (
                <div key={section.name} className="mb-1">
                  <p className="px-3 py-1.5 text-[var(--text-2xs)] font-semibold uppercase tracking-wider text-muted-fg/70">
                    {section.name}
                  </p>
                  {section.entries.map(({ item, index }) => (
                    <button
                      key={item.key}
                      type="button"
                      data-index={index}
                      onMouseMove={() => setActive(index)}
                      onClick={() => void item.onSelect()}
                      className={`flex w-full items-center gap-3 rounded-[var(--radius-md)] px-3 py-2 text-left transition-colors ${
                        index === active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface)]"
                      }`}
                    >
                      <span className="grid size-8 shrink-0 place-items-center text-muted-fg">{item.glyph}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[var(--text-sm)] text-foreground">{item.title}</span>
                        {item.subtitle && (
                          <span className="block truncate text-[var(--text-2xs)] text-muted-fg">{item.subtitle}</span>
                        )}
                      </span>
                      {index === active && <CornerDownLeft size={14} className="shrink-0 text-muted-fg/70" />}
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>

          <div className="flex items-center gap-4 border-t border-border/70 px-4 py-2 text-[var(--text-2xs)] text-muted-fg/70">
            <span className="flex items-center gap-1"><UserIcon size={12} /> people</span>
            <span className="flex items-center gap-1"><MessageSquare size={12} /> chats</span>
            <span className="ml-auto hidden items-center gap-1 sm:flex">↑↓ navigate · ↵ open · esc close</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
