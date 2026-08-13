import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/utils";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  variant?: "primary" | "secondary" | "ghost" | "danger" | "glass";
  size?: "sm" | "md" | "lg" | "icon";
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";

    const variants = {
      primary:
        "bg-accent text-accent-fg hover:bg-[var(--accent-strong)] shadow-[0_0_20px_color-mix(in_oklch,var(--accent)_32%,transparent)] border border-border",
      secondary: "bg-muted text-foreground hover:bg-[var(--surface-strong)] border border-border",
      ghost: "hover:bg-muted text-foreground",
      danger: "bg-[color-mix(in_oklch,var(--danger)_14%,transparent)] text-[var(--danger)] hover:bg-[color-mix(in_oklch,var(--danger)_22%,transparent)]",
      glass:
        "glass-panel hover:bg-[var(--surface-strong)] text-foreground !rounded-full",
    };

    const sizes = {
      sm: "h-8 px-3 text-sm",
      md: "h-11 px-6 text-base font-medium",
      lg: "h-14 px-8 text-lg font-medium",
      icon: "h-11 w-11 flex items-center justify-center",
    };

    return (
      <Comp
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center whitespace-nowrap rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-50 active:scale-95",
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button };
