import type { Vec3 } from '../math/vec3.js';
import type { WheelId } from '../physics/types.js';

export type VehicleClassId =
  | 'af26'
  | 'classic_v8'
  | 'classic_v10'
  | 'classic_v12'
  | 'electric_fe'
  | 'safety_gt';
export type EngineKind =
  | 'v6_hybrid'
  | 'v8_na'
  | 'v10_na'
  | 'v12_na'
  | 'electric'
  | 'v8_biturbo';

export interface VehicleClassMeta {
  id: VehicleClassId;
  nameTr: string;
  eraTr: string;
  engineKind: EngineKind;
  powerLabelTr: string;
  maxRpmLabel: string;
  weightLabel: string;
  gearsLabel: string;
  badgeTr: string;
  descriptionTr: string;
  accentHex: string;
}

export interface WheelHardpointSpec {
  id: WheelId;
  /** Local-space mount position relative to chassis center of mass (meters, -Z forward, +Y up, +X right) */
  mount: Vec3;
  isFront: boolean;
  isLeft: boolean;
  isDriven: boolean;
}

export interface PacejkaCoeffs {
  /** Stiffness factor B */
  B: number;
  /** Shape factor C */
  C: number;
  /** Peak friction factor D (at nominal load) */
  D: number;
  /** Curvature factor E */
  E: number;
}

export interface CarSpec2026 {
  /** Vehicle class identifier */
  id: VehicleClassId;
  /** Engine / powertrain audio & physics kind */
  engineKind: EngineKind;
  /** Whether active straight/corner aero flaps exist */
  hasActiveAero: boolean;
  /** Whether hybrid ERS deploy/regen exists */
  hasErs: boolean;
  /** Whether cockpit halo is fitted */
  hasHalo: boolean;
  /** Number of forward gears (1, 6, 7, 8) */
  forwardGearCount: number;
  /** Fraction of drive torque routed to the front axle (0 = RWD, 0.35 = AWD) */
  awdFrontTorqueRatio: number;
  /** Minimum car + driver mass (kg) */
  massKg: number;
  /** Gravity constant (m/s^2) */
  gravity: number;
  /** Air density at sea level (kg/m^3) */
  airDensity: number;
  /** Chassis collider dimensions (half-extents in meters) */
  chassisHalfExtents: Vec3;
  /** Wheel dimensions */
  wheelRadius: number;
  wheelWidth: number;
  wheelInertia: number;
  /** Max front steering angle (radians) */
  maxSteerAngleRad: number;
  /** Suspension specs */
  suspension: {
    restLength: number;
    maxTravel: number;
    frontSpringStiffness: number; // N/m
    rearSpringStiffness: number; // N/m
    frontBumpDamping: number; // N*s/m
    frontReboundDamping: number; // N*s/m
    rearBumpDamping: number; // N*s/m
    rearReboundDamping: number; // N*s/m
    frontAntiRollStiffness: number; // N/m per differential compression meter
    rearAntiRollStiffness: number; // N/m per differential compression meter
    maxNormalLoadN: number;
  };
  wheels: [WheelHardpointSpec, WheelHardpointSpec, WheelHardpointSpec, WheelHardpointSpec];
  /** Pacejka Magic Formula parameters for dry slick tires */
  tire: {
    nominalLoadN: number;
    loadSensitivity: number; // friction decrease per nominal load delta
    minFrictionScale: number;
    maxFrictionScale: number;
    longitudinal: PacejkaCoeffs;
    lateral: PacejkaCoeffs;
    lowSpeedDampingMs: number;
  };
  /** 2026 Active Aerodynamics (Z-Mode Corner / X-Mode Straight) */
  aero: {
    /** Reference frontal area * Cd or effective drag area CdA (m^2) */
    cornerCdA: number;
    straightCdA: number;
    /** Effective downforce area ClA (m^2) */
    cornerClA: number;
    straightClA: number;
    /** Front downforce distribution (0..1) */
    cornerFrontBalance: number;
    straightFrontBalance: number;
    /** Safety thresholds forcing return to Corner (Z) Mode */
    autoCloseBrakeThreshold: number;
    autoCloseSteerThreshold: number;
    minSpeedForStraightMs: number;
    /** Actuator speed for wing flap transition (units/sec) */
    flapTransitionRate: number;
    /** Height above ground for aero center of pressure (m) */
    centerOfPressureY: number;
  };
  /** 2026 Hybrid Powertrain (ICE ~400 kW + MGU-K 350 kW, no MGU-H) */
  powertrain: {
    idleRpm: number;
    maxRpm: number;
    shiftUpRpm: number;
    shiftDownRpm: number;
    shiftDurationSec: number;
    /** Forward gears (index 1..N), reverse at index 0 */
    gearRatios: readonly number[];
    finalDriveRatio: number;
    drivetrainEfficiency: number;
    /** ICE peak power (kW). 0 for pure electric. */
    icePeakPowerKw: number;
    /** MGU-K / Electric motor peak deploy / regen power (kW) */
    mgukMaxPowerKw: number;
    mgukMaxRegenKw: number;
    /** Optional lift-and-coast harvest power when off throttle & off brake (kW) */
    coastRegenKw?: number;
    /** Optional Attack/Overtake peak power for pure electric class (kW) */
    electricAttackPowerKw?: number;
    /** Optional instant low-speed motor torque cap for pure electric class (Nm) */
    electricPeakTorqueNm?: number;
    /** Optional Attack/Overtake instant low-speed motor torque cap (Nm) */
    electricAttackTorqueNm?: number;
    /** ERS usable battery capacity (MJ) */
    ersCapacityMj: number;
    /** Extra energy allowance when Overtake mode is active (MJ) */
    overtakeExtraEnergyMj: number;
    /** Standard MGU-K power taper window (km/h) */
    standardTaperStartKmh: number;
    standardTaperEndKmh: number;
    /** 2026 Overtake mode MGU-K power taper window (km/h) */
    overtakeTaperStartKmh: number;
    overtakeTaperEndKmh: number;
    /** Engine braking torque at closed throttle (Nm at wheel equivalent scale) */
    engineBrakingNm: number;
  };
  /** Brakes */
  brakes: {
    maxTotalTorqueNm: number;
    minBias: number;
    maxBias: number;
    defaultBias: number;
  };
  /** Driver assists tuning */
  assists: {
    absTargetSlip: number;
    absReleaseFactor: number;
    tcTargetSlip: number;
    tcCutStrength: number;
  };
}

