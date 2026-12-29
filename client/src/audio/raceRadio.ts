export type RaceRadioCaptionCallback = (textTr: string) => void;

/**
 * Turkish Formula Race Engineer Radio:
 * - Synthesizes crisp F1-style static chirp (*kssht* + 1.4 kHz telemetry blip) via Web Audio
 * - Speaks Turkish messages via `window.speechSynthesis` (selecting `tr-TR` voice if available)
 * - Always fires `onCaption(textTr)` for the broadcast HUD toast (even if TTS is unavailable)
 * - Enforces per-key cooldown so alerts never spam
 */
export class RaceRadio {
  private readonly onCaption?: RaceRadioCaptionCallback;
  private enabled = true;
  private volume = 0.82;
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private readonly lastSpokenMs = new Map<string, number>();
  private voicesCache: SpeechSynthesisVoice[] = [];
  private disposed = false;

  constructor(onCaption?: RaceRadioCaptionCallback) {
    this.onCaption = onCaption;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        this.voicesCache = window.speechSynthesis.getVoices();
        window.speechSynthesis.addEventListener?.('voiceschanged', this.handleVoicesChanged);
      } catch {
        // Ignore restricted speechSynthesis environments
      }
    }
  }

  private readonly handleVoicesChanged = (): void => {
    try {
      this.voicesCache = window.speechSynthesis.getVoices();
    } catch {
      // Ignore
    }
  };

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.cancelSpeech();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
  }

  public getVolume(): number {
    return this.volume;
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const len = Math.floor(ctx.sampleRate * 0.25);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuf = buf;
      return ctx;
    } catch {
      return null;
    }
  }

  /**
   * Plays a crisp F1 radio open/close squelch (*kssht* bandpass static + 1.4 kHz tone blip).
   */
  private playRadioChirp(closing: boolean): void {
    const ctx = this.ensureAudioContext();
    if (!ctx || !this.noiseBuf || this.volume <= 0.01) return;

    try {
      const now = ctx.currentTime;

      // 1. Bandpass static burst (*kssht*)
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(closing ? 2100 : 2550, now);
      bp.Q.value = 2.6;

      const ng = ctx.createGain();
      const burstDur = closing ? 0.075 : 0.095;
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.11 * this.volume, now + 0.008);
      ng.gain.exponentialRampToValueAtTime(0.001, now + burstDur);

      src.connect(bp);
      bp.connect(ng);
      ng.connect(ctx.destination);
      src.start(now);
      src.stop(now + burstDur + 0.015);

      // 2. Signature 1.4 kHz radio squelch tone blip
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(closing ? 1180 : 1420, now);
      const og = ctx.createGain();
      const toneDur = closing ? 0.055 : 0.068;
      og.gain.setValueAtTime(0.001, now);
      og.gain.linearRampToValueAtTime(0.06 * this.volume, now + 0.005);
      og.gain.exponentialRampToValueAtTime(0.001, now + toneDur);
      osc.connect(og);
      og.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + toneDur + 0.015);
    } catch {
      // Safe no-op if audio graph fails
    }
  }

  private pickTurkishVoice(): SpeechSynthesisVoice | null {
    if (this.voicesCache.length === 0 && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        this.voicesCache = window.speechSynthesis.getVoices();
      } catch {
        return null;
      }
    }
    const exact = this.voicesCache.find((v) => v.lang.toLowerCase() === 'tr-tr');
    if (exact) return exact;
    const prefix = this.voicesCache.find((v) => v.lang.toLowerCase().startsWith('tr'));
    return prefix ?? null;
  }

  private cancelSpeech(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  /**
   * Speaks a Turkish race-engineer radio message with per-key cooldown protection.
   * Triggers `onCaption(textTr)` even when browser speech synthesis is unavailable.
   */
  public say(key: string, textTr: string, cooldownSec = 8): void {
    if (this.disposed || !this.enabled || !textTr.trim()) return;

    const nowMs = performance.now();
    const prevMs = this.lastSpokenMs.get(key) ?? -Infinity;
    if (nowMs - prevMs < cooldownSec * 1000) return;
    this.lastSpokenMs.set(key, nowMs);

    this.onCaption?.(textTr);
    this.playRadioChirp(false);

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    try {
      const synth = window.speechSynthesis;
      const utter = new SpeechSynthesisUtterance(textTr);
      utter.lang = 'tr-TR';
      utter.rate = 1.08;
      utter.pitch = 0.96;
      utter.volume = this.volume;

      const voice = this.pickTurkishVoice();
      if (voice) {
        utter.voice = voice;
      }

      utter.onend = () => {
        if (!this.disposed && this.enabled) {
          this.playRadioChirp(true);
        }
      };

      // Avoid stale queue piling up
      if (synth.speaking || synth.pending) {
        synth.cancel();
      }
      synth.speak(utter);
    } catch {
      // Gracefully silent if speech synthesis is blocked or unsupported
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.enabled = false;
    this.cancelSpeech();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.removeEventListener?.('voiceschanged', this.handleVoicesChanged);
      } catch {
        // Ignore
      }
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {});
    }
  }
}
