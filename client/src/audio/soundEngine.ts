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

/**
 * Generates a subtle 135 ms stereo exponentially-decayed room/trackside impulse
 * response with gentle high-frequency damping so engines sit in real acoustic space.
 */
function createTracksideImpulseResponse(ctx: AudioContext, durationSec = 0.135): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.pow(1 - t, 2.8);
      // Slight early-reflection bump around 18–35 ms for concrete trackside width
      const refl =
        (i > len * 0.14 && i < len * 0.17) || (i > len * 0.28 && i < len * 0.31) ? 1.45 : 1.0;
      const white = (Math.random() * 2 - 1) * env * refl;
      // Progressive lowpass damping for warm non-metallic decay
      const alpha = 0.34 - t * 0.18;
      lp += alpha * (white - lp);
      data[i] = lp;
    }
  }
  return buffer;
}

/**
 * Gentle analog/tube saturation curve for warm exhaust harmonic glue (zero harsh buzz).
 */
function makeTubeWarmthCurve(drive = 1.65): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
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
 * Mastered Sample-Based Multi-RPM Crossfade Audio Engine (CC0 / CC-BY recorded samples).
 *
 * Features:
 * - Subtle 135 ms stereo trackside `ConvolverNode` reverb (dry ~0.88 / wet ~0.16)
 * - Gentle tube-warmth `WaveShaperNode` soft-clipping & warm exhaust chest EQ
 * - Narrow equal-power band crossfade (outer 28% near midpoints) eliminating hollow flanging
 * - 6 distinct mastered engine voices:
 *   - `v6_hybrid`:  `v8t_*` at `0.90x` + warm lead combustion + subtle `turbo_whine` / MGU-K undertone
 *   - `v8_na`:      `v8t_*` at `1.16x` (`18,000 RPM`), `1.45 kHz +3.2 dB` NA bark, blown-diffuser pops
 *   - `v10_na`:     `v12_*` at `1.16x`, balanced `1.6 kHz` presence (no piercing screech), smooth `7.4 kHz` LP
 *   - `v12_na`:     `v12_*` natural open exhaust with lush chest warmth & overrun crackles
 *   - `v8_biturbo`: `v8t_*` deep muscular `0.66x` (`1,100–8,000 RPM`), `105 Hz +6 dB` V8 rumble,
 *                   meaty twin-turbo boost whistle, crisp DCT *braap*, aggressive deep overrun crackles
 *   - `electric`:   Pure Gen3 Electric Formula — combustion muted, smooth dual-layer inverter/gearbox whine
 * - Real looping `tire_squeal.wav`, randomized `crash_1/2/heavy.wav`, wind rush, kerb rumble,
 *   and pneumatic pit wheel-gun (`playPitWheelGun`).
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Combustion buses (v12 bank shared by v12_na & v10_na; v8t bank for v6_hybrid & v8_biturbo)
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

  // Noise layers (wind rush, kerb rumble, exhaust pops/crackles, pit wheel gun)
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
  private prevBackfire = 0;
  private prevWheelCompressions: number[] = [0, 0, 0, 0];
  private turboSpool = 0;
  private manualKerbIntensity = 0;
  private lastPopTime = 0;
  private lastFlutterTime = 0;
  private lastCrashTime = 0;
  private lastLimiterPopTime = 0;
  private shiftCutUntil = 0;
  private shiftCutDepth = 0.24;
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

      // Master bus: Dry + Subtle 135 ms Stereo Trackside Reverb -> DynamicsCompressor -> Out
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 16;
      compressor.ratio.value = 3.8;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;
      compressor.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;

      const dryGain = ctx.createGain();
      dryGain.gain.value = 0.88;

      const convolver = ctx.createConvolver();
      convolver.buffer = createTracksideImpulseResponse(ctx, 0.135);
      const wetGain = ctx.createGain();
      wetGain.gain.value = 0.16;

      master.connect(dryGain);
      dryGain.connect(compressor);
      master.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(compressor);
      this.masterGain = master;

      const pinkBuf = createNoiseBuffer(ctx, 2.5, true);
      const whiteBuf = createNoiseBuffer(ctx, 2.2, false);
      this.whiteNoiseBuf = whiteBuf;

      // === Combustion Sample Bus (Warm EQ -> Gentle Tube Warmth -> Throttle Lowpass) ===
      const v12BusGain = ctx.createGain();
      v12BusGain.gain.value = 0;
      const v8tBusGain = ctx.createGain();
      v8tBusGain.gain.value = 0;

      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 130;
      lowShelf.gain.value = 4.5;

      const formantPeak = ctx.createBiquadFilter();
      formantPeak.type = 'peaking';
      formantPeak.frequency.value = 1400;
      formantPeak.Q.value = 1.2;
      formantPeak.gain.value = 2.4;

      const airShelf = ctx.createBiquadFilter();
      airShelf.type = 'highshelf';
      airShelf.frequency.value = 3600;
      airShelf.gain.value = 0.6;

      const tubeWarmth = ctx.createWaveShaper();
      tubeWarmth.curve = makeTubeWarmthCurve(1.85);
      tubeWarmth.oversample = '2x';

      const engineLowpass = ctx.createBiquadFilter();
      engineLowpass.type = 'lowpass';
      engineLowpass.frequency.value = 2400;
      engineLowpass.Q.value = 0.72;

      const engineMasterGain = ctx.createGain();
      engineMasterGain.gain.value = 0;

      v12BusGain.connect(lowShelf);
      v8tBusGain.connect(lowShelf);
      lowShelf.connect(formantPeak);
      formantPeak.connect(airShelf);
      airShelf.connect(tubeWarmth);
      tubeWarmth.connect(engineLowpass);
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
      evMotorFilter.frequency.value = 1450;
      evMotorFilter.Q.value = 0.68;
      evMotorFilter.connect(master);
      this.evMotorFilter = evMotorFilter;

      // === Turbo / Inverter Whistle Bus ===
      const turboFilter = ctx.createBiquadFilter();
      turboFilter.type = 'bandpass';
      turboFilter.frequency.value = 1750;
      turboFilter.Q.value = 0.8;
      turboFilter.connect(master);
      this.turboFilter = turboFilter;

      // === Tire Squeal Bus ===
      const tireFilter = ctx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 1520;
      tireFilter.Q.value = 0.78;
      tireFilter.connect(master);
      this.tireFilter = tireFilter;

      // === Aerodynamic Wind Rush (scales with speed^2 + Active Aero pitch shift) ===
      const windLowSrc = ctx.createBufferSource();
      windLowSrc.buffer = whiteBuf;
      windLowSrc.loop = true;
      const windLowFilter = ctx.createBiquadFilter();
      windLowFilter.type = 'bandpass';
      windLowFilter.frequency.value = 400;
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
      windHighFilter.frequency.value = 1450;
      windHighFilter.Q.value = 1.05;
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
      kerbNoiseFilter.Q.value = 1.1;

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

  public setEngineKind(kind: EngineKind): void {
    if (kind === this.currentEngineKind) return;
    this.currentEngineKind = kind;
    this.turboSpool = 0;
    this.downshiftPopCount = 0;
    this.shiftCutUntil = 0;
    this.prevBackfire = 0;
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
    filter.frequency.setValueAtTime((480 + Math.random() * 280) * pitchScale, now);
    filter.Q.value = 1.1;

    const gain = this.ctx.createGain();
    const peak = Math.min(0.24, 0.14 * intensity);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.068 + Math.random() * 0.032);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.11);

    // Warm low exhaust body punch (especially meaty on v8_biturbo AMG-style crackles)
    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(125 * pitchScale, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.065);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(peak * 0.55, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
    thump.connect(tg);
    tg.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.08);
  }

  private playWastegateFlutter(spool: number, deep = false): void {
    if (!this.ctx || !this.masterGain || !this.whiteNoiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastFlutterTime < 0.38) return;
    this.lastFlutterTime = now;

    const pulses = spool > 0.65 ? 4 : 3;
    const baseHz = deep ? 2150 : 2800;
    for (let i = 0; i < pulses; i++) {
      const start = now + i * 0.07;
      const decay = Math.pow(0.66, i) * clampNum(spool, 0, 1);

      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = baseHz - i * 190;
      bp.Q.value = 3.6;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime((deep ? 0.032 : 0.028) * decay, start + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.058);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      src.start(start);
      src.stop(start + 0.068);
    }
  }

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

    if (this.crashBufs.light.length > 0) {
      const idx = Math.floor(Math.random() * this.crashBufs.light.length);
      const buf = this.crashBufs.light[idx];
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.88 + Math.random() * 0.24 - severity * 0.08;
      const g = this.ctx.createGain();
      g.gain.value = 0.35 + severity * 0.55;
      src.connect(g);
      g.connect(this.masterGain);
      src.start(now);
    }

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

    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(102 + severity * 38, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.18 + severity * 0.15);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.001, now);
    subG.gain.linearRampToValueAtTime(0.19 + severity * 0.25, now + 0.005);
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
   * High-RPM pneumatic Formula pit-stop wheel gun burst (*bzzz-bzzz*).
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

      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = this.whiteNoiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200 * b.pitch, start);
      bp.frequency.exponentialRampToValueAtTime(3300 * b.pitch, start + b.dur * 0.45);
      bp.frequency.exponentialRampToValueAtTime(1600 * b.pitch, end);
      bp.Q.value = 3.1;

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.001, start);
      noiseGain.gain.linearRampToValueAtTime(0.17, start + 0.015);
      noiseGain.gain.setValueAtTime(0.15, end - 0.045);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, end);

      noiseSrc.connect(bp);
      bp.connect(noiseGain);
      noiseGain.connect(this.masterGain);
      noiseSrc.start(start);
      noiseSrc.stop(end + 0.02);

      const tone = this.ctx.createOscillator();
      tone.type = 'sawtooth';
      tone.frequency.setValueAtTime(1100 * b.pitch, start);
      tone.frequency.exponentialRampToValueAtTime(1440 * b.pitch, start + b.dur * 0.55);
      tone.frequency.exponentialRampToValueAtTime(740 * b.pitch, end);

      const toneBp = this.ctx.createBiquadFilter();
      toneBp.type = 'bandpass';
      toneBp.frequency.value = 1800 * b.pitch;
      toneBp.Q.value = 2.6;

      const lfo = this.ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = 42;
      const lfoDepth = this.ctx.createGain();
      lfoDepth.gain.value = 0.038;

      const toneGain = this.ctx.createGain();
      toneGain.gain.setValueAtTime(0.056, start);
      toneGain.gain.setValueAtTime(0.052, end - 0.04);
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

  /**
   * Narrow-zone equal-power crossfade across 5 recorded RPM bands:
   * Keeps a single pure sample dominant across ~72% of each band and crossfades
   * ONLY within the outer 28% near each midpoint — eliminates hollow comb-filter flanging!
   */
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
          const span = hi - lo;
          const mid = lo + span * 0.5;
          const fadeHalf = span * 0.14; // 28% total crossfade window centered on midpoint
          if (bankRpm <= mid - fadeHalf) {
            weights[i] = 1;
          } else if (bankRpm >= mid + fadeHalf) {
            weights[i + 1] = 1;
          } else {
            const u = (bankRpm - (mid - fadeHalf)) / (fadeHalf * 2);
            weights[i] = Math.cos(u * Math.PI * 0.5);
            weights[i + 1] = Math.sin(u * Math.PI * 0.5);
          }
          break;
        }
      }
    }

    for (let i = 0; i < count; i++) {
      const ch = channels[i];
      if (!ch) continue;
      const rate = clampNum((bankRpm / BAND_CENTERS[i]) * pitchMult, 0.42, 2.2);
      ch.source.playbackRate.setTargetAtTime(rate, now, 0.018);
      ch.gain.gain.setTargetAtTime(weights[i], now, 0.02);
    }
  }

  private updateCombustionSampleBank(
    kind: 'v6_hybrid' | 'v8_na' | 'v10_na' | 'v12_na' | 'v8_biturbo',
    t: CarTelemetry,
    rpm: number,
    rpmNorm: number,
    throttle: number,
    speedKmh: number,
    speedFrac: number,
    dt: number,
    now: number,
  ): void {
    const maxRpm = Math.max(7000, t.powertrain.maxRpm);
    const throttleDrop = this.prevThrottle - throttle;

    let bankRpm: number;
    let pitchMult: number;
    const useV8Bank = kind === 'v6_hybrid' || kind === 'v8_na' || kind === 'v8_biturbo';

    if (kind === 'v8_na') {
      // 2006–2013 Klasik V8 (18,000 RPM) — crisp high NA bark + blown-diffuser overrun
      bankRpm = 2400 + rpmNorm * 9200;
      pitchMult = 1.16;
    } else if (kind === 'v10_na') {
      // Screaming 2000s F1 V10 — warm balanced presence, zero harsh piercing spike
      bankRpm = 2200 + rpmNorm * 9800;
      pitchMult = 1.16;
    } else if (kind === 'v12_na') {
      // Lush 1990s F1 V12 symphony
      bankRpm = 2200 + rpmNorm * 10200;
      pitchMult = 1.02;
    } else if (kind === 'v8_biturbo') {
      // Deep muscular 4.0L V8 Biturbo GT Safety Car (1,100–8,000 RPM)
      bankRpm = 1800 + rpmNorm * 6800;
      pitchMult = 0.66;
    } else {
      // 2026 Hybrid V6 Turbo — combustion leads cleanly over subtle whine undertones
      bankRpm = 2100 + rpmNorm * 8800;
      pitchMult = 0.90;
    }

    if (useV8Bank) {
      this.v8tBusGain?.gain.setTargetAtTime(1.0, now, 0.04);
      this.v12BusGain?.gain.setTargetAtTime(0, now, 0.04);
      this.applyBandCrossfade(this.v8tChannels, bankRpm, pitchMult, now);
    } else {
      this.v12BusGain?.gain.setTargetAtTime(1.0, now, 0.04);
      this.v8tBusGain?.gain.setTargetAtTime(0, now, 0.04);
      this.applyBandCrossfade(this.v12Channels, bankRpm, pitchMult, now);
    }

    // Mastered warm exhaust EQ per engine voice (no piercing 2.4 kHz screech)
    if (kind === 'v8_na') {
      this.engineLowShelf?.frequency.setTargetAtTime(140, now, 0.04);
      this.engineLowShelf?.gain.setTargetAtTime(3.5, now, 0.04);
      this.engineFormantPeak?.frequency.setTargetAtTime(1450, now, 0.04);
      this.engineFormantPeak?.Q.setTargetAtTime(1.35, now, 0.04);
      this.engineFormantPeak?.gain.setTargetAtTime(3.2, now, 0.04);
      this.engineAirShelf?.gain.setTargetAtTime(0.8, now, 0.04);
    } else if (kind === 'v10_na') {
      this.engineLowShelf?.frequency.setTargetAtTime(130, now, 0.04);
      this.engineLowShelf?.gain.setTargetAtTime(4.5, now, 0.04);
      this.engineFormantPeak?.frequency.setTargetAtTime(1600, now, 0.04);
      this.engineFormantPeak?.Q.setTargetAtTime(1.2, now, 0.04);
      this.engineFormantPeak?.gain.setTargetAtTime(2.8, now, 0.04);
      this.engineAirShelf?.gain.setTargetAtTime(1.0, now, 0.04);
    } else if (kind === 'v12_na') {
      this.engineLowShelf?.frequency.setTargetAtTime(130, now, 0.04);
      this.engineLowShelf?.gain.setTargetAtTime(4.8, now, 0.04);
      this.engineFormantPeak?.frequency.setTargetAtTime(1320, now, 0.04);
      this.engineFormantPeak?.Q.setTargetAtTime(1.15, now, 0.04);
      this.engineFormantPeak?.gain.setTargetAtTime(2.6, now, 0.04);
      this.engineAirShelf?.gain.setTargetAtTime(0.6, now, 0.04);
    } else if (kind === 'v8_biturbo') {
      this.engineLowShelf?.frequency.setTargetAtTime(105, now, 0.04);
      this.engineLowShelf?.gain.setTargetAtTime(6.0, now, 0.04);
      this.engineFormantPeak?.frequency.setTargetAtTime(340, now, 0.04);
      this.engineFormantPeak?.Q.setTargetAtTime(0.95, now, 0.04);
      this.engineFormantPeak?.gain.setTargetAtTime(3.2, now, 0.04);
      this.engineAirShelf?.gain.setTargetAtTime(-1.0, now, 0.04);
    } else {
      this.engineLowShelf?.frequency.setTargetAtTime(130, now, 0.04);
      this.engineLowShelf?.gain.setTargetAtTime(4.5, now, 0.04);
      this.engineFormantPeak?.frequency.setTargetAtTime(460, now, 0.04);
      this.engineFormantPeak?.Q.setTargetAtTime(1.0, now, 0.04);
      this.engineFormantPeak?.gain.setTargetAtTime(2.4, now, 0.04);
      this.engineAirShelf?.gain.setTargetAtTime(0.2, now, 0.04);
    }

    // Sync exhaust pop burst tightly with live 3D backfire signal from powertrain
    const backfire = (t.powertrain as { exhaustBackfire?: number }).exhaustBackfire ?? 0;
    if (backfire > 0.35 && this.prevBackfire <= 0.35) {
      const bfPitch =
        kind === 'v8_biturbo'
          ? 0.64
          : kind === 'v8_na'
            ? 1.06
            : kind === 'v10_na'
              ? 1.16
              : kind === 'v12_na'
                ? 1.0
                : 0.9;
      this.playExhaustPop(0.7 + backfire * 0.45, bfPitch);
    }
    this.prevBackfire = backfire;

    // Gear shifts: crisp upshift ignition cut / braap + downshift exhaust crackle
    const gear = t.powertrain.gear;
    if (gear !== this.prevGear) {
      if (gear > this.prevGear && gear >= 2) {
        if (kind === 'v8_biturbo') {
          this.shiftCutUntil = now + 0.064;
          this.shiftCutDepth = 0.28;
          this.playExhaustPop(1.05, 0.68);
        } else if (kind === 'v8_na') {
          // Rapid 40 ms pneumatic seamless-shift crack
          this.shiftCutUntil = now + 0.04;
          this.shiftCutDepth = 0.18;
          this.playExhaustPop(0.95, 1.08);
        } else if (kind === 'v10_na') {
          this.shiftCutUntil = now + 0.044;
          this.shiftCutDepth = 0.22;
          this.playExhaustPop(0.84, 1.16);
        } else if (kind === 'v12_na') {
          this.shiftCutUntil = now + 0.056;
          this.shiftCutDepth = 0.22;
          this.playExhaustPop(0.9, 1.0);
        } else {
          this.shiftCutUntil = now + 0.05;
          this.shiftCutDepth = 0.22;
          this.playExhaustPop(0.88, 0.88);
        }
      } else if (gear < this.prevGear && gear >= 1 && speedKmh > 40) {
        this.shiftCutUntil = now + 0.036;
        this.shiftCutDepth = 0.48;
        if (kind === 'v8_biturbo') {
          this.playExhaustPop(1.15, 0.62);
          this.downshiftPopCount = 4;
          this.nextDownshiftPopTime = now + 0.068;
        } else if (kind === 'v8_na') {
          this.playExhaustPop(1.05, 1.06);
          this.downshiftPopCount = 3;
          this.nextDownshiftPopTime = now + 0.058;
        } else {
          this.playExhaustPop(0.96, kind === 'v10_na' ? 1.18 : 1.02);
          this.downshiftPopCount = kind === 'v12_na' ? 3 : 2;
          this.nextDownshiftPopTime = now + 0.072;
        }
      }
      this.prevGear = gear;
    }

    // Overrun / lift-off crackles (blown-diffuser v8_na & deep AMG v8_biturbo)
    if (throttleDrop > 0.24 && rpmNorm > 0.36 && speedKmh > 35) {
      if (kind === 'v8_biturbo') {
        this.playExhaustPop(1.1, 0.64);
        this.downshiftPopCount = Math.max(this.downshiftPopCount, 4);
        this.nextDownshiftPopTime = now + 0.062;
      } else if (kind === 'v8_na') {
        this.playExhaustPop(1.02, 1.05);
        this.downshiftPopCount = Math.max(this.downshiftPopCount, 4);
        this.nextDownshiftPopTime = now + 0.052;
      } else if (kind !== 'v6_hybrid') {
        this.playExhaustPop(0.78, kind === 'v10_na' ? 1.12 : 0.98);
        this.downshiftPopCount = Math.max(this.downshiftPopCount, kind === 'v12_na' ? 2 : 1);
        this.nextDownshiftPopTime = now + 0.068;
      }
    }

    if (this.downshiftPopCount > 0 && now >= this.nextDownshiftPopTime) {
      if (throttle < 0.32) {
        const pitch =
          kind === 'v8_biturbo'
            ? 0.58 + Math.random() * 0.2
            : kind === 'v8_na'
              ? 0.96 + Math.random() * 0.22
              : (kind === 'v10_na' ? 1.1 : 0.95) + Math.random() * 0.18;
        this.playExhaustPop(
          kind === 'v8_biturbo' || kind === 'v8_na' ? 0.85 : 0.62,
          pitch,
        );
      }
      this.downshiftPopCount -= 1;
      this.nextDownshiftPopTime =
        now + (kind === 'v8_na' ? 0.055 : kind === 'v8_biturbo' ? 0.065 : 0.072) + Math.random() * 0.04;
    }

    // Rev limiter stutter
    let cutMult = now < this.shiftCutUntil ? this.shiftCutDepth : 1.0;
    const limiterActive = t.powertrain.limiterActive || rpm >= maxRpm * 0.992;
    if (limiterActive && throttle > 0.25) {
      const stutterHz = kind === 'v10_na' ? 32 : kind === 'v8_na' ? 30 : kind === 'v8_biturbo' ? 21 : 27;
      if (Math.sin(now * Math.PI * 2 * stutterHz) > 0.2) {
        cutMult *= 0.28;
      }
      if (now - this.lastLimiterPopTime > 0.09) {
        this.lastLimiterPopTime = now;
        this.playExhaustPop(
          0.74,
          kind === 'v8_biturbo' ? 0.68 : kind === 'v8_na' ? 1.08 : kind === 'v10_na' ? 1.18 : 1.0,
        );
      }
    }

    // Warm smooth lowpass ceiling + exhilarating throttle-load dynamic punch
    const lpOff =
      kind === 'v10_na'
        ? 1480
        : kind === 'v8_na'
          ? 1380
          : kind === 'v12_na'
            ? 1320
            : kind === 'v8_biturbo'
              ? 860
              : 940;
    const lpFull =
      kind === 'v10_na'
        ? 7400
        : kind === 'v8_na'
          ? 7350
          : kind === 'v12_na'
            ? 7000
            : kind === 'v8_biturbo'
              ? 5600
              : 6500;
    this.engineLowpass?.frequency.setTargetAtTime(
      Math.min(lpFull, lpOff + (lpFull - lpOff) * Math.pow(throttle, 0.7) + rpmNorm * 720),
      now,
      0.028,
    );

    const baseAmp =
      kind === 'v8_biturbo'
        ? 0.58
        : kind === 'v8_na'
          ? 0.52
          : kind === 'v6_hybrid'
            ? 0.54
            : kind === 'v12_na'
              ? 0.52
              : 0.5;
    const engineAmp =
      baseAmp * (0.5 + Math.pow(throttle, 0.85) * 0.64 + rpmNorm * 0.24) * cutMult;
    this.engineMasterGain?.gain.setTargetAtTime(engineAmp, now, 0.022);

    // Turbo whine & MGU-K undertones (tasteful realistic levels — combustion leads!)
    if (kind === 'v6_hybrid' || kind === 'v8_biturbo') {
      const targetSpool = clampNum(throttle * (0.28 + rpmNorm * 0.72) * 1.12, 0, 1);
      const spoolRate = targetSpool > this.turboSpool ? 2.5 : 1.35;
      this.turboSpool += (targetSpool - this.turboSpool) * Math.min(1, dt * spoolRate);
      if (throttleDrop > 0.24 && this.turboSpool > 0.36 && speedKmh > 35) {
        this.playWastegateFlutter(this.turboSpool, kind === 'v8_biturbo');
      }

      if (this.turboChan) {
        const rateBase = kind === 'v8_biturbo' ? 0.58 : 0.72;
        const rateSpan = kind === 'v8_biturbo' ? 0.92 : 1.15;
        const maxGain = kind === 'v8_biturbo' ? 0.075 : 0.062;
        this.turboChan.source.playbackRate.setTargetAtTime(
          clampNum(rateBase + this.turboSpool * rateSpan + rpmNorm * 0.22, 0.5, 2.1),
          now,
          0.045,
        );
        this.turboChan.gain.gain.setTargetAtTime(
          Math.max(0, this.turboSpool - 0.16) * maxGain,
          now,
          0.045,
        );
      }
      this.turboFilter?.frequency.setTargetAtTime(
        (kind === 'v8_biturbo' ? 1280 : 1550) + this.turboSpool * 650,
        now,
        0.045,
      );

      if (kind === 'v6_hybrid' && this.evMotorChan) {
        const mgukKw = t.powertrain.mgukPowerKw;
        const mgukNorm = Math.min(Math.abs(mgukKw) / 350, 1);
        const isRegen = mgukKw < -5;
        this.evMotorChan.source.playbackRate.setTargetAtTime(
          clampNum(0.62 + speedFrac * 1.18 + (isRegen ? 0.18 : 0), 0.5, 2.15),
          now,
          0.04,
        );
        this.evMotorChan.gain.gain.setTargetAtTime(
          mgukNorm * (t.powertrain.overtakeEngaged ? 0.08 : isRegen ? 0.06 : 0.05),
          now,
          0.045,
        );
        this.evMotorFilter?.frequency.setTargetAtTime(1350 + speedFrac * 1150, now, 0.045);
      } else {
        this.evMotorChan?.gain.gain.setTargetAtTime(0, now, 0.035);
      }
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
    this.engineMasterGain?.gain.setTargetAtTime(0, now, 0.03);
    this.v12BusGain?.gain.setTargetAtTime(0, now, 0.03);
    this.v8tBusGain?.gain.setTargetAtTime(0, now, 0.03);

    const kw = t.powertrain.mgukPowerKw || t.powertrain.totalPowerKw;
    const absLoad = clampNum(Math.abs(kw) / 350, 0, 1.25);
    const isRegen = kw < -8 || (t.brake > 0.12 && throttle < 0.08 && speedKmh > 18);
    const attackOn = t.powertrain.overtakeEngaged || t.powertrain.ersMode === 'attack';
    const motion = Math.max(speedFrac, rpmNorm * 0.85);
    const speedGate = clampNum(speedKmh / 10, 0, 1);

    if (this.evMotorChan) {
      const rate = clampNum(
        0.55 + motion * 1.85 + (attackOn ? 0.2 : 0) + (isRegen ? -0.16 : 0),
        0.5,
        2.5,
      );
      const gain =
        clampNum(0.12 * speedGate + absLoad * 0.28 + throttle * 0.18, 0, 0.5) *
        (attackOn ? 1.18 : 1.0) *
        (0.28 + speedGate * 0.72);
      this.evMotorChan.source.playbackRate.setTargetAtTime(rate, now, 0.025);
      this.evMotorChan.gain.gain.setTargetAtTime(gain, now, 0.032);
    }
    this.evMotorFilter?.frequency.setTargetAtTime(
      980 + motion * 2100 + (attackOn ? 420 : 0) + (isRegen ? -200 : 0),
      now,
      0.035,
    );

    if (this.turboChan) {
      const rate = clampNum(
        0.62 + motion * 1.85 + (attackOn ? 0.24 : 0) + (isRegen ? 0.28 : 0),
        0.55,
        2.5,
      );
      const gain =
        speedGate *
        clampNum((isRegen ? 0.22 : throttle * 0.14 + absLoad * 0.12) * (attackOn ? 1.2 : 1.0), 0, 0.32);
      this.turboChan.source.playbackRate.setTargetAtTime(rate, now, 0.028);
      this.turboChan.gain.gain.setTargetAtTime(gain, now, 0.035);
    }
    this.turboFilter?.frequency.setTargetAtTime(1050 + motion * 1100, now, 0.04);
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

    const maxRpm = Math.max(6000, t.powertrain.maxRpm);
    const rpmBase =
      engineKind === 'electric' ? 0 : engineKind === 'v8_biturbo' ? 1100 : 3800;
    const rpm = Math.max(rpmBase, t.powertrain.rpm);
    const rpmNorm = clampNum((rpm - rpmBase) / Math.max(1000, maxRpm - rpmBase), 0, 1);
    const throttle = clampNum(t.throttle, 0, 1);
    const speedKmh = Math.max(0, t.speedKmh);
    const speedFrac = Math.min(speedKmh / 350, 1.15);

    if (t.damage && t.damage.lastImpactG > 0.4) {
      this.playCrashImpact(t.damage.lastImpactG);
    }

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

    // Shared: Real looping tire squeal driven by Pacejka slip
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
    const chassisScale = engineKind === 'electric' ? 1.15 : 1.0;
    const squealAmt = clampNum((maxSlip - 0.22) * 2.2 + (absTriggered ? 0.28 : 0), 0, 1) * tireGate;
    if (this.tireChan) {
      this.tireChan.source.playbackRate.setTargetAtTime(
        clampNum(0.84 + squealAmt * 0.26 + speedFrac * 0.16, 0.78, 1.32),
        now,
        0.04,
      );
      this.tireChan.gain.gain.setTargetAtTime(squealAmt * 0.3 * chassisScale, now, 0.032);
    }
    this.tireFilter?.frequency.setTargetAtTime(
      1380 + squealAmt * 460 + (absTriggered ? -160 : 0),
      now,
      0.04,
    );

    // Shared: Aerodynamic wind rush (scales with v^2, pitch shifts with Active Aero Z/X)
    const flapOpen = clampNum(t.aero.flapOpenFactor, 0, 1);
    const windAmt = speedFrac * speedFrac;
    this.windLowFilter?.frequency.setTargetAtTime(360 + speedFrac * 880 + flapOpen * 240, now, 0.055);
    this.windLowGain?.gain.setTargetAtTime(windAmt * 0.088 * chassisScale, now, 0.05);
    this.windHighFilter?.frequency.setTargetAtTime(
      1200 + speedFrac * 1700 + flapOpen * 650,
      now,
      0.055,
    );
    this.windHighGain?.gain.setTargetAtTime(
      windAmt * (0.018 + flapOpen * 0.022) * chassisScale,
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
