import type { CarSpec2026 } from '../data/carSpec2026.js';
import { clamp } from '../math/vec3.js';

export type CarSetupPresetId = 'balanced' | 'high_speed' | 'high_downforce';

export interface CarSetupConfig {
  /** Front wing angle (1 = lowest drag, 10 = max downforce) */
  frontWing: number;
  /** Rear wing angle (1 = lowest drag, 10 = max downforce) */
  rearWing: number;
  /** Front & rear spring + ARB stiffness (1 = soft, 10 = stiff) */
  suspensionStiffness: number;
  /** Suspension ride height (1 = lowest, 10 = highest) */
  rideHeight: number;
  /** Brake pressure scale (0.75 .. 1.0) */
  brakePressure: number;
}

export const DEFAULT_CAR_SETUP: CarSetupConfig = {
  frontWing: 5,
  rearWing: 5,
  suspensionStiffness: 5,
  rideHeight: 5,
  brakePressure: 0.95,
};

export const CAR_SETUP_PRESETS: Record<
  CarSetupPresetId,
  { labelTr: string; setup: CarSetupConfig }
> = {
  balanced: {
    labelTr: 'Dengeli',
    setup: {
      frontWing: 5,
      rearWing: 5,
      suspensionStiffness: 5,
      rideHeight: 5,
      brakePressure: 0.95,
    },
  },
  high_speed: {
    labelTr: 'Yüksek Hız (Monza)',
    setup: {
      frontWing: 2,
      rearWing: 2,
      suspensionStiffness: 6,
      rideHeight: 3,
      brakePressure: 0.98,
    },
  },
  high_downforce: {
    labelTr: 'Yüksek Downforce (Monako)',
    setup: {
      frontWing: 9,
      rearWing: 9,
      suspensionStiffness: 4,
      rideHeight: 6,
      brakePressure: 0.92,
    },
  },
};

function map1to10(val: number, min: number, max: number): number {
  return min + ((clamp(val, 1, 10) - 1) / 9) * (max - min);
}

export function clampCarSetup(setup: Partial<CarSetupConfig>): CarSetupConfig {
  return {
    frontWing: clamp(setup.frontWing ?? DEFAULT_CAR_SETUP.frontWing, 1, 10),
    rearWing: clamp(setup.rearWing ?? DEFAULT_CAR_SETUP.rearWing, 1, 10),
    suspensionStiffness: clamp(
      setup.suspensionStiffness ?? DEFAULT_CAR_SETUP.suspensionStiffness,
      1,
      10,
    ),
    rideHeight: clamp(setup.rideHeight ?? DEFAULT_CAR_SETUP.rideHeight, 1, 10),
    brakePressure: clamp(setup.brakePressure ?? DEFAULT_CAR_SETUP.brakePressure, 0.75, 1.0),
  };
}

/**
 * Returns a new derived CarSpec2026 with setup multipliers applied
 * (never mutates the caller's base spec).
 */
export function applySetupToSpec(baseSpec: CarSpec2026, rawSetup: CarSetupConfig): CarSpec2026 {
  const s = clampCarSetup(rawSetup);
  const avgWing = (s.frontWing + s.rearWing) * 0.5;

  const clScale = map1to10(avgWing, 0.78, 1.22);
  const cdScale = map1to10(avgWing, 0.84, 1.18);
  const balanceDelta = clamp(((s.frontWing - s.rearWing) / 9) * 0.1, -0.05, 0.05);
  const stiffScale = map1to10(s.suspensionStiffness, 0.75, 1.25);
  const rideOffsetM = map1to10(s.rideHeight, -0.03, 0.03);

  return {
    ...baseSpec,
    aero: {
      ...baseSpec.aero,
      cornerClA: baseSpec.aero.cornerClA * clScale,
      straightClA: baseSpec.aero.straightClA * clScale,
      cornerCdA: baseSpec.aero.cornerCdA * cdScale,
      straightCdA: baseSpec.aero.straightCdA * cdScale,
      cornerFrontBalance: clamp(baseSpec.aero.cornerFrontBalance + balanceDelta, 0.3, 0.6),
      straightFrontBalance: clamp(baseSpec.aero.straightFrontBalance + balanceDelta, 0.3, 0.6),
    },
    suspension: {
      ...baseSpec.suspension,
      restLength: Math.max(0.28, baseSpec.suspension.restLength + rideOffsetM),
      frontSpringStiffness: baseSpec.suspension.frontSpringStiffness * stiffScale,
      rearSpringStiffness: baseSpec.suspension.rearSpringStiffness * stiffScale,
      frontAntiRollStiffness: baseSpec.suspension.frontAntiRollStiffness * stiffScale,
      rearAntiRollStiffness: baseSpec.suspension.rearAntiRollStiffness * stiffScale,
    },
    brakes: {
      ...baseSpec.brakes,
      maxTotalTorqueNm: baseSpec.brakes.maxTotalTorqueNm * s.brakePressure,
    },
  };
}
