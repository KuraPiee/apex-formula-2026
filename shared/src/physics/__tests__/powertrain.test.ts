import { describe, expect, it } from 'vitest';
import { CAR_SPEC_2026, FIXED_PHYSICS_DT } from '../../data/carSpec2026.js';
import {
  computeMgukAvailablePowerKw,
  createInitialPowertrainState,
  stepPowertrain,
} from '../powertrain.js';

describe('2026 Hybrid Powertrain & Overtake Mode', () => {
  it('gives Overtake Mode MGU-K power advantage above 290 km/h', () => {
    const standardAt320 = computeMgukAvailablePowerKw(320, false, CAR_SPEC_2026.powertrain);
    const overtakeAt320 = computeMgukAvailablePowerKw(320, true, CAR_SPEC_2026.powertrain);
    expect(overtakeAt320).toBe(350);
    expect(standardAt320).toBeLessThan(200);
    expect(computeMgukAvailablePowerKw(355, true, CAR_SPEC_2026.powertrain)).toBe(0);
  });

  it('deploys ERS under full throttle and regenerates under braking', () => {
    let state = createInitialPowertrainState(CAR_SPEC_2026.powertrain);
    const startMj = state.ersBatteryMj;

    // Drain battery under acceleration
    for (let i = 0; i < 120; i++) {
      const out = stepPowertrain(
        state,
        {
          throttle: 1,
          brake: 0,
          drivenWheelAvgOmega: 150,
          vehicleSpeedMs: 55,
          shiftUpRequested: false,
          shiftDownRequested: false,
          autoShift: true,
          ersMode: 'attack',
          overtakeRequested: false,
          dt: FIXED_PHYSICS_DT,
        },
        CAR_SPEC_2026.powertrain,
      );
      state = out.state;
    }
    const afterDeployMj = state.ersBatteryMj;
    expect(afterDeployMj).toBeLessThan(startMj);

    // Regenerate under heavy braking
    for (let i = 0; i < 60; i++) {
      const out = stepPowertrain(
        state,
        {
          throttle: 0,
          brake: 1,
          drivenWheelAvgOmega: 140,
          vehicleSpeedMs: 50,
          shiftUpRequested: false,
          shiftDownRequested: false,
          autoShift: true,
          ersMode: 'balanced',
          overtakeRequested: false,
          dt: FIXED_PHYSICS_DT,
        },
        CAR_SPEC_2026.powertrain,
      );
      state = out.state;
    }
    expect(state.ersBatteryMj).toBeGreaterThan(afterDeployMj);
    expect(state.mgukPowerKw).toBeLessThan(0);
  });

  it('progresses up through 8 gears automatically under high RPM', () => {
    let state = createInitialPowertrainState(CAR_SPEC_2026.powertrain);
    const wheelRadius = CAR_SPEC_2026.wheelRadius;
    for (let step = 0; step < 700; step++) {
      // Sweep speed smoothly from 43 km/h up to 345 km/h (12 m/s .. 96 m/s)
      const speedMs = 12 + step * 0.12;
      const out = stepPowertrain(
        state,
        {
          throttle: 1,
          brake: 0,
          drivenWheelAvgOmega: speedMs / wheelRadius,
          vehicleSpeedMs: speedMs,
          shiftUpRequested: false,
          shiftDownRequested: false,
          autoShift: true,
          ersMode: 'balanced',
          overtakeRequested: false,
          dt: FIXED_PHYSICS_DT,
        },
        CAR_SPEC_2026.powertrain,
      );
      state = out.state;
    }
    expect(state.gear).toBe(8);
  });

  it('keeps balanced ERS sustainable with gentle deploy and off-throttle coasting regen', () => {
    const spec = CAR_SPEC_2026.powertrain;
    let state = createInitialPowertrainState(spec);

    // At 90 km/h (25 m/s) in balanced mode, hybrid does NOT drain on partial/full throttle
    for (let i = 0; i < 60; i++) {
      const out = stepPowertrain(
        state,
        {
          throttle: 0.7,
          brake: 0,
          drivenWheelAvgOmega: 25 / CAR_SPEC_2026.wheelRadius,
          vehicleSpeedMs: 25,
          shiftUpRequested: false,
          shiftDownRequested: false,
          autoShift: true,
          ersMode: 'balanced',
          overtakeRequested: false,
          dt: FIXED_PHYSICS_DT,
        },
        spec,
      );
      state = out.state;
      expect(state.mgukPowerKw).toBe(0);
    }

    // Drain slightly in attack mode, then verify balanced high-speed deploy is gentle (~22%)
    for (let i = 0; i < 180; i++) {
      state = stepPowertrain(
        state,
        {
          throttle: 1,
          brake: 0,
          drivenWheelAvgOmega: 55 / CAR_SPEC_2026.wheelRadius,
          vehicleSpeedMs: 55,
          shiftUpRequested: false,
          shiftDownRequested: false,
          autoShift: true,
          ersMode: 'attack',
          overtakeRequested: false,
          dt: FIXED_PHYSICS_DT,
        },
        spec,
      ).state;
    }
    const afterAttackMj = state.ersBatteryMj;
    const balancedHigh = stepPowertrain(
      state,
      {
        throttle: 1,
        brake: 0,
        drivenWheelAvgOmega: 55 / CAR_SPEC_2026.wheelRadius,
        vehicleSpeedMs: 55,
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: true,
        ersMode: 'balanced',
        overtakeRequested: false,
        dt: FIXED_PHYSICS_DT,
      },
      spec,
    ).state;
    expect(balancedHigh.mgukPowerKw).toBeGreaterThan(50);
    expect(balancedHigh.mgukPowerKw).toBeLessThan(100);

    // Off-throttle lift-and-coast harvests energy in off & balanced modes
    const coastOut = stepPowertrain(
      { ...balancedHigh, ersBatteryMj: afterAttackMj },
      {
        throttle: 0,
        brake: 0,
        drivenWheelAvgOmega: 55 / CAR_SPEC_2026.wheelRadius,
        vehicleSpeedMs: 55,
        shiftUpRequested: false,
        shiftDownRequested: false,
        autoShift: true,
        ersMode: 'off',
        overtakeRequested: false,
        dt: FIXED_PHYSICS_DT,
      },
      spec,
    ).state;
    expect(coastOut.mgukPowerKw).toBeLessThan(0);
    expect(coastOut.ersBatteryMj).toBeGreaterThan(afterAttackMj);
  });
});