/**
 * 2026 Open-Wheel Technical Spec
 * Coordinate convention: -Z is forward, +Y is up, +X is right.
 */
export const CAR_SPEC_2026: CarSpec2026 = {
  id: 'af26',
  engineKind: 'v6_hybrid',
  hasActiveAero: true,
  hasErs: true,
  hasHalo: true,
  forwardGearCount: 8,
  awdFrontTorqueRatio: 0,
  massKg: 768,
  gravity: 9.81,
  airDensity: 1.225,
  chassisHalfExtents: { x: 0.72, y: 0.24, z: 2.15 },
  wheelRadius: 0.36,
  wheelWidth: 0.34,
  wheelInertia: 1.25,
  maxSteerAngleRad: 0.42, // ~24 deg lock at wheel
  suspension: {
    restLength: 0.46,
    maxTravel: 0.16,
    frontSpringStiffness: 118000,
    rearSpringStiffness: 108000,
    frontBumpDamping: 8800,
    frontReboundDamping: 11600,
    rearBumpDamping: 8200,
    rearReboundDamping: 10800,
    frontAntiRollStiffness: 42000,
    rearAntiRollStiffness: 34000,
    maxNormalLoadN: 18000,
  },
  wheels: [
    // Front track 1.90 m (±0.95), wheelbase 3.40 m (-1.75 front, +1.65 rear)
    { id: 'FL', mount: { x: -0.95, y: 0.04, z: -1.75 }, isFront: true, isLeft: true, isDriven: false },
    { id: 'FR', mount: { x: 0.95, y: 0.04, z: -1.75 }, isFront: true, isLeft: false, isDriven: false },
    { id: 'RL', mount: { x: -0.95, y: 0.04, z: 1.65 }, isFront: false, isLeft: true, isDriven: true },
    { id: 'RR', mount: { x: 0.95, y: 0.04, z: 1.65 }, isFront: false, isLeft: false, isDriven: true },
  ],
  tire: {
    nominalLoadN: 4500,
    loadSensitivity: 0.06,
    minFrictionScale: 0.88,
    maxFrictionScale: 1.24,
    longitudinal: { B: 10.0, C: 1.3, D: 2.25, E: -0.35 },
    lateral: { B: 8.5, C: 1.3, D: 2.55, E: -0.35 },
    lowSpeedDampingMs: 2.0,
  },
  aero: {
    cornerCdA: 1.02,
    straightCdA: 0.62,
    cornerClA: 3.15,
    straightClA: 1.35,
    cornerFrontBalance: 0.44,
    straightFrontBalance: 0.42,
    autoCloseBrakeThreshold: 0.15,
    autoCloseSteerThreshold: 0.35,
    minSpeedForStraightMs: 27.8, // 100 km/h
    flapTransitionRate: 5.5,
    centerOfPressureY: 0.12,
  },
  powertrain: {
    idleRpm: 4200,
    maxRpm: 12500,
    shiftUpRpm: 11950,
    shiftDownRpm: 7600,
    shiftDurationSec: 0.05,
    // index 0 = Reverse, index 1..8 = Forward gears (tuned for ~355 km/h Vmax @ 12,200 RPM)
    gearRatios: [-2.9, 3.05, 2.42, 1.98, 1.66, 1.42, 1.23, 1.08, 0.96],
    finalDriveRatio: 4.82,
    drivetrainEfficiency: 0.94,
    icePeakPowerKw: 400,
    mgukMaxPowerKw: 350,
    mgukMaxRegenKw: 350,
    coastRegenKw: 65,
    ersCapacityMj: 4.0,
    overtakeExtraEnergyMj: 0.5,
    standardTaperStartKmh: 290,
    standardTaperEndKmh: 355,
    overtakeTaperStartKmh: 337,
    overtakeTaperEndKmh: 355,
    engineBrakingNm: 180,
  },
  brakes: {
    maxTotalTorqueNm: 14500,
    minBias: 0.5,
    maxBias: 0.65,
    defaultBias: 0.57,
  },
  assists: {
    absTargetSlip: 0.14,
    absReleaseFactor: 0.32,
    tcTargetSlip: 0.13,
    tcCutStrength: 0.94,
  },
};

