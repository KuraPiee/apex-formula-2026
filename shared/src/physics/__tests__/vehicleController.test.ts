import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIXED_PHYSICS_DT } from '../../data/carSpec2026.js';
import { createDefaultCarInput } from '../types.js';
import { VehicleController } from '../vehicleController.js';

function createFlatWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_PHYSICS_DT;
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(2500, 0.5, 2500).setFriction(1.0), groundBody);
  return world;
}

describe('VehicleController headless 60 Hz simulation', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  it('settles cleanly on flat ground without NaN or flipping', () => {
    const world = createFlatWorld();
    const car = new VehicleController(world, { position: { x: 0, y: 0.9, z: 0 } });
    const input = createDefaultCarInput();

    for (let i = 0; i < 120; i++) {
      car.step(FIXED_PHYSICS_DT, input);
      world.step();
    }

    const t = car.getTelemetry();
    expect(Number.isFinite(t.position.y)).toBe(true);
    expect(t.position.y).toBeGreaterThan(0.3);
    expect(t.position.y).toBeLessThan(1.0);
    expect(t.wheels.every((w) => w.grounded)).toBe(true);
    expect(t.speedKmh).toBeLessThan(1.0);
    world.free();
  });

  it('accelerates past 250 km/h on full throttle and brakes to near rest', () => {
    const world = createFlatWorld();
    const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 } });
    const input = createDefaultCarInput();
    input.throttle = 1;
    input.requestedAeroMode = 'straight';
    input.ersMode = 'attack';

    // Settle briefly then accelerate for 10 seconds (600 ticks)
    for (let i = 0; i < 600; i++) {
      car.step(FIXED_PHYSICS_DT, input);
      world.step();
    }

    const topTelemetry = car.getTelemetry();
    expect(topTelemetry.speedKmh).toBeGreaterThan(250);
    expect(topTelemetry.powertrain.gear).toBeGreaterThanOrEqual(6);
    expect(topTelemetry.aero.mode).toBe('straight');
    expect(topTelemetry.aero.totalDownforceN).toBeGreaterThan(1000);

    // Full brake for 5 seconds (300 ticks): auto-closes aero to Corner mode
    input.throttle = 0;
    input.brake = 1;
    for (let i = 0; i < 300; i++) {
      car.step(FIXED_PHYSICS_DT, input);
      world.step();
    }

    const brakedTelemetry = car.getTelemetry();
    expect(brakedTelemetry.aero.mode).toBe('corner');
    expect(brakedTelemetry.aero.autoClosedBySafety).toBe(true);
    expect(brakedTelemetry.speedKmh).toBeLessThan(15);
    world.free();
  });

  it('steers smoothly left and right with chassis yaw response', () => {
    const world = createFlatWorld();
    const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 } });
    const input = createDefaultCarInput();
    input.throttle = 0.75;

    // Build speed
    for (let i = 0; i < 120; i++) {
      car.step(FIXED_PHYSICS_DT, input);
      world.step();
    }
    const startX = car.getTelemetry().position.x;

    // Steer left (negative steer => move toward -X)
    input.steer = -0.6;
    for (let i = 0; i < 90; i++) {
      car.step(FIXED_PHYSICS_DT, input);
      world.step();
    }
    const afterLeft = car.getTelemetry();
    expect(afterLeft.position.x).toBeLessThan(startX - 5);
    expect(Number.isFinite(afterLeft.accelerationG.lateral)).toBe(true);
    expect(afterLeft.wheels.filter((w) => w.grounded).length).toBe(4);
    world.free();
  });

  it('launches arrow-straight with launch control and locks via holdStationary()', () => {
    const world = createFlatWorld();
    const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 } });
    const input = createDefaultCarInput();
    input.throttle = 1;

    // Hold stationary on the grid box during countdown
    for (let i = 0; i < 30; i++) {
      car.holdStationary();
      world.step();
    }
    expect(Math.abs(car.getTelemetry().speedKmh)).toBeLessThan(0.1);
    expect(Math.abs(car.getTelemetry().position.z)).toBeLessThan(0.1);

    // Full-throttle launch 0 -> 110+ km/h must stay arrow-straight (zero lateral drift)
    for (let i = 0; i < 180; i++) {
      car.step(FIXED_PHYSICS_DT, input);
      world.step();
    }
    const launched = car.getTelemetry();
    expect(launched.speedKmh).toBeGreaterThan(110);
    expect(Math.abs(launched.position.x)).toBeLessThan(0.15);
    expect(Math.abs(launched.lateralSpeedMs)).toBeLessThan(0.15);
    world.free();
  });
});
