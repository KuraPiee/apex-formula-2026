import type { CarSpec2026 } from '../data/carSpec2026.js';
import { clamp } from '../math/vec3.js';

export interface SuspensionCornerInput {
  currentLength: number;
  prevLength: number;
  oppositeCompression: number; // 0..1 compression of opposite wheel on same axle
  isFront: boolean;
  dt: number;
}

export interface SuspensionCornerOutput {
  compression: number; // 0..1
  normalLoadN: number;
}

/**
 * Computes suspension normal load using Hooke's law spring, asymmetric
 * bump/rebound damper, and left-right anti-roll bar coupling.
 */
export function computeSuspensionForce(
  input: SuspensionCornerInput,
  spec: CarSpec2026['suspension'],
): SuspensionCornerOutput {
  const rest = spec.restLength;
  const maxTravel = spec.maxTravel;
  const springK = input.isFront ? spec.frontSpringStiffness : spec.rearSpringStiffness;
  const bumpDamp = input.isFront ? spec.frontBumpDamping : spec.rearBumpDamping;
  const reboundDamp = input.isFront ? spec.frontReboundDamping : spec.rearReboundDamping;
  const arbK = input.isFront ? spec.frontAntiRollStiffness : spec.rearAntiRollStiffness;

  const displacement = clamp(rest - input.currentLength, 0, maxTravel);
  const compression = clamp(displacement / maxTravel, 0, 1);

  // Positive velocity means compressing (length getting shorter)
  const compressionVel = (input.prevLength - input.currentLength) / Math.max(input.dt, 1e-6);
  const dampC = compressionVel >= 0 ? bumpDamp : reboundDamp;

  const springForce = displacement * springK;
  const damperForce = compressionVel * dampC;
  const arbForce = (compression - input.oppositeCompression) * maxTravel * arbK;

  // Bump stop progression near bottom-out (> 90%)
  const bumpStopForce = compression > 0.9 ? (compression - 0.9) * 10 * springK * 0.65 : 0;

  const totalForce = clamp(springForce + damperForce + arbForce + bumpStopForce, 0, spec.maxNormalLoadN);
  return {
    compression,
    normalLoadN: totalForce,
  };
}
