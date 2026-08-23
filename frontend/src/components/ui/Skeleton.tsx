import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A single shimmering placeholder. The visual (muted fill + glass sheen sweep)
 * lives in the `.skeleton` class in globals.css so it inherits the motion tokens
 * and is neutralised under reduced-motion for free.
 */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden className={cn("skeleton", className)} {...props} />;
}

// Deterministic widths -- varied enough to read as real messages, but computed
// (not random) so server and client render identically and hydration is stable.
const INCOMING = ["62%", "44%", "78%", "38%", "70%", "52%"];
const OUTGOING = ["52%", "68%", "40%", "58%", "46%"];

/**
 * The silhouette of a conversation thread: alternating incoming/outgoing bubbles
 * at varied widths, so the loading state looks like the content that is coming
 * rather than a bare spinner.
 */
function MessageListSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <div aria-hidden className="flex flex-col gap-4 px-4 py-6">
      {Array.from({ length: rows }).map((_, i) => {
        const outgoing = i % 3 === 1;
        const width = outgoing ? OUTGOING[i % OUTGOING.length] : INCOMING[i % INCOMING.length];
        return (
          <div
            key={i}
            className={cn("flex items-end gap-2", outgoing ? "flex-row-reverse" : "flex-row")}
          >
            {!outgoing && <Skeleton className="size-8 shrink-0 rounded-full" />}
            <Skeleton
              className={cn(
                "h-11 rounded-2xl",
                outgoing ? "rounded-br-md" : "rounded-bl-md"
              )}
              style={{ width }}
            />
          </div>
        );
      })}
    </div>
  );
}

/** The silhouette of the conversation rail: avatar + title line + preview line. */
function ConversationListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div aria-hidden className="flex flex-col gap-1 px-2 py-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-2xl px-3 py-3">
          <Skeleton className="size-12 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-3.5" style={{ width: `${55 + ((i * 13) % 30)}%` }} />
            <Skeleton className="h-3" style={{ width: `${35 + ((i * 17) % 40)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export { Skeleton, MessageListSkeleton, ConversationListSkeleton };
