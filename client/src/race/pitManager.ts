import {
  type BuiltCircuit,
  type CarTelemetry,
  type TireCompound,
  projectOntoCircuit,
} from '@apex/shared';
import type { PitBoxInfo } from '../render/trackRenderer.js';

export type PitPhase = 'track' | 'approaching' | 'in_pit_lane' | 'servicing' | 'exiting';

export const TIRE_COMPOUND_ORDER: readonly TireCompound[] = ['soft', 'medium', 'hard', 'inter', 'wet'];

export const TIRE_COMPOUND_META: Record<
  TireCompound,
  { code: string; labelTr: string; color: string }
> = {
  soft: { code: 'S', labelTr: 'YUMUŞAK', color: '#e10600' },
  medium: { code: 'M', labelTr: 'ORTA', color: '#f5b700' },
  hard: { code: 'H', labelTr: 'SERT', color: '#e5e7eb' },
  inter: { code: 'I', labelTr: 'ARA', color: '#22c55e' },
  wet: { code: 'W', labelTr: 'YAĞMUR', color: '#38bdf8' },
};

export interface PitSnapshot {
  phase: PitPhase;
  pitLimiterActive: boolean;
  nextCompound: TireCompound;
  serviceElapsedSec: number;
  serviceTotalSec: number;
  repairingDamage: boolean;
  greenGoTimer: number;
  pitRequested: boolean;
}

export interface PitManagerCallbacks {
  onLockToBox: (pitBox: PitBoxInfo) => void;
  onPlayWheelGun: () => void;
  onPitCrewState: (active: boolean, progress01: number) => void;
  onCompleteService: (compound: TireCompound, repairDamage: boolean, refuelKg: number) => void;
}

export class PitManager {
  private phase: PitPhase = 'track';
  private nextCompound: TireCompound = 'soft';
  private pitRequested = false;
  private pitLimiterManual = false;
  private serviceElapsedSec = 0;
  private serviceTotalSec = 2.4;
  private repairingDamage = false;
  private gun1Fired = false;
  private gun2Fired = false;
  private gun3Fired = false;
  private greenGoTimer = 0;
  private pitExitCooldown = 0;

  public reset(initialCompound: TireCompound = 'soft'): void {
    this.phase = 'track';
    this.nextCompound = initialCompound;
    this.pitRequested = false;
    this.pitLimiterManual = false;
    this.serviceElapsedSec = 0;
    this.serviceTotalSec = 2.4;
    this.repairingDamage = false;
    this.gun1Fired = false;
    this.gun2Fired = false;
    this.gun3Fired = false;
    this.greenGoTimer = 0;
    this.pitExitCooldown = 0;
  }

  public getNextCompound(): TireCompound {
    return this.nextCompound;
  }

  public cycleNextCompound(): TireCompound {
    const idx = TIRE_COMPOUND_ORDER.indexOf(this.nextCompound);
    this.nextCompound = TIRE_COMPOUND_ORDER[(idx + 1) % TIRE_COMPOUND_ORDER.length];
    return this.nextCompound;
  }

  public isServicing(): boolean {
    return this.phase === 'servicing';
  }

  public isPitLimiterActive(): boolean {
    return (
      this.pitLimiterManual ||
      this.phase === 'in_pit_lane' ||
      this.phase === 'servicing' ||
      this.phase === 'exiting'
    );
  }

  public requestPit(
    circuit: BuiltCircuit | null,
    telemetry: CarTelemetry,
    pitBox: PitBoxInfo | null,
    callbacks: PitManagerCallbacks,
  ): void {
    if (!circuit || !pitBox) return;
    if (this.phase === 'servicing') return;

    // Toggle pit limiter if already exiting
    if (this.phase === 'exiting') {
      this.phase = 'track';
      this.pitLimiterManual = false;
      this.pitRequested = false;
      return;
    }

    // Cancel pit request if already approaching
    if (this.phase === 'approaching' && this.pitRequested) {
      this.pitRequested = false;
      this.pitLimiterManual = false;
      this.phase = 'track';
      return;
    }

    const proj = projectOntoCircuit(circuit, telemetry.position);
    const len = circuit.lengthMeters;
    let ds = Math.abs(proj.s - pitBox.boxS);
    ds = Math.min(ds, len - ds);

    const dx = telemetry.position.x - pitBox.boxPos.x;
    const dz = telemetry.position.z - pitBox.boxPos.z;
    const distToBox = Math.hypot(dx, dz);

    // If on the main straight near the pit box or slow/stopped near it, guide straight into service!
    if (distToBox < 42 || (ds < 140 && telemetry.speedKmh < 55) || (ds < 95 && this.pitLimiterManual)) {
      this.beginService(telemetry, pitBox, callbacks);
      return;
    }

    // Otherwise arm pit approach & activate 80 km/h pit limiter
    this.pitRequested = true;
    this.pitLimiterManual = true;
    this.phase = 'approaching';
  }