export const FIXED_PHYSICS_DT = 1 / 60;

/** 2000s Classic V10 — 605 kg, 19,000 RPM NA V10 (~670 kW), 7-speed, no ERS/ActiveAero/Halo */
export const CAR_SPEC_CLASSIC_V10: CarSpec2026 = {
  id: 'classic_v10',
  engineKind: 'v10_na',
  hasActiveAero: false,
  hasErs: false,
  hasHalo: false,
  forwardGearCount: 7,
  awdFrontTorqueRatio: 0,
  massKg: 605,
  gravity: 9.81,
  airDensity: 1.225,
  chassisHalfExtents: { x: 0.7, y: 0.22, z: 2.05 },
  wheelRadius: 0.34,
  wheelWidth: 0.35,
  wheelInertia: 1.05,
  maxSteerAngleRad: 0.44,
  suspension: {
    restLength: 0.44,
    maxTravel: 0.15,
    frontSpringStiffness: 112000,
    rearSpringStiffness: 102000,
    frontBumpDamping: 7800,
    frontReboundDamping: 10400,
    rearBumpDamping: 7400,
    rearReboundDamping: 9800,
    frontAntiRollStiffness: 38000,
    rearAntiRollStiffness: 30000,
    maxNormalLoadN: 18000,
  },
  wheels: [
    { id: 'FL', mount: { x: -0.9, y: 0.03, z: -1.65 }, isFront: true, isLeft: true, isDriven: false },
    { id: 'FR', mount: { x: 0.9, y: 0.03, z: -1.65 }, isFront: true, isLeft: false, isDriven: false },
    { id: 'RL', mount: { x: -0.9, y: 0.03, z: 1.55 }, isFront: false, isLeft: true, isDriven: true },
    { id: 'RR', mount: { x: 0.9, y: 0.03, z: 1.55 }, isFront: false, isLeft: false, isDriven: true },
  ],
  tire: {
    nominalLoadN: 4000,
    loadSensitivity: 0.06,
    minFrictionScale: 0.9,
    maxFrictionScale: 1.28,
    longitudinal: { B: 10.2, C: 1.3, D: 2.35, E: -0.35 },
    lateral: { B: 8.8, C: 1.3, D: 2.65, E: -0.35 },
    lowSpeedDampingMs: 2.0,
  },
  aero: {
    cornerCdA: 0.88,
    straightCdA: 0.88,
    cornerClA: 3.35,
    straightClA: 3.35,
    cornerFrontBalance: 0.43,
    straightFrontBalance: 0.43,
    autoCloseBrakeThreshold: 0.15,
    autoCloseSteerThreshold: 0.35,
    minSpeedForStraightMs: 999,
    flapTransitionRate: 0,
    centerOfPressureY: 0.14,
  },
  powertrain: {
    idleRpm: 4800,
    maxRpm: 19000,
    shiftUpRpm: 18450,
    shiftDownRpm: 12200,
    shiftDurationSec: 0.045,
    // index 0 = Reverse, 1..7 = Forward (~355 km/h @ 18,600 RPM)
    gearRatios: [-2.85, 3.15, 2.48, 2.02, 1.68, 1.42, 1.21, 1.04],
    finalDriveRatio: 6.45,
    drivetrainEfficiency: 0.94,
    icePeakPowerKw: 670,
    mgukMaxPowerKw: 0,
    mgukMaxRegenKw: 0,
    ersCapacityMj: 0,
    overtakeExtraEnergyMj: 0,
    standardTaperStartKmh: 0,
    standardTaperEndKmh: 0,
    overtakeTaperStartKmh: 0,
    overtakeTaperEndKmh: 0,
    engineBrakingNm: 145,
  },
  brakes: {
    maxTotalTorqueNm: 12500,
    minBias: 0.5,
    maxBias: 0.65,
    defaultBias: 0.58,
  },
  assists: {
    absTargetSlip: 0.14,
    absReleaseFactor: 0.32,
    tcTargetSlip: 0.13,
    tcCutStrength: 0.92,
  },
};

