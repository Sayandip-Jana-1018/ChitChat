/**
 * Web Audio API synthesizer for incoming ringtones, dial tones, and call-end sounds.
 * Generates pure audio in real-time without relying on external media files.
 */

class CallSoundSynthesizer {
  private ctx: AudioContext | null = null;
  private isRinging = false;
  private ringTimer: number | null = null;

  private getContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx || this.ctx.state === "closed") {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  /**
   * Plays a pleasant harmonic marimba/chime incoming call ring loop.
   */
  public playIncomingRingtone(): void {
    if (this.isRinging) return;
    this.isRinging = true;

    const playChordSequence = () => {
      if (!this.isRinging) return;
      const ctx = this.getContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      // Melodic notes: E5 (659Hz), G5 (784Hz), B5 (987Hz), E6 (1318Hz)
      const notes = [659.25, 783.99, 987.77, 1318.51];

      notes.forEach((freq, index) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + index * 0.12);

        gain.gain.setValueAtTime(0, now + index * 0.12);
        gain.gain.linearRampToValueAtTime(0.18, now + index * 0.12 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + index * 0.12 + 0.45);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + index * 0.12);
        osc.stop(now + index * 0.12 + 0.46);
      });

      // Second flourish 0.6s later
      const flourishNotes = [783.99, 987.77, 1318.51, 1567.98];
      flourishNotes.forEach((freq, index) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + 0.6 + index * 0.1);

        gain.gain.setValueAtTime(0, now + 0.6 + index * 0.1);
        gain.gain.linearRampToValueAtTime(0.12, now + 0.6 + index * 0.1 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6 + index * 0.1 + 0.5);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + 0.6 + index * 0.1);
        osc.stop(now + 0.6 + index * 0.1 + 0.51);
      });

      // Repeat cadence every 2.4s
      this.ringTimer = window.setTimeout(playChordSequence, 2400);
    };

    playChordSequence();
  }

  /**
   * Plays a smooth outgoing dial tone pulse (440Hz + 480Hz).
   */
  public playOutgoingDialTone(): void {
    if (this.isRinging) return;
    this.isRinging = true;

    const playBeep = () => {
      if (!this.isRinging) return;
      const ctx = this.getContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      [440, 480].forEach((freq) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now);

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.08, now + 0.05);
        gain.gain.setValueAtTime(0.08, now + 1.2);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.3);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 1.31);
      });

      this.ringTimer = window.setTimeout(playBeep, 3000);
    };

    playBeep();
  }

  /**
   * Plays a gentle call-ended tone.
   */
  public playCallEndSound(): void {
    this.stopAllCallSounds();
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.3);

    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.36);
  }

  /**
   * Stops all active ringtones and clear timers.
   */
  public stopAllCallSounds(): void {
    this.isRinging = false;
    if (this.ringTimer !== null) {
      window.clearTimeout(this.ringTimer);
      this.ringTimer = null;
    }
  }
}

export const callSounds = new CallSoundSynthesizer();
