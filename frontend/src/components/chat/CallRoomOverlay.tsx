"use client";

import {
  Expand,
  Grid,
  LayoutGrid,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  PhoneOff,
  Pin,
  PinOff,
  Radio,
  Shrink,
  Sparkles,
  User as UserIcon,
  Users,
  Video as VideoIcon,
  VideoOff,
  Volume2,
  Wifi,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import type { CallParticipant, CallType } from "@/lib/webrtcManager";

type Props = {
  callType: CallType;
  conversationTitle: string;
  isInitiator: boolean;
  isConnected: boolean;
  localStream: MediaStream | null;
  remoteParticipants: CallParticipant[];
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  onEndCall: () => void;
};

export function CallRoomOverlay({
  callType,
  conversationTitle,
  isInitiator,
  isConnected,
  localStream,
  remoteParticipants,
  isMuted,
  isCameraOff,
  isScreenSharing,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
  onEndCall,
}: Props) {
  const [isMinimized, setIsMinimized] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [isSwapped, setIsSwapped] = useState(false); // In 1:1 call: swap local & remote view
  const [pinnedUserId, setPinnedUserId] = useState<string | null>(null); // In group call: spotlight a specific user
  const [isFullscreen, setIsFullscreen] = useState(false);

  const localMainVideoRef = useRef<HTMLVideoElement>(null);
  const localPipVideoRef = useRef<HTMLVideoElement>(null);

  // Call duration counter
  useEffect(() => {
    if (!isConnected) {
      setDurationSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setDurationSeconds((sec) => sec + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isConnected]);

  // Bind local stream to video refs whenever localStream changes
  useEffect(() => {
    if (localStream) {
      if (localMainVideoRef.current) {
        localMainVideoRef.current.srcObject = localStream;
        localMainVideoRef.current.play().catch(() => undefined);
      }
      if (localPipVideoRef.current) {
        localPipVideoRef.current.srcObject = localStream;
        localPipVideoRef.current.play().catch(() => undefined);
      }
    }
  }, [localStream, isCameraOff, isSwapped, pinnedUserId]);

  const toggleNativeFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => undefined);
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => undefined);
    }
  };

  const formatDuration = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  // Minimized Picture-in-Picture floating pill
  if (isMinimized) {
    return (
      <div className="fixed bottom-6 right-6 z-[350] flex items-center gap-3 rounded-full border border-white/20 bg-black/85 px-5 py-3 shadow-[0_16px_50px_rgba(0,0,0,0.8)] backdrop-blur-2xl animate-in slide-in-from-bottom-5">
        <span className="size-2.5 animate-pulse rounded-full bg-[var(--online)]" />
        <div className="text-left">
          <p className="max-w-[130px] truncate text-xs font-bold text-white">{conversationTitle}</p>
          <p className="text-[10px] text-white/70 tabular-nums">{isConnected ? formatDuration(durationSeconds) : "Calling…"}</p>
        </div>
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          aria-label="Maximize call"
          className="grid size-8 place-items-center rounded-full border border-white/20 bg-white/10 text-white transition hover:bg-white/20 active:scale-95"
        >
          <Maximize2 size={14} />
        </button>
        <button
          type="button"
          onClick={onEndCall}
          aria-label="End call"
          className="grid size-8 place-items-center rounded-full bg-[var(--danger)] text-white shadow-md hover:brightness-110 active:scale-95"
        >
          <PhoneOff size={14} />
        </button>
      </div>
    );
  }

  const isGroupCall = remoteParticipants.length > 1;
  const isPureVoiceMode =
    (callType === "audio" && isCameraOff) ||
    (isCameraOff && remoteParticipants.every((p) => p.isCameraOff || !p.stream?.getVideoTracks().some((t) => t.enabled && t.readyState === "live")));

  const primaryRemote = remoteParticipants[0];

  return (
    <div className="fixed inset-0 z-[350] h-[100dvh] w-screen overflow-hidden bg-black text-white select-none animate-in fade-in duration-300">
      
      {/* 1. Main Background Stage (Occupies 100% of viewport without overflow) */}
      <div className="absolute inset-0 size-full overflow-hidden flex items-center justify-center">
        {isPureVoiceMode ? (
          /* ========================================================================= */
          /* 🎙️ PURE LUXURY ACOUSTIC VOICE LOUNGE                                      */
          /* ========================================================================= */
          <div className="relative flex size-full flex-col items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-teal-950/40 via-zinc-950/90 to-black p-6">
            
            {/* Ambient Background Aura Glow */}
            <div className="pointer-events-none absolute -inset-24 opacity-35 blur-3xl">
              <div className="size-full bg-gradient-to-tr from-accent/30 via-emerald-500/20 to-teal-400/30 animate-pulse" />
            </div>

            <div className="relative z-10 flex flex-col items-center justify-center text-center">
              
              {/* Concentric Radar Ripples */}
              <div className="relative mb-8 flex size-44 items-center justify-center sm:size-52">
                <span className="absolute inline-flex size-full animate-call-ripple-1 rounded-full bg-accent/20" />
                <span className="absolute inline-flex size-3/4 animate-call-ripple-2 rounded-full bg-emerald-400/20" />
                <span className="absolute inline-flex size-1/2 animate-call-ripple-3 rounded-full bg-teal-400/25" />
                
                <div className="relative z-10 scale-150 drop-shadow-[0_0_40px_rgba(0,0,0,0.9)]">
                  <Avatar
                    size="lg"
                    initials={conversationTitle}
                    src={primaryRemote?.avatarUrl}
                  />
                </div>
              </div>

              <h3 className="font-display text-2xl font-black text-white sm:text-3xl">{conversationTitle}</h3>
              
              {/* Dynamic Soundwave Equalizer */}
              {isConnected ? (
                <div className="mt-4 flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-4 py-2 backdrop-blur-xl">
                  <span className="h-4 w-1 rounded-full bg-accent animate-soundwave-pulse" style={{ animationDelay: "0ms" }} />
                  <span className="h-6 w-1 rounded-full bg-emerald-400 animate-soundwave-pulse" style={{ animationDelay: "150ms" }} />
                  <span className="h-8 w-1 rounded-full bg-teal-300 animate-soundwave-pulse" style={{ animationDelay: "300ms" }} />
                  <span className="h-5 w-1 rounded-full bg-emerald-400 animate-soundwave-pulse" style={{ animationDelay: "450ms" }} />
                  <span className="h-3 w-1 rounded-full bg-accent animate-soundwave-pulse" style={{ animationDelay: "600ms" }} />
                  <span className="ml-2 text-xs font-semibold text-white/90">
                    {primaryRemote?.isMuted ? "Counterpart Muted" : "HD Audio Streaming"}
                  </span>
                </div>
              ) : (
                <p className="mt-2 text-sm text-white/70 font-medium animate-pulse">
                  {isInitiator ? "Ringing Counterpart…" : "Connecting Audio Stream…"}
                </p>
              )}
            </div>

            {/* Hidden Audio Elements to guarantee remote voice playback */}
            {remoteParticipants.map((p) => (
              <VoiceStreamCarrier key={p.userId} participant={p} />
            ))}
          </div>
        ) : isGroupCall ? (
          /* ========================================================================= */
          /* 👥 GROUP VIDEO CALL GRID (Optimized for 3 to 6+ Participants & Pins)       */
          /* ========================================================================= */
          <div className="relative flex size-full flex-col items-center justify-center p-3 pt-20 pb-24 sm:p-5 sm:pt-20 sm:pb-24">
            
            {/* If a participant or local user is spotlighted/pinned */}
            {pinnedUserId ? (
              <div className="relative flex size-full flex-col gap-3">
                
                {/* Main Spotlight Canvas */}
                <div className="relative size-full flex-1 overflow-hidden rounded-2xl border border-white/10 bg-black/60 shadow-xl">
                  {pinnedUserId === "local" ? (
                    <LocalTile
                      videoRef={localMainVideoRef}
                      isCameraOff={isCameraOff}
                      isMuted={isMuted}
                      onUnpin={() => setPinnedUserId(null)}
                      isPinned
                    />
                  ) : (
                    (() => {
                      const pinnedPart = remoteParticipants.find((p) => p.userId === pinnedUserId) || primaryRemote;
                      return (
                        pinnedPart && (
                          <RemoteTile
                            participant={pinnedPart}
                            onPin={() => setPinnedUserId(null)}
                            isPinned
                          />
                        )
                      );
                    })()
                  )}
                </div>

                {/* Floating Filmstrip Carousel of Other Participants */}
                <div className="flex h-24 sm:h-32 w-full items-center gap-2.5 overflow-x-auto p-1 scrollbar-none">
                  {/* Local Thumbnail in Filmstrip */}
                  {pinnedUserId !== "local" && (
                    <div
                      onClick={() => setPinnedUserId("local")}
                      className="relative h-full aspect-video shrink-0 cursor-pointer overflow-hidden rounded-xl border border-white/20 bg-black/80 shadow-md transition hover:scale-105 hover:border-accent"
                    >
                      <video
                        ref={localPipVideoRef}
                        autoPlay
                        muted
                        playsInline
                        className={`size-full object-cover -scale-x-100 ${isCameraOff ? "opacity-0 absolute pointer-events-none" : "opacity-100"}`}
                      />
                      <div className="absolute bottom-1 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                        You
                      </div>
                    </div>
                  )}

                  {/* Remote Thumbnails in Filmstrip */}
                  {remoteParticipants
                    .filter((p) => p.userId !== pinnedUserId)
                    .map((p) => (
                      <div
                        key={p.userId}
                        onClick={() => setPinnedUserId(p.userId)}
                        className="relative h-full aspect-video shrink-0 cursor-pointer overflow-hidden rounded-xl border border-white/20 bg-black/80 shadow-md transition hover:scale-105 hover:border-accent"
                      >
                        <RemoteTile
                          participant={p}
                          onPin={() => setPinnedUserId(p.userId)}
                          isThumbnail
                        />
                      </div>
                    ))}
                </div>
              </div>
            ) : (
              /* Adaptive Bento Grid for 2, 3, 4, 5, 6 Participants */
              <div
                className={`grid size-full gap-2.5 sm:gap-3.5 ${
                  remoteParticipants.length === 1
                    ? "grid-cols-2"
                    : remoteParticipants.length <= 3
                    ? "grid-cols-2 grid-rows-2"
                    : "grid-cols-3 grid-rows-2"
                }`}
              >
                {/* Local Video Tile in Grid */}
                <LocalTile
                  videoRef={localMainVideoRef}
                  isCameraOff={isCameraOff}
                  isMuted={isMuted}
                  onPin={() => setPinnedUserId("local")}
                />

                {/* Remote Participants in Grid */}
                {remoteParticipants.map((participant) => (
                  <RemoteTile
                    key={participant.userId}
                    participant={participant}
                    onPin={() => setPinnedUserId(participant.userId)}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          /* ========================================================================= */
          /* 📹 1:1 CINEMATIC VIDEO CALL (With Click-to-Swap Corner PIP Spotlight)       */
          /* ========================================================================= */
          <div className="relative size-full">
            
            {/* Center Main Stage (Swappable: Friend or You) */}
            <div className="relative size-full">
              {isSwapped ? (
                /* Local Video in Big Main View */
                <LocalTile
                  videoRef={localMainVideoRef}
                  isCameraOff={isCameraOff}
                  isMuted={isMuted}
                  onPin={() => setIsSwapped(false)}
                />
              ) : primaryRemote ? (
                /* Remote Friend in Big Main View */
                <RemoteTile
                  participant={primaryRemote}
                  onPin={() => setIsSwapped(true)}
                />
              ) : (
                /* Connecting Placeholder */
                <div className="flex size-full flex-col items-center justify-center text-center animate-in fade-in bg-zinc-950">
                  <div className="relative mb-6 flex size-36 items-center justify-center">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent/20 opacity-75" />
                    <span className="absolute inline-flex size-28 animate-pulse rounded-full bg-accent/25" />
                    <div className="relative z-10 scale-150">
                      <Avatar size="lg" initials={conversationTitle} />
                    </div>
                  </div>
                  <p className="text-2xl font-black text-white">{conversationTitle}</p>
                  <p className="mt-2 text-xs text-white/70">
                    {isConnected ? "Connecting video stream…" : isInitiator ? "Ringing…" : "Connecting…"}
                  </p>
                </div>
              )}
            </div>

            {/* 📸 CORNER PIP (Positioned comfortably above bottom controls) */}
            <div
              onClick={() => setIsSwapped((v) => !v)}
              title="Click to swap video view"
              className="group absolute bottom-24 right-4 sm:right-6 z-30 aspect-video w-44 sm:w-64 md:w-80 cursor-pointer overflow-hidden rounded-2xl sm:rounded-3xl border-2 border-white/25 bg-black/85 shadow-[0_20px_60px_rgba(0,0,0,0.85)] backdrop-blur-2xl transition-all duration-300 hover:scale-105 hover:border-accent hover:shadow-[0_0_30px_rgba(16,185,129,0.35)]"
            >
              {isSwapped && primaryRemote ? (
                /* Friend is in Corner PIP */
                <div className="relative size-full">
                  <RemoteTile participant={primaryRemote} isThumbnail />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                    <span className="rounded-full bg-black/80 px-3 py-1 text-[11px] font-bold text-white backdrop-blur-md shadow-md">
                      Click to switch to {primaryRemote.displayName}
                    </span>
                  </div>
                </div>
              ) : (
                /* You are in Corner PIP */
                <div className="relative size-full">
                  <video
                    ref={localPipVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`size-full object-cover -scale-x-100 ${isCameraOff ? "opacity-0 absolute pointer-events-none" : "opacity-100"}`}
                  />
                  {isCameraOff && (
                    <div className="grid size-full place-items-center text-xs text-white/60">
                      <div className="flex flex-col items-center gap-1.5">
                        <UserIcon size={24} className="text-white/40" />
                        <span className="text-[11px] font-medium text-white/70">Camera off</span>
                      </div>
                    </div>
                  )}
                  <div className="absolute bottom-2 left-2 rounded-xl bg-black/70 px-2.5 py-1 text-[10px] font-bold text-white shadow-md backdrop-blur-md">
                    You {isMuted && "(Muted)"}
                  </div>
                  <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                    <span className="rounded-full bg-black/80 px-3 py-1 text-[11px] font-bold text-white backdrop-blur-md shadow-md">
                      Click to view yourself
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 2. Top Floating Glass HUD Header (Always fixed at top-4) */}
      <div className="absolute top-4 left-4 right-4 z-40 flex items-center justify-between pointer-events-auto">
        
        {/* Left: Call Info Badge */}
        <div className="flex items-center gap-3 rounded-2xl border border-white/15 bg-black/60 px-4 py-2 shadow-2xl backdrop-blur-3xl">
          <div className="grid size-8 place-items-center rounded-xl bg-accent/20 text-accent">
            <Sparkles size={17} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold tracking-tight text-white sm:text-base">{conversationTitle}</h2>
              {isGroupCall && (
                <span className="flex items-center gap-1 rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/80">
                  <Users size={11} /> {remoteParticipants.length + 1}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-white/70">
              <span className={`size-2 rounded-full ${isConnected ? "bg-[var(--online)] animate-pulse" : "bg-amber-400"}`} />
              <span className="font-mono">{formatDuration(durationSeconds)}</span>
              <span>·</span>
              <span className="flex items-center gap-1">
                <Lock size={10} className="text-emerald-400" />
                {isPureVoiceMode ? "Encrypted Voice" : isGroupCall ? "Group Video" : "HD Video"}
              </span>
              {isConnected && (
                <>
                  <span>·</span>
                  <span className="flex items-center gap-1 text-[10px] text-emerald-400 font-semibold">
                    <Wifi size={10} /> HD
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right: Fullscreen & Minimize Actions */}
        <div className="flex items-center gap-2">
          {isGroupCall && pinnedUserId && (
            <button
              type="button"
              onClick={() => setPinnedUserId(null)}
              className="flex items-center gap-1.5 rounded-2xl border border-white/15 bg-black/60 px-3.5 py-2 text-xs font-semibold text-white shadow-2xl backdrop-blur-3xl transition hover:bg-white/20 active:scale-95"
            >
              <LayoutGrid size={15} /> Grid View
            </button>
          )}

          <button
            type="button"
            onClick={toggleNativeFullscreen}
            aria-label="Toggle fullscreen"
            title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="grid size-10 place-items-center rounded-2xl border border-white/15 bg-black/60 text-white shadow-2xl backdrop-blur-3xl transition hover:bg-white/20 active:scale-95"
          >
            {isFullscreen ? <Shrink size={17} /> : <Expand size={17} />}
          </button>

          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            aria-label="Minimize call window"
            className="grid size-10 place-items-center rounded-2xl border border-white/15 bg-black/60 text-white shadow-2xl backdrop-blur-3xl transition hover:bg-white/20 active:scale-95"
          >
            <Minimize2 size={17} />
          </button>
        </div>
      </div>

      {/* 3. Bottom Floating Liquid Glass HUD Dock (Always centered and fixed at bottom-6) */}
      <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center justify-center pointer-events-auto">
        <div className="flex items-center gap-3 sm:gap-6 rounded-full border border-white/20 bg-black/75 px-6 sm:px-8 py-3.5 shadow-[0_20px_60px_rgba(0,0,0,0.85)] backdrop-blur-3xl">
          
          {/* Mute Microphone */}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
            title={isMuted ? "Unmute (Mic Off)" : "Mute (Mic On)"}
            className={`grid size-12 sm:size-14 place-items-center rounded-full border transition-all active:scale-95 ${
              isMuted
                ? "border-[var(--danger)] bg-[var(--danger)] text-white shadow-[0_0_20px_color-mix(in_oklch,var(--danger)_50%,transparent)]"
                : "border-white/20 bg-white/15 text-white hover:bg-white/25 hover:scale-105"
            }`}
          >
            {isMuted ? <MicOff size={22} /> : <Mic size={22} />}
          </button>

          {/* Toggle Video Camera */}
          <button
            type="button"
            onClick={onToggleCamera}
            aria-label={isCameraOff ? "Turn camera on" : "Turn camera off"}
            title={isCameraOff ? "Turn video on" : "Turn video off"}
            className={`grid size-12 sm:size-14 place-items-center rounded-full border transition-all active:scale-95 ${
              isCameraOff
                ? "border-white/30 bg-white/15 text-white/70 hover:bg-white/25"
                : "border-emerald-500 bg-emerald-500/30 text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.3)] hover:scale-105"
            }`}
          >
            {isCameraOff ? <VideoOff size={22} /> : <VideoIcon size={22} />}
          </button>

          {/* Share Screen */}
          <button
            type="button"
            onClick={onToggleScreenShare}
            aria-label={isScreenSharing ? "Stop sharing screen" : "Share screen"}
            title={isScreenSharing ? "Stop screen share" : "Share screen"}
            className={`grid size-12 sm:size-14 place-items-center rounded-full border transition-all active:scale-95 ${
              isScreenSharing
                ? "border-accent bg-accent text-accent-fg shadow-[0_0_20px_color-mix(in_oklch,var(--accent)_50%,transparent)]"
                : "border-white/20 bg-white/15 text-white hover:bg-white/25 hover:scale-105"
            }`}
          >
            {isScreenSharing ? <MonitorOff size={22} /> : <Monitor size={22} />}
          </button>

          {/* End Call (Crimson Glass Button) */}
          <button
            type="button"
            onClick={onEndCall}
            aria-label="End call"
            title="End call"
            className="grid size-12 sm:size-14 place-items-center rounded-full bg-[var(--danger)] text-white shadow-[0_0_30px_color-mix(in_oklch,var(--danger)_60%,transparent)] transition-all hover:scale-110 hover:brightness-110 active:scale-95"
          >
            <PhoneOff size={24} />
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Local Participant Video Tile
 */
function LocalTile({
  videoRef,
  isCameraOff,
  isMuted,
  onPin,
  onUnpin,
  isPinned,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  isCameraOff: boolean;
  isMuted: boolean;
  onPin?: () => void;
  onUnpin?: () => void;
  isPinned?: boolean;
}) {
  return (
    <div className="group relative flex size-full items-center justify-center overflow-hidden bg-black/60">
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className={`size-full object-cover -scale-x-100 ${isCameraOff ? "opacity-0 absolute pointer-events-none" : "opacity-100"}`}
      />
      {isCameraOff && (
        <div className="flex flex-col items-center gap-2 text-white/60">
          <UserIcon size={32} className="text-white/40" />
          <span className="text-xs font-semibold text-white/80">Your Camera is Off</span>
        </div>
      )}

      {/* Hover Pin Action */}
      {(onPin || onUnpin) && (
        <div className="absolute top-3 right-3 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            onClick={isPinned ? onUnpin : onPin}
            title={isPinned ? "Unpin video" : "Pin video to full stage"}
            className="grid size-8 place-items-center rounded-xl bg-black/60 text-white shadow-md backdrop-blur-md hover:bg-white/20"
          >
            {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
        </div>
      )}

      {/* Name and Mute Badge */}
      <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-xl bg-black/70 px-2.5 py-1 text-xs font-semibold text-white shadow-md backdrop-blur-md">
        <span>You</span>
        {isMuted && <MicOff size={12} className="text-[var(--danger)]" />}
      </div>
    </div>
  );
}

/**
 * Remote Participant Video & Audio Tile
 */
function RemoteTile({
  participant,
  onPin,
  isPinned,
  isThumbnail,
}: {
  participant: CallParticipant;
  onPin?: () => void;
  isPinned?: boolean;
  isThumbnail?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [hasLiveVideo, setHasLiveVideo] = useState(false);

  useEffect(() => {
    const stream = participant.stream;
    if (!stream) return;

    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(() => undefined);
    }
    if (audioRef.current) {
      audioRef.current.srcObject = stream;
      audioRef.current.play().catch(() => undefined);
    }

    const checkVideo = () => {
      const live = stream
        .getVideoTracks()
        .some((t) => t.enabled && t.readyState === "live" && !t.muted);
      setHasLiveVideo(live && !participant.isCameraOff);
    };

    checkVideo();

    stream.addEventListener("addtrack", checkVideo);
    stream.addEventListener("removetrack", checkVideo);
    stream.getVideoTracks().forEach((track) => {
      track.addEventListener("mute", checkVideo);
      track.addEventListener("unmute", checkVideo);
      track.addEventListener("ended", checkVideo);
    });

    const interval = window.setInterval(checkVideo, 1000);

    return () => {
      window.clearInterval(interval);
      stream.removeEventListener("addtrack", checkVideo);
      stream.removeEventListener("removetrack", checkVideo);
      stream.getVideoTracks().forEach((track) => {
        track.removeEventListener("mute", checkVideo);
        track.removeEventListener("unmute", checkVideo);
        track.removeEventListener("ended", checkVideo);
      });
    };
  }, [participant.stream, participant.isCameraOff]);

  return (
    <div
      className={`group relative flex size-full items-center justify-center overflow-hidden bg-black/50 transition-all duration-300 ${
        participant.isSpeaking ? "ring-4 ring-[var(--online)]/40" : ""
      }`}
    >
      {/* Remote Video element - ALWAYS rendered and active */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className={`size-full object-cover transition-opacity duration-300 ${
          hasLiveVideo ? "opacity-100" : "opacity-0 absolute pointer-events-none"
        }`}
      />

      {/* Hidden audio element ensuring audio always plays on all browsers */}
      <audio ref={audioRef} autoPlay playsInline />

      {/* Avatar Stage when remote video is off */}
      {!hasLiveVideo && (
        <div className="flex flex-col items-center gap-2 animate-in fade-in zoom-in-95">
          <div className={`relative ${participant.isSpeaking ? "scale-110 animate-pulse" : ""}`}>
            <Avatar size={isThumbnail ? "sm" : "lg"} initials={participant.displayName} src={participant.avatarUrl} />
          </div>
          {!isThumbnail && (
            <p className="text-base font-bold text-white tracking-wide">{participant.displayName}</p>
          )}
        </div>
      )}

      {/* Pin / Spotlight Action Button */}
      {onPin && !isThumbnail && (
        <div className="absolute top-3 right-3 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            onClick={onPin}
            title={isPinned ? "Unpin video" : "Pin video to full stage"}
            className="grid size-8 place-items-center rounded-xl bg-black/60 text-white shadow-md backdrop-blur-md hover:bg-white/20"
          >
            {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
        </div>
      )}

      {/* Name and Status Badge */}
      <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-xl bg-black/70 px-2.5 py-1 text-xs font-semibold text-white shadow-md backdrop-blur-md">
        <span className="truncate max-w-[120px]">{participant.displayName}</span>
        {participant.isMuted && <MicOff size={12} className="text-[var(--danger)]" />}
      </div>
    </div>
  );
}

/**
 * Ensures audio stream plays in voice call lounge mode
 */
function VoiceStreamCarrier({ participant }: { participant: CallParticipant }) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (audioRef.current && participant.stream) {
      audioRef.current.srcObject = participant.stream;
      audioRef.current.play().catch(() => undefined);
    }
  }, [participant.stream]);

  return <audio ref={audioRef} autoPlay playsInline />;
}
