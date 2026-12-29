import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getCircuitProfile } from '../../data/circuitProfiles.js';
import {
  buildCircuitFromGeoJson,
  CIRCUIT_HORIZONTAL_SCALE,
  CIRCUIT_ROAD_WIDTH_SCALE,
  CIRCUIT_RUNOFF_WIDTH_SCALE,
  isInAeroZone,
  projectOntoCircuit,
  sampleCircuitAtDistance,
  type GeoJsonCircuitCollection,
  type GeoJsonCircuitFeature,
} from '../circuitBuilder.js';

const MOCK_OVAL_FEATURE: GeoJsonCircuitFeature = {
  type: 'Feature',
  properties: {
    id: 'it-1922',
    Name: 'Test Monza',
    Location: 'Monza',
    length: 4000,
  },
  geometry: {
    type: 'LineString',
    coordinates: [
      [9.28, 45.61],
      [9.28, 45.62],
      [9.29, 45.625],
      [9.298, 45.62],
      [9.298, 45.61],
      [9.29, 45.605],
      [9.28, 45.61],
    ],
  },
};

describe('GeoJSON CircuitBuilder', () => {
  it('builds a closed loop circuit with valid finite samples and grid slots', () => {
    const circuit = buildCircuitFromGeoJson(MOCK_OVAL_FEATURE, 8.0);
    expect(circuit.lengthMeters).toBeGreaterThan(2500);
    expect(circuit.samples.length).toBeGreaterThan(200);
    expect(circuit.gridSlots.length).toBe(20);
    expect(circuit.previewPoints.length).toBeGreaterThan(30);

    for (const s of circuit.samples) {
      expect(Number.isFinite(s.pos.x)).toBe(true);
      expect(Number.isFinite(s.pos.y)).toBe(true);
      expect(Number.isFinite(s.pos.z)).toBe(true);
      expect(Number.isFinite(s.targetSpeedMs)).toBe(true);
      expect(s.targetSpeedMs).toBeGreaterThan(15);
    }

    // Closed loop: first & last sample stay close
    const first = circuit.samples[0].pos;
    const last = circuit.samples[circuit.samples.length - 1].pos;
    const gap = Math.hypot(first.x - last.x, first.z - last.z);
    expect(gap).toBeLessThan(20);
  });

  it('detects corner kerbs and projects positions back onto centerline', () => {
    const circuit = buildCircuitFromGeoJson(MOCK_OVAL_FEATURE, 8.0);
    const hasKerb = circuit.samples.some((s) => s.kerbLeft || s.kerbRight);
    expect(hasKerb).toBe(true);

    const mid = circuit.samples[Math.floor(circuit.samples.length * 0.5)];
    const offsetPos = {
      x: mid.pos.x + mid.right.x * 3.0,
      y: mid.pos.y,
      z: mid.pos.z + mid.right.z * 3.0,
    };
    const proj = projectOntoCircuit(circuit, offsetPos);
    expect(proj.lateralOffset).toBeCloseTo(3.0, 0);
  });

  it('applies 1.45x horizontal scale and proportional road/runoff widths', () => {
    const circuit = buildCircuitFromGeoJson(MOCK_OVAL_FEATURE, 8.0);
    const profile = getCircuitProfile('it-1922', 'Test Monza', 'Monza');

    // Approximate unscaled perimeter of MOCK_OVAL_FEATURE is ~5.6 km; 1.45x scaled > 7.0 km
    expect(CIRCUIT_HORIZONTAL_SCALE).toBeCloseTo(1.45, 5);
    expect(circuit.lengthMeters).toBeGreaterThan(6800);

    // Road and runoff widths match proportional scaling
    expect(circuit.samples[0].roadWidth).toBeCloseTo(
      profile.roadWidth * CIRCUIT_ROAD_WIDTH_SCALE,
      4,
    );
    expect(circuit.samples[0].runoffWidth).toBeCloseTo(
      profile.runoffWidth * CIRCUIT_RUNOFF_WIDTH_SCALE,
      4,
    );

    // Grid slots remain neatly inside the road width
    for (const slot of circuit.gridSlots) {
      const proj = projectOntoCircuit(circuit, slot.position);
      expect(Math.abs(proj.lateralOffset)).toBeLessThan(circuit.samples[0].roadWidth * 0.45);
    }
  });

  it('detects straight Aero / DRS zones and queries isInAeroZone accurately', () => {
    const circuit = buildCircuitFromGeoJson(MOCK_OVAL_FEATURE, 8.0);
    expect(circuit.aeroZones.length).toBeGreaterThanOrEqual(1);
    expect(circuit.aeroZones.length).toBeLessThanOrEqual(3);

    const z = circuit.aeroZones[0];
    expect(z.id).toBe(1);
    expect(z.startIndex).toBeGreaterThanOrEqual(0);
    expect(z.endIndex).toBeLessThan(circuit.samples.length);
    expect(isInAeroZone(circuit, z.startS)).toBe(true);
    expect(isInAeroZone(circuit, z.endS)).toBe(true);

    const midZoneS =
      z.startS <= z.endS
        ? (z.startS + z.endS) * 0.5
        : (z.startS + ((z.endS + circuit.lengthMeters - z.startS) * 0.5)) % circuit.lengthMeters;
    expect(isInAeroZone(circuit, midZoneS)).toBe(true);
  });

  it('smoothly interpolates sampleCircuitAtDistance between discrete samples', () => {
    const circuit = buildCircuitFromGeoJson(MOCK_OVAL_FEATURE, 8.0);
    const a = circuit.samples[10];
    const b = circuit.samples[11];
    const midS = (a.s + b.s) * 0.5;
    const mid = sampleCircuitAtDistance(circuit, midS);

    expect(mid.s).toBeCloseTo(midS, 4);
    expect(mid.pos.x).toBeCloseTo((a.pos.x + b.pos.x) * 0.5, 4);
    expect(mid.pos.z).toBeCloseTo((a.pos.z + b.pos.z) * 0.5, 4);
    expect(Math.hypot(mid.tangent.x, mid.tangent.y, mid.tangent.z)).toBeCloseTo(1, 5);
    expect(Math.hypot(mid.right.x, mid.right.y, mid.right.z)).toBeCloseTo(1, 5);
    expect(Math.hypot(mid.up.x, mid.up.y, mid.up.z)).toBeCloseTo(1, 5);
  });

  it('builds ALL 40 real circuits from circuits.geojson cleanly with no degenerate or pinched segments', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const geoPath = resolve(here, '../../../../client/public/data/circuits.geojson');
    const raw = JSON.parse(readFileSync(geoPath, 'utf-8')) as GeoJsonCircuitCollection;
    expect(raw.features.length).toBeGreaterThanOrEqual(40);

    for (const feature of raw.features) {
      const circuit = buildCircuitFromGeoJson(feature, 6.0);
      expect(circuit.samples.length).toBeGreaterThan(100);
      expect(Number.isFinite(circuit.lengthMeters)).toBe(true);
      expect(circuit.lengthMeters).toBeGreaterThan(2000);

      const n = circuit.samples.length;
      for (let i = 0; i < n; i++) {
        const s = circuit.samples[i];
        const next = circuit.samples[(i + 1) % n];
        expect(Number.isFinite(s.pos.x)).toBe(true);
        expect(Number.isFinite(s.pos.y)).toBe(true);
        expect(Number.isFinite(s.pos.z)).toBe(true);
        expect(Number.isFinite(s.tangent.x)).toBe(true);
        expect(Number.isFinite(s.right.x)).toBe(true);
        expect(Number.isFinite(s.targetSpeedMs)).toBe(true);

        const segLen = Math.hypot(next.pos.x - s.pos.x, next.pos.z - s.pos.z);
        expect(segLen, `${feature.properties.id} seg ${i}/${n}`).toBeGreaterThan(0.5);

        // Ensure forward tangent progresses smoothly with no 180-deg reversal pinch
        const dot = s.tangent.x * next.tangent.x + s.tangent.z * next.tangent.z;
        expect(dot, `${feature.properties.id} (${feature.properties.Name}) i=${i}/${n} dot=${dot.toFixed(3)}`).toBeGreaterThan(0.5);
      }
    }
  });
});
