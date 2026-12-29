import type { CarTelemetry, Quat, Vec3 } from '@apex/shared';
import type { AiCarState } from './aiDriver.js';

export interface ReplayPlayerFrame {
  pos: Vec3;
  quat: Quat;
  speedKmh: number;
  gear: number;
  rpm: number;
  steerRad: number;
  wheelSpin: number;
  aeroFlap: number;
  throttle: number;
  brake: number;
}

export interface ReplayAiFrame {
  pos: Vec3;
  quat: Quat;
  steerRad: number;
  wheelSpin: number;
}

export interface ReplayFrame {
  t: number;
  player: ReplayPlayerFrame;
  ai: ReplayAiFrame[];
}

const MAX_REPLAY_FRAMES = 5400; // 3 minutes at 30 Hz
const RECORD_INTERVAL_SEC = 1 / 30;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
  };
}

function slerpQuat(a: Quat, b: Quat, t: number): Quat {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cosHalf = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cosHalf < 0) {
    cosHalf = -cosHalf;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cosHalf >= 0.9995) {
    const x = lerp(a.x, bx, t);
    const y = lerp(a.y, by, t);
    const z = lerp(a.z, bz, t);
    const w = lerp(a.w, bw, t);
    const inv = 1 / (Math.hypot(x, y, z, w) || 1);
    return { x: x * inv, y: y * inv, z: z * inv, w: w * inv };
  }
  const halfAngle = Math.acos(Math.min(1, cosHalf));
  const sinHalf = Math.sqrt(1 - cosHalf * cosHalf);
  const wA = Math.sin((1 - t) * halfAngle) / sinHalf;
  const wB = Math.sin(t * halfAngle) / sinHalf;
  return {
    x: a.x * wA + bx * wB,
    y: a.y * wA + by * wB,
    z: a.z * wA + bz * wB,
    w: a.w * wA + bw * wB,
  };
}

function interpolatePair(a: ReplayFrame, b: ReplayFrame, timeSec: number): ReplayFrame {
  const span = Math.max(1e-5, b.t - a.t);
  const f = Math.max(0, Math.min(1, (timeSec - a.t) / span));

  const aiCount = Math.min(a.ai.length, b.ai.length);
  const ai: ReplayAiFrame[] = [];
  for (let i = 0; i < aiCount; i++) {
    ai.push({
      pos: lerpVec3(a.ai[i].pos, b.ai[i].pos, f),
      quat: slerpQuat(a.ai[i].quat, b.ai[i].quat, f),
      steerRad: lerp(a.ai[i].steerRad, b.ai[i].steerRad, f),
      wheelSpin: lerp(a.ai[i].wheelSpin, b.ai[i].wheelSpin, f),
    });
  }

  return {
    t: timeSec,
    player: {
      pos: lerpVec3(a.player.pos, b.player.pos, f),
      quat: slerpQuat(a.player.quat, b.player.quat, f),
      speedKmh: lerp(a.player.speedKmh, b.player.speedKmh, f),
      gear: f < 0.5 ? a.player.gear : b.player.gear,
      rpm: lerp(a.player.rpm, b.player.rpm, f),
      steerRad: lerp(a.player.steerRad, b.player.steerRad, f),
      wheelSpin: lerp(a.player.wheelSpin, b.player.wheelSpin, f),
      aeroFlap: lerp(a.player.aeroFlap, b.player.aeroFlap, f),
      throttle: lerp(a.player.throttle, b.player.throttle, f),
      brake: lerp(a.player.brake, b.player.brake, f),
    },
    ai,
  };
}

function sampleFromList(frames: readonly ReplayFrame[], timeSec: number): ReplayFrame | null {
  const n = frames.length;
  if (n === 0) return null;
  if (n === 1 || timeSec <= frames[0].t) return frames[0];
  if (timeSec >= frames[n - 1].t) return frames[n - 1];

  // Binary search bracket
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= timeSec) lo = mid;
    else hi = mid;
  }
  return interpolatePair(frames[lo], frames[hi], timeSec);
}

export class ReplayRecorder {
  private frames: ReplayFrame[] = [];
  private currentLapFrames: ReplayFrame[] = [];
  private bestLapFrames: ReplayFrame[] = [];
  private bestLapTimeSec: number | null = null;
  private accumSec = 0;
  private sessionTimeSec = 0;

  public reset(): void {
    this.frames = [];
    this.currentLapFrames = [];
    this.bestLapFrames = [];
    this.bestLapTimeSec = null;
    this.accumSec = 0;
    this.sessionTimeSec = 0;
  }

  public record(
    dt: number,
    lapTimeSec: number,
    telemetry: CarTelemetry,
    aiCars: readonly AiCarState[],
  ): void {
    this.sessionTimeSec += dt;
    this.accumSec += dt;
    if (this.accumSec < RECORD_INTERVAL_SEC) return;
    this.accumSec %= RECORD_INTERVAL_SEC;

    const frame: ReplayFrame = {
      t: this.sessionTimeSec,
      player: {
        pos: { ...telemetry.position },
        quat: { ...telemetry.rotation },
        speedKmh: telemetry.speedKmh,
        gear: telemetry.powertrain.gear,
        rpm: telemetry.powertrain.rpm,
        steerRad: telemetry.steerAngleRad,
        wheelSpin: telemetry.wheels[0].rotationAngle,
        aeroFlap: telemetry.aero.flapOpenFactor,
        throttle: telemetry.throttle,
        brake: telemetry.brake,
      },
      ai: aiCars.map((c) => ({
        pos: { x: c.position.x, y: c.position.y, z: c.position.z },
        quat: { x: c.orientation.x, y: c.orientation.y, z: c.orientation.z, w: c.orientation.w },
        steerRad: c.steerAngleRad,
        wheelSpin: c.wheelRot,
      })),
    };

    this.frames.push(frame);
    if (this.frames.length > MAX_REPLAY_FRAMES) {
      this.frames.shift();
    }

    // Store lap-relative ghost frame
    this.currentLapFrames.push({
      t: lapTimeSec,
      player: frame.player,
      ai: [],
    });
    if (this.currentLapFrames.length > 3600) {
      this.currentLapFrames.shift();
    }
  }

  public onLapCompleted(lapTimeSec: number): void {
    if (lapTimeSec > 12 && this.currentLapFrames.length > 10) {
      if (this.bestLapTimeSec === null || lapTimeSec < this.bestLapTimeSec) {
        this.bestLapTimeSec = lapTimeSec;
        this.bestLapFrames = this.currentLapFrames.slice();
      }
    }
    this.currentLapFrames = [];
  }

  public getStartTime(): number {
    return this.frames[0]?.t ?? 0;
  }

  public getEndTime(): number {
    return this.frames[this.frames.length - 1]?.t ?? 0;
  }

  public getDuration(): number {
    if (this.frames.length < 2) return 0;
    return this.frames[this.frames.length - 1].t - this.frames[0].t;
  }

  public hasBestLapGhost(): boolean {
    return this.bestLapFrames.length >= 10;
  }

  public sampleInterpolated(timeSec: number): ReplayFrame | null {
    return sampleFromList(this.frames, timeSec);
  }

  public sampleGhost(lapTimeSec: number): ReplayFrame | null {
    return sampleFromList(this.bestLapFrames, lapTimeSec);
  }
}
