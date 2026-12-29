import type { CarTelemetry, EngineKind } from '@apex/shared';

const AUDIO_BASE_URL = `${import.meta.env.BASE_URL}assets/audio/`;

const BAND_CENTERS = [2000, 4000, 6000, 8000, 10000] as const;

const V12_BAND_FILES = [
  'v12_2k.wav',
  'v12_4k.wav',
  'v12_6k.wav',
  'v12_8k.wav',
  'v12_10k.wav',
] as const;

const V8T_BAND_FILES = [
  'v8t_2k.wav',
  'v8t_4k.wav',
  'v8t_6k.wav',
  'v8t_8k.wav',
  'v8t_10k.wav',
] as const;

const EXTRA_SAMPLE_FILES = {
  evMotor: 'ev_motor.wav',
  turboWhine: 'turbo_whine.wav',
  tireSqueal: 'tire_squeal.wav',
  crash1: 'crash_1.wav',
  crash2: 'crash_2.wav',
  crashHeavy: 'crash_heavy.wav',
} as const;

function createNoiseBuffer(ctx: AudioContext, seconds: number, pink: boolean): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  if (pink) {
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.062;
      b6 = white * 0.115926;
    }
  } else {
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }
  return buffer;
}

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

interface LoopChannel {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

interface TelemetryWithOptionalKerb {
  engineKind?: EngineKind;
  onKerb?: boolean;
  kerbIntensity?: number;
  wheels: ReadonlyArray<{
    grounded: boolean;
    compression: number;
    normalLoadN: number;
    slipRatio: number;
    slipAngleRad: number;
    absActive: boolean;
    isFront?: boolean;
    angularVelocity?: number;
    surface?: string;
    onKerb?: boolean;
  }>;
}

/**
 * Sample-Based Multi-RPM Crossfade Audio Engine (CC0 / CC-BY recorded racing samples).
 *
 * ZERO buzzing synthetic sawtooth/triangle combustion oscillators.
 *
 * Engine banks decoded asynchronously from `/assets/audio/*.wav`:
 * - `v6_hybrid`: 5-band `v8t_*` crossfade (pitched ~0.90x for throaty V6 turbo) + `turbo_whine.wav`
 *                + subtle `ev_motor.wav` MGU-K deploy/regen/overtake whine.
 * - `v12_na`:    5-band `v12_*` crossfade (natural open exhaust across 4,000–16,500 RPM).
 * - `v10_na`:    5-band `v12_*` crossfade pitched ~1.18x higher with 2.1 kHz peaking formant
 *                boost for the iconic screaming 19,000 RPM F1 V10 howl.
 * - `electric`:  Pure Gen3 Electric Formula — mutes combustion banks completely; layers
 *                `ev_motor.wav` + `turbo_whine.wav` with speed/torque-mapped pitch, sharp regen
 *                pitch shift, and boosted Attack/Overtake mode energy.
 *
 * Also drives real looping `tire_squeal.wav`, randomized `crash_1/crash_2/crash_heavy.wav`
 * crash impacts, speed^2 aerodynamic wind rush (Active Aero pitch shift), kerb rumble thump,
 * crisp upshift ignition cut, downshift exhaust pops, and rev-limiter stutter.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Combustion buses (v12 bank shared by v12_na & v10_na; v8t bank for v6_hybrid)
  private v12BusGain: GainNode | null = null;
  private v8tBusGain: GainNode | null = null;
  private engineLowShelf: BiquadFilterNode | null = null;
  private engineFormantPeak: BiquadFilterNode | null = null;
  private engineAirShelf: BiquadFilterNode | null = null;
  private engineLowpass: BiquadFilterNode | null = null;
  private engineMasterGain: GainNode | null = null;

  private v12Channels: (LoopChannel | null)[] = [null, null, null, null, null];
  private v8tChannels: (LoopChannel | null)[] = [null, null, null, null, null];

  // Recorded electric motor & turbo whine loops
  private evMotorChan: LoopChannel | null = null;
  private evMotorFilter: BiquadFilterNode | null = null;
  private turboChan: LoopChannel | null = null;
  private turboFilter: BiquadFilterNode | null = null;

  // Recorded tire squeal loop
  private tireChan: LoopChannel | null = null;
  private tireFilter: BiquadFilterNode | null = null;

  // Recorded crash sample buffers
  private crashBufs: {
    light: AudioBuffer[];
    heavy: AudioBuffer | null;
  } = { light: [], heavy: null };

  // Noise layers (wind rush, kerb rumble, subtle exhaust crackle)
  private whiteNoiseBuf: AudioBuffer | null = null;
  private windLowFilter: BiquadFilterNode | null = null;
  private windLowGain: GainNode | null = null;
  private windHighFilter: BiquadFilterNode | null = null;
  private windHighGain: GainNode | null = null;
  private kerbOsc: OscillatorNode | null = null;
  private kerbNoiseFilter: BiquadFilterNode | null = null;
  private kerbGain: GainNode | null = null;

  // Lifecycle & state
  private initialized = false;
  private loadingStarted = false;
  private disposed = false;
  private volume = 0.72;
  private muted = false;
  private active = false;
  private currentEngineKind: EngineKind = 'v6_hybrid';
  private prevGear = 1;
  private prevThrottle = 0;
  private prevWheelCompressions: number[] = [0, 0, 0, 0];
  private turboSpool = 0;
  private manualKerbIntensity = 0;
  private lastPopTime = 0;
  private lastFlutterTime = 0;
  private lastCrashTime = 0;
  private lastLimiterPopTime = 0;
  private shiftCutUntil = 0;
  private shiftCutDepth = 0.22;
  private downshiftPopCount = 0;
  private nextDownshiftPopTime = 0;
  private lastUpdateTimeMs = 0;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      if (!this.loadingStarted && this.ctx) {
        this.loadingStarted = true;
        void this.loadAllSamples(this.ctx);
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -11;
      compressor.knee.value = 14;
      compressor.ratio.value = 4.2;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.14;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(compressor);
      compressor.connect(ctx.destination);
      this.masterGain = master;

      const pinkBuf = createNoiseBuffer(ctx, 2.5, true);
      const whiteBuf = createNoiseBuffer(ctx, 2.2, false);
      this.whiteNoiseBuf = whiteBuf;

      // === Combustion Sample Bus (EQ + Throttle Load Lowpass) ===
      const v12BusGain = ctx.createGain();
      v12BusGain.gain.value = 0;
      const v8tBusGain = ctx.createGain();
      v8tBusGain.gain.value = 0;

      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 160;
      lowShelf.gain.value = 3.0;

      const formantPeak = ctx.createBiquadFilter();
      formantPeak.type = 'peaking';
      formantPeak.frequency.value = 1400;
      formantPeak.Q.value = 1.6;
      formantPeak.gain.value = 2.0;

      const airShelf = ctx.createBiquadFilter();
      airShelf.type = 'highshelf';
      airShelf.frequency.value = 3400;
      airShelf.gain.value = 1.5;

      const engineLowpass = ctx.createBiquadFilter();
      engineLowpass.type = 'lowpass';
      engineLowpass.frequency.value = 2400;
      engineLowpass.Q.value = 0.8;

      const engineMasterGain = ctx.createGain();
      engineMasterGain.gain.value = 0;

      v12BusGain.connect(lowShelf);
      v8tBusGain.connect(lowShelf);
      lowShelf.connect(formantPeak);
      formantPeak.connect(airShelf);
      airShelf.connect(engineLowpass);
      engineLowpass.connect(engineMasterGain);
      engineMasterGain.connect(master);

      this.v12BusGain = v12BusGain;
      this.v8tBusGain = v8tBusGain;
      this.engineLowShelf = lowShelf;
      this.engineFormantPeak = formantPeak;
      this.engineAirShelf = airShelf;
      this.engineLowpass = engineLowpass;
      this.engineMasterGain = engineMasterGain;

      // === Electric Motor / MGU-K Bus ===
      const evMotorFilter = ctx.createBiquadFilter();
      evMotorFilter.type = 'bandpass';
      evMotorFilter.frequency.value = 1600;
      evMotorFilter.Q.value = 0.7;
      evMotorFilter.connect(master);
      this.evMotorFilter = evMotorFilter;

      // === Turbo / Inverter Whistle Bus ===
      const turboFilter = ctx.createBiquadFilter();
      turboFilter.type = 'highpass';
      turboFilter.frequency.value = 950;
      turboFilter.connect(master);
      this.turboFilter = turboFilter;

      // === Tire Squeal Bus ===
      const tireFilter = ctx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 1650;
      tireFilter.Q.value = 0.75;
      tireFilter.connect(master);
      this.tireFilter = tireFilter;

      // === Aerodynamic Wind Rush (scales with speed^2 + Active Aero pitch shift) ===
      const windLowSrc = ctx.createBufferSource();
      windLowSrc.buffer = whiteBuf;
      windLowSrc.loop = true;
      const windLowFilter = ctx.createBiquadFilter();
      windLowFilter.type = 'bandpass';
      windLowFilter.frequency.value = 420;
      windLowFilter.Q.value = 0.72;
      const windLowGain = ctx.createGain();
      windLowGain.gain.value = 0;
      windLowSrc.connect(windLowFilter);
      windLowFilter.connect(windLowGain);
      windLowGain.connect(master);
      windLowSrc.start();
      this.windLowFilter = windLowFilter;
      this.windLowGain = windLowGain;

      const windHighSrc = ctx.createBufferSource();
      windHighSrc.buffer = whiteBuf;
      windHighSrc.loop = true;
      const windHighFilter = ctx.createBiquadFilter();
      windHighFilter.type = 'bandpass';
      windHighFilter.frequency.value = 1500;
      windHighFilter.Q.value = 1.1;
      const windHighGain = ctx.createGain();
      windHighGain.gain.value = 0;
      windHighSrc.connect(windHighFilter);
      windHighFilter.connect(windHighGain);
      windHighGain.connect(master);
      windHighSrc.start();
      this.windHighFilter = windHighFilter;
      this.windHighGain = windHighGain;

      // === Kerb Rumble Low-Frequency Thump ===
      const kerbOsc = ctx.createOscillator();
      kerbOsc.type = 'sine';
      kerbOsc.frequency.value = 34;
      const kerbOscGain = ctx.createGain();
      kerbOscGain.gain.value = 0.72;

      const kerbNoiseSrc = ctx.createBufferSource();
      kerbNoiseSrc.buffer = pinkBuf;
      kerbNoiseSrc.loop = true;
      const kerbNoiseFilter = ctx.createBiquadFilter();
      kerbNoiseFilter.type = 'lowpass';
      kerbNoiseFilter.frequency.value = 145;
      kerbNoiseFilter.Q.value = 1.2;

      const kerbGain = ctx.createGain();
      kerbGain.gain.value = 0;

      kerbOsc.connect(kerbOscGain);
      kerbOscGain.connect(kerbGain);
      kerbNoiseSrc.connect(kerbNoiseFilter);
      kerbNoiseFilter.connect(kerbGain);
      kerbGain.connect(master);

      kerbOsc.start();
      kerbNoiseSrc.start();
      this.kerbOsc = kerbOsc;
      this.kerbNoiseFilter = kerbNoiseFilter;
      this.kerbGain = kerbGain;

      this.initialized = true;
      this.loadingStarted = true;
      void this.loadAllSamples(ctx);
    } catch {
      // AudioContext unavailable in restricted headless contexts
    }
  }

  private async fetchDecode(ctx: AudioContext, filename: string): Promise<AudioBuffer | null> {
    try {
      const resp = await fetch(`${AUDIO_BASE_URL}${filename}`);
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      if (this.disposed || this.ctx !== ctx) return null;
      return await ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private startLoopChannel(
    ctx: AudioContext,
    buffer: AudioBuffer,
    destination: AudioNode,
  ): LoopChannel {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(destination);
    // Start at random phase offset to eliminate phasing across simultaneous RPM bands
    const offset = Math.random() * Math.max(0.01, buffer.duration * 0.5);
    source.start(0, offset);
    return { source, gain };
  }

  private async loadAllSamples(ctx: AudioContext): Promise<void> {
    const v12Promises = V12_BAND_FILES.map((f) => this.fetchDecode(ctx, f));
    const v8tPromises = V8T_BAND_FILES.map((f) => this.fetchDecode(ctx, f));

    const [
      v12Bufs,
      v8tBufs,
      evBuf,
      turboBuf,
      tireBuf,
      crash1Buf,
      crash2Buf,
      crashHeavyBuf,
    ] = await Promise.all([
      Promise.all(v12Promises),
      Promise.all(v8tPromises),
      this.fetchDecode(ctx, EXTRA_SAMPLE_FILES.evMotor),
      this.fetchDecode(ctx, EXTRA_SAMPLE_FILES.turboWhine),
      this.fetchDecode(ctx, EXTRA_SAMPLE_FILES.tireSqueal),
      this.fetchDecode(ctx, EXTRA_SAMPLE_FILES.crash1),
      this.fetchDecode(ctx, EXTRA_SAMPLE_FILES.crash2),
      this.fetchDecode(ctx, EXTRA_SAMPLE_FILES.crashHeavy),
    ]);

    if (this.disposed || this.ctx !== ctx) return;

    if (this.v12BusGain) {
      for (let i = 0; i < v12Bufs.length; i++) {
        const b = v12Bufs[i];
        if (b && !this.v12Channels[i]) {
          this.v12Channels[i] = this.startLoopChannel(ctx, b, this.v12BusGain);
        }
      }
    }

    if (this.v8tBusGain) {
      for (let i = 0; i < v8tBufs.length; i++) {
        const b = v8tBufs[i];
        if (b && !this.v8tChannels[i]) {
          this.v8tChannels[i] = this.startLoopChannel(ctx, b, this.v8tBusGain);
        }
      }
    }

    if (evBuf && this.evMotorFilter && !this.evMotorChan) {
      this.evMotorChan = this.startLoopChannel(ctx, evBuf, this.evMotorFilter);
    }

    if (turboBuf && this.turboFilter && !this.turboChan) {
      this.turboChan = this.startLoopChannel(ctx, turboBuf, this.turboFilter);
    }

    if (tireBuf && this.tireFilter && !this.tireChan) {
      this.tireChan = this.startLoopChannel(ctx, tireBuf, this.tireFilter);
    }

    if (crash1Buf) this.crashBufs.light.push(crash1Buf);
    if (crash2Buf) this.crashBufs.light.push(crash2Buf);
    if (crashHeavyBuf) this.crashBufs.heavy = crashHeavyBuf;
  }

  public setVolume(vol: number): void {
    this.volume = clampNum(vol, 0, 1);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /** Optional manual engine kind pre-selection (also auto-synced from telemetry.engineKind). */
  public setEngineKind(kind: EngineKind): void {
    if (kind === this.currentEngineKind) return;
    this.currentEngineKind = kind;
    this.turboSpool = 0;
    this.downshiftPopCount = 0;
    this.shiftCutUntil = 0;
  }