/** 1990s Classic V12 — 595 kg, 16,500 RPM NA V12 (~610 kW), 6-speed, no ERS/ActiveAero/Halo */
export const CAR_SPEC_CLASSIC_V12: CarSpec2026 = {
  id: 'classic_v12',
  engineKind: 'v12_na',
  hasActiveAero: false,
  hasErs: false,
  hasHalo: false,
  forwardGearCount: 6,
  awdFrontTorqueRatio: 0,
  massKg: 595,
  gravity: 9.81,
  airDensity: 1.225,
  chassisHalfExtents: { x: 0.72, y: 0.22, z: 1.98 },
  wheelRadius: 0.34,
  wheelWidth: 0.38,
  wheelInertia: 1.0,
  maxSteerAngleRad: 0.46,
  suspension: {
    restLength: 0.43,
    maxTravel: 0.15,
    frontSpringStiffness: 98000,
    rearSpringStiffness: 90000,
    frontBumpDamping: 7000,
    frontReboundDamping: 9400,
    rearBumpDamping: 6600,
    rearReboundDamping: 8800,
    frontAntiRollStiffness: 32000,
    rearAntiRollStiffness: 26000,
    maxNormalLoadN: 18000,
  },
  wheels: [
    { id: 'FL', mount: { x: -0.96, y: 0.03, z: -1.58 }, isFront: true, isLeft: true, isDriven: false },
    { id: 'FR', mount: { x: 0.96, y: 0.03, z: -1.58 }, isFront: true, isLeft: false, isDriven: false },
    { id: 'RL', mount: { x: -0.96, y: 0.03, z: 1.48 }, isFront: false, isLeft: true, isDriven: true },
    { id: 'RR', mount: { x: 0.96, y: 0.03, z: 1.48 }, isFront: false, isLeft: false, isDriven: true },
  ],
  tire: {
    nominalLoadN: 3900,
    loadSensitivity: 0.06,
    minFrictionScale: 0.88,
    maxFrictionScale: 1.25,
    longitudinal: { B: 9.8, C: 1.3, D: 2.22, E: -0.35 },
    lateral: { B: 8.3, C: 1.3, D: 2.48, E: -0.35 },
    lowSpeedDampingMs: 2.0,
  },
  aero: {
    cornerCdA: 0.9,
    straightCdA: 0.9,
    cornerClA: 2.75,
    straightClA: 2.75,
    cornerFrontBalance: 0.42,
    straightFrontBalance: 0.42,
    autoCloseBrakeThreshold: 0.15,
    autoCloseSteerThreshold: 0.35,
    minSpeedForStraightMs: 999,
    flapTransitionRate: 0,
    centerOfPressureY: 0.15,
  },
  powertrain: {
    idleRpm: 3800,
    maxRpm: 16500,
    shiftUpRpm: 15900,
    shiftDownRpm: 10200,
    shiftDurationSec: 0.075,
    // index 0 = Reverse, 1..6 = Forward (~349 km/h @ 16,200 RPM)
    gearRatios: [-2.8, 2.92, 2.24, 1.76, 1.42, 1.18, 1.0],
    finalDriveRatio: 5.95,
    drivetrainEfficiency: 0.92,
    icePeakPowerKw: 610,
    mgukMaxPowerKw: 0,
    mgukMaxRegenKw: 0,
    ersCapacityMj: 0,
    overtakeExtraEnergyMj: 0,
    standardTaperStartKmh: 0,
    standardTaperEndKmh: 0,
    overtakeTaperStartKmh: 0,
    overtakeTaperEndKmh: 0,
    engineBrakingNm: 165,
  },
  brakes: {
    maxTotalTorqueNm: 11200,
    minBias: 0.5,
    maxBias: 0.66,
    defaultBias: 0.56,
  },
  assists: {
    absTargetSlip: 0.15,
    absReleaseFactor: 0.35,
    tcTargetSlip: 0.14,
    tcCutStrength: 0.88,
  },
};

