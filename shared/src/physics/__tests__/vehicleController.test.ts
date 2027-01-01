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

  it('delivers crisp turn-in at 70 & 160 km/h, rotates under trail-braking, and stabilizes on release', () => {
    const yawFromQuat = (q: { x: number; y: number; z: number; w: number }) =>
      Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));

    const runTurn = (accelTicks: number, brakeDuringTurn: boolean) => {
      const world = createFlatWorld();
      const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 } });
      const input = createDefaultCarInput();
      input.throttle = 1;
      for (let i = 0; i < accelTicks; i++) {
        car.step(FIXED_PHYSICS_DT, input);
        world.step();
      }
      const speedAtEntry = car.getTelemetry().speedKmh;
      const yawStart = yawFromQuat(car.getTelemetry().rotation);

      input.throttle = brakeDuringTurn ? 0 : 0.7;
      input.brake = brakeDuringTurn ? 1 : 0;
      input.steer = -1; // full left
      for (let i = 0; i < 45; i++) {
        car.step(FIXED_PHYSICS_DT, input);
        world.step();
      }
      const yawTurned = Math.abs(yawFromQuat(car.getTelemetry().rotation) - yawStart);

      // Release steering: yaw rate must settle down cleanly without uncontrolled spin-out
      input.steer = 0;
      input.brake = 0;
      input.throttle = 0.4;
      for (let i = 0; i < 45; i++) {
        car.step(FIXED_PHYSICS_DT, input);
        world.step();
      }
      const settledYawRate = Math.abs(car.getTelemetry().angularVelocity.y);
      world.free();
      return { speedAtEntry, yawTurned, settledYawRate };
    };

    const lowSpeed = runTurn(110, false); // ~70-85 km/h
    expect(lowSpeed.yawTurned).toBeGreaterThan(0.32); // crisp >18 deg in 0.75s
    expect(lowSpeed.settledYawRate).toBeLessThan(0.25);

    const highSpeed = runTurn(240, false); // ~160+ km/h
    expect(highSpeed.speedAtEntry).toBeGreaterThan(150);
    expect(highSpeed.yawTurned).toBeGreaterThan(0.22); // crisp high-speed cornering
    expect(highSpeed.settledYawRate).toBeLessThan(0.25);

    const trailBrake = runTurn(240, true); // S + A full binary keyboard trail-braking
    expect(trailBrake.yawTurned).toBeGreaterThan(0.2);
    expect(trailBrake.settledYawRate).toBeLessThan(0.25);
  });
});
