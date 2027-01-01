import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { CAR_SPEC_2026, FIXED_PHYSICS_DT } from '../../data/carSpec2026.js';
import { applySetupToSpec, CAR_SETUP_PRESETS, DEFAULT_CAR_SETUP } from '../setup.js';
import { VehicleController } from '../vehicleController.js';

describe('Car Setup System', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  it('provides Balanced, High Speed (Monza), and High Downforce (Monaco) presets', () => {
    expect(CAR_SETUP_PRESETS.balanced.labelTr).toBe('Dengeli');
    expect(CAR_SETUP_PRESETS.high_speed.setup.frontWing).toBeLessThan(
      CAR_SETUP_PRESETS.high_downforce.setup.frontWing,
    );
    expect(CAR_SETUP_PRESETS.high_speed.setup.rearWing).toBeLessThan(
      CAR_SETUP_PRESETS.high_downforce.setup.rearWing,
    );
  });

  it('scales aero downforce/drag, front balance, stiffness, ride height, and brake pressure without mutating base spec', () => {
    const origCl = CAR_SPEC_2026.aero.cornerClA;
    const origSpring = CAR_SPEC_2026.suspension.frontSpringStiffness;
    const origRest = CAR_SPEC_2026.suspension.restLength;

    const monza = applySetupToSpec(CAR_SPEC_2026, CAR_SETUP_PRESETS.high_speed.setup);
    const monaco = applySetupToSpec(CAR_SPEC_2026, CAR_SETUP_PRESETS.high_downforce.setup);

    // Base spec remains untouched
    expect(CAR_SPEC_2026.aero.cornerClA).toBe(origCl);
    expect(CAR_SPEC_2026.suspension.frontSpringStiffness).toBe(origSpring);
    expect(CAR_SPEC_2026.suspension.restLength).toBe(origRest);

    // Monza has less downforce & drag than Monaco
    expect(monza.aero.cornerClA).toBeLessThan(monaco.aero.cornerClA);
    expect(monza.aero.cornerCdA).toBeLessThan(monaco.aero.cornerCdA);
    expect(monza.aero.straightCdA).toBeLessThan(monaco.aero.straightCdA);

    // Suspension & ride height scale cleanly
    expect(monza.suspension.frontSpringStiffness).toBeGreaterThan(
      monaco.suspension.frontSpringStiffness,
    );
    expect(monaco.suspension.restLength).toBeGreaterThan(monza.suspension.restLength);

    // Front-biased wings shift aero balance forward (±0.08)
    const frontBiased = applySetupToSpec(CAR_SPEC_2026, {
      ...DEFAULT_CAR_SETUP,
      frontWing: 10,
      rearWing: 1,
    });
    const rearBiased = applySetupToSpec(CAR_SPEC_2026, {
      ...DEFAULT_CAR_SETUP,
      frontWing: 1,
      rearWing: 10,
    });
    expect(frontBiased.aero.cornerFrontBalance).toBeCloseTo(
      CAR_SPEC_2026.aero.cornerFrontBalance + 0.08,
      5,
    );
    expect(rearBiased.aero.cornerFrontBalance).toBeCloseTo(
      CAR_SPEC_2026.aero.cornerFrontBalance - 0.08,
      5,
    );

    // Lower ride height generates up to +8% ground-effect downforce bonus
    const lowRide = applySetupToSpec(CAR_SPEC_2026, { ...DEFAULT_CAR_SETUP, rideHeight: 1 });
    const highRide = applySetupToSpec(CAR_SPEC_2026, { ...DEFAULT_CAR_SETUP, rideHeight: 10 });
    expect(lowRide.aero.cornerClA / highRide.aero.cornerClA).toBeCloseTo(1.08, 2);

    // Brake pressure scales maxTotalTorqueNm
    expect(monza.brakes.maxTotalTorqueNm).toBeGreaterThan(monaco.brakes.maxTotalTorqueNm);
  });

  it('applies setSetup() and getSetup() cleanly on VehicleController', () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = FIXED_PHYSICS_DT;
    const car = new VehicleController(world, { position: { x: 0, y: 0.72, z: 0 } });

    expect(car.getSetup()).toEqual(DEFAULT_CAR_SETUP);
    car.setSetup(CAR_SETUP_PRESETS.high_downforce.setup);
    expect(car.getSetup()).toEqual(CAR_SETUP_PRESETS.high_downforce.setup);
    expect(car.spec.aero.cornerClA).toBeGreaterThan(CAR_SPEC_2026.aero.cornerClA);

    car.setSetup({ frontWing: 99, brakePressure: 0.2 });
    expect(car.getSetup().frontWing).toBe(10);
    expect(car.getSetup().brakePressure).toBe(0.7);

    world.free();
  });
});
