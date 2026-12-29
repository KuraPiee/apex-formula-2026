import type { CarSpec2026 } from '../data/carSpec2026.js';
import { lerp, moveTowards } from '../math/vec3.js';
import type { AeroMode, AeroState } from './types.js';

export interface AeroUpdateInput {
  requestedMode: AeroMode;
  currentFlapOpen: number;
  forwardSpeedMs: number;
  brake: number;
  steerNormalized: number;
  dt: number;
}

/**
 * Computes 2026 Active Aerodynamics (Corner Z-Mode vs Straight X-Mode).
 * Safety rule: automatically returns to Corner mode when braking, turning hard,
 * or below the minimum deployment speed.
 */
export function computeAerodynamics(
  input: AeroUpdateInput,
  spec: CarSpec2026,
): AeroState {
  const aero = spec.aero;
  if (!spec.hasActiveAero) {
    const v = Math.max(0, input.forwardSpeedMs);
    const dynamicPressure = 0.5 * spec.airDensity * v * v;
    const dragN = dynamicPressure * aero.cornerCdA;
    const totalDownforceN = dynamicPressure * aero.cornerClA;
    const frontDownforceN = totalDownforceN * aero.cornerFrontBalance;
    const rearDownforceN = totalDownforceN - frontDownforceN;
    return {
      mode: 'corner',
      requestedMode: input.requestedMode,
      flapOpenFactor: 0,
      autoClosedBySafety: false,
      frontDownforceN,
      rearDownforceN,
      totalDownforceN,
      dragN,
    };
  }

  const safetyBlocked =
    input.brake > aero.autoCloseBrakeThreshold ||
    Math.abs(input.steerNormalized) > aero.autoCloseSteerThreshold ||
    input.forwardSpeedMs < aero.minSpeedForStraightMs;

  const autoClosedBySafety = input.requestedMode === 'straight' && safetyBlocked;
  const effectiveMode: AeroMode = autoClosedBySafety ? 'corner' : input.requestedMode;
  const targetOpen = effectiveMode === 'straight' ? 1.0 : 0.0;
  const flapOpenFactor = moveTowards(input.currentFlapOpen, targetOpen, aero.flapTransitionRate * input.dt);

  const cdA = lerp(aero.cornerCdA, aero.straightCdA, flapOpenFactor);
  const clA = lerp(aero.cornerClA, aero.straightClA, flapOpenFactor);
  const frontBalance = lerp(aero.cornerFrontBalance, aero.straightFrontBalance, flapOpenFactor);

  // Only positive forward airflow generates usable downforce/drag
  const v = Math.max(0, input.forwardSpeedMs);
  const dynamicPressure = 0.5 * spec.airDensity * v * v;

  const dragN = dynamicPressure * cdA;
  const totalDownforceN = dynamicPressure * clA;
  const frontDownforceN = totalDownforceN * frontBalance;
  const rearDownforceN = totalDownforceN - frontDownforceN;

  return {
    mode: effectiveMode,
    requestedMode: input.requestedMode,
    flapOpenFactor,
    autoClosedBySafety,
    frontDownforceN,
    rearDownforceN,
    totalDownforceN,
    dragN,
  };
}
