"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CallRingingDialog, type IncomingCall } from "./CallRingingDialog";
import { useRealtime, type RealtimeFrame } from "@/components/realtime/RealtimeProvider";
import { callSounds } from "@/lib/callSounds";
import type { CallType } from "@/lib/webrtcManager";

export function GlobalCallListener() {
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const { send } = useRealtime();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    function handleRealtime(event: Event) {
      const frame = (event as CustomEvent<RealtimeFrame>).detail;
      if (!frame) return;

      if (frame.type === "call.start" && frame.payload.fromUser) {
        const payload = frame.payload;
        setIncomingCall({
          callId: payload.callId as string,
          conversationId: payload.conversationId as string,
          callType: (payload.callType as CallType) || "audio",
          fromUser: payload.fromUser as IncomingCall["fromUser"],
        });
      }

      if (frame.type === "call.end" || frame.type === "call.reject" || frame.type === "call.busy") {
        setIncomingCall(null);
        callSounds.stopAllCallSounds();
      }
    }

    window.addEventListener("vellum:realtime", handleRealtime);
    return () => {
      window.removeEventListener("vellum:realtime", handleRealtime);
    };
  }, []);

  const handleAccept = (call: IncomingCall) => {
    callSounds.stopAllCallSounds();
    setIncomingCall(null);
    router.push(`/chats/${call.conversationId}?autoJoinCall=${encodeURIComponent(call.callId)}&callType=${encodeURIComponent(call.callType)}&callerId=${encodeURIComponent(call.fromUser.id)}`);
  };

  const handleDecline = (call: IncomingCall) => {
    callSounds.stopAllCallSounds();
    setIncomingCall(null);
    send("call.reject", {
      callId: call.callId,
      conversationId: call.conversationId,
      toUserId: call.fromUser.id,
    });
  };

  // If we are already inside this conversation, let ConversationPane handle its own modal
  if (!incomingCall || pathname.includes(incomingCall.conversationId)) return null;

  return (
    <CallRingingDialog
      incomingCall={incomingCall}
      onAccept={handleAccept}
      onDecline={handleDecline}
    />
  );
}
