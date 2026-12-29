import { clamp, rotateVecByQuat, vAdd, vLen, vScale, type Quat, type Vec3 } from '../math/vec3.js';
import type { DamagePart, DamageState, DebrisEvent } from './types.js';

export const DAMAGE_THRESHOLDS = {
  /** Light brush / car-to-car rub causing 15-30% wing/wheel wear */
  minorImpactG: 7.0,
  wingDamageG: 7.0,
  /** Heavy frontal/rear impact detaching the wing */
  wingDetachG: 19.0,
  wheelDamageG: 8.5,
  /** Severe side/corner impact breaking off the wheel & suspension */
  wheelDetachG: 22.0,
  chassisDamageG: 7.0,
  impactCooldownSec: 0.12,
} as const;

const WHEEL_PARTS: readonly [DamagePart, DamagePart, DamagePart, DamagePart] = [
  'FL',
  'FR',
  'RL',
  'RR',
];

const FRONT_WING_LOCAL_OFFSET: Vec3 = { x: 0, y: 0.08, z: -2.45 };
const REAR_WING_LOCAL_OFFSET: Vec3 = { x: 0, y: 0.65, z: 2.35 };

export interface DamageAeroModifiers {
  frontDownforceScale: number;
  rearDownforceScale: number;
  dragScale: number;
}

export interface ImpactSample {
  /** Velocity delta in chassis local space (after - before), m/s. (-Z forward, +X right, +Y up) */
  deltaVelLocal: Vec3;
  /** Velocity delta in world space (after - before), m/s */
  deltaVelWorld: Vec3;
  gravity: number;
  dt: number;
  carPos: Vec3;
  carRot: Quat;
  carVel: Vec3;
  wheelMounts: readonly [Vec3, Vec3, Vec3, Vec3];
}

export function createInitialDamageState(): DamageState {
  return {
    frontWing: 1,
    rearWing: 1,
    wheels: [1, 1, 1, 1],
    frontWingDetached: false,
    rearWingDetached: false,
    wheelDetached: [false, false, false, false],
    chassisHealth: 1,
    lastImpactG: 0,
    debrisQueue: [],
  };
}

export function cloneDamageState(state: DamageState): DamageState {
  return {
    frontWing: state.frontWing,
    rearWing: state.rearWing,
    wheels: [state.wheels[0], state.wheels[1], state.wheels[2], state.wheels[3]],
    frontWingDetached: state.frontWingDetached,
    rearWingDetached: state.rearWingDetached,
    wheelDetached: [
      state.wheelDetached[0],
      state.wheelDetached[1],
      state.wheelDetached[2],
      state.wheelDetached[3],
    ],
    chassisHealth: state.chassisHealth,
    lastImpactG: state.lastImpactG,
    debrisQueue: state.debrisQueue.map((d) => ({
      part: d.part,
      pos: { x: d.pos.x, y: d.pos.y, z: d.pos.z },
      vel: { x: d.vel.x, y: d.vel.y, z: d.vel.z },
    })),
  };
}

function makeDebrisEvent(
  part: DamagePart,
  localOffset: Vec3,
  carPos: Vec3,
  carRot: Quat,
  carVel: Vec3,
  ejectLocal: Vec3,
): DebrisEvent {
  const pos = vAdd(carPos, rotateVecByQuat(localOffset, carRot));
  const ejectWorld = rotateVecByQuat(ejectLocal, carRot);
  const vel = vAdd(vScale(carVel, 0.45), ejectWorld);
  return { part, pos, vel };
}

/**
 * Evaluates velocity-delta impact G-forces and mutates `state` in place with
 * structural damage and detached debris events.
 * Returns the computed impact G (0 if below damage threshold).
 */
