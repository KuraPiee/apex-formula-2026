import { describe, expect, it } from 'vitest';
import { CAR_SPEC_2026 } from '../../data/carSpec2026.js';
import { computeAerodynamics } from '../aerodynamics.js';

describe('2026 Active Aerodynamics', () => {
  it('scales downforce and drag with velocity squared', () => {
    const slow = computeAerodynamics(
      { requestedMode: 'corner', currentFlapOpen: 0, forwardSpeedMs: 40, brake: 0, steerNormalized: 0, dt: 1 / 60 },
      CAR_SPEC_2026,
    );
    const fast = computeAerodynamics(
      { requestedMode: 'corner', currentFlapOpen: 0, forwardSpeedMs: 80, brake: 0, steerNormalized: 0, dt: 1 / 60 },
      CAR_SPEC_2026,
    );
    expect(fast.totalDownforceN / slow.totalDownforceN).toBeCloseTo(4, 3);
    expect(fast.dragN / slow.dragN).toBeCloseTo(4, 3);
  });

  it('reduces drag and downforce in Straight (X) mode vs Corner (Z) mode', () => {
    const corner = computeAerodynamics(
      { requestedMode: 'corner', currentFlapOpen: 0, forwardSpeedMs: 80, brake: 0, steerNormalized: 0, dt: 1 / 60 },
      CAR_SPEC_2026,
    );
    const straight = computeAerodynamics(
      { requestedMode: 'straight', currentFlapOpen: 1, forwardSpeedMs: 80, brake: 0, steerNormalized: 0, dt: 1 / 60 },
      CAR_SPEC_2026,
    );
    expect(straight.dragN).toBeLessThan(corner.dragN);
    expect(straight.totalDownforceN).toBeLessThan(corner.totalDownforceN);
    expect(straight.mode).toBe('straight');
  });

  it('auto-closes to Corner mode under braking, high steering, or low speed', () => {
    const braking = computeAerodynamics(
      { requestedMode: 'straight', currentFlapOpen: 1, forwardSpeedMs: 80, brake: 0.4, steerNormalized: 0, dt: 1 / 60 },
      CAR_SPEC_2026,
    );
    expect(braking.mode).toBe('corner');
    expect(braking.autoClosedBySafety).toBe(true);

    const turning = computeAerodynamics(
      { requestedMode: 'straight', currentFlapOpen: 1, forwardSpeedMs: 80, brake: 0, steerNormalized: 0.6, dt: 1 / 60 },
      CAR_SPEC_2026,
    );
    expect(turning.mode).toBe('corner');
    expect(turning.autoClosedBySafety).toBe(true);

    const slow = computeAerodynamics(
      { requestedMode: 'straight', currentFlapOpen: 1, forwardSpeedMs: 20, brake: 0, steerNormalized: 0, dt: 1 / 60 },
      CAR_SPEC_2026,
    );
    expect(slow.mode).toBe('corner');
    expect(slow.autoClosedBySafety).toBe(true);
  });
});