/** Gen3 Electric Formula — 840 kg, 100% electric instant torque 350/400 kW, 600 kW regen, 1-speed AWD */
export const CAR_SPEC_ELECTRIC_FE: CarSpec2026 = {
  id: 'electric_fe',
  engineKind: 'electric',
  hasActiveAero: false,
  hasErs: true,
  hasHalo: true,
  forwardGearCount: 1,
  awdFrontTorqueRatio: 0.35,
  massKg: 840,
  gravity: 9.81,
  airDensity: 1.225,
  chassisHalfExtents: { x: 0.74, y: 0.25, z: 2.02 },
  wheelRadius: 0.35,
  wheelWidth: 0.31,
  wheelInertia: 1.18,
  maxSteerAngleRad: 0.45,
  suspension: {
    restLength: 0.45,
    maxTravel: 0.16,
    frontSpringStiffness: 120000,
    rearSpringStiffness: 112000,
    frontBumpDamping: 8900,
    frontReboundDamping: 11800,
    rearBumpDamping: 8400,
    rearReboundDamping: 11200,
    frontAntiRollStiffness: 40000,
    rearAntiRollStiffness: 35000,
    maxNormalLoadN: 18000,
  },
  wheels: [
    { id: 'FL', mount: { x: -0.92, y: 0.04, z: -1.62 }, isFront: true, isLeft: true, isDriven: true },
    { id: 'FR', mount: { x: 0.92, y: 0.04, z: -1.62 }, isFront: true, isLeft: false, isDriven: true },
    { id: 'RL', mount: { x: -0.92, y: 0.04, z: 1.56 }, isFront: false, isLeft: true, isDriven: true },
    { id: 'RR', mount: { x: 0.92, y: 0.04, z: 1.56 }, isFront: false, isLeft: false, isDriven: true },
  ],
  tire: {
    nominalLoadN: 4600,
    loadSensitivity: 0.06,
    minFrictionScale: 0.88,
    maxFrictionScale: 1.25,
    longitudinal: { B: 10.2, C: 1.3, D: 2.28, E: -0.35 },
    lateral: { B: 8.6, C: 1.3, D: 2.52, E: -0.35 },
    lowSpeedDampingMs: 2.0,
  },
  aero: {
    cornerCdA: 0.72,
    straightCdA: 0.72,
    cornerClA: 2.15,
    straightClA: 2.15,
    cornerFrontBalance: 0.44,
    straightFrontBalance: 0.44,
    autoCloseBrakeThreshold: 0.15,
    autoCloseSteerThreshold: 0.35,
    minSpeedForStraightMs: 999,
    flapTransitionRate: 0,
    centerOfPressureY: 0.13,
  },
  powertrain: {
    idleRpm: 400,
    maxRpm: 18500,
    shiftUpRpm: 99999,
    shiftDownRpm: 0,
    shiftDurationSec: 0,
    // index 0 = Reverse, index 1 = single direct-drive ratio (~330 km/h @ ~18,300 RPM)
    gearRatios: [-2.8, 1.0],
    finalDriveRatio: 7.35,
    drivetrainEfficiency: 0.97,
    icePeakPowerKw: 0,
    mgukMaxPowerKw: 350,
    mgukMaxRegenKw: 600,
    electricAttackPowerKw: 400,
    electricPeakTorqueNm: 420,
    electricAttackTorqueNm: 475,
    ersCapacityMj: 38.5,
    overtakeExtraEnergyMj: 5.0,
    standardTaperStartKmh: 315,
    standardTaperEndKmh: 345,
    overtakeTaperStartKmh: 335,
    overtakeTaperEndKmh: 365,
    engineBrakingNm: 260,
  },
  brakes: {
    maxTotalTorqueNm: 14200,
    minBias: 0.5,
    maxBias: 0.65,
    defaultBias: 0.56,
  },
  assists: {
    absTargetSlip: 0.14,
    absReleaseFactor: 0.32,
    tcTargetSlip: 0.13,
    tcCutStrength: 0.94,
  },
};

