import * as React from "react";
import { Avatar } from "./Avatar";
import { cn } from "@/lib/utils";

export interface ConversationListItemProps extends React.HTMLAttributes<HTMLDivElement> {
  id: string;
  name: string;
  lastMessage?: string;
  timestamp?: string;
  unreadCount?: number;
  isActive?: boolean;
  avatarSrc?: string;
  presence?: "online" | "offline" | "busy" | null;
}

export const ConversationListItem = React.forwardRef<HTMLDivElement, ConversationListItemProps>(
  ({ className, name, lastMessage, timestamp, unreadCount = 0, isActive = false, avatarSrc, presence, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          "flex items-center gap-4 p-3 rounded-2xl cursor-pointer transition-all duration-200 group relative overflow-hidden",
          isActive
            ? "bg-[var(--accent-soft)] shadow-[var(--field-shadow)]"
            : "hover:bg-[var(--surface)]",
          className
        )}
        {...props}
      >
        <Avatar src={avatarSrc} initials={name} presence={presence} size="md" className="shrink-0" />
        
        <div className="flex-1 min-w-0 flex flex-col justify-center">
          <div className="flex justify-between items-baseline mb-0.5">
            <h3 className={cn("text-base font-semibold truncate", isActive ? "text-foreground" : "text-foreground/90")}>
              {name}
            </h3>
            {timestamp && (
              <span className={cn("text-xs whitespace-nowrap ml-2", isActive || unreadCount > 0 ? "text-accent-fg font-medium" : "text-muted-fg")}>
                {timestamp}
              </span>
            )}
          </div>
          
          <div className="flex justify-between items-center gap-2">
            <p className={cn("text-sm truncate", unreadCount > 0 ? "text-foreground font-medium" : "text-muted-fg")}>
              {lastMessage || "No messages yet"}
            </p>
            {unreadCount > 0 && (
              <span className="flex items-center justify-center h-5 min-w-[20px] px-1.5 rounded-full bg-accent text-accent-fg text-[10px] font-bold shadow-sm">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }
);
ConversationListItem.displayName = "ConversationListItem";
