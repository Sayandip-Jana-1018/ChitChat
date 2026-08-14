"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Phone, PhoneOff, Video, Lock, Sparkles } from "lucide-react";
import { useEffect } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { callSounds } from "@/lib/callSounds";
import type { CallType } from "@/lib/webrtcManager";

export type IncomingCall = {
  callId: string;
  conversationId: string;
  callType: CallType;
  fromUser: {
    id: string;
    displayName: string;
    username?: string | null;
    avatarUrl?: string | null;
  };
};

type Props = {
  incomingCall: IncomingCall | null;
  onAccept: (call: IncomingCall) => void;
  onDecline: (call: IncomingCall) => void;
};

export function CallRingingDialog({ incomingCall, onAccept, onDecline }: Props) {
  useEffect(() => {
    if (incomingCall) {
      callSounds.playIncomingRingtone();
    } else {
      callSounds.stopAllCallSounds();
    }
    return () => {
      callSounds.stopAllCallSounds();
    };
  }, [incomingCall]);

  if (!incomingCall) return null;

  const isVideo = incomingCall.callType === "video";

  return (
    <Dialog.Root open={!!incomingCall}>
      <Dialog.Portal>
        {/* Ambient Darkened Frosted Overlay */}
        <Dialog.Overlay className="fixed inset-0 z-[400] bg-black/75 backdrop-blur-2xl transition-all duration-500 animate-in fade-in" />
        
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[401] w-[calc(100%-2.5rem)] max-w-[23rem] -translate-x-1/2 -translate-y-1/2 outline-none animate-in zoom-in-95 duration-300">
          {/* Outer Liquid Glass Glow Frame */}
          <div className="relative overflow-hidden rounded-[2.75rem] border border-white/20 dark:border-white/10 bg-gradient-to-b from-white/95 via-white/90 to-white/80 dark:from-zinc-900/95 dark:via-zinc-900/90 dark:to-zinc-950/90 p-7 text-center shadow-[0_32px_90px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.15)_inset] backdrop-blur-3xl sm:p-8">
            
            {/* Top Specular Sheen Line */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-white/80 dark:via-white/30 to-transparent" />
            
            {/* Ambient Aurora Orbs */}
            <div className="pointer-events-none absolute -left-12 -top-12 size-40 rounded-full bg-emerald-500/15 blur-3xl" />
            <div className="pointer-events-none absolute -right-12 -bottom-12 size-40 rounded-full bg-indigo-500/15 blur-3xl" />

            {/* Pulsing Sonar Waves + Caller Avatar Stage */}
            <div className="relative mx-auto my-3 flex size-32 items-center justify-center">
              {/* Concentric Radar Rings */}
              <span className="animate-call-ripple-1 absolute inline-flex size-32 rounded-full border border-emerald-400/40 bg-emerald-500/10" />
              <span className="animate-call-ripple-2 absolute inline-flex size-32 rounded-full border border-emerald-400/30 bg-emerald-500/10" />
              <span className="animate-call-ripple-3 absolute inline-flex size-32 rounded-full border border-teal-400/20 bg-teal-500/5" />

              {/* Glowing Avatar Orbit */}
              <div className="relative z-10 rounded-full p-1.5 bg-gradient-to-tr from-emerald-400 via-teal-300 to-indigo-500 shadow-[0_0_30px_rgba(16,185,129,0.35)] transition-transform duration-300 hover:scale-105">
                <Avatar
                  size="lg"
                  initials={incomingCall.fromUser.displayName}
                  src={incomingCall.fromUser.avatarUrl}
                />
              </div>
            </div>

            {/* Caller Name */}
            <Dialog.Title className="mt-2 text-2xl font-black tracking-tight text-zinc-900 dark:text-white drop-shadow-sm">
              {incomingCall.fromUser.displayName}
            </Dialog.Title>

            {/* Username */}
            {incomingCall.fromUser.username && (
              <p className="mt-0.5 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                @{incomingCall.fromUser.username}
              </p>
            )}

            {/* Call Type Pill with Animated Soundwave Bars */}
            <div className="mx-auto mt-3.5 inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-1.5 backdrop-blur-md shadow-sm">
              {/* Pulsing Ring Indicator */}
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
              </span>

              {/* Animated Soundwave Equalizer */}
              <div className="flex items-center gap-0.5">
                <span className="w-[2.5px] rounded-full bg-emerald-500 animate-[soundwave-pulse_1s_ease-in-out_infinite]" />
                <span className="w-[2.5px] rounded-full bg-emerald-500 animate-[soundwave-pulse_1s_ease-in-out_infinite_0.2s]" />
                <span className="w-[2.5px] rounded-full bg-emerald-500 animate-[soundwave-pulse_1s_ease-in-out_infinite_0.4s]" />
                <span className="w-[2.5px] rounded-full bg-emerald-500 animate-[soundwave-pulse_1s_ease-in-out_infinite_0.1s]" />
              </div>

              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                Incoming {isVideo ? "HD Video Call" : "Voice Call"}
              </span>
            </div>

            <Dialog.Description className="sr-only">
              Incoming call from {incomingCall.fromUser.displayName}
            </Dialog.Description>

            {/* Action Buttons: Decline (Crimson Glass) & Accept (Emerald Neon) */}
            <div className="mt-8 flex items-center justify-center gap-10">
              
              {/* Decline Button */}
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    callSounds.stopAllCallSounds();
                    onDecline(incomingCall);
                  }}
                  aria-label="Decline call"
                  className="group relative grid size-16 place-items-center rounded-full bg-gradient-to-b from-rose-500 to-rose-700 text-white shadow-[0_12px_28px_rgba(244,63,94,0.45),inset_0_1px_1px_rgba(255,255,255,0.4)] transition-all duration-300 hover:scale-110 hover:shadow-[0_16px_36px_rgba(244,63,94,0.6)] active:scale-95"
                >
                  <span className="absolute inset-0 rounded-full bg-white/20 opacity-0 transition-opacity group-hover:opacity-100" />
                  <PhoneOff size={24} className="transition-transform group-hover:rotate-12" />
                </button>
                <span className="text-xs font-bold tracking-wide text-zinc-500 dark:text-zinc-400">
                  Decline
                </span>
              </div>

              {/* Accept Button */}
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    callSounds.stopAllCallSounds();
                    onAccept(incomingCall);
                  }}
                  aria-label="Accept call"
                  className="group relative grid size-16 place-items-center rounded-full bg-gradient-to-b from-emerald-400 to-emerald-600 text-white shadow-[0_12px_32px_rgba(16,185,129,0.55),inset_0_1px_1px_rgba(255,255,255,0.5)] transition-all duration-300 hover:scale-110 hover:shadow-[0_18px_40px_rgba(16,185,129,0.75)] active:scale-95"
                >
                  <span className="absolute inset-0 rounded-full bg-white/20 opacity-0 transition-opacity group-hover:opacity-100" />
                  {isVideo ? (
                    <Video size={24} className="transition-transform group-hover:scale-110" />
                  ) : (
                    <Phone size={24} className="animate-phone-shake" />
                  )}
                </button>
                <span className="text-xs font-bold tracking-wide text-zinc-900 dark:text-zinc-100">
                  Accept
                </span>
              </div>

            </div>

            {/* Subtle Security Footnote */}
            <div className="mt-7 flex items-center justify-center gap-1.5 text-[10.5px] font-medium text-zinc-400 dark:text-zinc-500">
              <Lock size={11} className="text-emerald-500" />
              <span>End-to-End Encrypted Call</span>
            </div>

          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
