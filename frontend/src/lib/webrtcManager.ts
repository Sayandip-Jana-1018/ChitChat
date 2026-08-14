/**
 * WebRTC Calling & Media Stream Manager
 * Supports 1:1 and Multi-Peer Group Voice / Video calls with Screen Sharing.
 */

export type CallType = "audio" | "video";

export type WebRTCSignalData =
  | { type: "offer"; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; candidate: RTCIceCandidateInit };

export type CallParticipant = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  stream?: MediaStream | null;
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  isSpeaking: boolean;
};

export const DEFAULT_ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
  ],
};

export class WebRTCManager {
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private peers: Map<string, RTCPeerConnection> = new Map();
  private audioContext: AudioContext | null = null;
  private analysers: Map<string, { analyser: AnalyserNode; dataArray: Uint8Array<ArrayBuffer> }> = new Map();
  private sendSignal: (toUserId: string, signalData: unknown) => void;
  private onRemoteStream: (userId: string, stream: MediaStream) => void;
  private onSpeakingChange: (userId: string, isSpeaking: boolean) => void;
  private isMutedState = false;
  private isCameraOffState = false;
  private isScreenSharingState = false;
  private speechCheckInterval: number | null = null;
  private pendingCandidates: Map<string, RTCIceCandidateInit[]> = new Map();

  constructor(callbacks: {
    sendSignal: (toUserId: string, signalData: unknown) => void;
    onRemoteStream: (userId: string, stream: MediaStream) => void;
    onSpeakingChange: (userId: string, isSpeaking: boolean) => void;
  }) {
    this.sendSignal = callbacks.sendSignal;
    this.onRemoteStream = callbacks.onRemoteStream;
    this.onSpeakingChange = callbacks.onSpeakingChange;
  }

  private async flushCandidates(userId: string, peer: RTCPeerConnection): Promise<void> {
    const queue = this.pendingCandidates.get(userId);
    if (!queue || queue.length === 0) return;
    for (const candidate of queue) {
      try {
        await peer.addIceCandidate(candidate);
      } catch (err) {
        console.error("Error flushing candidate:", err);
      }
    }
    this.pendingCandidates.delete(userId);
  }

