import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXED_PHYSICS_DT,
  VEHICLE_CLASSES,
  VEHICLE_SPECS,
  type VehicleClassId,
} from '../../data/carSpec2026.js';
import { computeAerodynamics } from '../aerodynamics.js';
import { createInitialPowertrainState, stepPowertrain } from '../powertrain.js';
import { createDefaultCarInput } from '../types.js';
import { VehicleController } from '../vehicleController.js';

function createFlatWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_PHYSICS_DT;
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(2500, 0.5, 2500).setFriction(1.0), groundBody);
  return world;
}

describe('Selectable Vehicle Classes', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  it('exports metadata and specs for all 6 classes', () => {
    const ids = VEHICLE_CLASSES.map((c) => c.id);
    expect(ids).toEqual(['af26', 'classic_v8', 'classic_v10', 'classic_v12', 'electric_fe', 'safety_gt']);

    expect(VEHICLE_SPECS.classic_v8.engineKind).toBe('v8_na');
    expect(VEHICLE_SPECS.classic_v8.massKg).toBe(640);
    expect(VEHICLE_SPECS.classic_v8.powertrain.icePeakPowerKw).toBe(565);
    expect(VEHICLE_SPECS.classic_v8.powertrain.maxRpm).toBe(18000);
    expect(VEHICLE_SPECS.classic_v8.forwardGearCount).toBe(7);
    expect(VEHICLE_SPECS.classic_v8.hasActiveAero).toBe(false);
    expect(VEHICLE_SPECS.classic_v8.hasErs).toBe(false);
    expect(VEHICLE_SPECS.classic_v8.hasHalo).toBe(false);

    expect(VEHICLE_SPECS.classic_v10.massKg).toBe(605);
    expect(VEHICLE_SPECS.classic_v10.powertrain.maxRpm).toBe(19000);
    expect(VEHICLE_SPECS.classic_v10.forwardGearCount).toBe(7);
    expect(VEHICLE_SPECS.classic_v10.hasErs).toBe(false);
    expect(VEHICLE_SPECS.classic_v10.hasActiveAero).toBe(false);
    expect(VEHICLE_SPECS.classic_v10.hasHalo).toBe(false);

    expect(VEHICLE_SPECS.classic_v12.massKg).toBe(595);
    expect(VEHICLE_SPECS.classic_v12.powertrain.maxRpm).toBe(16500);
    expect(VEHICLE_SPECS.classic_v12.forwardGearCount).toBe(6);
    expect(VEHICLE_SPECS.classic_v12.hasErs).toBe(false);
    expect(VEHICLE_SPECS.classic_v12.hasActiveAero).toBe(false);
    expect(VEHICLE_SPECS.classic_v12.hasHalo).toBe(false);

    expect(VEHICLE_SPECS.electric_fe.massKg).toBe(840);
    expect(VEHICLE_SPECS.electric_fe.powertrain.icePeakPowerKw).toBe(0);
    expect(VEHICLE_SPECS.electric_fe.powertrain.mgukMaxRegenKw).toBe(600);
    expect(VEHICLE_SPECS.electric_fe.forwardGearCount).toBe(1);
    expect(VEHICLE_SPECS.electric_fe.awdFrontTorqueRatio).toBeCloseTo(0.35, 5);
    expect(VEHICLE_SPECS.electric_fe.hasHalo).toBe(true);
    expect(VEHICLE_SPECS.electric_fe.hasActiveAero).toBe(false);

    expect(VEHICLE_SPECS.safety_gt.engineKind).toBe('v8_biturbo');
    expect(VEHICLE_SPECS.safety_gt.massKg).toBe(1520);
    expect(VEHICLE_SPECS.safety_gt.powertrain.icePeakPowerKw).toBe(545);
    expect(VEHICLE_SPECS.safety_gt.powertrain.maxRpm).toBe(8000);
    expect(VEHICLE_SPECS.safety_gt.forwardGearCount).toBe(7);
    expect(VEHICLE_SPECS.safety_gt.hasActiveAero).toBe(false);
    expect(VEHICLE_SPECS.safety_gt.hasErs).toBe(false);
    expect(VEHICLE_SPECS.safety_gt.hasHalo).toBe(false);
  });

  it('keeps active aero locked in corner mode for non-active-aero classes', () => {
    const noAeroClasses: VehicleClassId[] = ['classic_v10', 'classic_v12', 'electric_fe'];
    for (const id of noAeroClasses) {
      const aero = computeAerodynamics(
        {
          requestedMode: 'straight',
          currentFlapOpen: 0,
          forwardSpeedMs: 80,
          brake: 0,
          steerNormalized: 0,
          dt: FIXED_PHYSICS_DT,
        },
        VEHICLE_SPECS[id],
      );
      expect(aero.mode).toBe('corner');
      expect(aero.flapOpenFactor).toBe(0);
      expect(aero.autoClosedBySafety).toBe(false);
    }
  });

  it('sweeps gears correctly for V10 (7), V12 (6), and stays 1-speed for Electric Gen3', () => {
    const cases: Array<{ id: VehicleClassId; expectedGear: number; expectIceOnly: boolean }> = [
      { id: 'classic_v10', expectedGear: 7, expectIceOnly: true },
      { id: 'classic_v12', expectedGear: 6, expectIceOnly: true },
      { id: 'electric_fe', expectedGear: 1, expectIceOnly: false },
    ];

    for (const c of cases) {
      const spec = VEHICLE_SPECS[c.id];
      let state = createInitialPowertrainState(spec.powertrain);
      for (let step = 0; step < 650; step++) {
        const speedMs = 15 + step * 0.13;
        const out = stepPowertrain(
          state,
          {
            throttle: 1,
            brake: 0,
            drivenWheelAvgOmega: speedMs / spec.wheelRadius,
            vehicleSpeedMs: speedMs,
            shiftUpRequested: false,
            shiftDownRequested: false,
            autoShift: true,
            ersMode: 'balanced',
            overtakeRequested: false,
            dt: FIXED_PHYSICS_DT,
          },
          spec.powertrain,
        );
        state = out.state;
        expect(Number.isFinite(state.rpm)).toBe(true);
        expect(Number.isFinite(state.ersBatteryPct)).toBe(true);
        if (c.expectIceOnly) {
          expect(state.mgukPowerKw).toBe(0);
          expect(state.ersBatteryPct).toBe(0);
        } else {
          expect(state.icePowerKw).toBe(0);
          expect(state.ersBatteryPct).toBeGreaterThan(0);
        }
      }
      expect(state.gear).toBe(c.expectedGear);
    }
  });

  it('accelerates electric_fe with instant torque, AWD front drive, 400 kW attack mode, and 600 kW regen', () => {
    const spec = VEHICLE_SPECS.electric_fe;
    const world = createFlatWorld();
    const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 }, spec });
    const input = createDefaultCarInput();
    input.throttle = 1;
    input.ersMode = 'attack';
    input.overtakeActive = true;

    let sawFrontDriveTorque = false;
    let peakElectricKw = 0;
    for (let i = 0; i < 360; i++) {
      const t = car.step(FIXED_PHYSICS_DT, input);
      world.step();
      expect(t.vehicleClass).toBe('electric_fe');
      expect(t.engineKind).toBe('electric');
      expect(t.powertrain.icePowerKw).toBe(0);
      expect(t.powertrain.gear).toBe(1);
      if (t.powertrain.mgukPowerKw > peakElectricKw) peakElectricKw = t.powertrain.mgukPowerKw;
      if (Math.abs(t.wheels[0].longitudinalForceN) > 500) sawFrontDriveTorque = true;
    }
    const fast = car.getTelemetry();
    expect(fast.speedKmh).toBeGreaterThan(180);
    expect(peakElectricKw).toBeGreaterThan(360);
    expect(sawFrontDriveTorque).toBe(true);

    // Braking triggers strong regen
    input.throttle = 0;
    input.brake = 1;
    car.step(FIXED_PHYSICS_DT, input);
    world.step();
    const braked = car.getTelemetry();
    expect(braked.powertrain.mgukPowerKw).toBeLessThan(-400);

    world.free();
  });

  it('runs classic_v8, classic_v10 and classic_v12 cleanly in Rapier without NaN and reports exact class/engineKind', () => {
    for (const id of ['classic_v8', 'classic_v10', 'classic_v12'] as const) {
      const spec = VEHICLE_SPECS[id];
      const world = createFlatWorld();
      const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 }, spec });
      const input = createDefaultCarInput();
      input.throttle = 1;

      for (let i = 0; i < 600; i++) {
        const t = car.step(FIXED_PHYSICS_DT, input);
        world.step();
        expect(t.vehicleClass).toBe(id);
        expect(t.engineKind).toBe(spec.engineKind);
        expect(t.powertrain.mgukPowerKw).toBe(0);
        expect(t.aero.mode).toBe('corner');
      }

      const end = car.getTelemetry();
      expect(Number.isFinite(end.speedKmh)).toBe(true);
      expect(end.speedKmh).toBeGreaterThan(250);
      expect(end.powertrain.rpm).toBeGreaterThan(12000);
      world.free();
    }
  });

  it('runs safety_gt (APEX GT Güvenlik Aracı) cleanly up to high speed with 7-speed V8 Biturbo', () => {
    const spec = VEHICLE_SPECS.safety_gt;
    const world = createFlatWorld();
    const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 }, spec });
    const input = createDefaultCarInput();
    input.throttle = 1;

    for (let i = 0; i < 600; i++) {
      const t = car.step(FIXED_PHYSICS_DT, input);
      world.step();
      expect(t.vehicleClass).toBe('safety_gt');
      expect(t.engineKind).toBe('v8_biturbo');
      expect(t.powertrain.mgukPowerKw).toBe(0);
    }

    const end = car.getTelemetry();
    expect(Number.isFinite(end.speedKmh)).toBe(true);
    expect(end.speedKmh).toBeGreaterThan(190);
    expect(end.powertrain.rpm).toBeLessThanOrEqual(8250);
    world.free();
  });
});
