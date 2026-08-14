"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useState, useMemo } from "react";
import { Download, ExternalLink, FileText, Image as ImageIcon, Link2, Music, Sparkles, Video, X } from "lucide-react";
import { mediaUrl, type Attachment, type Conversation, type Message } from "@/lib/api";
import { LightboxViewer, type LightboxMedia } from "./LightboxViewer";
import { AudioPlayer } from "./AudioPlayer";

type Props = {
  conversation: Conversation;
  messages: Message[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

type Tab = "media" | "docs" | "links" | "audio";

function formatBytes(bytes: number) {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function MediaGalleryDialog({ conversation, messages, open, onOpenChange }: Props) {
  const [activeTab, setActiveTab] = useState<Tab>("media");
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  // Extract all media items
  const mediaList = useMemo(() => {
    const items: Array<{ attachment: Attachment; message: Message }> = [];
    for (const msg of messages) {
      if (msg.attachments) {
        for (const att of msg.attachments) {
          if (att.kind === "image" || att.kind === "video") {
            items.push({ attachment: att, message: msg });
          }
        }
      }
      if (
        msg.body &&
        !msg.isDeleted &&
        /^https?:\/\/[^\s]+(\.gif(\?.*)?|giphy\.com\/|tenor\.com\/)/i.test(msg.body.trim())
      ) {
        items.push({
          attachment: {
            id: msg.id,
            url: msg.body.trim(),
            originalFilename: "animation.gif",
            kind: "image",
            mimeType: "image/gif",
            sizeBytes: 0,
            waveform: null,
            durationMs: null,
          },
          message: msg,
        });
      }
    }
    return items;
  }, [messages]);

  // Extract all documents
  const docsList = useMemo(() => {
    const items: Array<{ attachment: Attachment; message: Message }> = [];
    for (const msg of messages) {
      if (msg.attachments) {
        for (const att of msg.attachments) {
          if (att.kind === "file") {
            items.push({ attachment: att, message: msg });
          }
        }
      }
    }
    return items;
  }, [messages]);

  // Extract all links
  const linksList = useMemo(() => {
    const items: Array<{
      url: string;
      title?: string | null;
      description?: string | null;
      siteName?: string | null;
      imageUrl?: string | null;
      createdAt: string;
    }> = [];
    for (const msg of messages) {
      if (msg.linkPreviews) {
        for (const preview of msg.linkPreviews) {
          if (preview.status === "ok") {
            items.push({
              url: preview.canonicalUrl || preview.url,
              title: preview.title,
              description: preview.description,
              siteName: preview.siteName,
              imageUrl: preview.imageUrl,
              createdAt: msg.createdAt,
            });
          }
        }
      }
      if (msg.body) {
        const matches = msg.body.match(/https?:\/\/[^\s]+/g);
        if (matches) {
          for (const raw of matches) {
            if (!items.some((it) => it.url === raw)) {
              items.push({
                url: raw,
                createdAt: msg.createdAt,
              });
            }
          }
        }
      }
    }
    return items;
  }, [messages]);

  // Extract audio items
  const audioList = useMemo(() => {
    const items: Array<{ attachment: Attachment; message: Message }> = [];
    for (const msg of messages) {
      if (msg.attachments) {
        for (const att of msg.attachments) {
          if (att.kind === "audio") {
            items.push({ attachment: att, message: msg });
          }
        }
      }
    }
    return items;
  }, [messages]);

  const lightboxItems: LightboxMedia[] = useMemo(() => {
    return mediaList.map((m) => ({
      url: m.attachment.url,
      originalFilename: m.attachment.originalFilename,
      kind: m.attachment.kind as "image" | "video",
    }));
  }, [mediaList]);

  const openLightbox = (index: number) => {
    setLightboxIndex(index);
    setLightboxOpen(true);
  };

  const title =
    conversation.type === "group"
      ? conversation.title ?? "Group"
      : conversation.counterpart?.displayName ?? "Direct chat";

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/45 backdrop-blur-md animate-in fade-in" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[301] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 outline-none animate-in zoom-in-95">
            <div className="relative flex max-h-[min(48rem,calc(100dvh-2.5rem))] flex-col overflow-hidden rounded-[2rem] border border-[color-mix(in_oklch,var(--border)_70%,white)] bg-[color-mix(in_oklch,var(--surface-strong)_94%,transparent)] p-6 shadow-[0_32px_100px_var(--glass-shadow)] backdrop-blur-3xl sm:p-8">
              
              {/* Clean Top-Right Close Button */}
              <Dialog.Close
                aria-label="Close media gallery"
                className="absolute right-6 top-6 z-20 grid size-9 place-items-center rounded-full border border-border/60 bg-[var(--surface)] text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground active:scale-95"
              >
                <X size={17} />
              </Dialog.Close>

              {/* Modal Header - Center Aligned */}
              <div className="mx-auto mb-6 max-w-md text-center">
                <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--accent-soft)] text-accent shadow-[0_8px_20px_color-mix(in_oklch,var(--accent)_24%,transparent)]">
                  <ImageIcon size={22} />
                </div>
                <p className="text-[11px] font-extrabold uppercase tracking-widest text-accent">
                  Media & Shared Files
                </p>
                <Dialog.Title className="mt-1 text-2xl font-black tracking-tight text-foreground sm:text-3xl">
                  {title}
                </Dialog.Title>
                <Dialog.Description className="mt-1 text-xs text-muted-fg">
                  Everything shared in this conversation.
                </Dialog.Description>
              </div>

              {/* Segmented Navigation Tabs - Center Aligned */}
              <div className="mx-auto grid w-full max-w-xl grid-cols-4 gap-1.5 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-1.5 shadow-inner">
                <button
                  type="button"
                  onClick={() => setActiveTab("media")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition duration-150 ${
                    activeTab === "media"
                      ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_28%,transparent)]"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  <ImageIcon size={15} /> Media ({mediaList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("docs")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition duration-150 ${
                    activeTab === "docs"
                      ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_28%,transparent)]"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  <FileText size={15} /> Docs ({docsList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("links")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition duration-150 ${
                    activeTab === "links"
                      ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_28%,transparent)]"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  <Link2 size={15} /> Links ({linksList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("audio")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition duration-150 ${
                    activeTab === "audio"
                      ? "bg-accent text-accent-fg shadow-[0_4px_12px_color-mix(in_oklch,var(--accent)_28%,transparent)]"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  <Music size={15} /> Audio ({audioList.length})
                </button>
              </div>

              {/* Tab Content Area */}
              <div className="silent-scroll mt-5 min-h-[18rem] flex-1 overflow-y-auto pr-1">
                {activeTab === "media" &&
                  (mediaList.length === 0 ? (
                    <div className="flex min-h-[18rem] flex-col items-center justify-center text-center text-xs text-muted-fg">
                      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--surface)] text-muted-fg/70">
                        <ImageIcon size={24} />
                      </div>
                      <p className="font-semibold">No photos or videos</p>
                      <p className="mt-1 text-[11px] text-muted-fg/80">Images sent in this chat will show up here.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                      {mediaList.map((item, idx) => (
                        <button
                          key={item.attachment.id}
                          type="button"
                          onClick={() => openLightbox(idx)}
                          className="group relative aspect-square overflow-hidden rounded-2xl border border-border/70 bg-black/15 shadow-sm transition duration-200 hover:scale-[1.03] hover:border-accent hover:shadow-md active:scale-95"
                        >
                          {item.attachment.kind === "video" || item.attachment.url.endsWith(".mp4") || item.attachment.url.endsWith(".webm") || item.attachment.url.endsWith(".mov") ? (
                            <video
                              src={mediaUrl(item.attachment.url)}
                              className="size-full object-cover pointer-events-none"
                              preload="metadata"
                              muted
                            />
                          ) : (
                            <img
                              src={mediaUrl(item.attachment.url)}
                              alt={item.attachment.originalFilename}
                              className="size-full object-cover"
                            />
                          )}
                          {(item.attachment.kind === "video" || item.attachment.url.endsWith(".mp4") || item.attachment.url.endsWith(".webm")) && (
                            <div className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-black/60 text-white shadow-sm">
                              <Video size={12} />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
                          <span className="absolute bottom-1.5 left-2 right-2 truncate text-[10px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
                            {new Date(item.message.createdAt).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                            })}
                          </span>
                        </button>
                      ))}
                    </div>
                  ))}

                {activeTab === "docs" &&
                  (docsList.length === 0 ? (
                    <div className="flex min-h-[18rem] flex-col items-center justify-center text-center text-xs text-muted-fg">
                      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--surface)] text-muted-fg/70">
                        <FileText size={24} />
                      </div>
                      <p className="font-semibold">No documents yet</p>
                      <p className="mt-1 text-[11px] text-muted-fg/80">Files and PDFs shared will appear in this tab.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {docsList.map((item) => (
                        <div
                          key={item.attachment.id}
                          className="flex items-center gap-3.5 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-3 shadow-sm transition hover:border-accent/40"
                        >
                          <div className="grid size-11 place-items-center rounded-xl bg-[var(--accent-soft)] text-accent shadow-sm">
                            <FileText size={20} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold text-foreground sm:text-sm">
                              {item.attachment.originalFilename}
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-fg">
                              {formatBytes(item.attachment.sizeBytes)} ·{" "}
                              {new Date(item.message.createdAt).toLocaleDateString()}
                            </p>
                          </div>
                          <a
                            href={mediaUrl(item.attachment.url)}
                            download={item.attachment.originalFilename}
                            target="_blank"
                            rel="noreferrer"
                            className="grid size-9 place-items-center rounded-xl border border-border/70 bg-[var(--surface)] text-muted-fg transition hover:border-accent hover:text-accent"
                          >
                            <Download size={16} />
                          </a>
                        </div>
                      ))}
                    </div>
                  ))}

                {activeTab === "links" &&
                  (linksList.length === 0 ? (
                    <div className="flex min-h-[18rem] flex-col items-center justify-center text-center text-xs text-muted-fg">
                      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--surface)] text-muted-fg/70">
                        <Link2 size={24} />
                      </div>
                      <p className="font-semibold">No shared links</p>
                      <p className="mt-1 text-[11px] text-muted-fg/80">URLs mentioned in chat will appear here.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {linksList.map((item, idx) => (
                        <a
                          key={item.url + idx}
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-3.5 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-3 shadow-sm transition hover:border-accent hover:bg-[var(--surface)]"
                        >
                          {item.imageUrl ? (
                            <img src={item.imageUrl} alt="" className="size-12 rounded-xl object-cover" />
                          ) : (
                            <div className="grid size-12 place-items-center rounded-xl bg-[var(--accent-soft)] text-accent shadow-sm">
                              <Link2 size={20} />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            {item.siteName && (
                              <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-accent">
                                {item.siteName}
                              </span>
                            )}
                            <p className="truncate text-xs font-bold text-foreground sm:text-sm">{item.title || item.url}</p>
                            {item.description && (
                              <p className="line-clamp-1 text-[11px] text-muted-fg">{item.description}</p>
                            )}
                          </div>
                          <ExternalLink size={16} className="shrink-0 text-muted-fg" />
                        </a>
                      ))}
                    </div>
                  ))}

                {activeTab === "audio" &&
                  (audioList.length === 0 ? (
                    <div className="flex min-h-[18rem] flex-col items-center justify-center text-center text-xs text-muted-fg">
                      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-[var(--surface)] text-muted-fg/70">
                        <Music size={24} />
                      </div>
                      <p className="font-semibold">No voice notes yet</p>
                      <p className="mt-1 text-[11px] text-muted-fg/80">Voice notes sent in this conversation will be listed here.</p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {audioList.map((item) => (
                        <div
                          key={item.attachment.id}
                          className="rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-3.5 shadow-sm"
                        >
                          <div className="mb-2 flex items-center justify-between">
                            <span className="text-xs font-bold text-accent">
                              Voice note · {item.message.sender?.displayName ?? "Sender"}
                            </span>
                            <span className="text-[10.5px] text-muted-fg">
                              {new Date(item.message.createdAt).toLocaleTimeString([], {
                                hour: "numeric",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          <AudioPlayer
                            url={item.attachment.url}
                            waveform={item.attachment.waveform ?? null}
                            durationMs={item.attachment.durationMs ?? null}
                            mine={false}
                          />
                        </div>
                      ))}
                    </div>
                  ))}
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Lightbox Viewer */}
      <LightboxViewer
        items={lightboxItems}
        initialIndex={lightboxIndex}
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
      />
    </>
  );
}
