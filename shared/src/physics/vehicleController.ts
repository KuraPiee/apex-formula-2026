import RAPIER from '@dimforge/rapier3d-compat';
import { CAR_SPEC_2026, FIXED_PHYSICS_DT, type CarSpec2026 } from '../data/carSpec2026.js';
import {
  clamp,
  quatFromYaw,
  rotateVecByQuat,
  vAdd,
  vCross,
  vDot,
  vLen,
  vNormalize,
  vScale,
  vSub,
  vec3,
  type Vec3,
} from '../math/vec3.js';
import { computeAerodynamics } from './aerodynamics.js';
import { applyAbs, applyTractionControl } from './assists.js';
import {
  applyImpactDamage,
  cloneDamageState,
  computeDamageAeroModifiers,
  createInitialDamageState,
  DAMAGE_THRESHOLDS,
} from './damage.js';
import { computePacejkaTireForces } from './pacejka.js';
import { createInitialPowertrainState, stepPowertrain } from './powertrain.js';
import {
  applySetupToSpec,
  clampCarSetup,
  DEFAULT_CAR_SETUP,
  type CarSetupConfig,
} from './setup.js';
import { computeSuspensionForce } from './suspension.js';
import {
  cloneTireState,
  computeAverageTireGrip,
  createInitialTireState,
  getWheelTireGrip,
  stepTireState,
  TIRE_BLANKET_TEMP_C,
  type TireCompound,
  type TireState,
} from './tires.js';
import type {
  AeroState,
  CarInput,
  CarTelemetry,
  DamageState,
  DebrisEvent,
  PowertrainState,
  WheelTelemetry,
} from './types.js';

export interface VehicleInitOptions {
  position: Vec3;
  yawRad?: number;
  spec?: CarSpec2026;
}

interface InternalWheelState {
  prevLength: number;
  compression: number;
  angularVelocity: number;
  rotationAngle: number;
  telemetry: WheelTelemetry;
}

export class VehicleController {
  private readonly baseSpec: CarSpec2026;
  public spec: CarSpec2026;
  private setupConfig: CarSetupConfig = { ...DEFAULT_CAR_SETUP };
  public readonly body: RAPIER.RigidBody;
  private readonly world: RAPIER.World;
  private readonly wheels: [
    InternalWheelState,
    InternalWheelState,
    InternalWheelState,
    InternalWheelState,
  ];
  private aeroState: AeroState;
  private powertrainState: PowertrainState;
  private damageState: DamageState;
  private tireState: TireState;
  private isWetSurface = false;
  private fuelKg = 35;
  private pitLimiterActive = false;
  private prevLinVel: Vec3 = vec3();
  private lastTelemetry: CarTelemetry;
  private currentSteerAngle = 0;
  private damageGraceTicks = 8;
  private impactCooldownSec = 0;

  constructor(world: RAPIER.World, options: VehicleInitOptions) {
    this.world = world;
    this.baseSpec = options.spec ?? CAR_SPEC_2026;
    this.spec = applySetupToSpec(this.baseSpec, this.setupConfig);
    const yaw = options.yawRad ?? 0;
    const rot = quatFromYaw(yaw);

    // Dynamic rigid body with low center of mass & tuned open-wheel inertia tensor
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(options.position.x, options.position.y, options.position.z)
      .setRotation(rot)
      .setLinearDamping(0.015)
      .setAngularDamping(0.65)
      .setCanSleep(false)
      .setCcdEnabled(true);

    this.body = world.createRigidBody(bodyDesc);

    // Main monocoque collider (raised clearance so floor never clips tarmac triangles)
    const hx = this.spec.chassisHalfExtents.x;
    const hz = this.spec.chassisHalfExtents.z;
    const mainColliderDesc = RAPIER.ColliderDesc.cuboid(hx, 0.18, hz)
      .setTranslation(0, 0.36, -0.05)
      .setDensity(0)
      .setFriction(0.25)
      .setRestitution(0.05);
    world.createCollider(mainColliderDesc, this.body);

    // Explicit 2026 mass & inertia (kg, kg*m^2)
    // Open-wheel car: low pitch/roll inertia, moderate yaw inertia
    this.body.setAdditionalMassProperties(
      this.spec.massKg,
      { x: 0, y: -0.06, z: 0.05 },
      { x: 1650, y: 1420, z: 360 },
      { x: 0, y: 0, z: 0, w: 1 },
      true,
    );

    this.aeroState = {
      mode: 'corner',
      requestedMode: 'corner',
      flapOpenFactor: 0,
      autoClosedBySafety: false,
      frontDownforceN: 0,
      rearDownforceN: 0,
      totalDownforceN: 0,
      dragN: 0,
    };

    this.powertrainState = createInitialPowertrainState(this.spec.powertrain);
    this.damageState = createInitialDamageState();
    this.tireState = createInitialTireState('soft', TIRE_BLANKET_TEMP_C);

    const makeWheel = (idx: number): InternalWheelState => {
      const wSpec = this.spec.wheels[idx];
      return {
        prevLength: this.spec.suspension.restLength,
        compression: 0,
        angularVelocity: 0,
        rotationAngle: 0,
        telemetry: {
          id: wSpec.id,
          grounded: false,
          compression: 0,
          suspensionLength: this.spec.suspension.restLength,
          normalLoadN: 0,
          slipRatio: 0,
          slipAngleRad: 0,
          longitudinalForceN: 0,
          lateralForceN: 0,
          angularVelocity: 0,
          rotationAngle: 0,
          steerAngleRad: 0,
          contactPoint: vec3(),
          contactNormal: vec3(0, 1, 0),
          absActive: false,
          tcActive: false,
          isFront: wSpec.isFront,
        },
      };
    };

    this.wheels = [makeWheel(0), makeWheel(1), makeWheel(2), makeWheel(3)];
    this.lastTelemetry = this.buildTelemetry({
      throttle: 0,
      brake: 0,
      steer: 0,
      shiftUp: false,
      shiftDown: false,
      requestedAeroMode: 'corner',
      ersMode: 'balanced',
      overtakeActive: false,
      brakeBias: this.spec.brakes.defaultBias,
      assists: { absEnabled: true, tcEnabled: true, autoShift: true },
    }, vec3());
  }

