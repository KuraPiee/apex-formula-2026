import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { CAR_SPEC_2026, FIXED_PHYSICS_DT } from '../../data/carSpec2026.js';
import {
  applyImpactDamage,
  computeDamageAeroModifiers,
  createInitialDamageState,
  DAMAGE_THRESHOLDS,
  isTerminalDamage,
} from '../damage.js';
import { createDefaultCarInput } from '../types.js';
import { VehicleController } from '../vehicleController.js';

const IDENT_QUAT = { x: 0, y: 0, z: 0, w: 1 };
const MOUNTS = [
  CAR_SPEC_2026.wheels[0].mount,
  CAR_SPEC_2026.wheels[1].mount,
  CAR_SPEC_2026.wheels[2].mount,
  CAR_SPEC_2026.wheels[3].mount,
] as const;

function makeImpactSample(localDvZ: number, localDvX = 0, localDvY = 0) {
  return {
    deltaVelLocal: { x: localDvX, y: localDvY, z: localDvZ },
    deltaVelWorld: { x: localDvX, y: localDvY, z: localDvZ },
    gravity: CAR_SPEC_2026.gravity,
    dt: FIXED_PHYSICS_DT,
    carPos: { x: 0, y: 0.72, z: 0 },
    carRot: IDENT_QUAT,
    carVel: { x: 0, y: 0, z: -30 },
    wheelMounts: MOUNTS,
  };
}

function gToDv(g: number): number {
  return g * CAR_SPEC_2026.gravity * FIXED_PHYSICS_DT;
}