  /**
   * Initializes local media device stream.
   */
  public async startLocalStream(type: CallType): Promise<MediaStream> {
    try {
      const constraints: MediaStreamConstraints = {
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video:
          type === "video"
            ? {
                width: { ideal: 1280 },
                height: { ideal: 720 },
                facingMode: "user",
              }
            : false,
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.localStream = stream;
      this.isCameraOffState = type === "audio";
      this.isMutedState = false;

      // Add tracks to any existing peers
      this.peers.forEach((peer) => {
        stream.getTracks().forEach((track) => {
          const senders = peer.getSenders();
          if (!senders.some((s) => s.track === track)) {
            peer.addTrack(track, stream);
          }
        });
      });

      this.setupAudioAnalysis("local", stream);
      this.startSpeakingDetection();

      return stream;
    } catch (error) {
      console.error("Failed to get local user media:", error);
      throw error;
    }
  }

  public getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  /**
   * Creates a peer connection for a remote participant.
   */
  public createPeer(userId: string, isInitiator: boolean): RTCPeerConnection {
    if (this.peers.has(userId)) {
      return this.peers.get(userId)!;
    }

    const peer = new RTCPeerConnection(DEFAULT_ICE_SERVERS);
    this.peers.set(userId, peer);

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        peer.addTrack(track, this.localStream!);
      });
    }

    peer.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal(userId, { type: "ice", candidate: event.candidate.toJSON() });
      }
    };

    peer.ontrack = (event) => {
      let stream = event.streams && event.streams[0];
      if (!stream) {
        stream = new MediaStream();
        stream.addTrack(event.track);
      }
      this.setupAudioAnalysis(userId, stream);
      this.onRemoteStream(userId, stream);
    };

    if (isInitiator) {
      peer
        .createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        })
        .then((offer) => peer.setLocalDescription(offer))
        .then(() => {
          this.sendSignal(userId, { type: "offer", sdp: peer.localDescription });
        })
        .catch(console.error);
    }

    return peer;
  }

  /**
   * Processes incoming WebRTC signaling data.
   */
  public async handleSignal(userId: string, signalData: WebRTCSignalData): Promise<void> {
    let peer = this.peers.get(userId);

    if (!peer && signalData.type === "offer") {
      peer = this.createPeer(userId, false);
    }

    if (!peer) return;

    if (signalData.type === "offer" && signalData.sdp) {
      await peer.setRemoteDescription(new RTCSessionDescription(signalData.sdp));
      await this.flushCandidates(userId, peer);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      this.sendSignal(userId, { type: "answer", sdp: peer.localDescription });
    } else if (signalData.type === "answer" && signalData.sdp) {
      await peer.setRemoteDescription(new RTCSessionDescription(signalData.sdp));
      await this.flushCandidates(userId, peer);
    } else if (signalData.type === "ice" && signalData.candidate) {
      if (peer.remoteDescription && peer.remoteDescription.type) {
        try {
          await peer.addIceCandidate(signalData.candidate);
        } catch (err) {
          console.error("Error adding ice candidate:", err);
        }
      } else {
        if (!this.pendingCandidates.has(userId)) {
          this.pendingCandidates.set(userId, []);
        }
        this.pendingCandidates.get(userId)!.push(signalData.candidate);
      }
    }
  }

  /**
   * Toggles microphone audio track.
   */
  public toggleMute(): boolean {
    if (!this.localStream) return false;
    this.isMutedState = !this.isMutedState;
    this.localStream.getAudioTracks().forEach((track) => {
      track.enabled = !this.isMutedState;
    });
    return this.isMutedState;
  }

  /**
   * Toggles video camera track.
   */
  public async toggleCamera(): Promise<boolean> {
    if (!this.localStream) return true;

    const videoTracks = this.localStream.getVideoTracks();
    if (videoTracks.length === 0) {
      // Add video track if call started as audio
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const newTrack = videoStream.getVideoTracks()[0];
        this.localStream.addTrack(newTrack);
        this.peers.forEach((peer) => {
          peer.addTrack(newTrack, this.localStream!);
        });
        this.isCameraOffState = false;
        return false;
      } catch {
        return true;
      }
    }

    this.isCameraOffState = !this.isCameraOffState;
    videoTracks.forEach((track) => {
      track.enabled = !this.isCameraOffState;
    });
    return this.isCameraOffState;
  }

  /**
   * Toggles screen sharing.
   */
  public async toggleScreenShare(): Promise<boolean> {
    if (this.isScreenSharingState) {
      // Stop screen sharing
      if (this.screenStream) {
        this.screenStream.getTracks().forEach((t) => t.stop());
        this.screenStream = null;
      }
      // Re-enable camera track
      if (this.localStream) {
        const cameraTrack = this.localStream.getVideoTracks()[0];
        if (cameraTrack) {
          this.peers.forEach((peer) => {
            const sender = peer.getSenders().find((s) => s.track?.kind === "video");
            if (sender) void sender.replaceTrack(cameraTrack);
          });
        }
      }
      this.isScreenSharingState = false;
      return false;
    }

    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      this.screenStream = screenStream;
      const screenTrack = screenStream.getVideoTracks()[0];

      screenTrack.onended = () => {
        void this.toggleScreenShare();
      };

      this.peers.forEach((peer) => {
        const sender = peer.getSenders().find((s) => s.track?.kind === "video");
        if (sender) {
          void sender.replaceTrack(screenTrack);
        } else {
          peer.addTrack(screenTrack, screenStream);
        }
      });

      this.isScreenSharingState = true;
      return true;
    } catch (err) {
      console.warn("Screen sharing cancelled or unavailable:", err);
      return false;
    }
  }

  /**
   * Sets up real-time audio analysis for active speaker detection.
   */
  private setupAudioAnalysis(id: string, stream: MediaStream): void {
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;

    if (!this.audioContext || this.audioContext.state === "closed") {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.audioContext = new AudioCtx();
    }
    if (!this.audioContext) return;

    try {
      const source = this.audioContext.createMediaStreamSource(stream);
      const analyser = this.audioContext.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      this.analysers.set(id, { analyser, dataArray });
    } catch (e) {
      console.debug("Audio analysis setup skipped:", e);
    }
  }

  private startSpeakingDetection(): void {
    if (this.speechCheckInterval) return;

    this.speechCheckInterval = window.setInterval(() => {
      this.analysers.forEach(({ analyser, dataArray }, id) => {
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i];
        }
        const average = sum / dataArray.length;
        const isSpeaking = average > 22; // threshold for voice presence
        this.onSpeakingChange(id, isSpeaking);
      });
    }, 160);
  }

  /**
   * Disconnects all peer connections, cleans up media tracks, and stops audio context.
   */
  public destroy(): void {
    if (this.speechCheckInterval) {
      window.clearInterval(this.speechCheckInterval);
      this.speechCheckInterval = null;
    }

    this.analysers.clear();
    if (this.audioContext && this.audioContext.state !== "closed") {
      void this.audioContext.close();
      this.audioContext = null;
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }

    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track) => track.stop());
      this.screenStream = null;
    }

    this.peers.forEach((peer) => {
      peer.close();
    });
    this.peers.clear();
  }
}