  public getTelemetry(): CarTelemetry {
    return this.lastTelemetry;
  }

  public setSetup(setup: Partial<CarSetupConfig>): void {
    this.setupConfig = clampCarSetup({ ...this.setupConfig, ...setup });
    this.spec = applySetupToSpec(this.baseSpec, this.setupConfig);
  }

  public getSetup(): CarSetupConfig {
    return { ...this.setupConfig };
  }

  public setWetSurface(wet: boolean): void {
    this.isWetSurface = wet;
    this.tireState.gripMultiplier = computeAverageTireGrip(this.tireState, wet);
    this.lastTelemetry.tireState = cloneTireState(this.tireState);
  }

  public setTireCompound(compound: TireCompound): void {
    this.tireState = createInitialTireState(compound, TIRE_BLANKET_TEMP_C);
    this.tireState.gripMultiplier = computeAverageTireGrip(this.tireState, this.isWetSurface);
    this.lastTelemetry.tireState = cloneTireState(this.tireState);
  }

  /**
   * Performs a full pit stop service: fits fresh 100% blanket-warm tires (78 °C),
   * optionally repairs all wing/wheel/chassis damage, and refuels.
   */
  public pitService(newCompound: TireCompound, repairDamage: boolean, refuelToKg = 35): void {
    this.tireState = createInitialTireState(newCompound, TIRE_BLANKET_TEMP_C);
    this.tireState.gripMultiplier = computeAverageTireGrip(this.tireState, this.isWetSurface);
    if (repairDamage) {
      this.damageState = createInitialDamageState();
    }
    this.fuelKg = clamp(refuelToKg, 0, 110);
    this.lastTelemetry.tireState = cloneTireState(this.tireState);
    this.lastTelemetry.damage = cloneDamageState(this.damageState);
    this.lastTelemetry.fuelKg = this.fuelKg;
  }

  /**
   * Locks the vehicle cleanly in place on the starting grid (zeros velocity,
   * spin, and forces without resetting position or damage).
   */
  public holdStationary(): void {
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.resetForces(true);
    this.body.resetTorques(true);
    this.prevLinVel = vec3();
    for (let i = 0; i < 4; i++) {
      this.wheels[i].angularVelocity = 0;
      this.wheels[i].telemetry.angularVelocity = 0;
      this.wheels[i].telemetry.slipRatio = 0;
    }
    this.lastTelemetry.velocity = vec3();
    this.lastTelemetry.angularVelocity = vec3();
    this.lastTelemetry.speedMs = 0;
    this.lastTelemetry.speedKmh = 0;
    this.lastTelemetry.forwardSpeedMs = 0;
    this.lastTelemetry.lateralSpeedMs = 0;
    this.lastTelemetry.accelerationG = { longitudinal: 0, lateral: 0 };
  }

  /**
   * Repositions a stuck/off-track car upright on the track and zeros velocity/spin
   * WITHOUT repairing crash damage, tire wear, or fuel level.
   * Use `reset()` for a full repair on race restart / new session.
   */
  public repositionOnTrack(position: Vec3, yawRad = 0): void {
    const rot = quatFromYaw(yawRad);
    this.body.setTranslation(position, true);
    this.body.setRotation(rot, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.resetForces(true);
    this.body.resetTorques(true);

    this.prevLinVel = vec3();
    this.currentSteerAngle = 0;
    this.damageGraceTicks = 8;
    this.impactCooldownSec = 0;

    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      w.prevLength = this.spec.suspension.restLength;
      w.compression = 0;
      w.angularVelocity = 0;
      w.telemetry.angularVelocity = 0;
      w.telemetry.slipRatio = 0;
      w.telemetry.steerAngleRad = 0;
      w.telemetry.absActive = false;
      w.telemetry.tcActive = false;
    }

    this.lastTelemetry = this.buildTelemetry(
      {
        throttle: 0,
        brake: 0,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        requestedAeroMode: this.aeroState.requestedMode,
        ersMode: this.powertrainState.ersMode,
        overtakeActive: false,
        brakeBias: this.lastTelemetry.brakeBias,
        assists: { ...this.lastTelemetry.assists },
      },
      { longitudinal: 0, lateral: 0 },
    );
  }

