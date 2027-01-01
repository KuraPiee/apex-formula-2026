import type { CarSpec2026 } from '../data/carSpec2026.js';
import { clamp } from '../math/vec3.js';
import type { ErsMode, PowertrainState } from './types.js';

export interface PowertrainStepInput {
  throttle: number;
  brake: number;
  drivenWheelAvgOmega: number; // rad/s of rear wheels (forward positive)
  vehicleSpeedMs: number;
  shiftUpRequested: boolean;
  shiftDownRequested: boolean;
  autoShift: boolean;
  ersMode: ErsMode;
  overtakeRequested: boolean;
  pitLimiter?: boolean;
  ersBoostOverride?: boolean;
  extraPowerKw?: number;
  speedLimiterOverride?: boolean;
  dt: number;
}

export interface PowertrainStepOutput {
  state: PowertrainState;
  wheelDriveTorqueNm: number; // total torque sent to driven axle (signed)
}

export function createInitialPowertrainState(spec: CarSpec2026['powertrain']): PowertrainState {
  const hasBattery = spec.ersCapacityMj > 0;
  return {
    gear: 1,
    rpm: spec.idleRpm,
    maxRpm: spec.maxRpm,
    shifting: false,
    shiftTimer: 0,
    icePowerKw: 0,
    mgukPowerKw: 0,
    totalPowerKw: 0,
    ersBatteryMj: spec.ersCapacityMj,
    ersCapacityMj: spec.ersCapacityMj,
    ersBatteryPct: hasBattery ? 100 : 0,
    ersMode: 'balanced',
    overtakeEngaged: false,
    overtakeEnergyUsedMj: 0,
    overtakeEnergyLimitMj: spec.overtakeExtraEnergyMj,
    limiterActive: false,
    exhaustBackfire: 0,
  };
}

/**
 * Normalized ICE torque curve shape peaking around 9,200 - 11,400 RPM.
 */
function icePowerCurveFactor(rpm: number, maxRpm: number, speedLimiterOverride = false): number {
  const n = clamp(rpm / maxRpm, 0.25, speedLimiterOverride ? 1.55 : 1.05);
  if (n <= 0.85) {
    // Ramps smoothly toward peak power band
    return clamp(0.32 + 0.82 * Math.sin(((n - 0.2) / 0.72) * (Math.PI * 0.5)), 0.3, 1.0);
  }
  if (speedLimiterOverride || n <= 0.98) {
    return 1.0;
  }
  // Soft rev limiter taper
  return clamp(1.0 - (n - 0.98) * 14, 0.0, 1.0);
}

/**
 * 2026 MGU-K speed taper rule:
 * - Standard: 350 kW up to 290 km/h, linearly down to 0 kW at 355 km/h.
 * - Overtake Mode: 350 kW up to 337 km/h, linearly down to 0 kW at 355 km/h.
 */
export function computeMgukAvailablePowerKw(
  speedKmh: number,
  overtakeEngaged: boolean,
  spec: CarSpec2026['powertrain'],
  speedLimiterOverride = false,
): number {
  if (speedLimiterOverride) return spec.mgukMaxPowerKw;
  const start = overtakeEngaged ? spec.overtakeTaperStartKmh : spec.standardTaperStartKmh;
  const end = overtakeEngaged ? spec.overtakeTaperEndKmh : spec.standardTaperEndKmh;
  if (speedKmh <= start) return spec.mgukMaxPowerKw;
  if (speedKmh >= end) return 0;
  const t = (speedKmh - start) / (end - start);
  return spec.mgukMaxPowerKw * (1 - t);
}

function getErsDeployScale(mode: ErsMode): number {
  switch (mode) {
    case 'off':
      return 0;
    case 'balanced':
      return 0.22; // ~75 kW gentle sustainable deploy
    case 'attack':
      return 0.85; // ~300 kW strong deploy
    case 'overtake':
      return 1.0; // full 350 kW
  }
}

