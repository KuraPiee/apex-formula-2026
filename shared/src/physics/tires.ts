import { clamp } from '../math/vec3.js';

export type TireCompound = 'soft' | 'medium' | 'hard' | 'inter' | 'wet';

export interface TireCompoundSpec {
  id: TireCompound;
  dryGrip: number;
  wetGrip: number;
  wearRate: number;
  optimalTempMinC: number;
  optimalTempMaxC: number;
}

export const TIRE_COMPOUND_SPECS: Record<TireCompound, TireCompoundSpec> = {
  soft: {
    id: 'soft',
    dryGrip: 1.07,
    wetGrip: 0.58,
    wearRate: 1.0,
    optimalTempMinC: 85,
    optimalTempMaxC: 108,
  },
  medium: {
    id: 'medium',
    dryGrip: 1.01,
    wetGrip: 0.6,
    wearRate: 0.62,
    optimalTempMinC: 85,
    optimalTempMaxC: 108,
  },
  hard: {
    id: 'hard',
    dryGrip: 0.96,
    wetGrip: 0.62,
    wearRate: 0.38,
    optimalTempMinC: 85,
    optimalTempMaxC: 108,
  },
  inter: {
    id: 'inter',
    dryGrip: 0.9,
    wetGrip: 0.92,
    wearRate: 0.55,
    optimalTempMinC: 72,
    optimalTempMaxC: 98,
  },
  wet: {
    id: 'wet',
    dryGrip: 0.84,
    wetGrip: 1.02,
    wearRate: 0.48,
    optimalTempMinC: 65,
    optimalTempMaxC: 92,
  },
};

export interface TireState {
  compound: TireCompound;
  /** Remaining tread life per wheel [FL, FR, RL, RR], 1 (fresh) .. 0 (bald) */
  wear: [number, number, number, number];
  avgWear: number;
  /** Tire carcass/surface temperature per wheel [FL, FR, RL, RR], 45..135 °C */
  tempC: [number, number, number, number];
  avgTempC: number;
  /** Average effective grip multiplier across all 4 tires */
  gripMultiplier: number;
}

export interface TireWheelSample {
  grounded: boolean;
  normalLoadN: number;
  slipRatio: number;
  slipAngleRad: number;
  /** True when braking lock-up spikes heat & causes flat-spot wear */
  locked?: boolean;
}

export const TIRE_BLANKET_TEMP_C = 78;
export const TIRE_MIN_TEMP_C = 45;
export const TIRE_MAX_TEMP_C = 135;

export function createInitialTireState(
  compound: TireCompound = 'soft',
  startTempC = TIRE_BLANKET_TEMP_C,
): TireState {
  const t = clamp(startTempC, TIRE_MIN_TEMP_C, TIRE_MAX_TEMP_C);
  const state: TireState = {
    compound,
    wear: [1, 1, 1, 1],
    avgWear: 1,
    tempC: [t, t, t, t],
    avgTempC: t,
    gripMultiplier: 1,
  };
  state.gripMultiplier = computeAverageTireGrip(state, false);
  return state;
}

export function cloneTireState(state: TireState): TireState {
  return {
    compound: state.compound,
    wear: [state.wear[0], state.wear[1], state.wear[2], state.wear[3]],
    avgWear: state.avgWear,
    tempC: [state.tempC[0], state.tempC[1], state.tempC[2], state.tempC[3]],
    avgTempC: state.avgTempC,
    gripMultiplier: state.gripMultiplier,
  };
}

export function computeWheelWearGripFactor(wear: number): number {
  const w = clamp(wear, 0, 1);
  if (w >= 0.45) {
    // Minimal linear drop through fresh/optimal tread window
    return 0.97 + ((w - 0.45) / 0.55) * 0.03;
  }
  // Steepening cliff below 45% tread — loses up to 28% grip when bald
  const t = w / 0.45;
  return 0.72 + t * 0.25;
}

export function computeWheelTempGripFactor(
  tempC: number,
  spec: TireCompoundSpec = TIRE_COMPOUND_SPECS.soft,
): number {
  if (tempC >= spec.optimalTempMinC && tempC <= spec.optimalTempMaxC) {
    return 1.0;
  }
  if (tempC < spec.optimalTempMinC) {
    // Cold (<70°C) loses up to 18% grip down to 45°C
    const t = clamp((tempC - TIRE_MIN_TEMP_C) / Math.max(spec.optimalTempMinC - TIRE_MIN_TEMP_C, 1), 0, 1);
    return 0.82 + t * 0.18;
  }
  // Overheating (>118°C) loses up to 16% grip up to 135°C
  const t = clamp((tempC - spec.optimalTempMaxC) / Math.max(TIRE_MAX_TEMP_C - spec.optimalTempMaxC, 1), 0, 1);
  return 1.0 - t * 0.16;
}

