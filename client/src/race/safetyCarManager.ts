import * as THREE from 'three';
import {
  type BuiltCircuit,
  sampleCircuitAtDistance,
} from '@apex/shared';
import { SafetyCarMesh } from '../render/safetyCarMesh.js';

export type SafetyCarPhase = 'off' | 'active' | 'ending';

export interface SafetyCarSnapshot {
  phase: SafetyCarPhase;
  bannerText: string | null;
  speedLimitMs: number;
  s: number;
}

const SC_PACE_MS = 135 / 3.6; // 135 km/h
const SC_DURATION_SEC = 18.0;
const SC_ENDING_SEC = 3.5;

export class SafetyCarManager {
  private readonly scene: THREE.Scene;
  private mesh: SafetyCarMesh | null = null;
  private phase: SafetyCarPhase = 'off';
  private timerSec = 0;
  private s = 0;
  private wheelSpin = 0;
  private lastDeployedLap = -99;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public reset(): void {
    this.phase = 'off';
    this.timerSec = 0;
    this.s = 0;
    this.wheelSpin = 0;
    this.lastDeployedLap = -99;
    if (this.mesh) {
      this.mesh.root.visible = false;
      this.mesh.updateLights(0, false);
    }
  }

  public tryDeploy(
    circuit: BuiltCircuit | null,
    currentLap: number,
    leaderS: number,
    onRadioMessage?: (msg: string) => void,
  ): boolean {
    if (!circuit || this.phase !== 'off') return false;
    if (currentLap - this.lastDeployedLap < 2) return false;

    if (!this.mesh) {
      this.mesh = new SafetyCarMesh();
      this.scene.add(this.mesh.root);
    }

    this.phase = 'active';
    this.timerSec = 0;
    this.lastDeployedLap = currentLap;
    this.s = (leaderS + 55) % circuit.lengthMeters;
    this.mesh.root.visible = true;
    onRadioMessage?.('Büyük kaza! Güvenlik aracı piste çıktı. Sollama yasak, hızını düşür.');
    return true;
  }

  public update(
    dt: number,
    circuit: BuiltCircuit | null,
    onRadioMessage?: (msg: string) => void,
  ): SafetyCarSnapshot {
    if (!circuit || this.phase === 'off' || !this.mesh) {
      return { phase: 'off', bannerText: null, speedLimitMs: 999, s: 0 };
    }

    this.timerSec += dt;
    const ds = SC_PACE_MS * dt;
    this.s = (this.s + ds) % circuit.lengthMeters;
    this.wheelSpin += (SC_PACE_MS / 0.35) * dt;

    const sample = sampleCircuitAtDistance(circuit, this.s);
    const yawRad = Math.atan2(-sample.tangent.x, -sample.tangent.z);
    this.mesh.syncPose(
      { x: sample.pos.x, y: sample.pos.y + 0.08, z: sample.pos.z },
      yawRad,
      this.wheelSpin,
      Math.max(-0.25, Math.min(0.25, -sample.curvature * 3.0)),
    );
    this.mesh.updateLights(dt, this.phase === 'active');

    if (this.phase === 'active' && this.timerSec >= SC_DURATION_SEC) {
      this.phase = 'ending';
      this.timerSec = 0;
      onRadioMessage?.('Güvenlik aracı bu tur pite giriyor. Yeniden starta hazırlan!');
    } else if (this.phase === 'ending' && this.timerSec >= SC_ENDING_SEC) {
      this.phase = 'off';
      this.mesh.root.visible = false;
      this.mesh.updateLights(0, false);
      return { phase: 'off', bannerText: null, speedLimitMs: 999, s: 0 };
    }

    const bannerText =
      this.phase === 'active'
        ? 'GÜVENLİK ARACI — SOLLAMA YASAK'
        : 'GÜVENLİK ARACI PİTE GİRİYOR — YENİDEN START!';

    return {
      phase: this.phase,
      bannerText,
      speedLimitMs: this.phase === 'active' ? SC_PACE_MS : 999,
      s: this.s,
    };
  }

  public isActive(): boolean {
    return this.phase === 'active';
  }

  public dispose(): void {
    if (this.mesh) {
      this.scene.remove(this.mesh.root);
      this.mesh.dispose();
      this.mesh = null;
    }
    this.phase = 'off';
  }
}
