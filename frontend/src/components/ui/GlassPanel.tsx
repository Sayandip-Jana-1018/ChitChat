import * as React from "react";
import { cn } from "@/lib/utils";

export interface GlassPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  elevation?: "elev-0" | "elev-1" | "elev-2" | "elev-3";
  intensity?: "low" | "medium" | "high";
}

const GlassPanel = React.forwardRef<HTMLDivElement, GlassPanelProps>(
  ({ className, elevation = "elev-0", intensity = "medium", ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          "glass-panel transition-all duration-300 ease-out",
          {
            "bg-[var(--elev-0)]": elevation === "elev-0",
            "bg-[var(--elev-1)]": elevation === "elev-1",
            "bg-[var(--elev-2)]": elevation === "elev-2",
            "bg-[var(--elev-3)]": elevation === "elev-3",
          },
          {
            "backdrop-blur-md": intensity === "low",
            "backdrop-blur-2xl": intensity === "medium",
            "backdrop-blur-3xl saturate-200": intensity === "high",
          },
          className
        )}
        {...props}
      />
    );
  }
);
GlassPanel.displayName = "GlassPanel";

export { GlassPanel };
