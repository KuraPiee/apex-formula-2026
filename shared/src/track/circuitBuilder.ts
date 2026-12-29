import { getCircuitProfile, type CircuitProfile } from '../data/circuitProfiles.js';
import { clamp, vCross, vLen, vNormalize, vScale, vSub, type Vec3 } from '../math/vec3.js';

export interface GeoJsonCircuitFeature {
  type: 'Feature';
  properties: {
    id: string;
    Name: string;
    Location: string;
    length?: number;
    opened?: number;
    altitude?: number;
  };
  geometry: {
    type: 'LineString';
    coordinates: number[][]; // [lon, lat][]
  };
}

export interface GeoJsonCircuitCollection {
  type: 'FeatureCollection';
  features: GeoJsonCircuitFeature[];
}

export interface CircuitSample {
  /** Arc-length distance from start/finish (m) */
  s: number;
  /** World center position (m) */
  pos: Vec3;
  /** Forward unit tangent (-Z forward convention matches vehicle yaw) */
  tangent: Vec3;
  /** Right unit vector on track surface */
  right: Vec3;
  /** Up unit vector on track surface (includes banking) */
  up: Vec3;
  /** Signed horizontal curvature (rad/m, positive = left turn) */
  curvature: number;
  /** Banking angle (radians) */
  bankRad: number;
  /** Road width at this sample (m) */
  roadWidth: number;
  /** Run-off width outside road edge (m) */
  runoffWidth: number;
  /** Whether to draw corner kerbs on left/right edges */
  kerbLeft: boolean;
  kerbRight: boolean;
  /** Target racing speed for AI and braking hints (m/s) */
  targetSpeedMs: number;
}

export interface GridSlot {
  position: Vec3;
  yawRad: number;
}

export interface AeroZone {
  id: number;
  startS: number;
  endS: number;
  startIndex: number;
  endIndex: number;
}

export interface BuiltCircuit {
  id: string;
  name: string;
  location: string;
  profile: CircuitProfile;
  lengthMeters: number;
  samples: CircuitSample[];
  sectorDistances: [number, number, number];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number; minY: number };
  /** 2D normalized preview points [0..1] for SVG menus & minimaps */
  previewPoints: Array<{ x: number; y: number }>;
  /** Start/finish grid positions (slot 0 = pole) */
  gridSlots: GridSlot[];
  /** Detected longest straight Aero / DRS activation zones (up to 3) */
  aeroZones: AeroZone[];
}

const EARTH_DEG_TO_M = 111320;
/** Horizontal XZ scale factor so real circuits feel grand and laps last realistically longer */
export const CIRCUIT_HORIZONTAL_SCALE = 1.45;
/** Proportional road/run-off width scaling paired with the 1.45x horizontal layout scale */
export const CIRCUIT_ROAD_WIDTH_SCALE = 1.22;
export const CIRCUIT_RUNOFF_WIDTH_SCALE = 1.3;

/**
 * Centripetal Catmull-Rom (alpha = 0.5) — mathematically prevents cusps and
 * self-intersecting overshoot loops when GeoJSON vertices have uneven spacing
 * (e.g. a 6 m corner chord followed by a 460 m straight).
 */
function catmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, u: number): Vec3 {
  const stepT = (a: Vec3, b: Vec3): number => Math.max(Math.sqrt(Math.hypot(b.x - a.x, b.z - a.z)), 1e-4);
  const t0 = 0;
  const t1 = t0 + stepT(p0, p1);
  const t2 = t1 + stepT(p1, p2);
  const t3 = t2 + stepT(p2, p3);
  const t = t1 + (t2 - t1) * u;

  const mix = (a: Vec3, b: Vec3, ta: number, tb: number): Vec3 => {
    const denom = tb - ta;
    const f = denom > 1e-6 ? (t - ta) / denom : 0;
    return { x: a.x + (b.x - a.x) * f, y: 0, z: a.z + (b.z - a.z) * f };
  };

  const a1 = mix(p0, p1, t0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

function yawFromTangent(tangent: Vec3): number {
  // Vehicle forward is (0, 0, -1) rotated by yaw around +Y => (-sin(yaw), 0, -cos(yaw))
  return Math.atan2(-tangent.x, -tangent.z);
}

export function buildCircuitFromGeoJson(
  feature: GeoJsonCircuitFeature,
  targetSpacingM = 6.0,
): BuiltCircuit {
  const props = feature.properties;
  const profile = getCircuitProfile(props.id, props.Name, props.Location);
  const coords = feature.geometry.coordinates;

  // Origin = first point so start/finish sits near (0, 0, 0)
  const lon0 = coords[0][0];
  const lat0 = coords[0][1];
  const cosLat = Math.cos((lat0 * Math.PI) / 180);

  // Project lon/lat to local XZ meters (X = East, Z = South) with realistic 1.45x horizontal scale
  const rawPts: Vec3[] = [];
  for (let i = 0; i < coords.length; i++) {
    const lon = coords[i][0];
    const lat = coords[i][1];
    const pt: Vec3 = {
      x: (lon - lon0) * cosLat * EARTH_DEG_TO_M * CIRCUIT_HORIZONTAL_SCALE,
      y: 0,
      z: -(lat - lat0) * EARTH_DEG_TO_M * CIRCUIT_HORIZONTAL_SCALE,
    };
    if (rawPts.length === 0 || vLen(vSub(pt, rawPts[rawPts.length - 1])) > 1.5) {
      rawPts.push(pt);
    }
  }
  // Drop duplicate closing point if very close to start
  if (rawPts.length > 2 && vLen(vSub(rawPts[rawPts.length - 1], rawPts[0])) < 3.0) {
    rawPts.pop();
  }

  // Dense Catmull-Rom oversampling
  const nRaw = rawPts.length;
  const dense: Vec3[] = [];
  const subPerSeg = 8;
  for (let i = 0; i < nRaw; i++) {
    const p0 = rawPts[(i - 1 + nRaw) % nRaw];
    const p1 = rawPts[i];
    const p2 = rawPts[(i + 1) % nRaw];
    const p3 = rawPts[(i + 2) % nRaw];
    for (let s = 0; s < subPerSeg; s++) {
      dense.push(catmullRom(p0, p1, p2, p3, s / subPerSeg));
    }
  }

  // Compute cumulative arc length
  const cumLen: number[] = [0];
  for (let i = 1; i <= dense.length; i++) {
    const prev = dense[i - 1];
    const curr = dense[i % dense.length];
    cumLen.push(cumLen[i - 1] + vLen(vSub(curr, prev)));
  }
  const rawTotalLen = cumLen[dense.length];

  // Uniform arc-length resampling
  const sampleCount = Math.max(120, Math.round(rawTotalLen / targetSpacingM));
  const stepLen = rawTotalLen / sampleCount;
  const uniformPos: Vec3[] = [];
  let cursor = 0;
  for (let i = 0; i < sampleCount; i++) {
    const targetS = i * stepLen;
    while (cursor < dense.length - 1 && cumLen[cursor + 1] < targetS) {
      cursor++;
    }
    const segStart = cumLen[cursor];
    const segEnd = cumLen[cursor + 1];
    const t = segEnd > segStart ? (targetS - segStart) / (segEnd - segStart) : 0;
    const a = dense[cursor];
    const b = dense[(cursor + 1) % dense.length];
    uniformPos.push({
      x: a.x + (b.x - a.x) * t,
      y: 0,
      z: a.z + (b.z - a.z) * t,
    });
  }

  // 4-pass closed-loop Laplacian smoothing on XZ so raw GeoJSON vertices never create sharp kinks
  for (let pass = 0; pass < 4; pass++) {
    const nextPos: Vec3[] = new Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      const prev = uniformPos[(i - 1 + sampleCount) % sampleCount];
      const curr = uniformPos[i];
      const next = uniformPos[(i + 1) % sampleCount];
      nextPos[i] = {
        x: curr.x * 0.5 + (prev.x + next.x) * 0.25,
        y: 0,
        z: curr.z * 0.5 + (prev.z + next.z) * 0.25,
      };
    }
    for (let i = 0; i < sampleCount; i++) {
      uniformPos[i] = nextPos[i];
    }
  }

  const scaledRoadWidth = profile.roadWidth * CIRCUIT_ROAD_WIDTH_SCALE;
  const scaledRunoffWidth = profile.runoffWidth * CIRCUIT_RUNOFF_WIDTH_SCALE;

  // Iterative local relaxation on tight hairpin kinks so EVERY corner across all 40 circuits
  // has a clean, drivable turning radius > halfRoad + 1.5 m without distorting straight sections.
  const minTurnRadius = Math.max(scaledRoadWidth * 0.88, scaledRoadWidth * 0.5 + 3.0);
  const circumRadius = (a: Vec3, b: Vec3, c: Vec3): number => {
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const bcx = c.x - b.x;
    const bcz = c.z - b.z;
    const acx = c.x - a.x;
    const acz = c.z - a.z;
    const ab = Math.hypot(abx, abz);
    const bc = Math.hypot(bcx, bcz);
    const ac = Math.hypot(acx, acz);
    const area2 = Math.abs(abx * acz - abz * acx);
    return area2 > 1e-4 ? (ab * bc * ac) / (2 * area2) : Infinity;
  };

  for (let pass = 0; pass < 24; pass++) {
    const relaxWeight = new Float32Array(sampleCount);
    let anyTight = false;

    for (let i = 0; i < sampleCount; i++) {
      const r1 = circumRadius(
        uniformPos[(i - 1 + sampleCount) % sampleCount],
        uniformPos[i],
        uniformPos[(i + 1) % sampleCount],
      );
      const r2 = circumRadius(
        uniformPos[(i - 2 + sampleCount) % sampleCount],
        uniformPos[i],
        uniformPos[(i + 2) % sampleCount],
      );
      const localR = Math.min(r1, r2);
      if (localR < minTurnRadius) {
        anyTight = true;
        const severity = clamp((minTurnRadius - localR) / minTurnRadius, 0.2, 1.0);
        const w = 0.45 + 0.35 * severity;
        for (let k = -2; k <= 2; k++) {
          const j = (i + k + sampleCount) % sampleCount;
          const decay = k === 0 ? 1.0 : Math.abs(k) === 1 ? 0.65 : 0.35;
          if (w * decay > relaxWeight[j]) relaxWeight[j] = w * decay;
        }
      }
    }
    if (!anyTight) break;

    const nextPos: Vec3[] = new Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      const w = relaxWeight[i];
      if (w <= 0) {
        nextPos[i] = uniformPos[i];
      } else {
        const prev = uniformPos[(i - 1 + sampleCount) % sampleCount];
        const curr = uniformPos[i];
        const next = uniformPos[(i + 1) % sampleCount];
        const avgX = (prev.x + next.x) * 0.5;
        const avgZ = (prev.z + next.z) * 0.5;
        nextPos[i] = {
          x: curr.x + (avgX - curr.x) * w,
          y: 0,
          z: curr.z + (avgZ - curr.z) * w,
        };
      }
    }
    for (let i = 0; i < sampleCount; i++) {
      uniformPos[i] = nextPos[i];
    }
  }

  // Re-sample uniformly by arc-length after hairpin relaxation so no segment collapses near 0.5 m
  const relaxedCumLen: number[] = [0];
  for (let i = 1; i <= sampleCount; i++) {
    const a = uniformPos[i - 1];
    const b = uniformPos[i % sampleCount];
    relaxedCumLen.push(relaxedCumLen[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const totalLen = relaxedCumLen[sampleCount];
  const effectiveStepLen = totalLen / sampleCount;
  const finalPos: Vec3[] = [];
  let rCursor = 0;
  for (let i = 0; i < sampleCount; i++) {
    const targetS = i * effectiveStepLen;
    while (rCursor < sampleCount - 1 && relaxedCumLen[rCursor + 1] < targetS) {
      rCursor++;
    }
    const segStart = relaxedCumLen[rCursor];
    const segEnd = relaxedCumLen[rCursor + 1];
    const t = segEnd > segStart ? (targetS - segStart) / (segEnd - segStart) : 0;
    const a = uniformPos[rCursor];
    const b = uniformPos[(rCursor + 1) % sampleCount];
    finalPos.push({
      x: a.x + (b.x - a.x) * t,
      y: 0,
      z: a.z + (b.z - a.z) * t,
    });
  }
  const arcS: number[] = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    uniformPos[i] = finalPos[i];
    arcS[i] = i * effectiveStepLen;
  }

  // Smooth elevation profile (periodic harmonics so start & end match seamlessly)
  const elevAt = (u: number): number => {
    let h = 0;
    for (const harm of profile.elevationHarmonics) {
      h += Math.sin(u * Math.PI * 2 * harm.freq + harm.phase) * harm.amp;
    }
    // Flatten elevation near start/finish straight for clean grid launch
    const distFromStart = Math.min(u, 1 - u);
    const straightBlend = clamp((distFromStart - 0.02) / 0.08, 0, 1);
    return h * profile.elevationScale * 0.5 * 0.45 * straightBlend;
  };

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < sampleCount; i++) {
    const u = i / sampleCount;
    const p = uniformPos[i];
    p.y = elevAt(u);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  // Compute tangents, curvature, banking, kerbs, and target AI speeds
  const rawCurvature: number[] = new Array(sampleCount).fill(0);
  const tangents: Vec3[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const prev = uniformPos[(i - 2 + sampleCount) % sampleCount];
    const next = uniformPos[(i + 2) % sampleCount];
    const t = vNormalize(vSub(next, prev));
    tangents.push(t);
  }

  for (let i = 0; i < sampleCount; i++) {
    const tPrev = tangents[(i - 2 + sampleCount) % sampleCount];
    const tNext = tangents[(i + 2) % sampleCount];
    // Signed curvature around +Y: cross(tPrev, tNext).y / ds
    const crossY = tPrev.z * tNext.x - tPrev.x * tNext.z;
    rawCurvature[i] = crossY / (4 * Math.max(effectiveStepLen, 1e-4));
  }

  // Smooth curvature over short window
  const smoothedCurv: number[] = new Array(sampleCount).fill(0);
  for (let i = 0; i < sampleCount; i++) {
    let sum = 0;
    for (let k = -2; k <= 2; k++) {
      sum += rawCurvature[(i + k + sampleCount) % sampleCount];
    }
    smoothedCurv[i] = sum / 5;
  }

  const maxBankRad = (Math.min(profile.bankingMaxDeg, 2.0) * Math.PI) / 180;
  const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
  const samples: CircuitSample[] = [];

  for (let i = 0; i < sampleCount; i++) {
    const tangent = tangents[i];
    const rightFlat = vNormalize(vCross(tangent, worldUp));
    const curv = smoothedCurv[i];
    const absCurv = Math.abs(curv);
    // Normalize curvature against horizontal scale so banking/kerbs match original corner geometry
    const refCurv = curv * CIRCUIT_HORIZONTAL_SCALE;
    const absRefCurv = Math.abs(refCurv);

    // Subtle banking leaning into corners
    const bankRad = clamp(refCurv * 4.5, -1, 1) * maxBankRad * clamp(absRefCurv / 0.015, 0, 1);
    const up = vNormalize({
      x: worldUp.x - rightFlat.x * Math.sin(bankRad),
      y: Math.cos(bankRad),
      z: worldUp.z - rightFlat.z * Math.sin(bankRad),
    });
    const right = vNormalize(vCross(tangent, up));

    const kerbThresh = 0.0052;
    const kerbLeft = absRefCurv > kerbThresh && refCurv > 0;
    const kerbRight = absRefCurv > kerbThresh && refCurv < 0;

    // Corner speed estimate from lateral G limit (~3.6 G dry open-wheel)
    const maxLatAccel = 34.0;
    const cornerLimit = absCurv > 0.0012 ? Math.sqrt(maxLatAccel / absCurv) : 95.0;
    const targetSpeedMs = clamp(cornerLimit, 21.0, 95.0);

    samples.push({
      s: arcS[i],
      pos: uniformPos[i],
      tangent,
      right,
      up,
      curvature: curv,
      bankRad,
      roadWidth: scaledRoadWidth,
      runoffWidth: scaledRunoffWidth,
      kerbLeft,
      kerbRight,
      targetSpeedMs,
    });
  }

  // Backward braking pass so AI slows down smoothly BEFORE corners
  const maxBrakeDecel = 26.0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = sampleCount - 1; i >= 0; i--) {
      const next = samples[(i + 1) % sampleCount];
      const maxApproach = Math.sqrt(
        next.targetSpeedMs * next.targetSpeedMs + 2 * maxBrakeDecel * effectiveStepLen,
      );
      if (samples[i].targetSpeedMs > maxApproach) {
        samples[i].targetSpeedMs = maxApproach;
      }
    }
  }

  // Build normalized 2D preview points (aspect-preserving, centered inside [0.08..0.92])
  const spanX = Math.max(maxX - minX, 1);
  const spanZ = Math.max(maxZ - minZ, 1);
  const maxSpan = Math.max(spanX, spanZ);
  const offX = (maxSpan - spanX) * 0.5;
  const offZ = (maxSpan - spanZ) * 0.5;
  const previewStep = Math.max(1, Math.floor(sampleCount / 140));
  const previewPoints: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < sampleCount; i += previewStep) {
    const p = samples[i].pos;
    previewPoints.push({
      x: 0.08 + ((p.x - minX + offX) / maxSpan) * 0.84,
      y: 0.08 + ((p.z - minZ + offZ) / maxSpan) * 0.84,
    });
  }

  // Starting grid slots (staggered 2-by-2 behind s = 0)
  const gridSlots: GridSlot[] = [];
  for (let slot = 0; slot < 20; slot++) {
    const row = Math.floor(slot / 2);
    const col = slot % 2 === 0 ? -1 : 1;
    const distBehind = 9 + row * 9.0;
    const slotS = totalLen - (distBehind % totalLen);
    const rawIdx = Math.round((slotS / Math.max(totalLen, 1)) * sampleCount) % sampleCount;
    const s = samples[(rawIdx + sampleCount) % sampleCount];
    const latOffset = col * Math.min(3.2, s.roadWidth * 0.22);
    const p = {
      x: s.pos.x + s.right.x * latOffset,
      y: s.pos.y + 0.72,
      z: s.pos.z + s.right.z * latOffset,
    };
    gridSlots.push({
      position: p,
      yawRad: yawFromTangent(s.tangent),
    });
  }

  // Detect 2-3 longest straight Aero / DRS zones (|curvature| < 0.0028, min length 280 m)
  const AERO_CURV_THRESH = 0.0028;
  const AERO_MIN_LEN_M = 280;
  const isStraight: boolean[] = samples.map((s) => Math.abs(s.curvature) < AERO_CURV_THRESH);
  const rawZones: Array<{ startIdx: number; endIdx: number; lengthM: number }> = [];

  // Find first non-straight index so wrap-around straights merge naturally
  const firstCurveIdx = isStraight.findIndex((v) => !v);
  if (firstCurveIdx >= 0) {
    let runStart = -1;
    let runCount = 0;
    for (let offset = 1; offset <= sampleCount; offset++) {
      const idx = (firstCurveIdx + offset) % sampleCount;
      if (isStraight[idx]) {
        if (runStart < 0) {
          runStart = idx;
          runCount = 1;
        } else {
          runCount++;
        }
      } else if (runStart >= 0) {
        const lenM = runCount * effectiveStepLen;
        if (lenM >= AERO_MIN_LEN_M) {
          const endIdx = (runStart + runCount - 1) % sampleCount;
          rawZones.push({ startIdx: runStart, endIdx, lengthM: lenM });
        }
        runStart = -1;
        runCount = 0;
      }
    }
    if (runStart >= 0) {
      const lenM = runCount * effectiveStepLen;
      if (lenM >= AERO_MIN_LEN_M) {
        const endIdx = (runStart + runCount - 1) % sampleCount;
        rawZones.push({ startIdx: runStart, endIdx, lengthM: lenM });
      }
    }
  }

  rawZones.sort((a, b) => b.lengthM - a.lengthM);
  const selectedZones = rawZones.slice(0, 3).sort((a, b) => a.startIdx - b.startIdx);
  const aeroZones: AeroZone[] = selectedZones.map((z, i) => ({
    id: i + 1,
    startS: samples[z.startIdx].s,
    endS: samples[z.endIdx].s,
    startIndex: z.startIdx,
    endIndex: z.endIdx,
  }));

  return {
    id: props.id,
    name: profile.displayNameTr,
    location: profile.countryTr,
    profile,
    lengthMeters: totalLen,
    samples,
    sectorDistances: [totalLen * 0.333, totalLen * 0.666, totalLen],
    bounds: { minX, maxX, minZ, maxZ, minY, maxY },
    previewPoints,
    gridSlots,
    aeroZones,
  };
}

