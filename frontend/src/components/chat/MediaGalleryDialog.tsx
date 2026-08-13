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
    const items: Array<{ url: string; title?: string | null; description?: string | null; siteName?: string | null; imageUrl?: string | null; createdAt: string }> = [];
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
      // Also extract plain URLs from body if not in previews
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

  const title = conversation.type === "group" ? conversation.title ?? "Group" : conversation.counterpart?.displayName ?? "Chat";

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[300] bg-[color-mix(in_oklch,var(--background)_45%,transparent)] backdrop-blur-md" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[301] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 outline-none">
            <div className="glass-panel flex max-h-[min(46rem,calc(100dvh-2rem))] flex-col overflow-hidden bg-[var(--elev-3)] p-5 shadow-[0_32px_100px_var(--glass-shadow)] sm:p-7">
              <Dialog.Close
                aria-label="Close media gallery"
                className="absolute right-4 top-4 z-10 grid size-9 place-items-center rounded-xl text-muted-fg transition hover:bg-[var(--surface-strong)] hover:text-foreground"
              >
                <X size={18} />
              </Dialog.Close>

              {/* Header */}
              <div className="mb-4">
                <p className="text-xs font-bold uppercase tracking-wider text-accent">Media & Shared Files</p>
                <Dialog.Title className="text-2xl font-black tracking-tight text-foreground">{title}</Dialog.Title>
                <Dialog.Description className="mt-1 text-xs text-muted-fg">
                  Everything shared in this conversation.
                </Dialog.Description>
              </div>

              {/* Navigation Tabs */}
              <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-border/60 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-1">
                <button
                  type="button"
                  onClick={() => setActiveTab("media")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                    activeTab === "media"
                      ? "bg-accent text-accent-fg shadow-sm"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  <ImageIcon size={14} /> Media ({mediaList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("docs")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                    activeTab === "docs"
                      ? "bg-accent text-accent-fg shadow-sm"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  <FileText size={14} /> Docs ({docsList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("links")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                    activeTab === "links"
                      ? "bg-accent text-accent-fg shadow-sm"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  <Link2 size={14} /> Links ({linksList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("audio")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                    activeTab === "audio"
                      ? "bg-accent text-accent-fg shadow-sm"
                      : "text-muted-fg hover:bg-[var(--surface)] hover:text-foreground"
                  }`}
                >
                  <Music size={14} /> Audio ({audioList.length})
                </button>
              </div>

              {/* Tab Content */}
              <div className="silent-scroll mt-4 min-h-[16rem] flex-1 overflow-y-auto pr-1">
                {activeTab === "media" && (
                  mediaList.length === 0 ? (
                    <div className="flex min-h-[16rem] flex-col items-center justify-center text-center text-xs text-muted-fg">
                      <ImageIcon className="mb-2 text-muted-fg/60" size={28} />
                      No photos or videos shared yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                      {mediaList.map((item, idx) => (
                        <button
                          key={item.attachment.id}
                          type="button"
                          onClick={() => openLightbox(idx)}
                          className="group relative aspect-square overflow-hidden rounded-2xl border border-border/70 bg-black/20 transition-all duration-200 hover:scale-[1.03] hover:border-accent hover:shadow-lg active:scale-95"
                        >
                          <img
                            src={mediaUrl(item.attachment.url)}
                            alt={item.attachment.originalFilename}
                            className="size-full object-cover"
                          />
                          {item.attachment.kind === "video" && (
                            <div className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-black/60 text-white shadow-sm">
                              <Video size={12} />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
                          <span className="absolute bottom-1.5 left-2 right-2 truncate text-[10px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
                            {new Date(item.message.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                          </span>
                        </button>
                      ))}
                    </div>
                  )
                )}

                {activeTab === "docs" && (
                  docsList.length === 0 ? (
                    <div className="flex min-h-[16rem] flex-col items-center justify-center text-center text-xs text-muted-fg">
                      <FileText className="mb-2 text-muted-fg/60" size={28} />
                      No documents or files shared yet.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {docsList.map((item) => (
                        <div
                          key={item.attachment.id}
                          className="flex items-center gap-3 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-3 shadow-[var(--field-shadow)]"
                        >
                          <div className="grid size-10 place-items-center rounded-xl bg-[var(--accent-soft)] text-accent shadow-sm">
                            <FileText size={18} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold text-foreground">{item.attachment.originalFilename}</p>
                            <p className="mt-0.5 text-[11px] text-muted-fg">
                              {formatBytes(item.attachment.sizeBytes)} · {new Date(item.message.createdAt).toLocaleDateString()}
                            </p>
                          </div>
                          <a
                            href={mediaUrl(item.attachment.url)}
                            download={item.attachment.originalFilename}
                            target="_blank"
                            rel="noreferrer"
                            className="grid size-9 place-items-center rounded-xl border border-border/70 bg-[var(--surface)] text-muted-fg transition hover:border-accent hover:text-accent"
                          >
                            <Download size={15} />
                          </a>
                        </div>
                      ))}
                    </div>
                  )
                )}

                {activeTab === "links" && (
                  linksList.length === 0 ? (
                    <div className="flex min-h-[16rem] flex-col items-center justify-center text-center text-xs text-muted-fg">
                      <Link2 className="mb-2 text-muted-fg/60" size={28} />
                      No links shared yet.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {linksList.map((item, idx) => (
                        <a
                          key={item.url + idx}
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-3 rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-3 transition hover:border-accent hover:bg-[var(--surface)]"
                        >
                          {item.imageUrl ? (
                            <img src={item.imageUrl} alt="" className="size-11 rounded-xl object-cover" />
                          ) : (
                            <div className="grid size-11 place-items-center rounded-xl bg-[var(--accent-soft)] text-accent">
                              <Link2 size={18} />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            {item.siteName && (
                              <span className="text-[10px] font-bold uppercase tracking-wider text-accent">
                                {item.siteName}
                              </span>
                            )}
                            <p className="truncate text-xs font-bold text-foreground">{item.title || item.url}</p>
                            {item.description && (
                              <p className="line-clamp-1 text-[11px] text-muted-fg">{item.description}</p>
                            )}
                          </div>
                          <ExternalLink size={15} className="shrink-0 text-muted-fg" />
                        </a>
                      ))}
                    </div>
                  )
                )}

                {activeTab === "audio" && (
                  audioList.length === 0 ? (
                    <div className="flex min-h-[16rem] flex-col items-center justify-center text-center text-xs text-muted-fg">
                      <Music className="mb-2 text-muted-fg/60" size={28} />
                      No audio or voice notes shared yet.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {audioList.map((item) => (
                        <div
                          key={item.attachment.id}
                          className="rounded-2xl border border-border/70 bg-[color-mix(in_oklch,var(--surface)_65%,transparent)] p-3 shadow-sm"
                        >
                          <div className="mb-2 flex items-center justify-between">
                            <span className="text-[11px] font-bold text-accent">
                              Voice message from {item.message.sender?.displayName ?? "Sender"}
                            </span>
                            <span className="text-[10px] text-muted-fg">
                              {new Date(item.message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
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
                  )
                )}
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