describe('Crash Damage Physics', () => {
  it('ignores normal driving G-forces below 7 G and applies minor wear at 8.5 G', () => {
    const state = createInitialDamageState();
    expect(DAMAGE_THRESHOLDS.minorImpactG).toBe(7.0);
    expect(DAMAGE_THRESHOLDS.wingDetachG).toBe(19.0);
    expect(DAMAGE_THRESHOLDS.wheelDetachG).toBe(22.0);

    const hitG = applyImpactDamage(state, makeImpactSample(gToDv(5.5), gToDv(2.5)));
    expect(hitG).toBe(0);
    expect(state.frontWing).toBe(1);
    expect(state.rearWing).toBe(1);
    expect(state.chassisHealth).toBe(1);
    expect(state.debrisQueue.length).toBe(0);
    expect(state.lastImpactG).toBe(0);

    // Light brush (~8.5 G): minor wing wear (15-30%), no detachment
    const brushG = applyImpactDamage(state, makeImpactSample(gToDv(8.5)));
    expect(brushG).toBeGreaterThan(7.0);
    expect(state.frontWing).toBeLessThan(0.9);
    expect(state.frontWing).toBeGreaterThan(0.65);
    expect(state.frontWingDetached).toBe(false);
  });

  it('damages front wing above 7 G and detaches at 19+ G frontal impact', () => {
    const state = createInitialDamageState();

    // Moderate frontal hit (~14 G): damages front wing without detaching
    const modG = applyImpactDamage(state, makeImpactSample(gToDv(14)));
    expect(modG).toBeGreaterThan(7);
    expect(state.frontWing).toBeLessThan(1);
    expect(state.frontWing).toBeGreaterThan(0);
    expect(state.frontWingDetached).toBe(false);
    expect(state.debrisQueue.length).toBe(0);

    // Heavy frontal hit (~20 G): detaches front wing & emits debris
    const severeG = applyImpactDamage(state, makeImpactSample(gToDv(20)));
    expect(severeG).toBeGreaterThanOrEqual(19);
    expect(state.frontWing).toBe(0);
    expect(state.frontWingDetached).toBe(true);
    expect(state.debrisQueue.some((d) => d.part === 'frontWing')).toBe(true);
  });

  it('detaches rear wing on hard rear impact (>= 19 G)', () => {
    const state = createInitialDamageState();
    applyImpactDamage(state, makeImpactSample(-gToDv(20)));
    expect(state.rearWingDetached).toBe(true);
    expect(state.rearWing).toBe(0);
    expect(state.frontWingDetached).toBe(false);
    expect(state.debrisQueue.some((d) => d.part === 'rearWing')).toBe(true);
  });

  it('detaches affected corner wheel on hard side/corner impact (>= 22 G)', () => {
    const state = createInitialDamageState();
    // Hit front-left corner: impulse pushes car right (+X) and back (+Z)
    applyImpactDamage(state, makeImpactSample(gToDv(12), gToDv(21)));
    expect(state.wheelDetached[0]).toBe(true); // FL
    expect(state.wheels[0]).toBe(0);
    expect(state.wheelDetached[1]).toBe(false); // FR intact
    expect(state.debrisQueue.some((d) => d.part === 'FL')).toBe(true);
  });

  it('reduces downforce and increases drag when wings or wheels are damaged/detached', () => {
    const intact = createInitialDamageState();
    const intactMods = computeDamageAeroModifiers(intact);
    expect(intactMods.frontDownforceScale).toBe(1);
    expect(intactMods.rearDownforceScale).toBe(1);
    expect(intactMods.dragScale).toBe(1);

    const broken = createInitialDamageState();
    broken.frontWing = 0;
    broken.frontWingDetached = true;
    broken.rearWing = 0;
    broken.rearWingDetached = true;
    broken.wheelDetached[0] = true;
    const brokenMods = computeDamageAeroModifiers(broken);

    expect(brokenMods.frontDownforceScale).toBeCloseTo(0.1, 4);
    expect(brokenMods.rearDownforceScale).toBeCloseTo(0.12, 4);
    expect(brokenMods.dragScale).toBeGreaterThan(1.5);
  });

  it('detects terminal DNF damage for detached wheels or critical chassis health', () => {
    const intact = createInitialDamageState();
    expect(isTerminalDamage(intact).terminal).toBe(false);

    // Wing-only damage is repairable in the pits (NOT terminal)
    const wingOnly = createInitialDamageState();
    wingOnly.frontWing = 0;
    wingOnly.frontWingDetached = true;
    wingOnly.rearWing = 0;
    wingOnly.rearWingDetached = true;
    wingOnly.chassisHealth = 0.45;
    expect(isTerminalDamage(wingOnly).terminal).toBe(false);

    // Detached wheel is terminal DNF
    const wheelOff = createInitialDamageState();
    wheelOff.wheelDetached[1] = true;
    const wheelRes = isTerminalDamage(wheelOff);
    expect(wheelRes.terminal).toBe(true);
    expect(wheelRes.reasonTr).toBe('TEKERLEK KOPTU — YARIŞ DIŞI');

    // Critical chassis damage <= 0.16 is terminal DNF
    const chassisDead = createInitialDamageState();
    chassisDead.chassisHealth = 0.16;
    const chassisRes = isTerminalDamage(chassisDead);
    expect(chassisRes.terminal).toBe(true);
    expect(chassisRes.reasonTr).toBe('AĞIR ŞASİ HASARI — YARIŞ DIŞI');
  });
});