export function getWheelTireGrip(
  state: TireState,
  wheelIndex: number,
  isWetSurface: boolean,
): number {
  const spec = TIRE_COMPOUND_SPECS[state.compound];
  const baseGrip = isWetSurface ? spec.wetGrip : spec.dryGrip;
  const wearFactor = computeWheelWearGripFactor(state.wear[wheelIndex]);
  const tempFactor = computeWheelTempGripFactor(state.tempC[wheelIndex], spec);
  return baseGrip * wearFactor * tempFactor;
}

export function computeAverageTireGrip(state: TireState, isWetSurface: boolean): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    sum += getWheelTireGrip(state, i, isWetSurface);
  }
  return sum * 0.25;
}

/**
 * Advances per-wheel tire wear and surface temperature for a single physics step.
 */
export function stepTireState(
  state: TireState,
  wheels: readonly [TireWheelSample, TireWheelSample, TireWheelSample, TireWheelSample],
  speedMs: number,
  isWetSurface: boolean,
  dt: number,
): void {
  const spec = TIRE_COMPOUND_SPECS[state.compound];
  const absSpeed = Math.abs(speedMs);
  const ambientC = isWetSurface ? 22 : 34;
  const speedNorm = clamp(absSpeed / 55, 0, 1.8);

  let wearSum = 0;
  let tempSum = 0;
  let gripSum = 0;

  for (let i = 0; i < 4; i++) {
    const w = wheels[i];
    if (w.grounded && absSpeed > 0.5) {
      const loadNorm = clamp(w.normalLoadN / 4500, 0, 2.2);
      const slipWork = Math.abs(w.slipRatio) * 1.4 + Math.abs(w.slipAngleRad) * 2.6;
      const isLocked = Boolean(w.locked) && absSpeed > 8;

      // Overheating (>118°C) accelerates tire wear by 1.8x
      const overheatWearMult = state.tempC[i] > 118 ? 1.8 : 1.0;

      // Wear calibrated per corner: front-outside loads & slips heat/wear faster in turns;
      // hard lock-up creates rapid flat-spot wear
      const baseWearRate = 0.00055 * speedNorm * loadNorm;
      const slipWearRate = 0.0017 * slipWork * speedNorm * loadNorm;
      const lockFlatSpotWear = isLocked ? 0.0085 * speedNorm : 0;
      const wetCoolingWearScale =
        isWetSurface && (state.compound === 'inter' || state.compound === 'wet') ? 0.85 : 1.0;
      const deltaWear =
        (baseWearRate + slipWearRate + lockFlatSpotWear) *
        spec.wearRate *
        overheatWearMult *
        wetCoolingWearScale *
        dt;
      state.wear[i] = clamp(state.wear[i] - deltaWear, 0, 1);

      // Heating from rolling friction, cornering slip & lock-up spikes, balanced by convective cooling
      const lockHeatSpikeC = isLocked ? 24.0 * speedNorm : 0;
      const heatRateC = (1.6 + slipWork * 30.0) * loadNorm * speedNorm + lockHeatSpikeC;
      const coolFactor = (isWetSurface ? 0.065 : 0.032) * (0.4 + speedNorm);
      const coolRateC = (state.tempC[i] - ambientC) * coolFactor;
      state.tempC[i] = clamp(state.tempC[i] + (heatRateC - coolRateC) * dt, TIRE_MIN_TEMP_C, TIRE_MAX_TEMP_C);
    } else {
      // Stationary / airborne gentle cooling toward ambient
      const coolRateC = (state.tempC[i] - ambientC) * 0.02;
      state.tempC[i] = clamp(state.tempC[i] - coolRateC * dt, TIRE_MIN_TEMP_C, TIRE_MAX_TEMP_C);
    }

    wearSum += state.wear[i];
    tempSum += state.tempC[i];
    gripSum += getWheelTireGrip(state, i, isWetSurface);
  }

  state.avgWear = wearSum * 0.25;
  state.avgTempC = tempSum * 0.25;
  state.gripMultiplier = gripSum * 0.25;
}
