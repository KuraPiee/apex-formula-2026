import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { CAR_SPEC_2026, FIXED_PHYSICS_DT } from '../../data/carSpec2026.js';
import {
  applyImpactDamage,
  computeDamageAeroModifiers,
  createInitialDamageState,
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
  it('ignores normal driving G-forces below 10 G', () => {
    const state = createInitialDamageState();
    const hitG = applyImpactDamage(state, makeImpactSample(gToDv(6.5), gToDv(3.0)));
    expect(hitG).toBe(0);
    expect(state.frontWing).toBe(1);
    expect(state.rearWing).toBe(1);
    expect(state.chassisHealth).toBe(1);
    expect(state.debrisQueue.length).toBe(0);
    expect(state.lastImpactG).toBe(0);
  });

  it('damages front wing above 10 G and detaches above 22 G frontal impact', () => {
    const state = createInitialDamageState();

    // Moderate frontal hit (~15 G): damages front wing without detaching
    const modG = applyImpactDamage(state, makeImpactSample(gToDv(15)));
    expect(modG).toBeGreaterThan(10);
    expect(state.frontWing).toBeLessThan(1);
    expect(state.frontWing).toBeGreaterThan(0);
    expect(state.frontWingDetached).toBe(false);
    expect(state.debrisQueue.length).toBe(0);

    // Severe frontal hit (~25 G): detaches front wing & emits debris
    const severeG = applyImpactDamage(state, makeImpactSample(gToDv(25)));
    expect(severeG).toBeGreaterThan(22);
    expect(state.frontWing).toBe(0);
    expect(state.frontWingDetached).toBe(true);
    expect(state.debrisQueue.some((d) => d.part === 'frontWing')).toBe(true);
  });

  it('detaches rear wing on hard rear impact (> 22 G)', () => {
    const state = createInitialDamageState();
    applyImpactDamage(state, makeImpactSample(-gToDv(24)));
    expect(state.rearWingDetached).toBe(true);
    expect(state.rearWing).toBe(0);
    expect(state.frontWingDetached).toBe(false);
    expect(state.debrisQueue.some((d) => d.part === 'rearWing')).toBe(true);
  });

  it('detaches affected corner wheel on hard side/corner impact (> 26 G)', () => {
    const state = createInitialDamageState();
    // Hit front-left corner: impulse pushes car right (+X) and back (+Z)
    applyImpactDamage(state, makeImpactSample(gToDv(15), gToDv(25)));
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

    expect(brokenMods.frontDownforceScale).toBeLessThan(0.4);
    expect(brokenMods.rearDownforceScale).toBeLessThan(0.4);
    expect(brokenMods.dragScale).toBeGreaterThan(1.5);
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

    world.free();
  });
});
