import * as THREE from 'three';
import {
  CAR_SPEC_2026,
  FICTIONAL_TEAMS,
  type BuiltCircuit,
  type DamageState,
  type DebrisEvent,
  type TeamSpec,
  type Vec3,
  type VehicleClassId,
  applyImpactDamage,
  createInitialDamageState,
  getOffsetPoint,
  isTerminalDamage,
  sampleCircuitAtDistance,
} from '@apex/shared';
import type { PbrTextureSet } from '../render/pbrTextures.js';
import { ProceduralCarMesh } from '../render/proceduralCarMesh.js';

export type AiDifficulty = 'easy' | 'normal' | 'hard';

export const AI_DIFFICULTY_LABELS_TR: Record<AiDifficulty, string> = {
  easy: 'Kolay',
  normal: 'Normal',
  hard: 'Zor',
};

interface DifficultyParams {
  paceScale: number;
  accelMs2: number;
  brakeMs2: number;
  gripScale: number;
  reactionBoost: number;
  cornerConfidence: number;
  defendsLine: boolean;
}

const DIFFICULTY_PARAMS: Record<AiDifficulty, DifficultyParams> = {
  easy: {
    paceScale: 0.78,
    accelMs2: 15.5,
    brakeMs2: 26,
    gripScale: 0.88,
    reactionBoost: 0.9,
    cornerConfidence: 0.84,
    defendsLine: false,
  },
  normal: {
    paceScale: 0.91,
    accelMs2: 19.2,
    brakeMs2: 31,
    gripScale: 0.98,
    reactionBoost: 0.98,
    cornerConfidence: 0.96,
    defendsLine: false,
  },
  hard: {
    paceScale: 1.04,
    accelMs2: 23.0,
    brakeMs2: 37,
    gripScale: 1.1,
    reactionBoost: 1.06,
    cornerConfidence: 1.07,
    defendsLine: true,
  },
};

export interface AiCarState {
  id: string;
  team: TeamSpec;
  vehicleClass: VehicleClassId;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  mesh: ProceduralCarMesh;
  gridSlotIndex: number;
  gridLaneOffset: number;
  s: number;
  lap: number;
  totalProgress: number;
  speedMs: number;
  lateralOffset: number;
  lateralVel: number;
  targetLateral: number;
  baseLineOffset: number;
  skillJitter: number;
  position: Vec3;
  yawRad: number;
  steerAngleRad: number;
  bodyRollRad: number;
  orientation: THREE.Quaternion;
  finished: boolean;
  finishTimeSec: number | null;
  overtakeSide: -1 | 1;
  overtakeTimer: number;
  wheelRot: number;
  damage: DamageState;
  dnf: boolean;
  dnfReason: string;
}

export interface AiStandingSnapshot {
  id: string;
  code: string;
  name: string;
  teamName: string;
  teamColor: string;
  driverNumber: number;
  totalProgress: number;
  lap: number;
  s: number;
  position: Vec3;
  yawRad: number;
  speedKmh: number;
  isPlayer: boolean;
  finished: boolean;
  finishTimeSec: number | null;
  dnf: boolean;
  dnfReason: string;
  vehicleClass: VehicleClassId;
}

export interface AiCollisionResult {
  applied: boolean;
  dnfTriggered: boolean;
  reasonTr: string;
  position: Vec3;
  s: number;
  driverName: string;
  debris: DebrisEvent[];
}

export interface SafetyCarFollowState {
  active: boolean;
  s: number;
  speedMs: number;
}

const MAX_LANE_CHANGE_SPEED = 2.6; // m/s smooth non-zig-zag steering cap
const START_HOLD_LANE_METERS = 110; // hold grid lane cleanly off the start
const AI_ALLOWED_CLASSES: readonly VehicleClassId[] = [
  'af26',
  'classic_v8',
  'classic_v10',
  'classic_v12',
  'electric_fe',
];

export class AiDriverManager {
  private readonly scene: THREE.Scene;
  private readonly pbr?: PbrTextureSet;
  private readonly cars: AiCarState[] = [];
  private circuit: BuiltCircuit | null = null;
  private difficulty: AiDifficulty = 'normal';
  private totalLaps = 3;
  private raceElapsedSec = 0;