export function applyImpactDamage(state: DamageState, sample: ImpactSample): number {
  const safeDt = Math.max(sample.dt, 1e-6);
  const gDenom = sample.gravity * safeDt;

  // Local velocity delta:
  // Hit in front => car pushed backward (+Z) => longG > 0
  // Hit in rear  => car pushed forward  (-Z) => longG < 0
  // Hit on left  => car pushed right    (+X) => latG > 0
  // Hit on right => car pushed left     (-X) => latG < 0
  const longG = sample.deltaVelLocal.z / gDenom;
  const latG = sample.deltaVelLocal.x / gDenom;
  const vertG = sample.deltaVelLocal.y / gDenom;

  const absLong = Math.abs(longG);
  const absLat = Math.abs(latG);
  const horizG = Math.hypot(longG, latG);
  const impactG = Math.hypot(longG, latG, vertG * 0.35);

  if (impactG <= DAMAGE_THRESHOLDS.minorImpactG) {
    state.lastImpactG = 0;
    return 0;
  }

  state.lastImpactG = impactG;

  // Chassis structural damage from any meaningful impact
  const chassisDmg = clamp((impactG - DAMAGE_THRESHOLDS.chassisDamageG) / 80, 0.02, 0.45);
  state.chassisHealth = clamp(state.chassisHealth - chassisDmg, 0, 1);

  // 1. Front wing (frontal or oblique front impact)
  if (longG > 0 && absLong >= absLat * 0.55) {
    const frontG = Math.max(longG, horizG * 0.85);
    if (frontG > DAMAGE_THRESHOLDS.wingDamageG && !state.frontWingDetached) {
      const dmg = clamp(
        0.15 + ((frontG - DAMAGE_THRESHOLDS.wingDamageG) / (DAMAGE_THRESHOLDS.wingDetachG - DAMAGE_THRESHOLDS.wingDamageG)) * 0.65,
        0.15,
        1.0,
      );
      state.frontWing = clamp(state.frontWing - dmg, 0, 1);
      if (frontG >= DAMAGE_THRESHOLDS.wingDetachG) {
        state.frontWing = 0;
        state.frontWingDetached = true;
        state.debrisQueue.push(
          makeDebrisEvent(
            'frontWing',
            FRONT_WING_LOCAL_OFFSET,
            sample.carPos,
            sample.carRot,
            sample.carVel,
            { x: Math.sign(latG || 1) * 4.5, y: 5.8, z: -2.0 },
          ),
        );
      }
    }
  }

  // 2. Rear wing (rear or oblique rear impact)
  if (longG < 0 && absLong >= absLat * 0.55) {
    const rearG = Math.max(-longG, horizG * 0.85);
    if (rearG > DAMAGE_THRESHOLDS.wingDamageG && !state.rearWingDetached) {
      const dmg = clamp(
        0.15 + ((rearG - DAMAGE_THRESHOLDS.wingDamageG) / (DAMAGE_THRESHOLDS.wingDetachG - DAMAGE_THRESHOLDS.wingDamageG)) * 0.65,
        0.15,
        1.0,
      );
      state.rearWing = clamp(state.rearWing - dmg, 0, 1);
      if (rearG >= DAMAGE_THRESHOLDS.wingDetachG) {
        state.rearWing = 0;
        state.rearWingDetached = true;
        state.debrisQueue.push(
          makeDebrisEvent(
            'rearWing',
            REAR_WING_LOCAL_OFFSET,
            sample.carPos,
            sample.carRot,
            sample.carVel,
            { x: Math.sign(latG || -1) * 4.0, y: 6.4, z: 3.0 },
          ),
        );
      }
    }
  }

  // 3. Wheels (hard corner or side impact)
  const hitLeft = latG >= 0;
  const frontIdx = hitLeft ? 0 : 1; // FL : FR
  const rearIdx = hitLeft ? 2 : 3; // RL : RR

  const wheelGWeights: [number, number, number, number] = [0, 0, 0, 0];
  if (absLat > 4.0 || (absLong > 10.0 && absLat > 2.5)) {
    if (longG > 4.0) {
      // Front-corner dominant
      wheelGWeights[frontIdx] = 1.0;
      wheelGWeights[rearIdx] = 0.35;
    } else if (longG < -4.0) {
      // Rear-corner dominant
      wheelGWeights[rearIdx] = 1.0;
      wheelGWeights[frontIdx] = 0.35;
    } else {
      // Broadside
      wheelGWeights[frontIdx] = 0.92;
      wheelGWeights[rearIdx] = 0.92;
    }
  } else if (horizG > DAMAGE_THRESHOLDS.wheelDetachG && vLen(sample.deltaVelLocal) > 0) {
    // Extreme dead-straight frontal/rear smash can also shear front/rear corners
    if (longG > 0) {
      wheelGWeights[0] = 0.9;
      wheelGWeights[1] = 0.9;
    } else {
      wheelGWeights[2] = 0.9;
      wheelGWeights[3] = 0.9;
    }
  }

  for (let i = 0; i < 4; i++) {
    const wWeight = wheelGWeights[i];
    if (wWeight <= 0 || state.wheelDetached[i]) continue;
    const cornerG = horizG * wWeight;
    if (cornerG > DAMAGE_THRESHOLDS.wheelDamageG) {
      const dmg = clamp(
        0.15 + ((cornerG - DAMAGE_THRESHOLDS.wheelDamageG) / (DAMAGE_THRESHOLDS.wheelDetachG - DAMAGE_THRESHOLDS.wheelDamageG)) * 0.65,
        0.15,
        1.0,
      );
      state.wheels[i] = clamp(state.wheels[i] - dmg, 0, 1);
      if (cornerG >= DAMAGE_THRESHOLDS.wheelDetachG) {
        state.wheels[i] = 0;
        state.wheelDetached[i] = true;
        const mount = sample.wheelMounts[i];
        const sideSign = mount.x < 0 ? -1 : 1;
        state.debrisQueue.push(
          makeDebrisEvent(
            WHEEL_PARTS[i],
            mount,
            sample.carPos,
            sample.carRot,
            sample.carVel,
            { x: sideSign * 6.5, y: 5.5, z: mount.z * 1.2 },
          ),
        );
      }
    }
  }

  return impactG;
}