export function stepPowertrain(
  prev: PowertrainState,
  input: PowertrainStepInput,
  spec: CarSpec2026['powertrain'],
): PowertrainStepOutput {
  const maxForwardGear = Math.max(1, spec.gearRatios.length - 1);
  const isPureElectric = spec.icePeakPowerKw <= 0 && spec.mgukMaxPowerKw > 0;
  const hasErs = spec.ersCapacityMj > 0 && (spec.mgukMaxPowerKw > 0 || spec.mgukMaxRegenKw > 0);

  let gear = clamp(prev.gear, -1, maxForwardGear);
  let shifting = prev.shifting;
  let shiftTimer = prev.shiftTimer;
  let shiftedThisTick = false;
  let ersBatteryMj = prev.ersBatteryMj;
  let overtakeEnergyUsedMj = prev.overtakeEnergyUsedMj;

  const speedKmh = Math.abs(input.vehicleSpeedMs) * 3.6;

  // Handle active shift timer
  if (shifting) {
    shiftTimer -= input.dt;
    if (shiftTimer <= 0) {
      shifting = false;
      shiftTimer = 0;
    }
  }

  // Handle shift requests
  if (!shifting) {
    if (input.shiftUpRequested && gear < maxForwardGear) {
      gear = gear === -1 ? 0 : gear + 1;
      if (gear >= 1 && spec.shiftDurationSec > 0) {
        shifting = true;
        shiftedThisTick = true;
        shiftTimer = spec.shiftDurationSec;
      }
    } else if (input.shiftDownRequested && gear > -1) {
      // Prevent shifting into reverse while moving forward fast
      if (!(gear <= 1 && input.vehicleSpeedMs > 5)) {
        gear = gear - 1;
        if (gear >= 1 && spec.shiftDurationSec > 0) {
          shifting = true;
          shiftedThisTick = true;
          shiftTimer = spec.shiftDurationSec;
        }
      }
    } else if (input.autoShift) {
      if (gear === 0 && input.throttle > 0.1) {
        gear = 1;
      } else if (gear >= 1 && gear < maxForwardGear && prev.rpm >= spec.shiftUpRpm && input.throttle > 0.25) {
        gear += 1;
        if (spec.shiftDurationSec > 0) {
          shifting = true;
          shiftedThisTick = true;
          shiftTimer = spec.shiftDurationSec;
        }
      } else if (gear > 1 && prev.rpm <= spec.shiftDownRpm) {
        gear -= 1;
        if (spec.shiftDurationSec > 0) {
          shifting = true;
          shiftedThisTick = true;
          shiftTimer = spec.shiftDurationSec;
        }
      }
    }
  }

  const ratio = gear === 0 ? 0 : spec.gearRatios[gear === -1 ? 0 : gear] * spec.finalDriveRatio;
  const absRatio = Math.abs(ratio);

  // Engine / motor RPM coupled to driven wheels
  let rpm = spec.idleRpm;
  if (gear !== 0 && absRatio > 0) {
    const wheelSignedRpm = (input.drivenWheelAvgOmega * 60) / (2 * Math.PI);
    const coupledRpm = wheelSignedRpm * ratio;
    const targetRpm = Math.max(spec.idleRpm, Math.abs(coupledRpm));
    // Smooth clutch slip at launch (instant for electric direct drive)
    const couplingRate = isPureElectric ? 36 : 24;
    rpm = prev.rpm + (targetRpm - prev.rpm) * clamp(input.dt * couplingRate, 0, 1);
  } else {
    const freeRevTarget = spec.idleRpm + input.throttle * (spec.maxRpm - spec.idleRpm - 350);
    rpm = prev.rpm + (freeRevTarget - prev.rpm) * clamp(input.dt * 12, 0, 1);
  }
  const noSpeedLimit = Boolean(input.speedLimiterOverride);
  const extraKw = Math.max(0, input.extraPowerKw ?? 0);
  const maxAllowedRpm = noSpeedLimit ? spec.maxRpm * 1.55 : spec.maxRpm + 250;
  rpm = clamp(rpm, spec.idleRpm, maxAllowedRpm);
  const limiterActive = !noSpeedLimit && rpm >= spec.maxRpm - 40;

  // Determine Overtake / Attack mode engagement
  const boostActive = hasErs && Boolean(input.ersBoostOverride);
  if (boostActive) {
    ersBatteryMj = spec.ersCapacityMj;
    overtakeEnergyUsedMj = 0;
  }

  const overtakeEngaged =
    hasErs &&
    (input.overtakeRequested || input.ersMode === 'overtake' || (isPureElectric && input.ersMode === 'attack')) &&
    gear >= 1 &&
    input.throttle > 0.5 &&
    (boostActive || (ersBatteryMj > 0.02 && overtakeEnergyUsedMj < spec.overtakeExtraEnergyMj));

  let icePowerKw = 0;
  let mgukPowerKw = 0;
  let wheelDriveTorqueNm = 0;

  // Regenerative braking & lift-and-coast harvest when moving forward
  if (hasErs && spec.mgukMaxRegenKw > 0 && input.vehicleSpeedMs > 4.0) {
    if (input.brake > 0.08) {
      const regenTargetKw = spec.mgukMaxRegenKw * clamp(input.brake, 0, 1);
      const regenEnergyMj = (regenTargetKw * input.dt) / 1000;
      const roomMj = Math.max(0, spec.ersCapacityMj - ersBatteryMj);
      const actualEnergyMj = Math.min(regenEnergyMj, roomMj);
      ersBatteryMj += actualEnergyMj;
      mgukPowerKw = -(actualEnergyMj * 1000) / Math.max(input.dt, 1e-6);
      // Slowly reset overtake allowance indicator when regenerating under heavy braking
      overtakeEnergyUsedMj = Math.max(0, overtakeEnergyUsedMj - actualEnergyMj * 0.5);
    } else if (!isPureElectric && input.throttle < 0.08 && (input.ersMode === 'off' || input.ersMode === 'balanced')) {
      const coastKw = spec.coastRegenKw ?? 65;
      const speedFactor = clamp((speedKmh - 45) / 140, 0.2, 1.0);
      const regenTargetKw = coastKw * speedFactor;
      const regenEnergyMj = (regenTargetKw * input.dt) / 1000;
      const roomMj = Math.max(0, spec.ersCapacityMj - ersBatteryMj);
      const actualEnergyMj = Math.min(regenEnergyMj, roomMj);
      ersBatteryMj += actualEnergyMj;
      mgukPowerKw = -(actualEnergyMj * 1000) / Math.max(input.dt, 1e-6);
    }
  }

  if (gear !== 0 && !shifting) {
    const engineOmega = Math.max((rpm * 2 * Math.PI) / 60, isPureElectric ? 20 : 180);

    if (input.throttle > 0.01) {
      if (isPureElectric) {
        // Pure electric instant-torque drive (AWD Gen3)
        if (input.brake < 0.1 && ersBatteryMj > 0.005) {
          const attackPower = spec.electricAttackPowerKw ?? spec.mgukMaxPowerKw;
          const basePeakKw = overtakeEngaged ? attackPower : spec.mgukMaxPowerKw;
          const modeScale = input.ersMode === 'off' ? 0.65 : 1.0;
          const taperStart = overtakeEngaged ? spec.overtakeTaperStartKmh : spec.standardTaperStartKmh;
          const taperEnd = overtakeEngaged ? spec.overtakeTaperEndKmh : spec.standardTaperEndKmh;
          let taperFactor = 1.0;
          if (!noSpeedLimit && speedKmh > taperStart && taperEnd > taperStart) {
            taperFactor = clamp(1 - (speedKmh - taperStart) / (taperEnd - taperStart), 0, 1);
          }

          const maxPowerKw = basePeakKw * modeScale * taperFactor * (boostActive ? 1.5 : 1.0) + extraKw;
          const peakTorque = (overtakeEngaged
            ? (spec.electricAttackTorqueNm ?? 475)
            : (spec.electricPeakTorqueNm ?? 420)) * (boostActive ? 1.5 : 1.0) + extraKw * 1.25;
          const torqueFromPowerNm = (maxPowerKw * 1000 * input.throttle) / engineOmega;
          const motorTorqueNm = Math.min(peakTorque * modeScale * input.throttle * taperFactor, torqueFromPowerNm);
          const requestedKw = (motorTorqueNm * engineOmega) / 1000;
          if (boostActive) {
            mgukPowerKw = requestedKw;
            ersBatteryMj = spec.ersCapacityMj;
          } else {
            const neededMj = (Math.max(0, requestedKw - extraKw * input.throttle) * input.dt) / 1000;
            const actualMj = Math.min(neededMj, ersBatteryMj);
            ersBatteryMj -= actualMj;
            mgukPowerKw = (actualMj * 1000) / Math.max(input.dt, 1e-6) + extraKw * input.throttle;

            if (overtakeEngaged) {
              overtakeEnergyUsedMj = Math.min(spec.overtakeExtraEnergyMj, overtakeEnergyUsedMj + actualMj * 0.18);
            }
          }

          const effectiveTorqueNm = (mgukPowerKw * 1000) / engineOmega;
          wheelDriveTorqueNm = effectiveTorqueNm * ratio * spec.drivetrainEfficiency;
        }
      } else {
        const iceFactor = icePowerCurveFactor(rpm, spec.maxRpm, noSpeedLimit);
        icePowerKw = (spec.icePeakPowerKw * iceFactor + extraKw) * input.throttle;

        // MGU-K deploy (forward gears only, hybrid classes)
        // Balanced mode deploys sustainably (~22%, only above 120 km/h and throttle > 0.75)
        const allowHybridDeploy =
          overtakeEngaged ||
          input.ersMode === 'attack' ||
          input.ersMode === 'overtake' ||
          (input.ersMode === 'balanced' && speedKmh >= 120 && input.throttle > 0.75);

        if (hasErs && allowHybridDeploy && gear >= 1 && input.brake < 0.1 && (boostActive || ersBatteryMj > 0.005)) {
          const modeScale = overtakeEngaged ? 1.0 : getErsDeployScale(input.ersMode);
          const speedLimitedKw = computeMgukAvailablePowerKw(speedKmh, overtakeEngaged, spec, noSpeedLimit);
          const requestedDeployKw = speedLimitedKw * modeScale * input.throttle * (boostActive ? 1.5 : 1.0);
          if (boostActive) {
            mgukPowerKw = requestedDeployKw;
            ersBatteryMj = spec.ersCapacityMj;
            overtakeEnergyUsedMj = 0;
          } else {
            const neededMj = (requestedDeployKw * input.dt) / 1000;
            const actualMj = Math.min(neededMj, ersBatteryMj);
            ersBatteryMj -= actualMj;
            mgukPowerKw = (actualMj * 1000) / Math.max(input.dt, 1e-6);

            if (overtakeEngaged) {
              overtakeEnergyUsedMj = Math.min(spec.overtakeExtraEnergyMj, overtakeEnergyUsedMj + actualMj * 0.35);
            }
          }
        }

        const totalPowerW = (icePowerKw + Math.max(0, mgukPowerKw)) * 1000;
        const engineTorqueNm = totalPowerW / engineOmega;
        // Signed wheel torque (reverse gear drives negatively)
        wheelDriveTorqueNm = engineTorqueNm * ratio * spec.drivetrainEfficiency;
      }
    } else if (Math.abs(input.vehicleSpeedMs) > 1.0) {
      // Engine braking / electric coast regen feel
      const dir = Math.sign(input.drivenWheelAvgOmega || input.vehicleSpeedMs);
      wheelDriveTorqueNm = -dir * spec.engineBrakingNm * (rpm / spec.maxRpm) * absRatio * 0.25;
    }
  }

  // 80 km/h (22.22 m/s) Pit Lane Speed Limiter (bypassed under speedLimiterOverride)
  const PIT_LIMIT_MS = 22.22;
  if (!noSpeedLimit && input.pitLimiter && input.vehicleSpeedMs > PIT_LIMIT_MS) {
    const overspeed = input.vehicleSpeedMs - PIT_LIMIT_MS;
    wheelDriveTorqueNm = -Math.min(1800, overspeed * 420);
  }

  const totalPowerKw = icePowerKw + Math.max(0, mgukPowerKw);
  const ersBatteryPct = spec.ersCapacityMj > 0 ? clamp((ersBatteryMj / spec.ersCapacityMj) * 100, 0, 100) : 0;

  // Exhaust backfire pulse (0..1) on shifts, rev-limiter, and high-RPM lift-off overrun (0 for EV)
  let exhaustBackfire = 0;
  if (!isPureElectric) {
    exhaustBackfire = Math.max(0, (prev.exhaustBackfire ?? 0) - input.dt * 11);
    const highRpmOverrun = rpm > spec.maxRpm * 0.58 && input.throttle < 0.1 && input.vehicleSpeedMs > 18;
    if (shiftedThisTick) {
      exhaustBackfire = 1.0;
    } else if (limiterActive && input.throttle > 0.4) {
      exhaustBackfire = 0.92;
    } else if (highRpmOverrun && exhaustBackfire < 0.15) {
      exhaustBackfire = 0.85;
    }
  }

  return {
    state: {
      gear,
      rpm,
      maxRpm: spec.maxRpm,
      shifting,
      shiftTimer,
      icePowerKw,
      mgukPowerKw,
      totalPowerKw,
      ersBatteryMj,
      ersCapacityMj: spec.ersCapacityMj,
      ersBatteryPct,
      ersMode: input.ersMode,
      overtakeEngaged,
      overtakeEnergyUsedMj,
      overtakeEnergyLimitMj: spec.overtakeExtraEnergyMj,
      limiterActive,
      exhaustBackfire,
    },
    wheelDriveTorqueNm,
  };
}