/** APEX GT Güvenlik Aracı — 1520 kg, 545 kW (730 bg) 4.0L V8 Biturbo, 8000 RPM, 7-speed DCT */
export const CAR_SPEC_SAFETY_GT: CarSpec2026 = {
  id: 'safety_gt',
  engineKind: 'v8_biturbo',
  hasActiveAero: false,
  hasErs: false,
  hasHalo: false,
  forwardGearCount: 7,
  awdFrontTorqueRatio: 0,
  massKg: 1520,
  gravity: 9.81,
  airDensity: 1.225,
  chassisHalfExtents: { x: 0.92, y: 0.24, z: 2.28 },
  wheelRadius: 0.35,
  wheelWidth: 0.32,
  wheelInertia: 1.45,
  maxSteerAngleRad: 0.48,
  suspension: {
    restLength: 0.47,
    maxTravel: 0.17,
    frontSpringStiffness: 165000,
    rearSpringStiffness: 158000,
    frontBumpDamping: 12500,
    frontReboundDamping: 16500,
    rearBumpDamping: 11800,
    rearReboundDamping: 15600,
    frontAntiRollStiffness: 46000,
    rearAntiRollStiffness: 40000,
    maxNormalLoadN: 24000,
  },
  wheels: [
    { id: 'FL', mount: { x: -0.94, y: 0.04, z: -1.46 }, isFront: true, isLeft: true, isDriven: false },
    { id: 'FR', mount: { x: 0.94, y: 0.04, z: -1.46 }, isFront: true, isLeft: false, isDriven: false },
    { id: 'RL', mount: { x: -0.94, y: 0.04, z: 1.4 }, isFront: false, isLeft: true, isDriven: true },
    { id: 'RR', mount: { x: 0.94, y: 0.04, z: 1.4 }, isFront: false, isLeft: false, isDriven: true },
  ],
  tire: {
    nominalLoadN: 6800,
    loadSensitivity: 0.055,
    minFrictionScale: 0.88,
    maxFrictionScale: 1.22,
    longitudinal: { B: 10.2, C: 1.32, D: 1.95, E: -0.3 },
    lateral: { B: 8.8, C: 1.32, D: 2.05, E: -0.3 },
    lowSpeedDampingMs: 2.0,
  },
  aero: {
    cornerCdA: 0.78,
    straightCdA: 0.78,
    cornerClA: 1.15,
    straightClA: 1.15,
    cornerFrontBalance: 0.44,
    straightFrontBalance: 0.44,
    autoCloseBrakeThreshold: 0.15,
    autoCloseSteerThreshold: 0.35,
    minSpeedForStraightMs: 999,
    flapTransitionRate: 0,
    centerOfPressureY: 0.18,
  },
  powertrain: {
    idleRpm: 1100,
    maxRpm: 8000,
    shiftUpRpm: 7650,
    shiftDownRpm: 4200,
    shiftDurationSec: 0.075,
    // index 0 = Reverse, 1..7 = Forward (~319 km/h @ 7,850 RPM)
    gearRatios: [-2.85, 3.2, 2.38, 1.84, 1.48, 1.24, 1.07, 0.94],
    finalDriveRatio: 3.45,
    drivetrainEfficiency: 0.93,
    icePeakPowerKw: 545,
    mgukMaxPowerKw: 0,
    mgukMaxRegenKw: 0,
    ersCapacityMj: 0,
    overtakeExtraEnergyMj: 0,
    standardTaperStartKmh: 0,
    standardTaperEndKmh: 0,
    overtakeTaperStartKmh: 0,
    overtakeTaperEndKmh: 0,
    engineBrakingNm: 210,
  },
  brakes: {
    maxTotalTorqueNm: 18500,
    minBias: 0.52,
    maxBias: 0.66,
    defaultBias: 0.59,
  },
  assists: {
    absTargetSlip: 0.13,
    absReleaseFactor: 0.32,
    tcTargetSlip: 0.12,
    tcCutStrength: 0.94,
  },
};