/**
 * Computes aerodynamic multipliers caused by wing and wheel damage.
 * Damaged/detached wings reduce downforce and increase drag substantially.
 */
export function computeDamageAeroModifiers(state: DamageState): DamageAeroModifiers {
  const frontMissing = 1 - state.frontWing;
  const rearMissing = 1 - state.rearWing;

  const frontDownforceScale = state.frontWingDetached
    ? 0.1
    : 0.25 + 0.75 * state.frontWing;
  const rearDownforceScale = state.rearWingDetached
    ? 0.12
    : 0.28 + 0.72 * state.rearWing;

  let dragScale = 1.0;
  dragScale += frontMissing * 0.14 + (state.frontWingDetached ? 0.18 : 0);
  dragScale += rearMissing * 0.14 + (state.rearWingDetached ? 0.22 : 0);

  for (let i = 0; i < 4; i++) {
    if (state.wheelDetached[i]) {
      dragScale += 0.09;
    } else if (state.wheels[i] < 1) {
      dragScale += (1 - state.wheels[i]) * 0.025;
    }
  }

  return {
    frontDownforceScale,
    rearDownforceScale,
    dragScale,
  };
}

export interface TerminalDamageResult {
  terminal: boolean;
  reasonTr: string;
}

/**
 * Determines whether accumulated crash damage ends the car's race (DNF).
 * Wing-only damage can be repaired in the pits; a detached wheel or critical
 * chassis failure is terminal.
 */
export function isTerminalDamage(d: DamageState): TerminalDamageResult {
  if (d.wheelDetached.some(Boolean)) {
    return { terminal: true, reasonTr: 'TEKERLEK KOPTU — YARIŞ DIŞI' };
  }
  if (d.chassisHealth <= 0.16) {
    return { terminal: true, reasonTr: 'AĞIR ŞASİ HASARI — YARIŞ DIŞI' };
  }
  return { terminal: false, reasonTr: '' };
}