/**
 * Finds the nearest circuit sample index and signed lateral offset from centerline.
 */
export function projectOntoCircuit(
  circuit: BuiltCircuit,
  pos: Vec3,
  hintIndex?: number,
): { index: number; s: number; lateralOffset: number; distSq: number; sample: CircuitSample } {
  const samples = circuit.samples;
  const n = samples.length;
  let bestIdx = 0;
  let bestDistSq = Infinity;

  if (hintIndex !== undefined) {
    // Fast local window search around previous index
    for (let d = -24; d <= 36; d++) {
      const idx = (hintIndex + d + n) % n;
      const dx = pos.x - samples[idx].pos.x;
      const dz = pos.z - samples[idx].pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = idx;
      }
    }
    // Fallback to global search if car jumped far away
    if (bestDistSq > 1600) {
      for (let i = 0; i < n; i++) {
        const dx = pos.x - samples[i].pos.x;
        const dz = pos.z - samples[i].pos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const dx = pos.x - samples[i].pos.x;
      const dz = pos.z - samples[i].pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
  }

  const s = samples[bestIdx];
  const delta = vSub(pos, s.pos);
  const lateralOffset = delta.x * s.right.x + delta.y * s.right.y + delta.z * s.right.z;

  return {
    index: bestIdx,
    s: s.s,
    lateralOffset,
    distSq: bestDistSq,
    sample: s,
  };
}

export function sampleCircuitAtDistance(circuit: BuiltCircuit, s: number): CircuitSample {
  const samples = circuit.samples;
  const n = samples.length;
  const L = circuit.lengthMeters;
  if (n === 0 || L <= 0) return samples[0];

  let wrapped = s % L;
  if (wrapped < 0) wrapped += L;

  // Binary search on monotonic arc-length samples[i].s
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (samples[mid].s <= wrapped) lo = mid;
    else hi = mid - 1;
  }

  const idx = lo;
  const nextIdx = (idx + 1) % n;
  const a = samples[idx];
  const b = samples[nextIdx];
  const segLen = nextIdx === 0 ? L - a.s : b.s - a.s;
  const t = segLen > 1e-6 ? clamp((wrapped - a.s) / segLen, 0, 1) : 0;

  return {
    s: wrapped,
    pos: {
      x: a.pos.x + (b.pos.x - a.pos.x) * t,
      y: a.pos.y + (b.pos.y - a.pos.y) * t,
      z: a.pos.z + (b.pos.z - a.pos.z) * t,
    },
    tangent: vNormalize({
      x: a.tangent.x + (b.tangent.x - a.tangent.x) * t,
      y: a.tangent.y + (b.tangent.y - a.tangent.y) * t,
      z: a.tangent.z + (b.tangent.z - a.tangent.z) * t,
    }),
    right: vNormalize({
      x: a.right.x + (b.right.x - a.right.x) * t,
      y: a.right.y + (b.right.y - a.right.y) * t,
      z: a.right.z + (b.right.z - a.right.z) * t,
    }),
    up: vNormalize({
      x: a.up.x + (b.up.x - a.up.x) * t,
      y: a.up.y + (b.up.y - a.up.y) * t,
      z: a.up.z + (b.up.z - a.up.z) * t,
    }),
    curvature: a.curvature + (b.curvature - a.curvature) * t,
    bankRad: a.bankRad + (b.bankRad - a.bankRad) * t,
    roadWidth: a.roadWidth + (b.roadWidth - a.roadWidth) * t,
    runoffWidth: a.runoffWidth + (b.runoffWidth - a.runoffWidth) * t,
    kerbLeft: t < 0.5 ? a.kerbLeft : b.kerbLeft,
    kerbRight: t < 0.5 ? a.kerbRight : b.kerbRight,
    targetSpeedMs: a.targetSpeedMs + (b.targetSpeedMs - a.targetSpeedMs) * t,
  };
}

export function getOffsetPoint(sample: CircuitSample, lateral: number, vertical = 0): Vec3 {
  return {
    x: sample.pos.x + sample.right.x * lateral + sample.up.x * vertical,
    y: sample.pos.y + sample.right.y * lateral + sample.up.y * vertical,
    z: sample.pos.z + sample.right.z * lateral + sample.up.z * vertical,
  };
}

export function computeSectorProgress(circuit: BuiltCircuit, s: number): 1 | 2 | 3 {
  if (s < circuit.sectorDistances[0]) return 1;
  if (s < circuit.sectorDistances[1]) return 2;
  return 3;
}

export function isInAeroZone(circuit: BuiltCircuit, s: number): boolean {
  const L = circuit.lengthMeters;
  if (circuit.aeroZones.length === 0 || L <= 0) return false;
  let wrapped = s % L;
  if (wrapped < 0) wrapped += L;
  for (const zone of circuit.aeroZones) {
    if (zone.startS <= zone.endS) {
      if (wrapped >= zone.startS && wrapped <= zone.endS) return true;
    } else {
      // Zone wraps across start/finish line (s = 0)
      if (wrapped >= zone.startS || wrapped <= zone.endS) return true;
    }
  }
  return false;
}

export { vScale };
