import { AmbientBackground } from "@/components/background/AmbientBackground";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <main className="silent-scroll relative flex h-[100dvh] items-center justify-center overflow-y-auto px-5 py-6"><AmbientBackground tier="showpiece" /><div className="fixed right-5 top-5 z-50"><ThemeToggle /></div><div className="relative z-10 flex w-full justify-center">{children}</div></main>;
}
