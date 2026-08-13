/* eslint-disable @next/next/no-img-element -- avatar URLs are API-controlled local-media paths. */
import * as React from "react";
import { cn } from "@/lib/utils";
import { mediaUrl } from "@/lib/api";

export interface AvatarProps extends React.HTMLAttributes<HTMLDivElement> {
  src?: string | null;
  initials?: string;
  size?: "sm" | "md" | "lg" | "xl";
  presence?: "online" | "offline" | "busy" | null;
}

const Avatar = React.forwardRef<HTMLDivElement, AvatarProps>(
  ({ className, src, initials, size = "md", presence = null, ...props }, ref) => {
    const sizes = {
      sm: "h-8 w-8 text-xs",
      md: "h-12 w-12 text-sm",
      lg: "h-16 w-16 text-base",
      xl: "h-24 w-24 text-2xl",
    };

    const presenceColors = {
      online: "bg-[var(--online)]",
      offline: "bg-muted-fg",
      busy: "bg-[var(--danger)]",
    };

    return (
      <div className={cn("relative inline-block", className)} ref={ref} {...props}>
        <div
          className={cn(
            "relative flex items-center justify-center overflow-hidden rounded-full bg-muted border border-border shadow-sm",
            sizes[size]
          )}
        >
          {src ? (
            <img src={src.startsWith("/media/") ? mediaUrl(src) : src} alt="Avatar" className="h-full w-full object-cover" />
          ) : (
            <span className="font-semibold text-muted-fg tracking-wide uppercase">
              {initials?.slice(0, 2) || "?"}
            </span>
          )}
        </div>
        {presence && (
          <span
            className={cn(
              "absolute -bottom-1 -right-1 z-10 block rounded-full ring-2 ring-background",
              presenceColors[presence],
              {
                "h-2.5 w-2.5": size === "sm",
                "h-3.5 w-3.5": size === "md",
                "h-4 w-4": size === "lg",
                "h-6 w-6 ring-4": size === "xl",
              }
            )}
          />
        )}
      </div>
    );
  }
);
Avatar.displayName = "Avatar";

export { Avatar };