  /**
   * Returns and clears any pending crash debris events generated during the last step.
   */
  public consumeDebrisEvents(): DebrisEvent[] {
    if (this.damageState.debrisQueue.length === 0) return [];
    const out = this.damageState.debrisQueue.map((d) => ({
      part: d.part,
      pos: { x: d.pos.x, y: d.pos.y, z: d.pos.z },
      vel: { x: d.vel.x, y: d.vel.y, z: d.vel.z },
    }));
    this.damageState.debrisQueue.length = 0;
    this.lastTelemetry.damage.debrisQueue = [];
    return out;
  }

  /**
   * Applies realistic external collision damage & optional physical knockback impulse
   * (e.g. player colliding with an AI car or remote multiplayer car).
   *
   * @param impactG Impact magnitude in G-forces (>= 7 G causes wear, >= 19 G wing detach, >= 22 G wheel detach)
   * @param localHitDir Local direction from car center toward the impact point (-Z front, +Z rear, -X left, +X right)
   * @param impulseWorld Optional world-space knockback impulse applied directly to the rigid body
   */
  public applyExternalCollision(impactG: number, localHitDir: Vec3, impulseWorld?: Vec3): void {
    const dirLen = vLen(localHitDir);
    const dir = dirLen > 1e-4 ? vScale(localHitDir, 1 / dirLen) : { x: 0, y: 0, z: -1 };
    const pos = this.body.translation();
    const rot = this.body.rotation();
    const linVel = this.body.linvel();
    const dvMag = Math.max(0, impactG) * this.spec.gravity * FIXED_PHYSICS_DT;

    // Velocity delta pushes the car opposite to the hit direction
    const deltaVelLocal = vScale(dir, -dvMag);
    const deltaVelWorld = rotateVecByQuat(deltaVelLocal, rot);

    const appliedG = applyImpactDamage(this.damageState, {
      deltaVelLocal,
      deltaVelWorld,
      gravity: this.spec.gravity,
      dt: FIXED_PHYSICS_DT,
      carPos: { x: pos.x, y: pos.y, z: pos.z },
      carRot: { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
      carVel: { x: linVel.x, y: linVel.y, z: linVel.z },
      wheelMounts: [
        this.spec.wheels[0].mount,
        this.spec.wheels[1].mount,
        this.spec.wheels[2].mount,
        this.spec.wheels[3].mount,
      ],
    });

    if (impulseWorld) {
      this.body.applyImpulse(impulseWorld, true);
    }

    if (appliedG > DAMAGE_THRESHOLDS.minorImpactG) {
      this.impactCooldownSec = DAMAGE_THRESHOLDS.impactCooldownSec;
    }
    this.lastTelemetry.damage = cloneDamageState(this.damageState);
  }

  public reset(position: Vec3, yawRad = 0): void {
    const rot = quatFromYaw(yawRad);
    this.body.setTranslation(position, true);
    this.body.setRotation(rot, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.resetForces(true);
    this.body.resetTorques(true);

    this.prevLinVel = vec3();
    this.currentSteerAngle = 0;
    this.damageGraceTicks = 8;
    this.impactCooldownSec = 0;
    this.damageState = createInitialDamageState();
    this.tireState = createInitialTireState(this.tireState.compound, TIRE_BLANKET_TEMP_C);
    this.tireState.gripMultiplier = computeAverageTireGrip(this.tireState, this.isWetSurface);
    this.fuelKg = 35;
    this.pitLimiterActive = false;
    this.powertrainState = createInitialPowertrainState(this.spec.powertrain);
    this.aeroState = {
      mode: 'corner',
      requestedMode: 'corner',
      flapOpenFactor: 0,
      autoClosedBySafety: false,
      frontDownforceN: 0,
      rearDownforceN: 0,
      totalDownforceN: 0,
      dragN: 0,
    };
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      w.prevLength = this.spec.suspension.restLength;
      w.compression = 0;
      w.angularVelocity = 0;
      w.rotationAngle = 0;
      w.telemetry.grounded = false;
      w.telemetry.compression = 0;
      w.telemetry.suspensionLength = this.spec.suspension.restLength;
      w.telemetry.normalLoadN = 0;
      w.telemetry.slipRatio = 0;
      w.telemetry.slipAngleRad = 0;
      w.telemetry.longitudinalForceN = 0;
      w.telemetry.lateralForceN = 0;
      w.telemetry.angularVelocity = 0;
      w.telemetry.steerAngleRad = 0;
      w.telemetry.absActive = false;
      w.telemetry.tcActive = false;
    }
    this.lastTelemetry = this.buildTelemetry(
      {
        throttle: 0,
        brake: 0,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        requestedAeroMode: 'corner',
        ersMode: 'balanced',
        overtakeActive: false,
        brakeBias: this.spec.brakes.defaultBias,
        assists: { absEnabled: true, tcEnabled: true, autoShift: true },
      },
      { longitudinal: 0, lateral: 0 },
    );
  }

  /**
   * Advances vehicle forces for a single fixed timestep (60 Hz).
   * Call `world.step()` immediately after stepping all vehicles.
   */
  public step(dt: number, input: CarInput): CarTelemetry {
    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    const steerInput = clamp(input.steer, -1, 1);
    const brakeBias = clamp(input.brakeBias, this.spec.brakes.minBias, this.spec.brakes.maxBias);

    this.body.resetForces(true);
    this.body.resetTorques(true);

    const pos = this.body.translation();
    const rot = this.body.rotation();
    const linVel = this.body.linvel();
    const angVel = this.body.angvel();

    // Clear previous step's debris queue before evaluating new impacts
    this.damageState.debrisQueue.length = 0;
    this.damageState.lastImpactG = 0;

    // Chassis orthonormal basis (-Z forward, +Y up, +X right)
    const chassisForward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, rot);
    const chassisUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, rot);
    const chassisRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, rot);
    const rayDir = vScale(chassisUp, -1);

    // 0. Compute G-forces & crash damage from velocity delta
    const dv = vSub(linVel, this.prevLinVel);
    const accelWorld = vScale(dv, 1 / Math.max(dt, 1e-6));
    this.prevLinVel = { x: linVel.x, y: linVel.y, z: linVel.z };

    const accelG = {
      longitudinal: vDot(accelWorld, chassisForward) / this.spec.gravity,
      lateral: vDot(accelWorld, chassisRight) / this.spec.gravity,
    };

    if (this.impactCooldownSec > 0) {
      this.impactCooldownSec = Math.max(0, this.impactCooldownSec - dt);
    }
    if (this.damageGraceTicks > 0) {
      this.damageGraceTicks--;
    } else if (this.impactCooldownSec <= 0) {
      const deltaVelLocal: Vec3 = {
        x: vDot(dv, chassisRight),
        y: vDot(dv, chassisUp),
        z: -vDot(dv, chassisForward), // +Z is backward (-forward)
      };
      const hitG = applyImpactDamage(this.damageState, {
        deltaVelLocal,
        deltaVelWorld: dv,
        gravity: this.spec.gravity,
        dt,
        carPos: { x: pos.x, y: pos.y, z: pos.z },
        carRot: { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
        carVel: { x: linVel.x, y: linVel.y, z: linVel.z },
        wheelMounts: [
          this.spec.wheels[0].mount,
          this.spec.wheels[1].mount,
          this.spec.wheels[2].mount,
          this.spec.wheels[3].mount,
        ],
      });
      if (hitG > DAMAGE_THRESHOLDS.wingDamageG) {
        this.impactCooldownSec = DAMAGE_THRESHOLDS.impactCooldownSec;
      }
    }

    const forwardSpeedMs = vDot(linVel, chassisForward);
    const lateralSpeedMs = vDot(linVel, chassisRight);

    // Keyboard-friendly open-wheel speed-sensitive steering curve:
    // crisp ~30 deg low-speed lock, responsive ~14 deg at 160 km/h, ~9 deg at 300 km/h
    const speedKmh = Math.abs(forwardSpeedMs) * 3.6;
    const speedSteerScale = clamp(1 / (1 + Math.pow(speedKmh / 150, 1.22)), 0.25, 1.0);
    const targetSteerAngle = -steerInput * this.spec.maxSteerAngleRad * speedSteerScale;
    this.currentSteerAngle = targetSteerAngle;

    // 1. Update 2026 Active Aerodynamics (with crash damage modifiers)
    const rawAero = computeAerodynamics(
      {
        requestedMode: input.requestedAeroMode,
        currentFlapOpen: this.aeroState.flapOpenFactor,
        forwardSpeedMs,
        brake,
        steerNormalized: steerInput,
        dt,
      },
      this.spec,
    );
    const dmgAero = computeDamageAeroModifiers(this.damageState);
    const dmgFrontDf = rawAero.frontDownforceN * dmgAero.frontDownforceScale;
    const dmgRearDf = rawAero.rearDownforceN * dmgAero.rearDownforceScale;
    this.aeroState = {
      ...rawAero,
      frontDownforceN: dmgFrontDf,
      rearDownforceN: dmgRearDf,
      totalDownforceN: dmgFrontDf + dmgRearDf,
      dragN: rawAero.dragN * dmgAero.dragScale,
    };

    // Apply aerodynamic drag and front/rear downforce
    const aeroDragWorld = vScale(chassisForward, -this.aeroState.dragN);
    this.body.addForceAtPoint(
      aeroDragWorld,
      vAdd(pos, vScale(chassisUp, this.spec.aero.centerOfPressureY)),
      true,
    );

    const frontCopWorld = vAdd(pos, vScale(chassisForward, 1.55));
    const rearCopWorld = vAdd(pos, vScale(chassisForward, -1.55));
    this.body.addForceAtPoint(vScale(chassisUp, -this.aeroState.frontDownforceN), frontCopWorld, true);
    this.body.addForceAtPoint(vScale(chassisUp, -this.aeroState.rearDownforceN), rearCopWorld, true);

    // 2. Raycast all 4 wheel hardpoints
    const maxRayLen = this.spec.suspension.restLength + this.spec.wheelRadius;
    interface RaySample {
      hit: boolean;
      length: number;
      contactPoint: Vec3;
      contactNormal: Vec3;
      mountWorld: Vec3;
    }

    const samples: RaySample[] = [];
    for (let i = 0; i < 4; i++) {
      const wSpec = this.spec.wheels[i];
      const mountWorld = vAdd(pos, rotateVecByQuat(wSpec.mount, rot));
      const ray = new RAPIER.Ray(mountWorld, rayDir);
      const hit = this.world.castRayAndGetNormal(
        ray,
        maxRayLen,
        true,
        undefined,
        undefined,
        undefined,
        this.body,
      );

      if (hit && hit.timeOfImpact <= maxRayLen) {
        const hitLength = clamp(hit.timeOfImpact - this.spec.wheelRadius, 0, this.spec.suspension.restLength);
        const contactPoint = vAdd(mountWorld, vScale(rayDir, hit.timeOfImpact));
        const contactNormal = vNormalize(hit.normal);
        samples.push({ hit: true, length: hitLength, contactPoint, contactNormal, mountWorld });
      } else {
        samples.push({
          hit: false,
          length: this.spec.suspension.restLength,
          contactPoint: vAdd(mountWorld, vScale(rayDir, maxRayLen)),
          contactNormal: chassisUp,
          mountWorld,
        });
      }
    }

    // 3. First pass: raw compression for Anti-Roll Bar coupling
    const rawComp = samples.map((s) =>
      s.hit
        ? clamp((this.spec.suspension.restLength - s.length) / this.spec.suspension.maxTravel, 0, 1)
        : 0,
    );

    // 4. Powertrain step (uses average rear wheel angular velocity)
    this.pitLimiterActive = Boolean(input.pitLimiter);
    const rearAvgOmega = (this.wheels[2].angularVelocity + this.wheels[3].angularVelocity) * 0.5;
    const ptOut = stepPowertrain(
      this.powertrainState,
      {
        throttle,
        brake,
        drivenWheelAvgOmega: rearAvgOmega,
        vehicleSpeedMs: forwardSpeedMs,
        shiftUpRequested: input.shiftUp,
        shiftDownRequested: input.shiftDown,
        autoShift: input.assists.autoShift,
        ersMode: input.ersMode,
        overtakeRequested: input.overtakeActive,
        pitLimiter: input.pitLimiter,
        ersBoostOverride: input.ersBoostOverride,
        extraPowerKw: input.extraPowerKw,
        speedLimiterOverride: input.speedLimiterOverride,
        dt,
      },
      this.spec.powertrain,
    );
    this.powertrainState = ptOut.state;

    // Gentle fuel consumption (~1.5–2 kg/lap on combustion cars; 0 for pure electric)
    if (this.spec.powertrain.icePeakPowerKw > 0) {
      this.fuelKg = Math.max(0, this.fuelKg - throttle * 0.022 * dt);
    }

    // 5. Per-wheel suspension, Pacejka tire forces & force application
    const wheelR = this.spec.wheelRadius;
    const totalBrakeTorque = brake * this.spec.brakes.maxTotalTorqueNm;
    let groundedCount = 0;

    for (let i = 0; i < 4; i++) {
      const wSpec = this.spec.wheels[i];
      const wState = this.wheels[i];
      const sample = samples[i];
      const oppIdx = i ^ 1; // FL<->FR (0<->1), RL<->RR (2<->3)
      const wheelSteer = wSpec.isFront ? this.currentSteerAngle : 0;

      // Wheel forward/right axes projected onto contact plane
      const localForward = { x: -Math.sin(wheelSteer), y: 0, z: -Math.cos(wheelSteer) };
      const worldWheelForwardRaw = rotateVecByQuat(localForward, rot);
      const n = sample.contactNormal;
      const wheelForward = vNormalize(vSub(worldWheelForwardRaw, vScale(n, vDot(worldWheelForwardRaw, n))));
      const wheelRight = vNormalize(vCross(wheelForward, n));

      let normalLoadN = 0;
      let compression = 0;
      let slipRatio = 0;
      let slipAngleRad = 0;
      let longForceN = 0;
      let latForceN = 0;
      let absActive = false;
      let tcActive = false;

      if (this.damageState.wheelDetached[i]) {
        // Detached wheel: lower broken corner ride height, disable tire grip,
        // and apply realistic scraping spark drag + directional pull toward the broken side
        wState.angularVelocity = 0;
        if (sample.hit) {
          const stubClearance = Math.max(0.2, this.spec.suspension.restLength - 0.08);
          if (sample.length < stubClearance) {
            const scrapeDepth = clamp((stubClearance - sample.length) / 0.14, 0, 1);
            const scrapeNormalN = scrapeDepth * 2200;
            this.body.addForceAtPoint(vScale(n, scrapeNormalN), sample.mountWorld, true);

            // Off-center scraping drag + subtle lateral scrub pulls car toward the broken corner
            const rContact = vSub(sample.contactPoint, pos);
            const pointVel = vAdd(linVel, vCross(angVel, rContact));
            const vLong = vDot(pointVel, chassisForward);
            const scrapeDragN = clamp(-vLong * 280, -4800, 4800);
            const dragWorld = vScale(chassisForward, scrapeDragN);
            const pullSign = wSpec.isLeft ? -1 : 1;
            const pullLatN = Math.min(Math.abs(vLong) * 32, 1100) * pullSign;
            this.body.addForceAtPoint(
              vAdd(dragWorld, vScale(chassisRight, pullLatN)),
              sample.mountWorld,
              true,
            );
            longForceN = scrapeDragN;
          }
        }
        wState.prevLength = sample.length;
        wState.compression = 0;
        wState.telemetry = {
          id: wSpec.id,
          grounded: false,
          compression: 0,
          suspensionLength: sample.length,
          normalLoadN: 0,
          slipRatio: 0,
          slipAngleRad: 0,
          longitudinalForceN: longForceN,
          lateralForceN: 0,
          angularVelocity: 0,
          rotationAngle: wState.rotationAngle,
          steerAngleRad: wheelSteer,
          contactPoint: sample.contactPoint,
          contactNormal: sample.contactNormal,
          absActive: false,
          tcActive: false,
          isFront: wSpec.isFront,
        };
        continue;
      }

      if (sample.hit) {
        groundedCount++;
        const wheelHealth = this.damageState.wheels[i];
        const damageGripScale = 0.65 + 0.35 * wheelHealth;
        const tireCompoundGrip = getWheelTireGrip(this.tireState, i, this.isWetSurface);
        const tireGripScale = damageGripScale * tireCompoundGrip;
        const frontWingLoss = this.damageState.frontWingDetached ? 1.0 : 1 - this.damageState.frontWing;
        const rearWingLoss = this.damageState.rearWingDetached ? 1.0 : 1 - this.damageState.rearWing;
        const axleLatScale = wSpec.isFront
          ? 1.1 * (1 - frontWingLoss * clamp((speedKmh - 45) / 145, 0, 0.56))
          : 1.19 * (1 - rearWingLoss * clamp((speedKmh - 60) / 160, 0, 0.38));
        const susp = computeSuspensionForce(
          {
            currentLength: sample.length,
            prevLength: wState.prevLength,
            oppositeCompression: this.damageState.wheelDetached[oppIdx] ? 0 : rawComp[oppIdx],
            isFront: wSpec.isFront,
            dt,
          },
          this.spec.suspension,
        );
        normalLoadN = susp.normalLoadN;
        compression = susp.compression;

        // Velocity at contact patch
        const rContact = vSub(sample.contactPoint, pos);
        const pointVel = vAdd(linVel, vCross(angVel, rContact));
        const vLong = vDot(pointVel, wheelForward);
        const vLat = vDot(pointVel, wheelRight);

        // Compute slip angle smoothly damped at very low speeds to prevent jitter
        const speedRef = Math.max(Math.abs(vLong), this.spec.tire.lowSpeedDampingMs);
        slipAngleRad = Math.atan2(vLat, speedRef);

        // Smooth Launch Control (0–70 km/h): progressive torque ramp eliminates launch fishtailing
        const launchFloor = this.spec.awdFrontTorqueRatio > 0 ? 0.78 : 0.58;
        const launchScale =
          speedKmh < 70 && throttle > 0.1
            ? clamp(launchFloor + (speedKmh / 70) * (1 - launchFloor), launchFloor, 1.0)
            : 1.0;
        const effectiveDriveTorque =
          ptOut.wheelDriveTorqueNm > 0
            ? ptOut.wheelDriveTorqueNm * launchScale
            : ptOut.wheelDriveTorqueNm;
        const wheelAssists =
          !wSpec.isFront && speedKmh < 60 && input.assists.tcEnabled
            ? { ...this.spec.assists, tcTargetSlip: Math.min(this.spec.assists.tcTargetSlip, 0.08) }
            : this.spec.assists;

        // Torque split (RWD or AWD based on spec.awdFrontTorqueRatio)
        const frontRatio = clamp(this.spec.awdFrontTorqueRatio, 0, 0.5);
        const rearRatio = 1 - frontRatio;
        const wheelShare = wSpec.isFront ? frontRatio * 0.5 : rearRatio * 0.5;
        const baseDriveTorque = wheelShare > 0 ? effectiveDriveTorque * wheelShare : 0;
        const axleBrakeRatio = wSpec.isFront ? brakeBias * 0.5 : (1 - brakeBias) * 0.5;
        // Trail-braking ABS relief: frees front friction ellipse during binary keyboard S + A/D braking
        const trailBrakeRelief =
          wSpec.isFront && brake > 0.2 && Math.abs(steerInput) > 0.1 && input.assists.absEnabled
            ? 0.82
            : 1.0;
        const baseBrakeTorque = totalBrakeTorque * axleBrakeRatio * trailBrakeRelief;

        // Sub-step wheel spin + Pacejka coupling (8x) to prevent Euler slip overshoot at 60 Hz
        const SUBSTEPS = 8;
        const subDt = dt / SUBSTEPS;
        const slipDenom = Math.max(Math.abs(vLong), 2.5);
        const freeOmega = vLong / wheelR;
        let nextOmega = wState.angularVelocity;
        let sumLongForce = 0;
        let sumLatForce = 0;
        let lastSlipRatio = 0;
        let lastPeakFriction = 0;

        for (let s = 0; s < SUBSTEPS; s++) {
          const curSlip = (nextOmega * wheelR - vLong) / slipDenom;

          const absRes = applyAbs(
            baseBrakeTorque,
            curSlip,
            Math.abs(vLong),
            input.assists.absEnabled,
            this.spec.assists,
          );
          const tcRes = applyTractionControl(
            baseDriveTorque,
            curSlip,
            Math.abs(vLong),
            input.assists.tcEnabled,
            wheelAssists,
          );
          if (absRes.active) absActive = true;
          if (tcRes.active) tcActive = true;

          // Evaluate Pacejka forces for current sub-step slip (authentic front/rear aero-damage grip balance)
          const tire = computePacejkaTireForces(
            normalLoadN,
            curSlip,
            slipAngleRad,
            this.spec.tire,
            tireGripScale,
            axleLatScale,
          );
          sumLongForce += tire.longitudinalForceN;
          sumLatForce += tire.lateralForceN;
          lastSlipRatio = tire.slipRatio;
          lastPeakFriction = tire.peakFrictionN;

          // Net wheel angular acceleration = (drive - tire reaction) / I
          const netTorque = tcRes.torqueNm - tire.longitudinalForceN * wheelR;
          nextOmega += (netTorque / this.spec.wheelInertia) * subDt;

          // Apply braking torque opposing rotation (clamped to zero to prevent reverse spin)
          if (absRes.torqueNm > 0) {
            const brakeDir = Math.abs(nextOmega) > 0.05 ? Math.sign(nextOmega) : Math.sign(vLong);
            const maxBrakeDelta = (absRes.torqueNm / this.spec.wheelInertia) * subDt;
            if (Math.abs(nextOmega) <= maxBrakeDelta) {
              nextOmega = 0;
            } else {
              nextOmega -= brakeDir * maxBrakeDelta;
            }
          }
        }

        slipRatio = lastSlipRatio;
        longForceN = sumLongForce / SUBSTEPS;
        latForceN = sumLatForce / SUBSTEPS;

        // Low-speed static hold & rolling resistance so the car parks solidly
        if (throttle < 0.01 && Math.abs(vLong) < 1.2) {
          const holdFactor = brake > 0.1 ? 0.45 : 0.18;
          longForceN = clamp(-vLong * normalLoadN * holdFactor, -lastPeakFriction, lastPeakFriction);
        }

        // Relax gently toward free-rolling when coasting
        if (throttle < 0.02 && brake < 0.02) {
          nextOmega += (freeOmega - nextOmega) * clamp(dt * 14, 0, 1);
        }
        const maxWheelOmega = input.speedLimiterOverride ? 700 : 320;
        wState.angularVelocity = clamp(nextOmega, -maxWheelOmega, maxWheelOmega);
        wState.rotationAngle += wState.angularVelocity * dt;

        // Apply suspension normal force at mount (keeps body roll well-behaved)
        const suspForceWorld = vScale(n, normalLoadN);
        this.body.addForceAtPoint(suspForceWorld, sample.mountWorld, true);

        // Apply tire longitudinal + lateral forces near roll center height to prevent artificial flipping
        const tireForceWorld = vAdd(
          vScale(wheelForward, longForceN),
          vScale(wheelRight, latForceN),
        );
        const lateralAppPoint = vAdd(sample.mountWorld, vScale(chassisUp, -0.06));
        this.body.addForceAtPoint(tireForceWorld, lateralAppPoint, true);
      } else {
        // Airborne wheel: spin freely with drive/brake
        const frontRatio = clamp(this.spec.awdFrontTorqueRatio, 0, 0.5);
        const wheelShare = wSpec.isFront ? frontRatio * 0.5 : (1 - frontRatio) * 0.5;
        const driveTorque = wheelShare > 0 ? ptOut.wheelDriveTorqueNm * wheelShare : 0;
        wState.angularVelocity += (driveTorque / this.spec.wheelInertia) * dt;
        if (brake > 0) {
          const maxBrakeDelta = (totalBrakeTorque * 0.25 / this.spec.wheelInertia) * dt;
          if (Math.abs(wState.angularVelocity) <= maxBrakeDelta) {
            wState.angularVelocity = 0;
          } else {
            wState.angularVelocity -= Math.sign(wState.angularVelocity) * maxBrakeDelta;
          }
        }
        wState.angularVelocity *= 0.99;
        wState.rotationAngle += wState.angularVelocity * dt;
      }

      wState.prevLength = sample.length;
      wState.compression = compression;
      wState.telemetry = {
        id: wSpec.id,
        grounded: sample.hit,
        compression,
        suspensionLength: sample.length,
        normalLoadN,
        slipRatio,
        slipAngleRad,
        longitudinalForceN: longForceN,
        lateralForceN: latForceN,
        angularVelocity: wState.angularVelocity,
        rotationAngle: wState.rotationAngle,
        steerAngleRad: wheelSteer,
        contactPoint: sample.contactPoint,
        contactNormal: sample.contactNormal,
        absActive,
        tcActive,
        isFront: wSpec.isFront,
      };
    }

    // 6. Step dynamic per-wheel tire wear, thermal & lock-up flat-spot state
    const makeTireSample = (wt: WheelTelemetry) => ({
      grounded: wt.grounded,
      normalLoadN: wt.normalLoadN,
      slipRatio: wt.slipRatio,
      slipAngleRad: wt.slipAngleRad,
      locked: brake > 0.25 && Math.abs(forwardSpeedMs) > 8 && Math.abs(wt.slipRatio) > 0.32,
    });
    stepTireState(
      this.tireState,
      [
        makeTireSample(this.wheels[0].telemetry),
        makeTireSample(this.wheels[1].telemetry),
        makeTireSample(this.wheels[2].telemetry),
        makeTireSample(this.wheels[3].telemetry),
      ],
      forwardSpeedMs,
      this.isWetSurface,
      dt,
    );

    // 7. Context-aware yaw damping, turn-in assist & lateral stability damper
    const desiredYawDir = -steerInput; // +Y yaw turns left when steerInput < 0
    const activelyTurning =
      Math.abs(steerInput) > 0.08 && Math.sign(angVel.y) === Math.sign(desiredYawDir);
    const yawDamp = activelyTurning ? 520 : 2400;
    this.body.addTorque({ x: 0, y: -angVel.y * yawDamp, z: 0 }, true);

    if (groundedCount >= 2) {
      // Gentle grip-scaled turn-in yaw assist for crisp, stable corner rotation (no spin-out)
      const frontsIntact = !this.damageState.wheelDetached[0] && !this.damageState.wheelDetached[1];
      if (forwardSpeedMs > 3.5 && Math.abs(steerInput) > 0.05 && frontsIntact) {
        const frontWingFactor = this.damageState.frontWingDetached
          ? 0.25
          : 0.45 + 0.55 * this.damageState.frontWing;
        const wheelbase = Math.max(
          2.6,
          Math.abs(this.spec.wheels[0].mount.z - this.spec.wheels[2].mount.z),
        );
        const maxSafeYawRate = (2.35 * frontWingFactor * this.spec.gravity) / Math.max(forwardSpeedMs, 6.0);
        const kinematicYawRate = (forwardSpeedMs * Math.tan(Math.abs(targetSteerAngle))) / wheelbase;
        const targetYawRate = Math.sign(desiredYawDir) * Math.min(kinematicYawRate * 0.72, maxSafeYawRate);
        const yawErr = targetYawRate - angVel.y;
        if (Math.sign(yawErr) === Math.sign(desiredYawDir)) {
          this.body.addTorque(
            { x: 0, y: clamp(yawErr * 680 * frontWingFactor, -1650, 1650), z: 0 },
            true,
          );
        }
      }

      // Soften TC lateral damper during normal low-slip cornering (|lat| <= 1.2 m/s),
      // and engage full stabilization when straightening out or catching a real slide
      if (input.assists.tcEnabled) {
        const deadzone = Math.abs(steerInput) > 0.08 ? 1.2 : 0.0;
        const excessLat = Math.max(0, Math.abs(lateralSpeedMs) - deadzone);
        if (excessLat > 0) {
          const dampGain = Math.abs(steerInput) > 0.08 ? 2.2 : 3.2;
          const stabLatForceN = clamp(
            -Math.sign(lateralSpeedMs) * excessLat * this.spec.massKg * dampGain,
            -16000,
            16000,
          );
          this.body.addForce(vScale(chassisRight, stabLatForceN), true);
        }
      }
      // Rock-solid low-speed straight-line lateral hold (prevents camber/slope drift at launch)
      if (speedKmh < 40 && Math.abs(steerInput) < 0.05) {
        const lowSpeedHoldN = clamp(-lateralSpeedMs * this.spec.massKg * 3.5, -14000, 14000);
        this.body.addForce(vScale(chassisRight, lowSpeedHoldN), true);
      }
      // Prevent unwanted ramp launches while still allowing normal uphill climbing
      const maxClimbVy = Math.max(0.8, Math.abs(forwardSpeedMs) * 0.055);
      if (linVel.y > maxClimbVy) {
        this.body.setLinvel({ x: linVel.x, y: maxClimbVy, z: linVel.z }, true);
      }
    }

    this.lastTelemetry = this.buildTelemetry(input, accelG);
    return this.lastTelemetry;
  }

  private buildTelemetry(
    input: CarInput,
    accelG: Vec3 | { longitudinal: number; lateral: number },
  ): CarTelemetry {
    const pos = this.body.translation();
    const rot = this.body.rotation();
    const linVel = this.body.linvel();
    const angVel = this.body.angvel();
    const forward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, rot);
    const right = rotateVecByQuat({ x: 1, y: 0, z: 0 }, rot);
    const forwardSpeedMs = vDot(linVel, forward);
    const lateralSpeedMs = vDot(linVel, right);
    const speedMs = vLen(linVel);

    const accelerationG =
      'longitudinal' in accelG
        ? accelG
        : { longitudinal: 0, lateral: 0 };

    return {
      vehicleClass: this.spec.id,
      engineKind: this.spec.engineKind,
      position: { x: pos.x, y: pos.y, z: pos.z },
      rotation: { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
      velocity: { x: linVel.x, y: linVel.y, z: linVel.z },
      angularVelocity: { x: angVel.x, y: angVel.y, z: angVel.z },
      speedMs,
      speedKmh: speedMs * 3.6,
      forwardSpeedMs,
      lateralSpeedMs,
      accelerationG,
      steerAngleRad: this.currentSteerAngle,
      throttle: input.throttle,
      brake: input.brake,
      brakeBias: input.brakeBias,
      aero: { ...this.aeroState },
      powertrain: { ...this.powertrainState },
      wheels: [
        { ...this.wheels[0].telemetry },
        { ...this.wheels[1].telemetry },
        { ...this.wheels[2].telemetry },
        { ...this.wheels[3].telemetry },
      ],
      assists: { ...input.assists },
      damage: cloneDamageState(this.damageState),
      tireState: cloneTireState(this.tireState),
      fuelKg: this.fuelKg,
      pitLimiterActive: this.pitLimiterActive,
    };
  }
}
