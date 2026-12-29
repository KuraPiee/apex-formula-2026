import type { CarSpec2026 } from '../data/carSpec2026.js';
import { clamp } from '../math/vec3.js';

export function applyAbs(
  brakeTorqueNm: number,
  slipRatio: number,
  speedMs: number,
  enabled: boolean,
  spec: CarSpec2026['assists'],
): { torqueNm: number; active: boolean } {
  if (!enabled || brakeTorqueNm <= 1e-3 || speedMs < 3.0) {
    return { torqueNm: brakeTorqueNm, active: false };
  }
  // Under braking slip ratio is negative
  const excess = -slipRatio - spec.absTargetSlip;
  if (excess > 0) {
    const cut = clamp(excess * 5.0, 0, 1 - spec.absReleaseFactor);
    return { torqueNm: brakeTorqueNm * (1 - cut), active: true };
  }
  return { torqueNm: brakeTorqueNm, active: false };
}

export function applyTractionControl(
  driveTorqueNm: number,
  slipRatio: number,
  speedMs: number,
  enabled: boolean,
  spec: CarSpec2026['assists'],
): { torqueNm: number; active: boolean } {
  if (!enabled || driveTorqueNm <= 1e-3 || speedMs < 2.0) {
    return { torqueNm: driveTorqueNm, active: false };
  }
  const excess = slipRatio - spec.tcTargetSlip;
  if (excess > 0) {
    const cut = clamp(excess * 4.5 * spec.tcCutStrength, 0, spec.tcCutStrength);
    return { torqueNm: driveTorqueNm * (1 - cut), active: true };
  }
  return { torqueNm: driveTorqueNm, active: false };
}
