import * as THREE from 'three';
import {
  CAR_SPEC_2026,
  FICTIONAL_TEAMS,
  type BuiltCircuit,
  type TeamSpec,
  type Vec3,
  type VehicleClassId,
  getOffsetPoint,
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
}

const MAX_LANE_CHANGE_SPEED = 2.6; // m/s smooth non-zig-zag steering cap
const START_HOLD_LANE_METERS = 110; // hold grid lane cleanly off the start

export class AiDriverManager {
  private readonly scene: THREE.Scene;
  private readonly pbr?: PbrTextureSet;
  private readonly cars: AiCarState[] = [];
  private circuit: BuiltCircuit | null = null;
  private difficulty: AiDifficulty = 'normal';
  private vehicleClass: VehicleClassId = 'af26';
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
    this.vehicleClass = classId;
    for (const car of this.cars) {
      car.mesh.setVehicleClass(classId);
    }
  }

  public setupRace(
    circuit: BuiltCircuit,
    playerTeamId: string,
    difficulty: AiDifficulty,
    totalLaps: number,
    rivalCount = 7,
    vehicleClass: VehicleClassId = 'af26',
  ): void {
    this.dispose();
    this.circuit = circuit;
    this.difficulty = difficulty;
    this.vehicleClass = vehicleClass;
    this.totalLaps = totalLaps;
    this.raceElapsedSec = 0;

    const otherTeams = FICTIONAL_TEAMS.filter((t) => t.id !== playerTeamId);
    const count = Math.min(rivalCount, otherTeams.length, circuit.gridSlots.length - 1);

    for (let i = 0; i < count; i++) {
      const team = otherTeams[i];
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

      const mesh = new ProceduralCarMesh(team, this.pbr, this.vehicleClass);
      this.scene.add(mesh.root);

      const baseLineOffset = ((i % 3) - 1) * 0.85;
      const skillJitter = 0.96 + (count - i) * 0.011;
      const initQuat = this.computeTargetQuat(startSample.right, startSample.up, startSample.tangent, 0);

      const state: AiCarState = {
        id: `ai-${team.id}`,
        team,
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

      this.applyMeshPose(car);
    }
  }

  public update(
    dt: number,
    raceActive: boolean,
    playerPos: Vec3,
    playerProgress: number,
    speedLimitMs = 999,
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

    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      const currentSample = sampleCircuitAtDistance(circuit, car.s);

      if (!raceActive) {
        const targetQ = this.computeTargetQuat(currentSample.right, currentSample.up, currentSample.tangent, 0);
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
      let targetSpeed = minLookTarget * diff.paceScale * car.skillJitter * rubberBand;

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
      if (car.totalProgress > START_HOLD_LANE_METERS) {
        const aheadApex = sampleCircuitAtDistance(circuit, car.s + 30);
        const blendCurv = currentSample.curvature * 0.5 + aheadApex.curvature * 0.5;
        const apexOffset = -Math.sign(blendCurv) * Math.min(Math.abs(blendCurv) * 260, maxLat * 0.72);
        desiredLat = car.baseLineOffset * 0.35 + apexOffset;

        // 3. Smooth AI-to-AI overtaking (with cooldown to prevent zig-zag)
        car.overtakeTimer = Math.max(0, car.overtakeTimer - safeDt);
        for (let j = 0; j < this.cars.length; j++) {
          if (i === j) continue;
          const other = this.cars[j];
          let ds = other.s - car.s;
          if (ds < -len * 0.5) ds += len;
          if (ds > len * 0.5) ds -= len;

          if (ds > 0 && ds < 28) {
            const dLat = other.lateralOffset - car.lateralOffset;
            const absLat = Math.abs(dLat);
            if (absLat < 2.8) {
              if (car.overtakeTimer <= 0) {
                const roomRight = maxLat - other.lateralOffset;
                const roomLeft = other.lateralOffset + maxLat;
                car.overtakeSide = roomRight >= roomLeft ? 1 : -1;
                car.overtakeTimer = 2.4;
              }
              desiredLat = other.lateralOffset + car.overtakeSide * 2.9;

              if (ds < 9.5 && absLat < 2.15) {
                targetSpeed = Math.min(targetSpeed, other.speedMs * Math.max(0.76, (ds - 3.5) / 6.0));
              }
            }
          }
        }

        // 4. Player awareness: defend inside line on 'hard', cleanly pass otherwise
        const pdx = playerPos.x - car.position.x;
        const pdz = playerPos.z - car.position.z;
        const pDistSq = pdx * pdx + pdz * pdz;
        if (pDistSq < 26 * 26) {
          const fwdDot = pdx * currentSample.tangent.x + pdz * currentSample.tangent.z;
          const latDot = pdx * currentSample.right.x + pdz * currentSample.right.z;

          if (fwdDot > 0 && fwdDot < 22 && Math.abs(latDot) < 2.7) {
            // Player ahead — clean overtake around
            const passDir = latDot >= 0 ? -1 : 1;
            desiredLat = Math.max(-maxLat, Math.min(maxLat, car.lateralOffset + passDir * 2.8));
            if (fwdDot < 10 && Math.abs(latDot) < 2.0) {
              targetSpeed = Math.min(targetSpeed, Math.max(12, car.speedMs * 0.88));
            }
          } else if (diff.defendsLine && fwdDot < 0 && fwdDot > -18 && Math.abs(blendCurv) > 0.002) {
            // Pro AI subtly defends inside corner line once
            const inside = -Math.sign(blendCurv) * maxLat * 0.65;
            desiredLat = inside;
          }
        }
      } else {
        // Still keep longitudinal spacing off the line
        for (let j = 0; j < this.cars.length; j++) {
          if (i === j) continue;
          const other = this.cars[j];
          let ds = other.s - car.s;
          if (ds < -len * 0.5) ds += len;
          if (ds > len * 0.5) ds -= len;
          if (ds > 0 && ds < 8.5 && Math.abs(other.lateralOffset - car.lateralOffset) < 2.0) {
            targetSpeed = Math.min(targetSpeed, other.speedMs * 0.92);
          }
        }
      }

      // Clamp target strictly inside safe track bounds
      car.targetLateral = Math.max(-maxLat, Math.min(maxLat, desiredLat));

      // Rate-limited smooth lane change (max 2.6 m/s) — zero zig-zag!
      const latErr = car.targetLateral - car.lateralOffset;
      const desiredLatVel = Math.max(-MAX_LANE_CHANGE_SPEED, Math.min(MAX_LANE_CHANGE_SPEED, latErr * 2.4));
      car.lateralVel += (desiredLatVel - car.lateralVel) * (1 - Math.exp(-5.0 * safeDt));
      car.lateralOffset = Math.max(-maxLat, Math.min(maxLat, car.lateralOffset + car.lateralVel * safeDt));

      // 5. Smooth longitudinal speed integration
      if (car.speedMs < targetSpeed) {
        const dragFactor = Math.max(0.28, 1 - (car.speedMs / 100) * 0.62);
        const classBoost =
          this.vehicleClass === 'classic_v10'
            ? 1.12
            : this.vehicleClass === 'classic_v12'
              ? 1.04
              : this.vehicleClass === 'electric_fe'
                ? car.speedMs < 32
                  ? 1.25
                  : 0.9
                : 1.0;
        const launchBoost = car.speedMs < 24 ? diff.reactionBoost : 1.0;
        const accel = diff.accelMs2 * dragFactor * launchBoost * classBoost;
        car.speedMs = Math.min(targetSpeed, car.speedMs + accel * safeDt);
      } else {
        car.speedMs = Math.max(targetSpeed, car.speedMs - diff.brakeMs2 * safeDt);
      }

      // 6. Continuous interpolated advance along spline
      const prevS = car.s;
      const dsMove = car.speedMs * safeDt;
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
    car.mesh.syncSimplePose(car.position, car.yawRad, car.wheelRot, car.steerAngleRad);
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
