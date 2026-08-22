import { AmbientBackground } from "@/components/background/AmbientBackground";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-[100dvh] flex-col items-center justify-center p-4">
      <AmbientBackground tier="showpiece" />
      
      {/* Absolute Header for Toggles */}
      <div className="absolute top-6 right-6 z-50">
        <ThemeToggle />
      </div>
      
      {/* Container for the Auth glass panels */}
      <main className="w-full max-w-md z-10 animate-in fade-in zoom-in-95 duration-500 ease-out fill-mode-both">
        {children}
      </main>
    </div>
  );
}
