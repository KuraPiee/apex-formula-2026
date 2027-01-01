import type { EngineKind, VehicleClassId } from '../data/carSpec2026.js';
import type { Quat, Vec3 } from '../math/vec3.js';
import type { TireState } from './tires.js';

export type AeroMode = 'corner' | 'straight';
export type ErsMode = 'off' | 'balanced' | 'attack' | 'overtake';
export type WheelId = 'FL' | 'FR' | 'RL' | 'RR';
export type DamagePart = 'frontWing' | 'rearWing' | 'FL' | 'FR' | 'RL' | 'RR';

export interface DebrisEvent {
  part: DamagePart;
  pos: Vec3;
  vel: Vec3;
}

export interface DamageState {
  frontWing: number; // 0 (destroyed) .. 1 (intact)
  rearWing: number; // 0 (destroyed) .. 1 (intact)
  wheels: [number, number, number, number]; // [FL, FR, RL, RR], 0..1
  frontWingDetached: boolean;
  rearWingDetached: boolean;
  wheelDetached: [boolean, boolean, boolean, boolean]; // [FL, FR, RL, RR]
  chassisHealth: number; // 0..1
  lastImpactG: number;
  debrisQueue: DebrisEvent[];
}

export interface AssistConfig {
  absEnabled: boolean;
  tcEnabled: boolean;
  autoShift: boolean;
}

export interface CarInput {
  /** Normalized throttle [0..1] */
  throttle: number;
  /** Normalized brake [0..1] */
  brake: number;
  /** Normalized steering [-1 (left) .. +1 (right)] */
  steer: number;
  /** Manual shift requests (edge-triggered) */
  shiftUp: boolean;
  shiftDown: boolean;
  /** Requested active aero mode (2026 Z-Mode / X-Mode) */
  requestedAeroMode: AeroMode;
  /** Active ERS deploy mode */
  ersMode: ErsMode;
  /** True while player holds Overtake button */
  overtakeActive: boolean;
  /** Front brake bias ratio [0.50..0.65] */
  brakeBias: number;
  /** Optional 80 km/h pit lane speed limiter */
  pitLimiter?: boolean;
  /** Internal flag for unlimited +50% MGU-K deploy */
  ersBoostOverride?: boolean;
  /** Internal extra power bonus in kW added on top of ICE/electric motor */
  extraPowerKw?: number;
  /** Internal flag removing rev-limiter, MGU-K speed taper, and top-speed caps */
  speedLimiterOverride?: boolean;
  /** Driver aids */
  assists: AssistConfig;
}

export interface WheelTelemetry {
  id: WheelId;
  grounded: boolean;
  compression: number; // 0 (fully extended) .. 1 (bump stop)
  suspensionLength: number; // meters
  normalLoadN: number;
  slipRatio: number;
  slipAngleRad: number;
  longitudinalForceN: number;
  lateralForceN: number;
  angularVelocity: number; // rad/s
  rotationAngle: number; // rad (accumulated for mesh spin)
  steerAngleRad: number;
  contactPoint: Vec3;
  contactNormal: Vec3;
  absActive: boolean;
  tcActive: boolean;
  isFront: boolean;
}

export interface AeroState {
  mode: AeroMode;
  requestedMode: AeroMode;
  flapOpenFactor: number; // 0 = corner (closed), 1 = straight (open)
  autoClosedBySafety: boolean;
  frontDownforceN: number;
  rearDownforceN: number;
  totalDownforceN: number;
  dragN: number;
}

export interface PowertrainState {
  gear: number; // -1 = R, 0 = N, 1..8 = forward
  rpm: number;
  maxRpm: number;
  shifting: boolean;
  shiftTimer: number;
  icePowerKw: number;
  mgukPowerKw: number; // positive = deploy, negative = regen
  totalPowerKw: number;
  ersBatteryMj: number;
  ersCapacityMj: number;
  ersBatteryPct: number;
  ersMode: ErsMode;
  overtakeEngaged: boolean;
  overtakeEnergyUsedMj: number;
  overtakeEnergyLimitMj: number;
  limiterActive: boolean;
  /** Exhaust flame / backfire pulse intensity [0..1] (0 for electric) */
  exhaustBackfire: number;
}

export interface CarTelemetry {
  vehicleClass: VehicleClassId;
  engineKind: EngineKind;
  position: Vec3;
  rotation: Quat;
  velocity: Vec3;
  angularVelocity: Vec3;
  speedMs: number;
  speedKmh: number;
  forwardSpeedMs: number;
  lateralSpeedMs: number;
  accelerationG: { longitudinal: number; lateral: number };
  steerAngleRad: number;
  throttle: number;
  brake: number;
  brakeBias: number;
  aero: AeroState;
  powertrain: PowertrainState;
  wheels: [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry];
  assists: AssistConfig;
  damage: DamageState;
  tireState: TireState;
  fuelKg: number;
  pitLimiterActive: boolean;
}

export function createDefaultCarInput(): CarInput {
  return {
    throttle: 0,
    brake: 0,
    steer: 0,
    shiftUp: false,
    shiftDown: false,
    requestedAeroMode: 'corner',
    ersMode: 'balanced',
    overtakeActive: false,
    brakeBias: 0.57,
    assists: {
      absEnabled: true,
      tcEnabled: true,
      autoShift: true,
    },
  };
}
