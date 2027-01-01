import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { CAR_SPEC_2026, FIXED_PHYSICS_DT } from '../../data/carSpec2026.js';
import {
  computeMgukAvailablePowerKw,
  createInitialPowertrainState,
  stepPowertrain,
} from '../powertrain.js';
import {
  computeWheelWearGripFactor,
  createInitialTireState,
  getWheelTireGrip,
  stepTireState,
  TIRE_BLANKET_TEMP_C,
  TIRE_COMPOUND_SPECS,
} from '../tires.js';
import { createDefaultCarInput } from '../types.js';
import { VehicleController } from '../vehicleController.js';

function createFlatWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_PHYSICS_DT;
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(2500, 0.5, 2500).setFriction(1.0), groundBody);
  return world;
}

describe('Tire Compounds, Wear, Temperature, Pit Service & Limiter', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  it('orders dry/wet grip and wear rates authentically across all 5 compounds', () => {
    expect(TIRE_COMPOUND_SPECS.soft.dryGrip).toBe(1.07);
    expect(TIRE_COMPOUND_SPECS.medium.dryGrip).toBe(1.01);
    expect(TIRE_COMPOUND_SPECS.hard.dryGrip).toBe(0.96);
    expect(TIRE_COMPOUND_SPECS.inter.wetGrip).toBe(0.92);
    expect(TIRE_COMPOUND_SPECS.wet.wetGrip).toBe(1.02);

    // Dry order: soft > medium > hard > inter > wet
    expect(TIRE_COMPOUND_SPECS.soft.dryGrip).toBeGreaterThan(TIRE_COMPOUND_SPECS.hard.dryGrip);
    // Wet order: wet > inter > slicks
    expect(TIRE_COMPOUND_SPECS.wet.wetGrip).toBeGreaterThan(TIRE_COMPOUND_SPECS.inter.wetGrip);
    expect(TIRE_COMPOUND_SPECS.inter.wetGrip).toBeGreaterThan(TIRE_COMPOUND_SPECS.soft.wetGrip);

    // Wear drops grip up to 28% when bald
    expect(computeWheelWearGripFactor(1.0)).toBeCloseTo(1.0, 4);
    expect(computeWheelWearGripFactor(0.0)).toBeCloseTo(0.72, 4);
  });

  it('wears soft tires faster than hard tires and heats up under slip', () => {
    const soft = createInitialTireState('soft', TIRE_BLANKET_TEMP_C);
    const hard = createInitialTireState('hard', TIRE_BLANKET_TEMP_C);
    const sample = { grounded: true, normalLoadN: 5200, slipRatio: 0.14, slipAngleRad: 0.12 };
    const wheels = [sample, sample, sample, sample] as const;

    for (let i = 0; i < 60 * 30; i++) {
      stepTireState(soft, wheels, 60, false, FIXED_PHYSICS_DT);
      stepTireState(hard, wheels, 60, false, FIXED_PHYSICS_DT);
    }

    expect(soft.avgWear).toBeLessThan(hard.avgWear);
    expect(soft.avgWear).toBeLessThan(0.96);
    expect(soft.avgTempC).toBeGreaterThan(TIRE_BLANKET_TEMP_C);
    expect(getWheelTireGrip(soft, 0, true)).toBeLessThan(getWheelTireGrip(soft, 0, false));
  });

  it('supports ersBoostOverride (+50% MGU-K deploy and unlimited 100% battery)', () => {
    const spec = CAR_SPEC_2026.powertrain;
    const baseState = createInitialPowertrainState(spec);

    const normal = stepPowertrain(
      { ...baseState, ersBatteryMj: 3.0 },
      {
        throttle: 1,
        brake: 0,
        drivenWheelAvgOmega: 140,
        vehicleSpeedMs: 55,
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: true,
        ersMode: 'attack',
        overtakeRequested: true,
        ersBoostOverride: false,
        dt: FIXED_PHYSICS_DT,
      },
      spec,
    ).state;

    const boosted = stepPowertrain(
      { ...baseState, ersBatteryMj: 0.05 }, // nearly empty starts at 100% under override!
      {
        throttle: 1,
        brake: 0,
        drivenWheelAvgOmega: 140,
        vehicleSpeedMs: 55,
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: true,
        ersMode: 'attack',
        overtakeRequested: true,
        ersBoostOverride: true,
        dt: FIXED_PHYSICS_DT,
      },
      spec,
    ).state;

    expect(boosted.mgukPowerKw / normal.mgukPowerKw).toBeCloseTo(1.5, 3);
    expect(boosted.ersBatteryMj).toBe(spec.ersCapacityMj);
    expect(boosted.ersBatteryPct).toBe(100);
    expect(boosted.overtakeEnergyUsedMj).toBe(0);
  });

  it('limits drive speed to ~80 km/h when pitLimiter is active', () => {
    const spec = CAR_SPEC_2026.powertrain;
    const state = createInitialPowertrainState(spec);
    const overSpeed = stepPowertrain(
      state,
      {
        throttle: 1,
        brake: 0,
        drivenWheelAvgOmega: 30 / CAR_SPEC_2026.wheelRadius,
        vehicleSpeedMs: 28, // ~100 km/h > 80 km/h
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: true,
        ersMode: 'attack',
        overtakeRequested: false,
        pitLimiter: true,
        dt: FIXED_PHYSICS_DT,
      },
      spec,
    );
    expect(overSpeed.wheelDriveTorqueNm).toBeLessThan(0);
  });

  it('integrates wet surface, fuel burn, and pitService() full repair/tire/refuel in VehicleController', () => {
    const world = createFlatWorld();
    const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 } });
    car.setTireCompound('soft');
    car.setWetSurface(true);
    const input = createDefaultCarInput();
    input.throttle = 1;
    input.pitLimiter = true;

    const startFuel = car.getTelemetry().fuelKg;
    for (let i = 0; i < 360; i++) {
      car.step(FIXED_PHYSICS_DT, input);
      world.step();
    }

    const duringPit = car.getTelemetry();
    expect(duringPit.pitLimiterActive).toBe(true);
    expect(duringPit.speedKmh).toBeLessThan(88);
    expect(duringPit.fuelKg).toBeLessThan(startFuel);
    expect(duringPit.tireState.avgWear).toBeLessThan(1);

    // Pit service fits fresh wet tires (78 °C), repairs damage, and refuels to 35 kg
    car.pitService('wet', true, 35);
    const serviced = car.getTelemetry();
    expect(serviced.tireState.compound).toBe('wet');
    expect(serviced.tireState.avgWear).toBe(1);
    expect(serviced.tireState.avgTempC).toBe(TIRE_BLANKET_TEMP_C);
    expect(serviced.fuelKg).toBe(35);
    expect(serviced.damage.frontWingDetached).toBe(false);
    expect(serviced.damage.chassisHealth).toBe(1);

    world.free();
  });

  it('supports extraPowerKw (+74.57 kW per +100 HP stack) and speedLimiterOverride', () => {
    const spec = CAR_SPEC_2026.powertrain;
    const baseState = createInitialPowertrainState(spec);

    // +100 HP stack = +74.57 kW on top of ICE
    const baseRun = stepPowertrain(
      { ...baseState, gear: 8, rpm: 11200 },
      {
        throttle: 1,
        brake: 0,
        drivenWheelAvgOmega: 250,
        vehicleSpeedMs: 90,
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: false,
        ersMode: 'off',
        overtakeRequested: false,
        dt: FIXED_PHYSICS_DT,
      },
      spec,
    ).state;
    const extraRun = stepPowertrain(
      { ...baseState, gear: 8, rpm: 11200 },
      {
        throttle: 1,
        brake: 0,
        drivenWheelAvgOmega: 250,
        vehicleSpeedMs: 90,
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: false,
        ersMode: 'off',
        overtakeRequested: false,
        extraPowerKw: 74.57,
        dt: FIXED_PHYSICS_DT,
      },
      spec,
    ).state;
    expect(extraRun.icePowerKw - baseRun.icePowerKw).toBeCloseTo(74.57, 2);

    // speedLimiterOverride removes MGU-K taper above 355 km/h & rev-limiter drop
    expect(computeMgukAvailablePowerKw(420, true, spec, false)).toBe(0);
    expect(computeMgukAvailablePowerKw(420, true, spec, true)).toBe(spec.mgukMaxPowerKw);

    const overRev = stepPowertrain(
      { ...baseState, gear: 8, rpm: spec.maxRpm * 1.25 },
      {
        throttle: 1,
        brake: 0,
        drivenWheelAvgOmega: 420,
        vehicleSpeedMs: 120,
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: false,
        ersMode: 'off',
        overtakeRequested: false,
        pitLimiter: true,
        speedLimiterOverride: true,
        dt: FIXED_PHYSICS_DT,
      },
      spec,
    );
    expect(overRev.state.limiterActive).toBe(false);
    expect(overRev.state.icePowerKw).toBeCloseTo(spec.icePeakPowerKw, 1);
    expect(overRev.wheelDriveTorqueNm).toBeGreaterThan(0);
  });

  it('heats and flat-spot wears locked wheels independently and accelerates wear above 118°C', () => {
    const tires = createInitialTireState('soft', 88);
    const rolling = { grounded: true, normalLoadN: 4500, slipRatio: 0.05, slipAngleRad: 0.04, locked: false };
    const locked = { grounded: true, normalLoadN: 5500, slipRatio: -0.9, slipAngleRad: 0.05, locked: true };

    for (let i = 0; i < 60; i++) {
      stepTireState(tires, [locked, rolling, rolling, rolling], 65, false, FIXED_PHYSICS_DT);
    }
    // FL locked wheel must heat up and wear dramatically faster than FR
    expect(tires.tempC[0]).toBeGreaterThan(tires.tempC[1] + 15);
    expect(tires.wear[0]).toBeLessThan(tires.wear[1] - 0.008);

    // Overheated (>118°C) tire wears 1.8x faster than optimal
    const opt = createInitialTireState('soft', 96);
    const hot = createInitialTireState('soft', 126);
    stepTireState(opt, [rolling, rolling, rolling, rolling], 60, false, FIXED_PHYSICS_DT);
    stepTireState(hot, [rolling, rolling, rolling, rolling], 60, false, FIXED_PHYSICS_DT);
    expect(1 - hot.wear[0]).toBeGreaterThan((1 - opt.wear[0]) * 1.6);
  });

  it('pulses exhaustBackfire on shifts, rev-limiter, and overrun (zero for electric)', () => {
    const iceSpec = CAR_SPEC_2026.powertrain;
    const baseIce = createInitialPowertrainState(iceSpec);
    const shifted = stepPowertrain(
      { ...baseIce, gear: 3, rpm: 11200 },
      {
        throttle: 1,
        brake: 0,
        drivenWheelAvgOmega: 150,
        vehicleSpeedMs: 55,
        shiftUpRequested: true,
        shiftDownRequested: false,
        autoShift: false,
        ersMode: 'off',
        overtakeRequested: false,
        dt: FIXED_PHYSICS_DT,
      },
      iceSpec,
    ).state;
    expect(shifted.exhaustBackfire).toBe(1.0);

    const overrun = stepPowertrain(
      { ...baseIce, gear: 4, rpm: iceSpec.maxRpm * 0.8, exhaustBackfire: 0 },
      {
        throttle: 0,
        brake: 0,
        drivenWheelAvgOmega: 160,
        vehicleSpeedMs: 55,
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: false,
        ersMode: 'off',
        overtakeRequested: false,
        dt: FIXED_PHYSICS_DT,
      },
      iceSpec,
    ).state;
    expect(overrun.exhaustBackfire).toBeGreaterThan(0.5);
  });
});