  // Reusable math objects
  private readonly fwdVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3();
  private readonly basisMat = new THREE.Matrix4();
  private readonly targetQuat = new THREE.Quaternion();
  private readonly rollQuat = new THREE.Quaternion();
  private readonly yawAxis = new THREE.Vector3(0, 0, 1);

  constructor(scene: THREE.Scene, pbr?: PbrTextureSet) {
    this.scene = scene;
    this.pbr = pbr;
  }

  public getCars(): readonly AiCarState[] {
    return this.cars;
  }

  public getDifficulty(): AiDifficulty {
    return this.difficulty;
  }

  public setDifficulty(difficulty: AiDifficulty): void {
    this.difficulty = difficulty;
  }

  public setVehicleClass(classId: VehicleClassId): void {
    const safeClass: VehicleClassId = classId === 'safety_gt' ? 'af26' : classId;
    for (const car of this.cars) {
      car.vehicleClass = safeClass;
      car.mesh.setVehicleClass(safeClass);
      car.mesh.setTeam(car.team);
    }
  }

  public setupRace(
    circuit: BuiltCircuit,
    playerTeamId: string,
    difficulty: AiDifficulty,
    totalLaps: number,
    rivalCount = 7,
    _vehicleClass: VehicleClassId = 'af26',
  ): void {
    this.dispose();
    this.circuit = circuit;
    this.difficulty = difficulty;
    this.totalLaps = totalLaps;
    this.raceElapsedSec = 0;

    const otherTeams = FICTIONAL_TEAMS.filter((t) => t.id !== playerTeamId);
    const count = Math.min(rivalCount, otherTeams.length, circuit.gridSlots.length - 1);

    // Shuffle allowed non-safety-car classes so every race features a vibrant mixed grid
    const classBag: VehicleClassId[] = [];
    while (classBag.length < count) {
      const round = [...AI_ALLOWED_CLASSES];
      for (let k = round.length - 1; k > 0; k--) {
        const r = Math.floor(Math.random() * (k + 1));
        const tmp = round[k];
        round[k] = round[r];
        round[r] = tmp;
      }
      classBag.push(...round);
    }

    for (let i = 0; i < count; i++) {
      const team = otherTeams[i];
      const aiClass = classBag[i];
      const driver = team.drivers[0];
      const slotIdx = i;
      const slot = circuit.gridSlots[slotIdx];
      const row = Math.floor(slotIdx / 2);
      const col = slotIdx % 2 === 0 ? -1 : 1;
      const distBehind = 8 + row * 8.5;
      const startS = (((circuit.lengthMeters - distBehind) % circuit.lengthMeters) + circuit.lengthMeters) % circuit.lengthMeters;
      const startSample = sampleCircuitAtDistance(circuit, startS);
      const safeMaxLat = startSample.roadWidth * 0.36;
      const startLat = Math.max(-safeMaxLat, Math.min(safeMaxLat, col * Math.min(2.6, startSample.roadWidth * 0.22)));

      const mesh = new ProceduralCarMesh(team, this.pbr, aiClass);
      mesh.setTeam(team);
      this.scene.add(mesh.root);

      const baseLineOffset = ((i % 3) - 1) * 0.85;
      const skillJitter = 0.96 + (count - i) * 0.011;
      const initQuat = this.computeTargetQuat(startSample.right, startSample.up, startSample.tangent, 0);

      const state: AiCarState = {
        id: `ai-${team.id}`,
        team,
        vehicleClass: aiClass,
        driverName: driver.name,
        driverCode: driver.code,
        driverNumber: driver.number,
        mesh,
        gridSlotIndex: slotIdx,
        gridLaneOffset: startLat,
        s: startS,
        lap: 0,
        totalProgress: -distBehind,
        speedMs: 0,
        lateralOffset: startLat,
        lateralVel: 0,
        targetLateral: startLat,
        baseLineOffset,
        skillJitter,
        position: { ...slot.position },
        yawRad: slot.yawRad,
        steerAngleRad: 0,
        bodyRollRad: 0,
        orientation: initQuat.clone(),
        finished: false,
        finishTimeSec: null,
        overtakeSide: i % 2 === 0 ? -1 : 1,
        overtakeTimer: 0,
        wheelRot: 0,
        damage: createInitialDamageState(),
        dnf: false,
        dnfReason: '',
      };

      this.applyMeshPose(state);
      this.cars.push(state);
    }
  }