/** 2006–2013 Classic V8 — 640 kg, 18,000 RPM NA V8 (565 kW), 7-speed, blown-diffuser grip, no ERS/ActiveAero/Halo */
export const CAR_SPEC_CLASSIC_V8: CarSpec2026 = {
  id: 'classic_v8',
  engineKind: 'v8_na',
  hasActiveAero: false,
  hasErs: false,
  hasHalo: false,
  forwardGearCount: 7,
  awdFrontTorqueRatio: 0,
  massKg: 640,
  gravity: 9.81,
  airDensity: 1.225,
  chassisHalfExtents: { x: 0.71, y: 0.22, z: 2.04 },
  wheelRadius: 0.34,
  wheelWidth: 0.35,
  wheelInertia: 1.08,
  maxSteerAngleRad: 0.44,
  suspension: {
    restLength: 0.44,
    maxTravel: 0.15,
    frontSpringStiffness: 115000,
    rearSpringStiffness: 106000,
    frontBumpDamping: 8100,
    frontReboundDamping: 10800,
    rearBumpDamping: 7700,
    rearReboundDamping: 10200,
    frontAntiRollStiffness: 40000,
    rearAntiRollStiffness: 32000,
    maxNormalLoadN: 24000,
  },
  wheels: [
    { id: 'FL', mount: { x: -0.9, y: 0.03, z: -1.65 }, isFront: true, isLeft: true, isDriven: false },
    { id: 'FR', mount: { x: 0.9, y: 0.03, z: -1.65 }, isFront: true, isLeft: false, isDriven: false },
    { id: 'RL', mount: { x: -0.9, y: 0.03, z: 1.55 }, isFront: false, isLeft: true, isDriven: true },
    { id: 'RR', mount: { x: 0.9, y: 0.03, z: 1.55 }, isFront: false, isLeft: false, isDriven: true },
  ],
  tire: {
    nominalLoadN: 4200,
    loadSensitivity: 0.06,
    minFrictionScale: 0.9,
    maxFrictionScale: 1.28,
    longitudinal: { B: 10.4, C: 1.3, D: 2.38, E: -0.35 },
    lateral: { B: 9.0, C: 1.3, D: 2.68, E: -0.35 },
    lowSpeedDampingMs: 2.0,
  },
  aero: {
    cornerCdA: 0.89,
    straightCdA: 0.89,
    cornerClA: 3.45,
    straightClA: 3.45,
    cornerFrontBalance: 0.43,
    straightFrontBalance: 0.43,
    autoCloseBrakeThreshold: 0.15,
    autoCloseSteerThreshold: 0.35,
    minSpeedForStraightMs: 999,
    flapTransitionRate: 0,
    centerOfPressureY: 0.13,
  },
  powertrain: {
    idleRpm: 4600,
    maxRpm: 18000,
    shiftUpRpm: 17450,
    shiftDownRpm: 11200,
    shiftDurationSec: 0.04,
    // index 0 = Reverse, 1..7 = Forward (~347 km/h @ 17,800 RPM)
    gearRatios: [-2.85, 3.12, 2.46, 2.0, 1.67, 1.41, 1.21, 1.05],
    finalDriveRatio: 6.25,
    drivetrainEfficiency: 0.94,
    icePeakPowerKw: 565,
    mgukMaxPowerKw: 0,
    mgukMaxRegenKw: 0,
    ersCapacityMj: 0,
    overtakeExtraEnergyMj: 0,
    standardTaperStartKmh: 0,
    standardTaperEndKmh: 0,
    overtakeTaperStartKmh: 0,
    overtakeTaperEndKmh: 0,
    engineBrakingNm: 155,
  },
  brakes: {
    maxTotalTorqueNm: 13200,
    minBias: 0.5,
    maxBias: 0.65,
    defaultBias: 0.58,
  },
  assists: {
    absTargetSlip: 0.14,
    absReleaseFactor: 0.32,
    tcTargetSlip: 0.13,
    tcCutStrength: 0.92,
  },
};