describe('VehicleController crash damage integration', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  it('detects hard wall crash, detaches front wing, clears debris, and repairs on reset()', () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = FIXED_PHYSICS_DT;

    // Ground
    const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setFriction(1.0), groundBody);

    // Rigid concrete wall ahead at z = -45
    const wallBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, 2, -45));
    world.createCollider(RAPIER.ColliderDesc.cuboid(40, 3, 1.0).setRestitution(0.25), wallBody);

    const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 } });
    const input = createDefaultCarInput();
    input.throttle = 1;

    let maxImpactG = 0;
    let sawDebris = false;
    for (let i = 0; i < 240; i++) {
      const t = car.step(FIXED_PHYSICS_DT, input);
      world.step();
      if (t.damage.lastImpactG > maxImpactG) {
        maxImpactG = t.damage.lastImpactG;
      }
      const events = car.consumeDebrisEvents();
      if (events.length > 0) {
        sawDebris = true;
      }
    }

    const postCrash = car.getTelemetry();
    expect(maxImpactG).toBeGreaterThan(22);
    expect(postCrash.damage.frontWingDetached).toBe(true);
    expect(postCrash.damage.chassisHealth).toBeLessThan(1);
    expect(sawDebris).toBe(true);
    expect(postCrash.damage.debrisQueue.length).toBe(0);

    // Reset repairs all damage cleanly
    car.reset({ x: 0, y: 0.72, z: 0 }, 0);
    const repaired = car.getTelemetry();
    expect(repaired.damage.frontWing).toBe(1);
    expect(repaired.damage.rearWing).toBe(1);
    expect(repaired.damage.frontWingDetached).toBe(false);
    expect(repaired.damage.rearWingDetached).toBe(false);
    expect(repaired.damage.wheelDetached).toEqual([false, false, false, false]);
    expect(repaired.damage.wheels).toEqual([1, 1, 1, 1]);
    expect(repaired.damage.chassisHealth).toBe(1);
    expect(repaired.damage.debrisQueue.length).toBe(0);

    // External AI collision applies knockback + wing/wheel detachment cleanly
    car.applyExternalCollision(21, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 3200 });
    const extHit = car.getTelemetry();
    expect(extHit.damage.frontWingDetached).toBe(true);
    expect(extHit.damage.lastImpactG).toBeCloseTo(21, 0);
    expect(car.consumeDebrisEvents().some((d) => d.part === 'frontWing')).toBe(true);

    // Drive briefly to burn fuel & wear tires, then verify repositionOnTrack preserves damage/tires/fuel
    for (let i = 0; i < 90; i++) {
      car.step(FIXED_PHYSICS_DT, { ...input, throttle: 0.9 });
      world.step();
    }
    const beforeReposition = car.getTelemetry();
    expect(beforeReposition.damage.frontWingDetached).toBe(true);
    expect(beforeReposition.fuelKg).toBeLessThan(35);
    expect(beforeReposition.tireState.avgWear).toBeLessThan(1);

    car.repositionOnTrack({ x: 5, y: 0.72, z: -10 }, 0.25);
    const afterReposition = car.getTelemetry();
    expect(afterReposition.position.x).toBeCloseTo(5, 3);
    expect(afterReposition.position.z).toBeCloseTo(-10, 3);
    expect(afterReposition.speedKmh).toBeLessThan(0.1);
    expect(afterReposition.damage.frontWingDetached).toBe(true);
    expect(afterReposition.damage.chassisHealth).toBeCloseTo(beforeReposition.damage.chassisHealth, 5);
    expect(afterReposition.fuelKg).toBeCloseTo(beforeReposition.fuelKg, 5);
    expect(afterReposition.tireState.avgWear).toBeCloseTo(beforeReposition.tireState.avgWear, 5);

    world.free();
  });

  it('causes sharp high-speed front understeer when front wing is detached', () => {
    const createScenario = (detachFrontWing: boolean) => {
      const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      world.timestep = FIXED_PHYSICS_DT;
      const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
      world.createCollider(RAPIER.ColliderDesc.cuboid(2500, 0.5, 2500).setFriction(1.0), groundBody);
      const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 } });
      const input = createDefaultCarInput();
      input.throttle = 1;

      // Accelerate to high speed (~200+ km/h)
      for (let i = 0; i < 240; i++) {
        car.step(FIXED_PHYSICS_DT, input);
        world.step();
      }
      if (detachFrontWing) {
        car.applyExternalCollision(21, { x: 0, y: 0, z: -1 });
      }
      const xBeforeTurn = car.getTelemetry().position.x;

      // Full left turn at high speed for 1 second
      input.steer = -0.8;
      for (let i = 0; i < 60; i++) {
        car.step(FIXED_PHYSICS_DT, input);
        world.step();
      }
      const lateralTurnM = Math.abs(car.getTelemetry().position.x - xBeforeTurn);
      world.free();
      return lateralTurnM;
    };

    const intactTurnM = createScenario(false);
    const brokenWingTurnM = createScenario(true);
    // Plowing F1 understeer: broken front wing turns noticeably less at high speed
    expect(brokenWingTurnM).toBeLessThan(intactTurnM * 0.85);
  });
});