  public resetPositions(): void {
    if (!this.circuit) return;
    this.raceElapsedSec = 0;

    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      const slot = this.circuit.gridSlots[car.gridSlotIndex];
      const row = Math.floor(car.gridSlotIndex / 2);
      const col = car.gridSlotIndex % 2 === 0 ? -1 : 1;
      const distBehind = 8 + row * 8.5;
      const startS = (((this.circuit.lengthMeters - distBehind) % this.circuit.lengthMeters) + this.circuit.lengthMeters) % this.circuit.lengthMeters;
      const sample = sampleCircuitAtDistance(this.circuit, startS);
      const safeMaxLat = sample.roadWidth * 0.36;
      const startLat = Math.max(-safeMaxLat, Math.min(safeMaxLat, col * Math.min(2.6, sample.roadWidth * 0.22)));

      car.s = startS;
      car.lap = 0;
      car.totalProgress = -distBehind;
      car.speedMs = 0;
      car.gridLaneOffset = startLat;
      car.lateralOffset = startLat;
      car.lateralVel = 0;
      car.targetLateral = startLat;
      car.position = { ...slot.position };
      car.yawRad = slot.yawRad;
      car.steerAngleRad = 0;
      car.bodyRollRad = 0;
      car.orientation.copy(this.computeTargetQuat(sample.right, sample.up, sample.tangent, 0));
      car.finished = false;
      car.finishTimeSec = null;
      car.overtakeTimer = 0;
      car.damage = createInitialDamageState();
      car.dnf = false;
      car.dnfReason = '';
      car.mesh.applyDamageVisuals(car.damage);

      this.applyMeshPose(car);
    }
  }

  public applyCollisionToAi(
    aiId: string,
    impactG: number,
    localDir: Vec3,
  ): AiCollisionResult | null {
    const car = this.cars.find((c) => c.id === aiId);
    if (!car) return null;

    const alreadyDnf = car.dnf;
    const mag = Math.max(0.01, Math.hypot(localDir.x, localDir.y, localDir.z));
    const nx = localDir.x / mag;
    const ny = localDir.y / mag;
    const nz = localDir.z / mag;
    const refDt = 0.05;
    const refDv = impactG * 9.81 * refDt;
    const q = car.orientation;
    const carVel: Vec3 = {
      x: -Math.sin(car.yawRad) * car.speedMs,
      y: 0,
      z: -Math.cos(car.yawRad) * car.speedMs,
    };

    const appliedG = applyImpactDamage(car.damage, {
      deltaVelLocal: { x: nx * refDv, y: ny * refDv, z: nz * refDv },
      deltaVelWorld: { x: nx * refDv, y: ny * refDv, z: nz * refDv },
      gravity: 9.81,
      dt: refDt,
      carPos: car.position,
      carRot: { x: q.x, y: q.y, z: q.z, w: q.w },
      carVel,
      wheelMounts: [
        CAR_SPEC_2026.wheels[0].mount,
        CAR_SPEC_2026.wheels[1].mount,
        CAR_SPEC_2026.wheels[2].mount,
        CAR_SPEC_2026.wheels[3].mount,
      ],
    });

    const debris = car.damage.debrisQueue.splice(0, car.damage.debrisQueue.length);
    car.mesh.applyDamageVisuals(car.damage);

    const term = isTerminalDamage(car.damage);
    let dnfTriggered = false;
    if (term.terminal && !alreadyDnf) {
      car.dnf = true;
      car.dnfReason = term.reasonTr;
      dnfTriggered = true;
    }

    return {
      applied: appliedG > 0 || debris.length > 0,
      dnfTriggered,
      reasonTr: term.reasonTr,
      position: { ...car.position },
      s: car.s,
      driverName: car.driverName,
      debris,
    };
  }

  public update(
    dt: number,
    raceActive: boolean,
    playerPos: Vec3,
    playerProgress: number,
    speedLimitMs = 999,
    playerSpeedMs = 0,
    safetyCar: SafetyCarFollowState | null = null,
  ): void {
    if (!this.circuit || this.cars.length === 0) return;

    const safeDt = Math.max(0.0005, Math.min(dt, 0.05));
    const circuit = this.circuit;
    const len = circuit.lengthMeters;
    const diff = DIFFICULTY_PARAMS[this.difficulty];
    const wheelRadius = CAR_SPEC_2026.wheelRadius;

    if (raceActive) {
      this.raceElapsedSec += safeDt;
    }

    const scActive = Boolean(safetyCar?.active);
    const scS = safetyCar?.s ?? 0;
    const scSpeed = Math.max(0, safetyCar?.speedMs ?? 0);

    // Precompute SC queue order (closest behind SC first) so AI never leapfrog behind SC
    const scOrderRank = new Map<string, { prevCar: AiCarState | null; gapToSc: number }>();
    if (scActive) {
      const queued = this.cars
        .filter((c) => !c.dnf)
        .map((c) => ({
          car: c,
          gapToSc: ((scS - c.s) % len + len) % len,
        }))
        .filter((x) => x.gapToSc > 0 && x.gapToSc < 220)
        .sort((a, b) => a.gapToSc - b.gapToSc);
      for (let q = 0; q < queued.length; q++) {
        scOrderRank.set(queued[q].car.id, {
          prevCar: q > 0 ? queued[q - 1].car : null,
          gapToSc: queued[q].gapToSc,
        });
      }
    }

    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      const currentSample = sampleCircuitAtDistance(circuit, car.s);

      if (!raceActive) {
        const targetQ = this.computeTargetQuat(currentSample.right, currentSample.up, currentSample.tangent, 0);
        car.orientation.slerp(targetQ, 1 - Math.exp(-8 * safeDt));
        this.applyMeshPose(car);
        continue;
      }

      // 0. DNF cars gently pull onto the run-off shoulder and coast to a stop
      if (car.dnf) {
        const shoulderSide = car.lateralOffset >= 0 ? 1 : -1;
        const shoulderLat = shoulderSide * Math.min(currentSample.roadWidth * 0.48 + 1.8, currentSample.roadWidth * 0.5 + 2.4);
        car.targetLateral = shoulderLat;
        const latErr = car.targetLateral - car.lateralOffset;
        car.lateralVel = Math.max(-2.0, Math.min(2.0, latErr * 1.6));
        car.lateralOffset += car.lateralVel * safeDt;
        car.speedMs = Math.max(0, car.speedMs - 14 * safeDt);
        const dsStop = car.speedMs * safeDt;
        car.s = (car.s + dsStop) % len;
        car.wheelRot += (car.speedMs / wheelRadius) * safeDt;
        const stopSample = sampleCircuitAtDistance(circuit, car.s);
        car.position = getOffsetPoint(stopSample, car.lateralOffset, 0.65);
        car.steerAngleRad *= Math.exp(-6 * safeDt);
        const targetQ = this.computeTargetQuat(stopSample.right, stopSample.up, stopSample.tangent, 0);
        car.orientation.slerp(targetQ, 1 - Math.exp(-8 * safeDt));
        this.applyMeshPose(car);
        continue;
      }

      // 1. Smooth 180m curvature braking lookahead
      let minLookTarget = currentSample.targetSpeedMs * diff.cornerConfidence;
      const lookDistances = [16, 36, 62, 95, 135, 180];
      for (let k = 0; k < lookDistances.length; k++) {
        const d = lookDistances[k];
        const ahead = sampleCircuitAtDistance(circuit, car.s + d);
        const cornerTarget = ahead.targetSpeedMs * diff.cornerConfidence;
        const brakeLimit = Math.sqrt(
          Math.max(0, cornerTarget * cornerTarget + 2 * diff.brakeMs2 * d * 0.85),
        );
        if (brakeLimit < minLookTarget) {
          minLookTarget = brakeLimit;
        }
      }

      // Subtle competitive rubber-banding keeps battles alive without fake teleporting
      const progressGap = playerProgress - car.totalProgress;
      const rubberBand = Math.max(0.95, Math.min(1.05, 1.0 + progressGap * 0.00014));
      // Wing damage slows the AI car (0.82x..0.94x pace)
      const wingDamagePenalty =
        car.damage.frontWingDetached || car.damage.rearWingDetached
          ? 0.82
          : Math.min(car.damage.frontWing, car.damage.rearWing) < 0.88
            ? 0.86 + Math.min(car.damage.frontWing, car.damage.rearWing) * 0.09
            : 1.0;
      let targetSpeed = minLookTarget * diff.paceScale * car.skillJitter * rubberBand * wingDamagePenalty;

      if (car.finished) {
        targetSpeed = Math.min(targetSpeed, 42);
      }

      const absCurv = Math.abs(currentSample.curvature);
      if (absCurv > 0.012) {
        targetSpeed = Math.min(targetSpeed, (32.0 * diff.gripScale) / Math.sqrt(absCurv * 100));
      }
      targetSpeed = Math.max(18, Math.min(94, targetSpeed, speedLimitMs));

      // Strictly keep AI inside ±(roadWidth * 0.36) so they never touch walls or leave track
      const maxLat = Math.max(1.5, currentSample.roadWidth * 0.36);

      // 2. Clean Start Lane Hold (first 110m after launch) — zero Turn 1 weaving chaos
      let desiredLat = car.gridLaneOffset;
      let evadingObstacle = false;
      let emergencyBraking = false;
      const scEntry = scActive ? scOrderRank.get(car.id) : undefined;
      const scGapAheadRaw = scActive ? ((scS - car.s) % len + len) % len : 99999;
      const aheadOfSc = scActive && scGapAheadRaw > len - 35;

      if (scActive && (scEntry || aheadOfSc)) {
        // Strict single-file queue behind Safety Car: NO overtaking, smoothly center near 0 (±1.2m max)
        desiredLat = Math.max(-1.2, Math.min(1.2, car.baseLineOffset * 0.4));
        if (aheadOfSc) {
          // Started slightly ahead when SC deployed: slow sharply so SC overtakes cleanly
          targetSpeed = Math.min(targetSpeed, Math.max(4, scSpeed * 0.45));
        } else if (scEntry) {
          const gapToSc = scEntry.gapToSc;
          if (!scEntry.prevCar) {
            // Directly behind SC
            if (gapToSc < 18) {
              const brakeRatio = Math.max(0, Math.min(1, (gapToSc - 11.0) / 14.0));
              targetSpeed = Math.min(targetSpeed, scSpeed * brakeRatio);
            } else {
              const catchBonus = Math.max(0, Math.min(12, (gapToSc - 24) * 0.25));
              targetSpeed = Math.min(targetSpeed, scSpeed + catchBonus);
            }
          } else {
            // Behind another queued AI car
            const gapToAhead = ((scEntry.prevCar.s - car.s) % len + len) % len;
            if (gapToAhead < 17) {
              const brakeRatio = Math.max(0, Math.min(1, (gapToAhead - 10.0) / 12.0));
              targetSpeed = Math.min(targetSpeed, scEntry.prevCar.speedMs * brakeRatio);
            } else {
              const catchBonus = Math.max(0, Math.min(12, (gapToAhead - 20) * 0.25));
              targetSpeed = Math.min(targetSpeed, Math.max(scSpeed, scEntry.prevCar.speedMs) + catchBonus);
            }
          }
          // Never exceed SC pace once close in the queue
          if (gapToSc < 22) {
            targetSpeed = Math.min(targetSpeed, scSpeed);
          }
        }
      } else if (car.totalProgress > START_HOLD_LANE_METERS) {
        const aheadApex = sampleCircuitAtDistance(circuit, car.s + 30);
        const blendCurv = currentSample.curvature * 0.5 + aheadApex.curvature * 0.5;
        const apexOffset = -Math.sign(blendCurv) * Math.min(Math.abs(blendCurv) * 260, maxLat * 0.72);
        desiredLat = car.baseLineOffset * 0.35 + apexOffset;

        const halfRoad = currentSample.roadWidth * 0.5;
        const evasionMaxLat = Math.max(maxLat, halfRoad - 1.35);

        // 3. Bulletproof Predictive AI-to-AI avoidance & overtaking (scan up to 145m ahead)
        car.overtakeTimer = Math.max(0, car.overtakeTimer - safeDt);
        for (let j = 0; j < this.cars.length; j++) {
          if (i === j) continue;
          const other = this.cars[j];
          let ds = other.s - car.s;
          if (ds < -len * 0.5) ds += len;
          if (ds > len * 0.5) ds -= len;

          if (ds > 0 && ds < 145) {
            const dLat = other.lateralOffset - car.lateralOffset;
            const absLat = Math.abs(dLat);
            const closingSpeed = Math.max(0, car.speedMs - other.speedMs);

            if ((closingSpeed > 3 && ds < 145) || ds < 40) {
              if (absLat < 3.4) {
                if (car.overtakeTimer <= 0) {
                  const roomRight = evasionMaxLat - other.lateralOffset;
                  const roomLeft = other.lateralOffset + evasionMaxLat;
                  car.overtakeSide = roomRight >= roomLeft ? 1 : -1;
                  car.overtakeTimer = 1.6;
                }
                desiredLat = Math.max(
                  -evasionMaxLat,
                  Math.min(evasionMaxLat, other.lateralOffset + car.overtakeSide * 4.2),
                );
                evadingObstacle = true;

                // Exact kinematic safe braking distance (stops completely if blocked!)
                const obsSpeed = other.dnf ? 0 : Math.max(0, other.speedMs);
                const safeSpeed = Math.sqrt(
                  Math.max(0, obsSpeed * obsSpeed + 2 * 22 * Math.max(0, ds - 9.5)),
                );
                if (safeSpeed < targetSpeed) {
                  targetSpeed = Math.min(targetSpeed, safeSpeed);
                  emergencyBraking = true;
                }
              } else if (ds < 7.0 && absLat < 2.8) {
                const pushDir = dLat >= 0 ? -1 : 1;
                desiredLat = Math.max(-evasionMaxLat, Math.min(evasionMaxLat, car.lateralOffset + pushDir * 1.2));
              }
            }
          }
        }

        // 4. Bulletproof Anti-Rear-End Player Avoidance (scan up to 145m ahead!)
        const pdx = playerPos.x - car.position.x;
        const pdz = playerPos.z - car.position.z;
        const pDistSq = pdx * pdx + pdz * pdz;
        if (pDistSq < 150 * 150) {
          const fwdDot = pdx * currentSample.tangent.x + pdz * currentSample.tangent.z;
          const latDot = pdx * currentSample.right.x + pdz * currentSample.right.z;
          const relLat = latDot; // player lateral offset relative to AI
          const absRelLat = Math.abs(relLat);
          const obsSpeed = Math.max(0, playerSpeedMs);
          const closingSpeed = Math.max(0, car.speedMs - obsSpeed);

          if (fwdDot > 0 && fwdDot < 145 && (closingSpeed > 3 || fwdDot < 40)) {
            if (absRelLat < 3.8) {
              // Immediately commit to the wider open side of the road
              const playerLatOnRoad = car.lateralOffset + relLat;
              const roomRight = evasionMaxLat - playerLatOnRoad;
              const roomLeft = playerLatOnRoad + evasionMaxLat;
              const passDir = roomRight >= roomLeft ? 1 : -1;
              desiredLat = Math.max(
                -evasionMaxLat,
                Math.min(evasionMaxLat, playerLatOnRoad + passDir * 4.4),
              );
              evadingObstacle = true;
            }

            // If still laterally aligned (< 3.4m), brake smoothly down to safeSpeed (all the way to 0 km/h!)
            if (absRelLat < 3.4) {
              const safeSpeed = Math.sqrt(
                Math.max(0, obsSpeed * obsSpeed + 2 * 22 * Math.max(0, fwdDot - 9.5)),
              );
              if (safeSpeed < targetSpeed) {
                targetSpeed = Math.min(targetSpeed, safeSpeed);
                emergencyBraking = true;
              }
              if (fwdDot < 11.5 && absRelLat < 2.6) {
                targetSpeed = Math.min(targetSpeed, obsSpeed * 0.5);
                emergencyBraking = true;
              }
            }
          } else if (Math.abs(fwdDot) <= 6.0 && absRelLat < 2.8) {
            // Side-by-side: leave >= 2.8m racing room
            const pushDir = relLat >= 0 ? -1 : 1;
            desiredLat = Math.max(-evasionMaxLat, Math.min(evasionMaxLat, car.lateralOffset + pushDir * 1.5));
          } else if (diff.defendsLine && fwdDot < -6.0 && fwdDot > -18 && Math.abs(blendCurv) > 0.002) {
            const inside = -Math.sign(blendCurv) * maxLat * 0.65;
            desiredLat = inside;
          }
        }
      } else {
        // Still keep longitudinal spacing off the line AND avoid stopped player
        for (let j = 0; j < this.cars.length; j++) {
          if (i === j) continue;
          const other = this.cars[j];
          let ds = other.s - car.s;
          if (ds < -len * 0.5) ds += len;
          if (ds > len * 0.5) ds -= len;
          if (ds > 0 && ds < 12 && Math.abs(other.lateralOffset - car.lateralOffset) < 2.6) {
            const safeSpeed = Math.sqrt(
              Math.max(0, other.speedMs * other.speedMs + 2 * 22 * Math.max(0, ds - 9.0)),
            );
            targetSpeed = Math.min(targetSpeed, safeSpeed);
          }
        }
        const pdx = playerPos.x - car.position.x;
        const pdz = playerPos.z - car.position.z;
        const fwdDot = pdx * currentSample.tangent.x + pdz * currentSample.tangent.z;
        const latDot = pdx * currentSample.right.x + pdz * currentSample.right.z;
        if (fwdDot > 0 && fwdDot < 35 && Math.abs(latDot) < 3.4) {
          const safeSpeed = Math.sqrt(
            Math.max(0, Math.max(0, playerSpeedMs) ** 2 + 2 * 22 * Math.max(0, fwdDot - 9.5)),
          );
          targetSpeed = Math.min(targetSpeed, safeSpeed);
          if (fwdDot < 25) {
            const roomRight = maxLat - (car.lateralOffset + latDot);
            const roomLeft = car.lateralOffset + latDot + maxLat;
            desiredLat = Math.max(-maxLat, Math.min(maxLat, car.lateralOffset + (roomRight >= roomLeft ? 3.8 : -3.8)));
            evadingObstacle = true;
            emergencyBraking = true;
          }
        }
      }

      // Clamp target strictly inside safe track bounds (wider evasion margin when dodging!)
      const activeMaxLat = evadingObstacle ? Math.max(maxLat, currentSample.roadWidth * 0.5 - 1.35) : maxLat;
      car.targetLateral = Math.max(-activeMaxLat, Math.min(activeMaxLat, desiredLat));

      // Crisp evasive steering (5.8 m/s) when dodging obstacles; smooth 2.6 m/s otherwise
      const latCap = evadingObstacle ? 5.8 : MAX_LANE_CHANGE_SPEED;
      const latErr = car.targetLateral - car.lateralOffset;
      const desiredLatVel = Math.max(-latCap, Math.min(latCap, latErr * (evadingObstacle ? 3.8 : 2.4)));
      car.lateralVel += (desiredLatVel - car.lateralVel) * (1 - Math.exp(-(evadingObstacle ? 8.5 : 5.0) * safeDt));
      car.lateralOffset = Math.max(-activeMaxLat, Math.min(activeMaxLat, car.lateralOffset + car.lateralVel * safeDt));

      // 5. Smooth longitudinal speed integration (emergency deceleration when avoiding rear-end!)
      if (car.speedMs < targetSpeed) {
        const dragFactor = Math.max(0.28, 1 - (car.speedMs / 100) * 0.62);
        const classBoost =
          car.vehicleClass === 'classic_v10'
            ? 1.04
            : car.vehicleClass === 'classic_v8'
              ? 1.03
              : car.vehicleClass === 'classic_v12'
                ? 1.02
                : car.vehicleClass === 'electric_fe'
                  ? car.speedMs < 32
                    ? 1.1
                    : 0.96
                  : 1.0;
        const launchBoost = car.speedMs < 24 ? diff.reactionBoost : 1.0;
        const accel = diff.accelMs2 * dragFactor * launchBoost * classBoost;
        car.speedMs = Math.min(targetSpeed, car.speedMs + accel * safeDt);
      } else {
        const decel = emergencyBraking ? Math.max(diff.brakeMs2, 38) : diff.brakeMs2;
        car.speedMs = Math.max(targetSpeed, car.speedMs - decel * safeDt);
      }

      // 6. Continuous interpolated advance along spline (strictly clamped behind Safety Car!)
      const prevS = car.s;
      let dsMove = car.speedMs * safeDt;
      if (scActive && scEntry) {
        const maxMoveSc = Math.max(0, scEntry.gapToSc - 11.0);
        if (dsMove > maxMoveSc) {
          dsMove = maxMoveSc;
          car.speedMs = Math.min(car.speedMs, scSpeed);
        }
        if (scEntry.prevCar) {
          const gapToAhead = ((scEntry.prevCar.s - car.s) % len + len) % len;
          const maxMoveAhead = Math.max(0, gapToAhead - 10.0);
          if (dsMove > maxMoveAhead) {
            dsMove = maxMoveAhead;
            car.speedMs = Math.min(car.speedMs, scEntry.prevCar.speedMs);
          }
        }
      }
      car.s = (car.s + dsMove) % len;
      car.totalProgress += dsMove;
      car.wheelRot += (car.speedMs / wheelRadius) * safeDt;

      if (prevS > len * 0.75 && car.s < len * 0.25) {
        car.lap += 1;
        if (!car.finished && car.lap > this.totalLaps) {
          car.finished = true;
          car.finishTimeSec = this.raceElapsedSec;
        }
      }

      const nextSample = sampleCircuitAtDistance(circuit, car.s);
      car.position = getOffsetPoint(nextSample, car.lateralOffset, 0.65);

      const latSteer = Math.atan2(car.lateralVel, Math.max(car.speedMs, 8));
      const targetSteer = Math.max(-0.32, Math.min(0.32, -nextSample.curvature * 3.0 - latSteer * 0.45));
      car.steerAngleRad += (targetSteer - car.steerAngleRad) * (1 - Math.exp(-9 * safeDt));

      const latAccel = nextSample.curvature * car.speedMs * car.speedMs;
      const targetRoll = Math.max(-0.04, Math.min(0.04, latAccel * 0.0011));
      car.bodyRollRad += (targetRoll - car.bodyRollRad) * (1 - Math.exp(-7 * safeDt));

      const yawOffset = Math.max(-0.14, Math.min(0.14, -latSteer * 0.3));
      const dirX = nextSample.tangent.x * Math.cos(yawOffset) + nextSample.right.x * Math.sin(yawOffset);
      const dirY = nextSample.tangent.y;
      const dirZ = nextSample.tangent.z * Math.cos(yawOffset) + nextSample.right.z * Math.sin(yawOffset);
      const targetQ = this.computeTargetQuat(nextSample.right, nextSample.up, { x: dirX, y: dirY, z: dirZ }, car.bodyRollRad);
      car.orientation.slerp(targetQ, 1 - Math.exp(-10 * safeDt));
      car.yawRad = Math.atan2(-dirX, -dirZ);

      this.applyMeshPose(car);
    }
  }

  private computeTargetQuat(
    right: Vec3,
    up: Vec3,
    tangent: Vec3,
    rollRad: number,
  ): THREE.Quaternion {
    this.rightVec.set(right.x, right.y, right.z).normalize();
    this.upVec.set(up.x, up.y, up.z).normalize();
    this.fwdVec.set(-tangent.x, -tangent.y, -tangent.z).normalize();
    this.rightVec.crossVectors(this.upVec, this.fwdVec).normalize();
    this.basisMat.makeBasis(this.rightVec, this.upVec, this.fwdVec);
    this.targetQuat.setFromRotationMatrix(this.basisMat);
    if (Math.abs(rollRad) > 0.0005) {
      this.rollQuat.setFromAxisAngle(this.yawAxis, rollRad);
      this.targetQuat.multiply(this.rollQuat);
    }
    return this.targetQuat;
  }

  private applyMeshPose(car: AiCarState): void {
    car.mesh.syncSimplePose(car.position, car.yawRad, car.wheelRot, car.steerAngleRad, car.damage);
    car.mesh.root.quaternion.copy(car.orientation);
  }

  public getStandingsSnapshots(): AiStandingSnapshot[] {
    return this.cars.map((car) => ({
      id: car.id,
      code: car.driverCode,
      name: car.driverName,
      teamName: car.team.name,
      teamColor: car.team.primaryColor,
      driverNumber: car.driverNumber,
      totalProgress: car.totalProgress,
      lap: Math.max(1, Math.min(car.lap, this.totalLaps)),
      s: car.s,
      position: car.position,
      yawRad: car.yawRad,
      speedKmh: car.speedMs * 3.6,
      isPlayer: false,
      finished: car.finished,
      finishTimeSec: car.finishTimeSec,
      dnf: car.dnf,
      dnfReason: car.dnfReason,
      vehicleClass: car.vehicleClass,
    }));
  }

  public getPlayerGridSlotIndex(): number {
    return this.cars.length;
  }

  public dispose(): void {
    for (const car of this.cars) {
      this.scene.remove(car.mesh.root);
      car.mesh.dispose();
    }
    this.cars.length = 0;
  }
}