  private beginService(
    telemetry: CarTelemetry,
    pitBox: PitBoxInfo,
    callbacks: PitManagerCallbacks,
  ): void {
    const d = telemetry.damage;
    const needsRepair =
      d.frontWing < 0.85 ||
      d.rearWing < 0.85 ||
      d.frontWingDetached ||
      d.rearWingDetached ||
      d.wheelDetached.some(Boolean);

    this.phase = 'servicing';
    this.pitRequested = false;
    this.pitLimiterManual = true;
    this.serviceElapsedSec = 0;
    this.repairingDamage = needsRepair;
    this.serviceTotalSec = needsRepair ? 5.0 : 2.4;
    this.gun1Fired = false;
    this.gun2Fired = false;
    this.gun3Fired = false;

    callbacks.onLockToBox(pitBox);
    callbacks.onPitCrewState(true, 0.02);
  }

  public update(
    dt: number,
    circuit: BuiltCircuit | null,
    telemetry: CarTelemetry,
    pitBox: PitBoxInfo | null,
    callbacks: PitManagerCallbacks,
  ): PitSnapshot {
    if (!circuit || !pitBox) {
      return this.getSnapshot();
    }

    if (this.pitExitCooldown > 0) {
      this.pitExitCooldown -= dt;
    }

    if (this.phase === 'servicing') {
      this.serviceElapsedSec += dt;
      const p01 = Math.max(0, Math.min(1, this.serviceElapsedSec / this.serviceTotalSec));
      callbacks.onLockToBox(pitBox);
      callbacks.onPitCrewState(true, p01);

      if (!this.gun1Fired && this.serviceElapsedSec >= 0.35) {
        this.gun1Fired = true;
        callbacks.onPlayWheelGun();
      }
      if (!this.gun2Fired && this.serviceElapsedSec >= 1.35) {
        this.gun2Fired = true;
        callbacks.onPlayWheelGun();
      }
      if (this.repairingDamage && !this.gun3Fired && this.serviceElapsedSec >= 2.95) {
        this.gun3Fired = true;
        callbacks.onPlayWheelGun();
      }

      if (this.serviceElapsedSec >= this.serviceTotalSec) {
        callbacks.onCompleteService(this.nextCompound, this.repairingDamage, 35);
        callbacks.onPitCrewState(true, 0.96);
        this.phase = 'exiting';
        this.greenGoTimer = 1.6;
        this.pitExitCooldown = 6.0;
      }
      return this.getSnapshot();
    }

    if (this.phase === 'exiting') {
      this.greenGoTimer -= dt;
      if (this.greenGoTimer <= 0) {
        this.phase = 'track';
        this.pitLimiterManual = false;
        callbacks.onPitCrewState(false, 0);
      } else {
        callbacks.onPitCrewState(true, 0.98);
      }
      return this.getSnapshot();
    }

    // Track proximity detection for natural pit-shoulder entry
    const proj = projectOntoCircuit(circuit, telemetry.position);
    const len = circuit.lengthMeters;
    let ds = Math.abs(proj.s - pitBox.boxS);
    ds = Math.min(ds, len - ds);

    // Check dedicated Pit Lane window (entryS -> boxS -> exitS) on pitSide
    const sideSign = Math.sign(pitBox.lateralOffset) || 1;
    const onPitSide = proj.lateralOffset * sideSign > proj.sample.roadWidth * 0.36;
    const inPitWindow = (() => {
      if (pitBox.entryS <= pitBox.exitS) {
        return proj.s >= pitBox.entryS && proj.s <= pitBox.exitS;
      }
      return proj.s >= pitBox.entryS || proj.s <= pitBox.exitS;
    })();
    const distToBox = Math.hypot(
      telemetry.position.x - pitBox.boxPos.x,
      telemetry.position.z - pitBox.boxPos.z,
    );

    if (this.pitExitCooldown <= 0) {
      if (onPitSide && inPitWindow) {
        this.phase = 'in_pit_lane';
        if (distToBox < 14 && telemetry.speedKmh < 75) {
          this.beginService(telemetry, pitBox, callbacks);
        }
      } else if (this.pitRequested && distToBox < 30) {
        this.beginService(telemetry, pitBox, callbacks);
      } else if (!this.pitRequested) {
        this.phase = 'track';
      }
    }

    callbacks.onPitCrewState(false, 0);
    return this.getSnapshot();
  }

  public getSnapshot(): PitSnapshot {
    return {
      phase: this.phase,
      pitLimiterActive: this.isPitLimiterActive(),
      nextCompound: this.nextCompound,
      serviceElapsedSec: this.serviceElapsedSec,
      serviceTotalSec: this.serviceTotalSec,
      repairingDamage: this.repairingDamage,
      greenGoTimer: this.greenGoTimer,
      pitRequested: this.pitRequested,
    };
  }
}
