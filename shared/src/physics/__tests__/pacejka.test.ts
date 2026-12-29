import { describe, expect, it } from 'vitest';
import { CAR_SPEC_2026 } from '../../data/carSpec2026.js';
import { computePacejkaTireForces } from '../pacejka.js';

describe('Pacejka Magic Formula tire model', () => {
  it('returns zero force for zero normal load', () => {
    const res = computePacejkaTireForces(0, 0.2, 0.1, CAR_SPEC_2026.tire);
    expect(res.longitudinalForceN).toBe(0);
    expect(res.lateralForceN).toBe(0);
  });

  it('returns zero force at zero slip', () => {
    const res = computePacejkaTireForces(4500, 0, 0, CAR_SPEC_2026.tire);
    expect(Math.abs(res.longitudinalForceN)).toBeLessThan(1e-6);
    expect(Math.abs(res.lateralForceN)).toBeLessThan(1e-6);
  });

  it('produces symmetric opposing lateral forces', () => {
    const pos = computePacejkaTireForces(4500, 0, 0.08, CAR_SPEC_2026.tire);
    const neg = computePacejkaTireForces(4500, 0, -0.08, CAR_SPEC_2026.tire);
    expect(pos.lateralForceN).toBeLessThan(0);
    expect(neg.lateralForceN).toBeGreaterThan(0);
    expect(pos.lateralForceN).toBeCloseTo(-neg.lateralForceN, 5);
  });

  it('scales force with normal load while staying within load-sensitivity curve', () => {
    const light = computePacejkaTireForces(2500, 0.12, 0, CAR_SPEC_2026.tire);
    const heavy = computePacejkaTireForces(6500, 0.12, 0, CAR_SPEC_2026.tire);
    expect(heavy.longitudinalForceN).toBeGreaterThan(light.longitudinalForceN);
    // Load sensitivity means mu (F / N) decreases slightly under heavier load
    expect(heavy.longitudinalForceN / 6500).toBeLessThan(light.longitudinalForceN / 2500);
  });

  it('clamps combined slip inside the friction ellipse', () => {
    const load = 5000;
    const res = computePacejkaTireForces(load, 0.2, 0.2, CAR_SPEC_2026.tire);
    const pureLong = computePacejkaTireForces(load, 0.2, 0, CAR_SPEC_2026.tire);
    const pureLat = computePacejkaTireForces(load, 0, 0.2, CAR_SPEC_2026.tire);
    expect(Math.abs(res.longitudinalForceN)).toBeLessThan(Math.abs(pureLong.longitudinalForceN));
    expect(Math.abs(res.lateralForceN)).toBeLessThan(Math.abs(pureLat.lateralForceN));
    const norm = Math.hypot(
      res.longitudinalForceN / res.peakFrictionN,
      res.lateralForceN / res.peakFrictionN,
    );
    expect(norm).toBeLessThanOrEqual(1.001);
  });
});