export const VEHICLE_SPECS: Record<VehicleClassId, CarSpec2026> = {
  af26: CAR_SPEC_2026,
  classic_v8: CAR_SPEC_CLASSIC_V8,
  classic_v10: CAR_SPEC_CLASSIC_V10,
  classic_v12: CAR_SPEC_CLASSIC_V12,
  electric_fe: CAR_SPEC_ELECTRIC_FE,
  safety_gt: CAR_SPEC_SAFETY_GT,
};

export const VEHICLE_CLASSES: readonly VehicleClassMeta[] = [
  {
    id: 'af26',
    nameTr: '2027 Hibrit V6',
    eraTr: '2027',
    engineKind: 'v6_hybrid',
    powerLabelTr: '750 kW (ICE+ERS)',
    maxRpmLabel: '12.500 RPM',
    weightLabel: '768 kg',
    gearsLabel: '8 İleri',
    badgeTr: 'AKTİF AERO • ERS',
    descriptionTr: 'Yeni nesil turbo hibrit, aktif kanat ve 350 kW MGU-K.',
    accentHex: '#00d1ff',
  },
  {
    id: 'classic_v8',
    nameTr: '2006–13 Klasik V8',
    eraTr: '2010',
    engineKind: 'v8_na',
    powerLabelTr: '565 kW Atmosferik',
    maxRpmLabel: '18.000 RPM',
    weightLabel: '640 kg',
    gearsLabel: '7 İleri',
    badgeTr: 'V8 • 18K RPM',
    descriptionTr: 'Blown-diffuser yüksek viraj tutuşu, Halo yok, 18.000 RPM.',
    accentHex: '#3b82f6',
  },
  {
    id: 'classic_v10',
    nameTr: "2000'ler Klasik V10",
    eraTr: '2004',
    engineKind: 'v10_na',
    powerLabelTr: '670 kW Atmosferik',
    maxRpmLabel: '19.000 RPM',
    weightLabel: '605 kg',
    gearsLabel: '7 İleri',
    badgeTr: 'V10 ÇIĞLIK',
    descriptionTr: 'Tüy sıklet şasi, Halo yok, saf yüksek devir V10 gücü.',
    accentHex: '#ff4d4f',
  },
  {
    id: 'classic_v12',
    nameTr: "1990'lar Klasik V12",
    eraTr: '1995',
    engineKind: 'v12_na',
    powerLabelTr: '610 kW Atmosferik',
    maxRpmLabel: '16.500 RPM',
    weightLabel: '595 kg',
    gearsLabel: '6 İleri',
    badgeTr: 'V12 SENFONİ',
    descriptionTr: 'En hafif şasi, düşük arka kanat, ham ve çevik sürüş.',
    accentHex: '#ffb020',
  },
  {
    id: 'electric_fe',
    nameTr: 'Elektrikli Formula Gen3',
    eraTr: 'GEN3',
    engineKind: 'electric',
    powerLabelTr: '350/400 kW Elektrik',
    maxRpmLabel: '18.500 RPM',
    weightLabel: '840 kg',
    gearsLabel: '1 İleri AWD',
    badgeTr: 'ANINDA TORK • AWD',
    descriptionTr: 'Sıfır emisyon, 600 kW rejenerasyon ve dört çeker kalkış.',
    accentHex: '#a855f7',
  },
  {
    id: 'safety_gt',
    nameTr: 'SLS GT Güvenlik Aracı',
    eraTr: 'GT',
    engineKind: 'v8_biturbo',
    powerLabelTr: '545 kW (730 bg)',
    maxRpmLabel: '8.000 RPM',
    weightLabel: '1.520 kg',
    gearsLabel: '7 İleri DCT',
    badgeTr: 'V8 BİTURBO • GT',
    descriptionTr: '4.0L V8 biturbo güç, GT coupe gövde ve çakarlı tavan barı.',
    accentHex: '#e10600',
  },
];