  public getEngineKind(): EngineKind {
    return this.currentEngineKind;
  }

  public setActive(active: boolean): void {
    this.active = active;
    if (!active && this.ctx) {
      this.silenceContinuousChannels(0.08);
      this.manualKerbIntensity = 0;
      this.downshiftPopCount = 0;
    }
  }

  /** Directly feed live kerb contact intensity (0..1) from track/race physics. */
  public setKerbIntensity(intensity: number): void {
    this.manualKerbIntensity = clampNum(intensity, 0, 1);
  }

  private silenceContinuousChannels(timeConstant: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.engineMasterGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.v12BusGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.v8tBusGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.evMotorChan?.gain.gain.setTargetAtTime(0, now, timeConstant);
    this.turboChan?.gain.gain.setTargetAtTime(0, now, timeConstant);
    this.tireChan?.gain.gain.setTargetAtTime(0, now, timeConstant);
    this.windLowGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.windHighGain?.gain.setTargetAtTime(0, now, timeConstant);
    this.kerbGain?.gain.setTargetAtTime(0, now, timeConstant);
  }

  private playExhaustPop(intensity = 1, pitchScale = 1): void {
    if (!this.ctx || !this.masterGain || !this.whiteNoiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastPopTime < 0.045) return;
    this.lastPopTime = now;

    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime((520 + Math.random() * 340) * pitchScale, now);
    filter.Q.value = 1.2;

    const gain = this.ctx.createGain();
    const peak = Math.min(0.24, 0.14 * intensity);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06 + Math.random() * 0.03);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.1);
  }

  private playWastegateFlutter(spool: number): void {
    if (!this.ctx || !this.masterGain || !this.whiteNoiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastFlutterTime < 0.36) return;
    this.lastFlutterTime = now;

    const pulses = spool > 0.65 ? 4 : 3;
    for (let i = 0; i < pulses; i++) {
      const start = now + i * 0.066;
      const decay = Math.pow(0.68, i) * clampNum(spool, 0, 1);

      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 3100 - i * 220;
      bp.Q.value = 4.0;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.042 * decay, start + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.056);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      src.start(start);
      src.stop(start + 0.064);
    }
  }

  /**
   * Plays real recorded crash impact samples (`crash_1.wav`, `crash_2.wav`, `crash_heavy.wav`)
   * scaled by impact G-force.
   */
  public playCrashImpact(impactG: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (!Number.isFinite(impactG) || impactG <= 0.4) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    if (now - this.lastCrashTime < 0.1) return;
    this.lastCrashTime = now;

    const severity = clampNum((impactG - 0.5) / 26, 0.22, 1.0);

    // Pick a light/medium impact sample
    if (this.crashBufs.light.length > 0) {
      const idx = Math.floor(Math.random() * this.crashBufs.light.length);
      const buf = this.crashBufs.light[idx];
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.88 + Math.random() * 0.26 - severity * 0.08;
      const g = this.ctx.createGain();
      g.gain.value = 0.35 + severity * 0.55;
      src.connect(g);
      g.connect(this.masterGain);
      src.start(now);
    }

    // Layer heavy metallic/scrape sample on big impacts
    if (this.crashBufs.heavy && impactG >= 14) {
      const heavySrc = this.ctx.createBufferSource();
      heavySrc.buffer = this.crashBufs.heavy;
      heavySrc.playbackRate.value = 0.85 + Math.random() * 0.22;
      const hg = this.ctx.createGain();
      hg.gain.value = clampNum((impactG - 10) / 22, 0.22, 0.82);
      heavySrc.connect(hg);
      hg.connect(this.masterGain);
      heavySrc.start(now);
    }

    // Add brief sub-bass thump for physical weight
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(105 + severity * 40, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.18 + severity * 0.14);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.001, now);
    subG.gain.linearRampToValueAtTime(0.18 + severity * 0.24, now + 0.005);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.24 + severity * 0.18);
    sub.connect(subG);
    subG.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.45);
  }

  public playStartBeep(go: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc2.type = 'sine';
    const baseFreq = go ? 988 : 494;
    osc.frequency.value = baseFreq;
    osc2.frequency.value = baseFreq * (go ? 1.5 : 2.0);
    const mix2 = this.ctx.createGain();
    mix2.gain.value = go ? 0.35 : 0.15;

    const dur = go ? 0.42 : 0.15;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(go ? 0.18 : 0.13, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(g);
    osc2.connect(mix2);
    mix2.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + dur + 0.03);
    osc2.stop(now + dur + 0.03);
  }

  /**
   * High-RPM pneumatic Formula pit-stop wheel gun burst (*bzzz-bzzz*):
   * bandpass air rush + rapid metallic impact hammer pulse.
   */
  public playPitWheelGun(): void {
    if (!this.ctx || !this.masterGain || !this.whiteNoiseBuf || this.muted) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    const bursts: Array<{ offset: number; dur: number; pitch: number }> = [
      { offset: 0, dur: 0.21, pitch: 1.0 },
      { offset: 0.27, dur: 0.26, pitch: 1.08 },
    ];

    for (const b of bursts) {
      const start = now + b.offset;
      const end = start + b.dur;

      // 1. High-RPM pneumatic air turbine scream (bandpass noise)
      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = this.whiteNoiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200 * b.pitch, start);
      bp.frequency.exponentialRampToValueAtTime(3400 * b.pitch, start + b.dur * 0.45);
      bp.frequency.exponentialRampToValueAtTime(1650 * b.pitch, end);
      bp.Q.value = 3.2;

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.001, start);
      noiseGain.gain.linearRampToValueAtTime(0.18, start + 0.015);
      noiseGain.gain.setValueAtTime(0.16, end - 0.045);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, end);

      noiseSrc.connect(bp);
      bp.connect(noiseGain);
      noiseGain.connect(this.masterGain);
      noiseSrc.start(start);
      noiseSrc.stop(end + 0.02);

      // 2. Metallic socket hammer whine (sawtooth modulated at ~42 Hz impact rate)
      const tone = this.ctx.createOscillator();
      tone.type = 'sawtooth';
      tone.frequency.setValueAtTime(1120 * b.pitch, start);
      tone.frequency.exponentialRampToValueAtTime(1480 * b.pitch, start + b.dur * 0.55);
      tone.frequency.exponentialRampToValueAtTime(760 * b.pitch, end);

      const toneBp = this.ctx.createBiquadFilter();
      toneBp.type = 'bandpass';
      toneBp.frequency.value = 1850 * b.pitch;
      toneBp.Q.value = 2.6;

      const lfo = this.ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = 42;
      const lfoDepth = this.ctx.createGain();
      lfoDepth.gain.value = 0.04;

      const toneGain = this.ctx.createGain();
      toneGain.gain.setValueAtTime(0.06, start);
      toneGain.gain.setValueAtTime(0.055, end - 0.04);
      toneGain.gain.exponentialRampToValueAtTime(0.001, end);

      lfo.connect(lfoDepth);
      lfoDepth.connect(toneGain.gain);
      tone.connect(toneBp);
      toneBp.connect(toneGain);
      toneGain.connect(this.masterGain);

      tone.start(start);
      lfo.start(start);
      tone.stop(end + 0.02);
      lfo.stop(end + 0.02);
    }
  }

  private applyBandCrossfade(
    channels: (LoopChannel | null)[],
    bankRpm: number,
    pitchMult: number,
    now: number,
  ): void {
    const count = BAND_CENTERS.length;
    const weights = [0, 0, 0, 0, 0];

    if (bankRpm <= BAND_CENTERS[0]) {
      weights[0] = 1;
    } else if (bankRpm >= BAND_CENTERS[count - 1]) {
      weights[count - 1] = 1;
    } else {
      for (let i = 0; i < count - 1; i++) {
        const lo = BAND_CENTERS[i];
        const hi = BAND_CENTERS[i + 1];
        if (bankRpm >= lo && bankRpm <= hi) {
          const t = (bankRpm - lo) / (hi - lo);
          // Equal-power cosine crossfade between adjacent recorded RPM bands
          weights[i] = Math.cos(t * Math.PI * 0.5);
          weights[i + 1] = Math.sin(t * Math.PI * 0.5);
          break;
        }
      }
    }

    for (let i = 0; i < count; i++) {
      const ch = channels[i];
      if (!ch) continue;
      const rate = clampNum((bankRpm / BAND_CENTERS[i]) * pitchMult, 0.45, 2.25);
      ch.source.playbackRate.setTargetAtTime(rate, now, 0.018);
      ch.gain.gain.setTargetAtTime(weights[i], now, 0.025);
    }
  }

  private updateCombustionSampleBank(
    kind: 'v6_hybrid' | 'v10_na' | 'v12_na',
    t: CarTelemetry,
    rpm: number,
    rpmNorm: number,
    throttle: number,
    speedKmh: number,
    speedFrac: number,
    dt: number,
    now: number,
  ): void {
    const maxRpm = Math.max(10000, t.powertrain.maxRpm);
    const throttleDrop = this.prevThrottle - throttle;

    // Select active recorded bank + pitch mapping
    let bankRpm: number;
    let pitchMult: number;
    if (kind === 'v10_na') {
      // v12_* samples pitched ~1.18x higher with bright 2.1 kHz formant scream
      bankRpm = 2200 + rpmNorm * 9800;
      pitchMult = 1.18;
      this.v12BusGain?.gain.setTargetAtTime(1.0, now, 0.04);
      this.v8tBusGain?.gain.setTargetAtTime(0, now, 0.04);
    } else if (kind === 'v12_na') {
      // v12_* samples naturally spanning 1.0x..1.55x across 4,000–16,500 RPM
      bankRpm = 2200 + rpmNorm * 10200;
      pitchMult = 1.02;
      this.v12BusGain?.gain.setTargetAtTime(1.0, now, 0.04);
      this.v8tBusGain?.gain.setTargetAtTime(0, now, 0.04);
    } else {
      // v6_hybrid uses v8t_* bank pitched deeper (~0.90x) for throaty V6 turbo growl
      bankRpm = 2100 + rpmNorm * 8800;
      pitchMult = 0.90;
      this.v8tBusGain?.gain.setTargetAtTime(1.0, now, 0.04);
      this.v12BusGain?.gain.setTargetAtTime(0, now, 0.04);
    }

    // Apply equal-power crossfade to the active sample bank
    if (kind === 'v6_hybrid') {
      this.applyBandCrossfade(this.v8tChannels, bankRpm, pitchMult, now);
    } else {
      this.applyBandCrossfade(this.v12Channels, bankRpm, pitchMult, now);
    }

    // Per-engine EQ formant voicing
    if (kind === 'v10_na') {
      this.engineLowShelf?.gain.setTargetAtTime(1.0, now, 0.04);
      this.engineFormantPeak?.frequency.setTargetAtTime(2100 + rpmNorm * 320, now, 0.04);
      this.engineFormantPeak?.Q.setTargetAtTime(2.0, now, 0.04);
      this.engineFormantPeak?.gain.setTargetAtTime(7.5, now, 0.04);
      this.engineAirShelf?.gain.setTargetAtTime(4.2, now, 0.04);
    } else if (kind === 'v12_na') {
      this.engineLowShelf?.gain.setTargetAtTime(3.2, now, 0.04);
      this.engineFormantPeak?.frequency.setTargetAtTime(1450 + rpmNorm * 280, now, 0.04);
      this.engineFormantPeak?.Q.setTargetAtTime(1.4, now, 0.04);
      this.engineFormantPeak?.gain.setTargetAtTime(4.0, now, 0.04);
      this.engineAirShelf?.gain.setTargetAtTime(2.8, now, 0.04);
    } else {
      this.engineLowShelf?.gain.setTargetAtTime(4.2, now, 0.04);
      this.engineFormantPeak?.frequency.setTargetAtTime(420 + rpmNorm * 180, now, 0.04);
      this.engineFormantPeak?.Q.setTargetAtTime(1.1, now, 0.04);
      this.engineFormantPeak?.gain.setTargetAtTime(3.5, now, 0.04);
      this.engineAirShelf?.gain.setTargetAtTime(1.2, now, 0.04);
    }

    // Gear shifts: crisp 50ms upshift ignition cut + downshift exhaust pop
    const gear = t.powertrain.gear;
    if (gear !== this.prevGear) {
      if (gear > this.prevGear && gear >= 2) {
        this.shiftCutUntil = now + (kind === 'v10_na' ? 0.044 : kind === 'v12_na' ? 0.056 : 0.05);
        this.shiftCutDepth = 0.2;
        this.playExhaustPop(0.88, kind === 'v10_na' ? 1.3 : kind === 'v12_na' ? 1.1 : 0.95);
      } else if (gear < this.prevGear && gear >= 1 && speedKmh > 48) {
        this.shiftCutUntil = now + 0.032;
        this.shiftCutDepth = 0.48;
        this.playExhaustPop(1.0, kind === 'v10_na' ? 1.35 : 1.12);
        this.downshiftPopCount = kind === 'v12_na' ? 3 : 2;
        this.nextDownshiftPopTime = now + 0.072;
      }
      this.prevGear = gear;
    }

    // Overrun / lift-off pops
    if (kind !== 'v6_hybrid' && throttleDrop > 0.28 && rpmNorm > 0.45 && speedKmh > 45) {
      this.playExhaustPop(0.82, kind === 'v10_na' ? 1.28 : 1.05);
      this.downshiftPopCount = Math.max(this.downshiftPopCount, kind === 'v12_na' ? 2 : 1);
      this.nextDownshiftPopTime = now + 0.065;
    }

    if (this.downshiftPopCount > 0 && now >= this.nextDownshiftPopTime) {
      if (throttle < 0.35) {
        this.playExhaustPop(0.65, (kind === 'v10_na' ? 1.22 : 1.0) + Math.random() * 0.22);
      }
      this.downshiftPopCount -= 1;
      this.nextDownshiftPopTime = now + 0.068 + Math.random() * 0.05;
    }

    // Rev limiter stutter
    let cutMult = now < this.shiftCutUntil ? this.shiftCutDepth : 1.0;
    const limiterActive = t.powertrain.limiterActive || rpm >= maxRpm * 0.992;
    if (limiterActive && throttle > 0.25) {
      const stutterHz = kind === 'v10_na' ? 32 : 27;
      if (Math.sin(now * Math.PI * 2 * stutterHz) > 0.2) {
        cutMult *= 0.26;
      }
      if (now - this.lastLimiterPopTime > 0.088) {
        this.lastLimiterPopTime = now;
        this.playExhaustPop(0.72, kind === 'v10_na' ? 1.38 : 1.15);
      }
    }

    // Throttle load dynamics: muffled deep rumble off-throttle -> screaming wide-open roar at 100%
    const lpOff = kind === 'v10_na' ? 1450 : kind === 'v12_na' ? 1200 : 880;
    const lpFull = kind === 'v10_na' ? 9800 : kind === 'v12_na' ? 8800 : 6600;
    this.engineLowpass?.frequency.setTargetAtTime(
      lpOff + (lpFull - lpOff) * Math.pow(throttle, 0.72) + rpmNorm * 1400,
      now,
      0.028,
    );

    const baseAmp = kind === 'v10_na' ? 0.44 : kind === 'v12_na' ? 0.46 : 0.48;
    const engineAmp = (baseAmp * (0.58 + throttle * 0.56 + rpmNorm * 0.24)) * cutMult;
    this.engineMasterGain?.gain.setTargetAtTime(engineAmp, now, 0.022);

    // Turbo spool + subtle MGU-K whine ONLY for v6_hybrid
    if (kind === 'v6_hybrid') {
      const targetSpool = clampNum(throttle * (0.28 + rpmNorm * 0.72) * 1.12, 0, 1);
      const spoolRate = targetSpool > this.turboSpool ? 2.6 : 1.35;
      this.turboSpool += (targetSpool - this.turboSpool) * Math.min(1, dt * spoolRate);
      if (throttleDrop > 0.24 && this.turboSpool > 0.36 && speedKmh > 35) {
        this.playWastegateFlutter(this.turboSpool);
      }

      if (this.turboChan) {
        this.turboChan.source.playbackRate.setTargetAtTime(
          clampNum(0.75 + this.turboSpool * 1.35 + rpmNorm * 0.35, 0.5, 2.5),
          now,
          0.04,
        );
        this.turboChan.gain.gain.setTargetAtTime(
          Math.max(0, this.turboSpool - 0.12) * 0.19,
          now,
          0.04,
        );
      }
      this.turboFilter?.frequency.setTargetAtTime(1200 + this.turboSpool * 900, now, 0.04);

      if (this.evMotorChan) {
        const mgukKw = t.powertrain.mgukPowerKw;
        const mgukNorm = Math.min(Math.abs(mgukKw) / 350, 1);
        const isRegen = mgukKw < -5;
        this.evMotorChan.source.playbackRate.setTargetAtTime(
          clampNum(0.6 + speedFrac * 1.3 + (isRegen ? 0.22 : 0), 0.5, 2.4),
          now,
          0.035,
        );
        this.evMotorChan.gain.gain.setTargetAtTime(
          mgukNorm * (t.powertrain.overtakeEngaged ? 0.16 : isRegen ? 0.1 : 0.085),
          now,
          0.04,
        );
      }
      this.evMotorFilter?.frequency.setTargetAtTime(1500 + speedFrac * 1600, now, 0.04);
    } else {
      this.turboSpool = 0;
      this.turboChan?.gain.gain.setTargetAtTime(0, now, 0.03);
      this.evMotorChan?.gain.gain.setTargetAtTime(0, now, 0.03);
    }
  }

  private updateElectricSampleBank(
    t: CarTelemetry,
    rpmNorm: number,
    throttle: number,
    speedKmh: number,
    speedFrac: number,
    now: number,
  ): void {
    // Mute all combustion banks completely
    this.engineMasterGain?.gain.setTargetAtTime(0, now, 0.03);
    this.v12BusGain?.gain.setTargetAtTime(0, now, 0.03);
    this.v8tBusGain?.gain.setTargetAtTime(0, now, 0.03);

    const kw = t.powertrain.mgukPowerKw || t.powertrain.totalPowerKw;
    const absLoad = clampNum(Math.abs(kw) / 350, 0, 1.25);
    const isRegen = kw < -8 || (t.brake > 0.12 && throttle < 0.08 && speedKmh > 18);
    const attackOn = t.powertrain.overtakeEngaged || t.powertrain.ersMode === 'attack';
    const motion = Math.max(speedFrac, rpmNorm * 0.85);
    const speedGate = clampNum(speedKmh / 10, 0, 1);

    // Primary Gen3 electric motor sample (`ev_motor.wav`)
    if (this.evMotorChan) {
      const rate = clampNum(
        0.55 + motion * 1.95 + (attackOn ? 0.22 : 0) + (isRegen ? -0.18 : 0),
        0.5,
        2.8,
      );
      const gain =
        clampNum(0.14 * speedGate + absLoad * 0.34 + throttle * 0.2, 0, 0.62) *
        (attackOn ? 1.25 : 1.0) *
        (0.28 + speedGate * 0.72);
      this.evMotorChan.source.playbackRate.setTargetAtTime(rate, now, 0.025);
      this.evMotorChan.gain.gain.setTargetAtTime(gain, now, 0.032);
    }
    this.evMotorFilter?.frequency.setTargetAtTime(
      1100 + motion * 2600 + (attackOn ? 550 : 0) + (isRegen ? -250 : 0),
      now,
      0.035,
    );

    // Secondary inverter / straight-cut whine layer (`turbo_whine.wav`)
    if (this.turboChan) {
      const rate = clampNum(
        0.65 + motion * 2.05 + (attackOn ? 0.28 : 0) + (isRegen ? 0.32 : 0),
        0.55,
        2.8,
      );
      const gain =
        speedGate *
        clampNum((isRegen ? 0.28 : throttle * 0.18 + absLoad * 0.16) * (attackOn ? 1.28 : 1.0), 0, 0.42);
      this.turboChan.source.playbackRate.setTargetAtTime(rate, now, 0.028);
      this.turboChan.gain.gain.setTargetAtTime(gain, now, 0.035);
    }
    this.turboFilter?.frequency.setTargetAtTime(850 + motion * 1200, now, 0.04);
  }

  public update(t: CarTelemetry, kerbIntensityOverride?: number): void {
    if (!this.initialized || !this.ctx || !this.active) return;
    const now = this.ctx.currentTime;
    const nowMs = performance.now();
    const dt =
      this.lastUpdateTimeMs > 0 ? Math.min(0.1, (nowMs - this.lastUpdateTimeMs) / 1000) : 0.016;
    this.lastUpdateTimeMs = nowMs;

    const ext = t as unknown as TelemetryWithOptionalKerb;
    const engineKind: EngineKind = ext.engineKind ?? this.currentEngineKind;
    if (engineKind !== this.currentEngineKind) {
      this.setEngineKind(engineKind);
    }

    const maxRpm = Math.max(8000, t.powertrain.maxRpm);
    const rpmBase = engineKind === 'electric' ? 0 : 3800;
    const rpm = Math.max(engineKind === 'electric' ? 0 : 3600, t.powertrain.rpm);
    const rpmNorm = clampNum((rpm - rpmBase) / Math.max(1000, maxRpm - rpmBase), 0, 1);
    const throttle = clampNum(t.throttle, 0, 1);
    const speedKmh = Math.max(0, t.speedKmh);
    const speedFrac = Math.min(speedKmh / 350, 1.15);

    // Auto-trigger real crash sample playback on impact G spike
    if (t.damage && t.damage.lastImpactG > 0.4) {
      this.playCrashImpact(t.damage.lastImpactG);
    }

    // Dispatch to the exact EngineKind sample engine
    if (engineKind === 'electric') {
      this.updateElectricSampleBank(t, rpmNorm, throttle, speedKmh, speedFrac, now);
    } else {
      this.updateCombustionSampleBank(
        engineKind,
        t,
        rpm,
        rpmNorm,
        throttle,
        speedKmh,
        speedFrac,
        dt,
        now,
      );
    }

    this.prevThrottle = throttle;

    // Shared: Real looping tire squeal driven by Pacejka slip (speedKmh > 16 or driven wheelspin)
    let maxSlip = 0;
    let wheelspinActive = false;
    let absTriggered = false;
    let wheelBumpImpulse = 0;
    let wheelKerbFlag = false;

    for (let i = 0; i < 4; i++) {
      const w = ext.wheels[i];
      if (!w) continue;
      if (w.grounded) {
        const slipMetric = Math.abs(w.slipRatio) * 0.95 + Math.abs(w.slipAngleRad) * 1.85;
        if (slipMetric > maxSlip) maxSlip = slipMetric;
        if (w.absActive) absTriggered = true;
        if (w.onKerb || w.surface === 'kerb') wheelKerbFlag = true;
        if (!w.isFront && Math.abs(w.angularVelocity ?? 0) > 28) {
          wheelspinActive = true;
        }
        const compDelta = Math.abs(w.compression - this.prevWheelCompressions[i]);
        if (compDelta > 0.045 && speedKmh > 30) {
          wheelBumpImpulse = Math.max(wheelBumpImpulse, compDelta);
        }
      }
      this.prevWheelCompressions[i] = w.compression;
    }

    const tireGate = speedKmh > 16 || wheelspinActive ? clampNum(speedKmh / 24, 0.35, 1) : 0;
    const chassisScale = engineKind === 'electric' ? 1.2 : 1.0;
    const squealAmt = clampNum((maxSlip - 0.22) * 2.2 + (absTriggered ? 0.28 : 0), 0, 1) * tireGate;
    if (this.tireChan) {
      this.tireChan.source.playbackRate.setTargetAtTime(
        clampNum(0.84 + squealAmt * 0.28 + speedFrac * 0.18, 0.78, 1.38),
        now,
        0.04,
      );
      this.tireChan.gain.gain.setTargetAtTime(squealAmt * 0.34 * chassisScale, now, 0.032);
    }
    this.tireFilter?.frequency.setTargetAtTime(
      1400 + squealAmt * 520 + (absTriggered ? -180 : 0),
      now,
      0.04,
    );

    // Shared: Aerodynamic wind rush (scales with v^2, pitch shifts with Active Aero Z/X)
    const flapOpen = clampNum(t.aero.flapOpenFactor, 0, 1);
    const windAmt = speedFrac * speedFrac;
    this.windLowFilter?.frequency.setTargetAtTime(360 + speedFrac * 920 + flapOpen * 260, now, 0.055);
    this.windLowGain?.gain.setTargetAtTime(windAmt * 0.095 * chassisScale, now, 0.05);
    this.windHighFilter?.frequency.setTargetAtTime(
      1250 + speedFrac * 1850 + flapOpen * 720,
      now,
      0.055,
    );
    this.windHighGain?.gain.setTargetAtTime(
      windAmt * (0.02 + flapOpen * 0.026) * chassisScale,
      now,
      0.05,
    );

    // Shared: Kerb rumble low-frequency thump
    const telemetryKerb =
      typeof ext.kerbIntensity === 'number'
        ? ext.kerbIntensity
        : ext.onKerb || wheelKerbFlag
          ? 0.85
          : 0;
    const heuristicKerb =
      wheelBumpImpulse > 0.055 ? Math.min(0.65, (wheelBumpImpulse - 0.05) * 4.2) : 0;
    const kerbIntensity = Math.max(
      this.manualKerbIntensity,
      kerbIntensityOverride ?? 0,
      telemetryKerb,
      heuristicKerb,
    );
    const kerbActiveAmt = kerbIntensity * Math.min(1, speedKmh / 25);
    this.kerbOsc?.frequency.setTargetAtTime(26 + Math.min(28, speedKmh * 0.14), now, 0.02);
    this.kerbNoiseFilter?.frequency.setTargetAtTime(120 + kerbActiveAmt * 110, now, 0.025);
    this.kerbGain?.gain.setTargetAtTime(kerbActiveAmt * 0.16, now, 0.02);
  }

  public dispose(): void {
    this.disposed = true;
    this.active = false;
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      this.initialized = false;
      this.loadingStarted = false;
      void ctx.close().catch(() => {});
    }
  }
}
