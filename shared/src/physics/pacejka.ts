import type { CarSpec2026, PacejkaCoeffs } from '../data/carSpec2026.js';
import { clamp } from '../math/vec3.js';

/**
 * Evaluates normalized Pacejka Magic Formula force coefficient:
 * y = D * sin(C * atan(B*x - E*(B*x - atan(B*x))))
 */
export function magicFormula(slip: number, c: PacejkaCoeffs): number {
  const bx = c.B * slip;
  return c.D * Math.sin(c.C * Math.atan(bx - c.E * (bx - Math.atan(bx))));
}

export interface TireForcesResult {
  longitudinalForceN: number;
  lateralForceN: number;
  slipRatio: number;
  slipAngleRad: number;
  peakFrictionN: number;
}

/**
 * Load-sensitive Pacejka combined-slip tire model with friction ellipse.
 */
export function computePacejkaTireForces(
  normalLoadN: number,
  slipRatio: number,
  slipAngleRad: number,
  spec: CarSpec2026['tire'],
  surfaceGrip = 1.0,
  lateralGripMultiplier = 1.0,
): TireForcesResult {
  if (normalLoadN <= 1e-3) {
    return {
      longitudinalForceN: 0,
      lateralForceN: 0,
      slipRatio: 0,
      slipAngleRad: 0,
      peakFrictionN: 0,
    };
  }

  // Load sensitivity: heavier load yields slightly lower mu coefficient
  const loadDelta = (normalLoadN - spec.nominalLoadN) / spec.nominalLoadN;
  const loadScale = clamp(1 - spec.loadSensitivity * loadDelta, spec.minFrictionScale, spec.maxFrictionScale);
  const effScale = loadScale * surfaceGrip;
  const effLatScale = effScale * lateralGripMultiplier;

  // Guard extreme numerical slips
  const clampedSlipRatio = clamp(slipRatio, -2.5, 2.5);
  const clampedSlipAngle = clamp(slipAngleRad, -1.2, 1.2);

  // Pure slip Magic Formula outputs
  const fxPure = normalLoadN * effScale * magicFormula(clampedSlipRatio, spec.longitudinal);
  // Lateral force opposes slip angle
  const fyPure = -normalLoadN * effLatScale * magicFormula(clampedSlipAngle, spec.lateral);

  // Combined-slip friction ellipse normalization
  const maxFx = normalLoadN * effScale * spec.longitudinal.D;
  const maxFy = normalLoadN * effLatScale * spec.lateral.D;

  const normX = maxFx > 1e-3 ? fxPure / maxFx : 0;
  const normY = maxFy > 1e-3 ? fyPure / maxFy : 0;
  const ellipseMag = Math.hypot(normX, normY);

  if (ellipseMag > 1.0) {
    const scale = 1.0 / ellipseMag;
    return {
      longitudinalForceN: fxPure * scale,
      lateralForceN: fyPure * scale,
      slipRatio: clampedSlipRatio,
      slipAngleRad: clampedSlipAngle,
      peakFrictionN: Math.max(maxFx, maxFy),
    };
  }

  return {
    longitudinalForceN: fxPure,
    lateralForceN: fyPure,
    slipRatio: clampedSlipRatio,
    slipAngleRad: clampedSlipAngle,
    peakFrictionN: Math.max(maxFx, maxFy),
  };
}
