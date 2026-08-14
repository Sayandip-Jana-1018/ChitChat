import { AmbientBackground } from "@/components/background/AmbientBackground";
import { RealtimeProvider } from "@/components/realtime/RealtimeProvider";
import { GlobalCallListener } from "@/components/chat/GlobalCallListener";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RealtimeProvider>
      <div className="relative min-h-[100dvh] overflow-hidden">
        <AmbientBackground tier="showpiece" />
        <GlobalCallListener />
        {children}
      </div>
    </RealtimeProvider>
  );
}
