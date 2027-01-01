import * as THREE from 'three';
import {
  CAR_SPEC_2026,
  type CarTelemetry,
  type DamageState,
  type TeamSpec,
  type VehicleClassId,
} from '@apex/shared';
import type { PbrTextureSet } from './pbrTextures.js';
import {
  loadArticulatedGlbCar,
  resolveGlbModelKey,
  type ArticulatedGlbCar,
} from './glbCarLoader.js';
import { loadFormulaSteeringWheel } from './steeringWheelLoader.js';

export type TireCompound = 'soft' | 'medium' | 'hard' | 'inter' | 'wet';

const COMPOUND_COLORS: Record<TireCompound, string> = {
  soft: '#e10600',
  medium: '#facc15',
  hard: '#f1f5f9',
  inter: '#22c55e',
  wet: '#3b82f6',
};

const UP_Y = new THREE.Vector3(0, 1, 0);

interface TeamAeroPackage {
  sidepodStyle:
    | 'bathtub'
    | 'zeropod'
    | 'downwash'
    | 'undercut'
    | 'stealth'
    | 'torpedo'
    | 'twintunnel'
    | 'chimney'
    | 'bullet'
    | 'cannon';
  airboxStyle:
    | 'triangle'
    | 'oval'
    | 'rect_split'
    | 'dual_arch'
    | 'hex_stealth'
    | 'teardrop'
    | 'triple'
    | 'tall_chimney'
    | 'twin_nostril'
    | 'wide_crown';
  pylonStyle: 'monopylon' | 'swan_neck' | 'twin_vertical' | 'v_angle';
  tWing: 'none' | 'single' | 'double' | 'arch' | 'bowtie';
  vikingHorns: boolean;
  haloWinglets: boolean;
  floorSawtooth: boolean;
  noseWhiskers: boolean;
  gtTrim: 'canards' | 'hood_scoop' | 'louvers' | 'ducktail';
}

const TEAM_AERO_PACKAGES: Record<string, TeamAeroPackage> = {
  'kizil-oklar': {
    sidepodStyle: 'bathtub',
    airboxStyle: 'triangle',
    pylonStyle: 'monopylon',
    tWing: 'double',
    vikingHorns: true,
    haloWinglets: false,
    floorSawtooth: false,
    noseWhiskers: true,
    gtTrim: 'canards',
  },
  borealis: {
    sidepodStyle: 'zeropod',
    airboxStyle: 'oval',
    pylonStyle: 'swan_neck',
    tWing: 'none',
    vikingHorns: false,
    haloWinglets: true,
    floorSawtooth: true,
    noseWhiskers: true,
    gtTrim: 'louvers',
  },
  alabaster: {
    sidepodStyle: 'downwash',
    airboxStyle: 'rect_split',
    pylonStyle: 'twin_vertical',
    tWing: 'single',
    vikingHorns: false,
    haloWinglets: true,
    floorSawtooth: false,
    noseWhiskers: false,
    gtTrim: 'ducktail',
  },
  solstice: {
    sidepodStyle: 'undercut',
    airboxStyle: 'dual_arch',
    pylonStyle: 'swan_neck',
    tWing: 'double',
    vikingHorns: true,
    haloWinglets: false,
    floorSawtooth: true,
    noseWhiskers: false,
    gtTrim: 'hood_scoop',
  },
  obsidian: {
    sidepodStyle: 'stealth',
    airboxStyle: 'hex_stealth',
    pylonStyle: 'v_angle',
    tWing: 'single',
    vikingHorns: true,
    haloWinglets: true,
    floorSawtooth: true,
    noseWhiskers: true,
    gtTrim: 'canards',
  },
  valerian: {
    sidepodStyle: 'torpedo',
    airboxStyle: 'teardrop',
    pylonStyle: 'monopylon',
    tWing: 'arch',
    vikingHorns: false,
    haloWinglets: false,
    floorSawtooth: false,
    noseWhiskers: false,
    gtTrim: 'ducktail',
  },
  meridian: {
    sidepodStyle: 'twintunnel',
    airboxStyle: 'triple',
    pylonStyle: 'twin_vertical',
    tWing: 'none',
    vikingHorns: true,
    haloWinglets: true,
    floorSawtooth: false,
    noseWhiskers: true,
    gtTrim: 'louvers',
  },
  cobalt: {
    sidepodStyle: 'chimney',
    airboxStyle: 'tall_chimney',
    pylonStyle: 'swan_neck',
    tWing: 'single',
    vikingHorns: false,
    haloWinglets: false,
    floorSawtooth: true,
    noseWhiskers: false,
    gtTrim: 'hood_scoop',
  },
  stratos: {
    sidepodStyle: 'bullet',
    airboxStyle: 'twin_nostril',
    pylonStyle: 'monopylon',
    tWing: 'bowtie',
    vikingHorns: false,
    haloWinglets: true,
    floorSawtooth: false,
    noseWhiskers: true,
    gtTrim: 'canards',
  },
  aurelia: {
    sidepodStyle: 'cannon',
    airboxStyle: 'wide_crown',
    pylonStyle: 'v_angle',
    tWing: 'double',
    vikingHorns: true,
    haloWinglets: false,
    floorSawtooth: true,
    noseWhiskers: false,
    gtTrim: 'hood_scoop',
  },
};

const DEFAULT_TEAM_AERO: TeamAeroPackage = TEAM_AERO_PACKAGES['kizil-oklar'];

interface LoftStation {
  z: number;
  yBottom: number;
  yTop: number;
  halfWidth: number;
  /** Superellipse exponent for upper crown (1.6 round .. 2.4 sleek .. 4.0 angular) */
  crownPow?: number;
  /** Superellipse exponent for lower belly */
  lowerPow?: number;
  /** Width scale at bottom relative to max halfWidth (< 1 creates undercut / Coke-bottle) */
  lowerPinch?: number;
  /** Horizontal center shift (used for left/right sidepods) */
  offsetX?: number;
  /** Slight vertical shift of widest belly point (-0.3..+0.3) */
  bellyShift?: number;
  /** Asymmetric inner/outer pinch for sidepods (positive = flatter inner face) */
  innerFlat?: number;
  /** Side sign for innerFlat (-1 left, +1 right) */
  sideSign?: number;
}

interface SuspensionCornerRig {
  isFront: boolean;
  isLeft: boolean;
  upperFrontChassis: THREE.Vector3;
  upperRearChassis: THREE.Vector3;
  lowerFrontChassis: THREE.Vector3;
  lowerRearChassis: THREE.Vector3;
  pushrodChassis: THREE.Vector3;
  trackRodChassis: THREE.Vector3 | null;
  upperOuterLocal: THREE.Vector3;
  lowerOuterLocal: THREE.Vector3;
  pushrodOuterLocal: THREE.Vector3;
  trackRodOuterLocal: THREE.Vector3 | null;
  upperFrontMesh: THREE.Mesh;
  upperRearMesh: THREE.Mesh;
  lowerFrontMesh: THREE.Mesh;
  lowerRearMesh: THREE.Mesh;
  pushrodMesh: THREE.Mesh;
  trackRodMesh: THREE.Mesh | null;
}

let cachedFallbackCarbon: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;
let cachedGroovedTire: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;
let cachedContactShadowTex: THREE.CanvasTexture | null = null;
let cachedSafetyGtLivery: { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } | null = null;
let cachedTireLatheGeoFront: THREE.LatheGeometry | null = null;
let cachedTireLatheGeoRear: THREE.LatheGeometry | null = null;
const cachedSidewallTextures = new Map<string, THREE.CanvasTexture>();

/** Soft elliptical ground contact-shadow texture grounding cars onto asphalt & showroom floor. */
function getContactShadowTexture(): THREE.CanvasTexture {
  if (cachedContactShadowTex) return cachedContactShadowTex;
  const w = 256;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.scale(1.0, 2.0);
  const g = ctx.createRadialGradient(0, 0, 12, 0, 0, 118);
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.94)');
  g.addColorStop(0.45, 'rgba(0, 0, 0, 0.72)');
  g.addColorStop(0.75, 'rgba(0, 0, 0, 0.28)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 118, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tireSpots = [
    [w * 0.2, h * 0.2],
    [w * 0.8, h * 0.2],
    [w * 0.2, h * 0.8],
    [w * 0.8, h * 0.8],
  ];
  for (const [tx, ty] of tireSpots) {
    const tg = ctx.createRadialGradient(tx, ty, 4, tx, ty, 38);
    tg.addColorStop(0, 'rgba(0,0,0,0.72)');
    tg.addColorStop(1, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.arc(tx, ty, 38, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedContactShadowTex = tex;
  return tex;
}

/** High-res 1024x512 metallic silver & racing-red GT Safety Car livery (zero real trademarks). */
function getSafetyGtLiveryTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  if (cachedSafetyGtLivery) return cachedSafetyGtLivery;
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rc = document.createElement('canvas');
  rc.width = w;
  rc.height = h;
  const rctx = rc.getContext('2d')!;

  const silverGrad = ctx.createLinearGradient(0, 0, w, 0);
  silverGrad.addColorStop(0.0, '#dce3ec');
  silverGrad.addColorStop(0.35, '#c8d0da');
  silverGrad.addColorStop(0.75, '#aeb8c5');
  silverGrad.addColorStop(1.0, '#96a1b0');
  ctx.fillStyle = silverGrad;
  ctx.fillRect(0, 0, w, h);

  rctx.fillStyle = '#242424';
  rctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  for (let i = 0; i < 1800; i++) {
    ctx.fillRect((i * 191.3) % w, (i * 89.7) % h, 1.5, 1.5);
  }

  for (const flip of [false, true]) {
    ctx.save();
    if (flip) {
      ctx.translate(0, h);
      ctx.scale(1, -1);
    }
    ctx.fillStyle = '#e10600';
    ctx.beginPath();
    ctx.moveTo(w * 0.16, h * 0.16);
    ctx.lineTo(w * 0.44, h * 0.16);
    ctx.lineTo(w * 0.68, h * 0.36);
    ctx.lineTo(w * 0.56, h * 0.36);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#11151b';
    ctx.beginPath();
    ctx.moveTo(w * 0.48, h * 0.16);
    ctx.lineTo(w * 0.96, h * 0.16);
    ctx.lineTo(w * 0.96, h * 0.21);
    ctx.lineTo(w * 0.54, h * 0.21);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  ctx.fillStyle = '#e10600';
  ctx.fillRect(0, h * 0.486, w * 0.98, h * 0.028);
  ctx.fillStyle = '#11151b';
  ctx.fillRect(0, h * 0.478, w * 0.98, h * 0.008);
  ctx.fillRect(0, h * 0.514, w * 0.98, h * 0.008);

  const paintCarbon = (y0: number, y1: number) => {
    ctx.fillStyle = '#151920';
    ctx.fillRect(0, y0, w, y1 - y0);
    rctx.fillStyle = '#888888';
    rctx.fillRect(0, y0, w, y1 - y0);
    for (let y = y0; y < y1; y += 8) {
      for (let x = 0; x < w; x += 8) {
        if (((x / 8) + (y / 8)) % 2 === 0) {
          ctx.fillStyle = '#242b36';
          ctx.fillRect(x, y, 7, 7);
        }
      }
    }
  };
  paintCarbon(0, Math.round(h * 0.15));
  paintCarbon(Math.round(h * 0.85), h);

  const drawDoorText = (text: string, x: number, y: number, px: number, color: string, rot: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.font = `italic 900 ${px}px "Barlow Condensed", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillText(text, 2, 2);
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };

  drawDoorText('SAFETY CAR', w * 0.48, h * 0.28, 36, '#0f172a', Math.PI);
  drawDoorText('SAFETY CAR', w * 0.48, h * 0.72, 36, '#0f172a', 0);
  drawDoorText('APEX GT', w * 0.24, h * 0.29, 24, '#e10600', Math.PI);
  drawDoorText('APEX GT', w * 0.24, h * 0.71, 24, '#e10600', 0);
  drawDoorText('V8 BITURBO', w * 0.74, h * 0.28, 22, '#111827', Math.PI);
  drawDoorText('V8 BITURBO', w * 0.74, h * 0.72, 22, '#111827', 0);
  drawDoorText('APEX GT • SC', w * 0.18, h * 0.5, 22, '#111827', Math.PI * 0.5);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = 4;

  cachedSafetyGtLivery = { map, roughnessMap };
  return cachedSafetyGtLivery;
}

/**
 * Generates a watertight, outward-winding, UV-mapped sculpted loft geometry from cross-section stations.
 * UV convention: U = 0 (nose / front) .. 1 (tail / rear), V = 0 (underside) .. 0.5 (top spine) .. 1 (underside).
 */
function createLoftedBody(stations: LoftStation[], radialSegs = 24): THREE.BufferGeometry {
  const n = stations.length;
  const cols = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const zMin = stations[0].z;
  const zMax = stations[n - 1].z;
  const zSpan = Math.max(zMax - zMin, 0.001);

  for (let i = 0; i < n; i++) {
    const s = stations[i];
    const u = (s.z - zMin) / zSpan;
    const midY = (s.yBottom + s.yTop) * 0.5 + (s.bellyShift ?? 0) * (s.yTop - s.yBottom) * 0.5;
    const topH = Math.max(s.yTop - midY, 0.004);
    const botH = Math.max(midY - s.yBottom, 0.004);
    const pTop = s.crownPow ?? 2.2;
    const pBot = s.lowerPow ?? 2.4;
    const pinch = s.lowerPinch ?? 0.85;
    const offX = s.offsetX ?? 0;
    const innerFlat = s.innerFlat ?? 0;
    const sideSign = s.sideSign ?? 0;

    for (let j = 0; j <= radialSegs; j++) {
      // v = 0 -> bottom, 0.25 -> left flank, 0.5 -> top spine, 0.75 -> right flank, 1 -> bottom
      const v = j / radialSegs;
      const angle = (v - 0.5) * Math.PI * 2; // -PI (bottom) .. 0 (top) .. +PI (bottom)
      const sa = Math.sin(angle);
      const ca = Math.cos(angle);

      const signX = Math.sign(sa);
      const signY = Math.sign(ca);
      const exp = ca >= 0 ? pTop : pBot;
      const shapedX = signX * Math.pow(Math.abs(sa), 2 / exp);
      const shapedY = signY * Math.pow(Math.abs(ca), 2 / exp);

      // Undercut / Coke-bottle taper towards bottom belly
      const lowerBlend = ca < 0 ? Math.min(1, -ca) : 0;
      let widthScale = 1 - lowerBlend * (1 - pinch);

      // Optional inner-face flattening for sidepods hugging monocoque
      if (innerFlat > 0 && sideSign !== 0 && signX === -sideSign) {
        widthScale *= 1 - innerFlat * 0.52;
      }

      const x = offX + shapedX * Math.max(s.halfWidth, 0.004) * widthScale;
      const y = midY + shapedY * (ca >= 0 ? topH : botH);

      positions.push(x, y, s.z);
      uvs.push(u, v);
    }
  }

  // Verified outward CCW winding: (a, b, c) with (dP/di) x (dP/dj) pointing outward
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const i0j0 = i * cols + j;
      const i1j0 = (i + 1) * cols + j;
      const i1j1 = (i + 1) * cols + (j + 1);
      const i0j1 = i * cols + (j + 1);
      indices.push(i0j0, i1j0, i1j1);
      indices.push(i0j0, i1j1, i0j1);
    }
  }

  // Front cap (facing -Z outward)
  const frontCenterIdx = positions.length / 3;
  const f0 = stations[0];
  positions.push(f0.offsetX ?? 0, (f0.yBottom + f0.yTop) * 0.5, f0.z);
  uvs.push(0, 0.5);
  for (let j = 0; j < radialSegs; j++) {
    indices.push(frontCenterIdx, j, j + 1);
  }

  // Rear cap (facing +Z outward)
  const rearCenterIdx = positions.length / 3;
  const fLast = stations[n - 1];
  positions.push(fLast.offsetX ?? 0, (fLast.yBottom + fLast.yTop) * 0.5, fLast.z);
  uvs.push(1, 0.5);
  const lastRow = (n - 1) * cols;
  for (let j = 0; j < radialSegs; j++) {
    indices.push(rearCenterIdx, lastRow + j + 1, lastRow + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a realistic curved airfoil wing element swept across span with camber, droop, and taper.
 * Leading edge faces -Z, trailing edge faces +Z.
 */
function createSweptAirfoilGeo(
  span: number,
  chordCenter: number,
  chordTip: number,
  thickness: number,
  sweepZ: number,
  droopY: number,
  camber: number,
  spanSegs = 14,
  profileSegs = 14,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const cols = profileSegs + 1;

  for (let i = 0; i <= spanSegs; i++) {
    const u = i / spanSegs; // 0 (left tip) .. 0.5 (center) .. 1 (right tip)
    const tSigned = u * 2 - 1; // -1 .. +1
    const absT = Math.abs(tSigned);
    const x = tSigned * (span * 0.5);
    const chord = chordCenter + (chordTip - chordCenter) * absT;
    const zOff = sweepZ * absT * absT;
    const yOff = droopY * (1 - absT * absT); // positive droopY raises center or lowers center

    for (let j = 0; j <= profileSegs; j++) {
      const theta = (j / profileSegs) * Math.PI * 2; // 0 (trailing) -> PI (leading) -> 2PI (trailing)
      const s = 0.5 * (1 + Math.cos(theta)); // 1 (trailing +Z) -> 0 (leading -Z) -> 1 (trailing +Z)
      const localZ = (s - 0.5) * chord + zOff;

      // Airfoil thickness envelope + curved negative downforce camber
      const halfThick =
        thickness * 0.5 * (1.28 * Math.sqrt(Math.max(s, 0.0001)) - 0.58 * s - 0.7 * s * s);
      const camberLine = -camber * 4 * s * (1 - s);
      const sideY = Math.sin(theta) >= 0 ? halfThick : -halfThick * 0.65;
      const y = camberLine + sideY + yOff;

      positions.push(x, y, localZ);
      uvs.push(u, s);
    }
  }

  for (let i = 0; i < spanSegs; i++) {
    for (let j = 0; j < profileSegs; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      // Outward CCW winding: (dP/di) x (dP/dj) = (+X) x (-Z) = +Y on top airfoil face
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  // Left & Right tip caps (outward facing -X and +X)
  const leftCap = positions.length / 3;
  positions.push(-span * 0.5, 0, sweepZ);
  uvs.push(0, 0.5);
  for (let j = 0; j < profileSegs; j++) {
    indices.push(leftCap, j + 1, j);
  }
  const rightCap = positions.length / 3;
  const rRow = spanSegs * cols;
  positions.push(span * 0.5, 0, sweepZ);
  uvs.push(1, 0.5);
  for (let j = 0; j < profileSegs; j++) {
    indices.push(rightCap, rRow + j, rRow + j + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Creates a contoured curved Formula wing endplate silhouette using ExtrudeGeometry. */
function createEndplateGeo(
  points: [number, number][],
  thickness: number,
  bevel = 0.006,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -thickness * 0.5);
  // Rotate so shape X maps to car Z axis (+Z rear), shape Y stays +Y
  geo.rotateY(-Math.PI * 0.5);
  return geo;
}

function getFallbackCarbonTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (cachedFallbackCarbon) return cachedFallbackCarbon;
  const cc = document.createElement('canvas');
  cc.width = 128;
  cc.height = 128;
  const cctx = cc.getContext('2d')!;
  const bc = document.createElement('canvas');
  bc.width = 128;
  bc.height = 128;
  const bctx = bc.getContext('2d')!;
  cctx.fillStyle = '#101318';
  cctx.fillRect(0, 0, 128, 128);
  bctx.fillStyle = '#5a5a5a';
  bctx.fillRect(0, 0, 128, 128);
  const step = 8;
  for (let y = 0; y < 128; y += step) {
    for (let x = 0; x < 128; x += step) {
      const alt = ((x / step) + (y / step)) % 2 === 0;
      cctx.fillStyle = alt ? '#242a35' : '#0f1217';
      cctx.fillRect(x, y, step - 1, step - 1);
      bctx.fillStyle = alt ? '#c2c2c2' : '#404040';
      bctx.fillRect(x, y, step - 1, step - 1);
    }
  }
  const map = new THREE.CanvasTexture(cc);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(6, 6);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bump = new THREE.CanvasTexture(bc);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(6, 6);
  bump.colorSpace = THREE.NoColorSpace;

  cachedFallbackCarbon = { map, bump };
  return cachedFallbackCarbon;
}

/** Procedural 2000s V10 grooved tire texture: 4 circumferential tread grooves across LatheGeometry V axis. */
function getGroovedTireTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (cachedGroovedTire) return cachedGroovedTire;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const bc = document.createElement('canvas');
  bc.width = 128;
  bc.height = 256;
  const bctx = bc.getContext('2d')!;

  ctx.fillStyle = '#1b1d21';
  ctx.fillRect(0, 0, 128, 256);
  bctx.fillStyle = '#d8d8d8';
  bctx.fillRect(0, 0, 128, 256);

  const grooveYs = [98, 118, 138, 158];
  for (const gy of grooveYs) {
    ctx.fillStyle = '#050607';
    ctx.fillRect(0, gy - 4, 128, 8);
    ctx.fillStyle = '#2f343d';
    ctx.fillRect(0, gy - 6, 128, 2);
    ctx.fillRect(0, gy + 4, 128, 2);

    bctx.fillStyle = '#141414';
    bctx.fillRect(0, gy - 4, 128, 8);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bump = new THREE.CanvasTexture(bc);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.ClampToEdgeWrapping;
  bump.colorSpace = THREE.NoColorSpace;

  cachedGroovedTire = { map, bump };
  return cachedGroovedTire;
}

/** High-resolution 512x512 tire sidewall texture with compound ring & curved APEX SPORT lettering. */
function getTireSidewallTexture(compound: TireCompound): THREE.CanvasTexture {
  const existing = cachedSidewallTextures.get(compound);
  if (existing) return existing;

  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const col = COMPOUND_COLORS[compound];

  ctx.clearRect(0, 0, size, size);

  // Subtle dark rubber sidewall shading ring
  const radGrad = ctx.createRadialGradient(cx, cy, 150, cx, cy, 250);
  radGrad.addColorStop(0, 'rgba(18,20,24,0.0)');
  radGrad.addColorStop(0.14, 'rgba(20,22,26,0.92)');
  radGrad.addColorStop(0.75, 'rgba(28,30,36,0.88)');
  radGrad.addColorStop(1, 'rgba(14,16,20,0.0)');
  ctx.fillStyle = radGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 250, 0, Math.PI * 2);
  ctx.fill();

  // Crisp compound stripe ring (double arc separated for text!)
  ctx.strokeStyle = col;
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.arc(cx, cy, 206, -Math.PI * 0.25, Math.PI * 0.25);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 206, Math.PI * 0.75, Math.PI * 1.25);
  ctx.stroke();

  // Inner subtle pinstripe
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 182, 0, Math.PI * 2);
  ctx.stroke();

  // Helper to paint curved text around tire sidewall
  const drawArcText = (text: string, radius: number, centerAngle: number, flip: boolean, color: string) => {
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = '900 28px "Barlow Condensed", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const step = 0.088;
    const total = (text.length - 1) * step;
    for (let i = 0; i < text.length; i++) {
      const a = centerAngle + (flip ? total * 0.5 - i * step : -total * 0.5 + i * step);
      ctx.save();
      ctx.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.rotate(a + (flip ? -Math.PI * 0.5 : Math.PI * 0.5));
      ctx.fillText(text[i], 0, 0);
      ctx.restore();
    }
    ctx.restore();
  };

  drawArcText('APEX SPORT', 206, -Math.PI * 0.5, false, '#f8fafc');
  drawArcText('AERO ZERO', 206, Math.PI * 0.5, true, col);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cachedSidewallTextures.set(compound, tex);
  return tex;
}

/**
 * Generates crisp 1024x512 procedural Formula livery CanvasTextures (albedo + roughness map).
 * Matches `createLoftedBody` UV layout:
 *   U = 0 (nose -Z) .. 1 (tail +Z)
 *   V = 0 (bottom) .. 0.25 (left flank) .. 0.5 (top spine) .. 0.75 (right flank) .. 1 (bottom)
 */
function createLiveryTextureSet(team: TeamSpec): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const rc = document.createElement('canvas');
  rc.width = w;
  rc.height = h;
  const rctx = rc.getContext('2d')!;

  // 1. Base metallic clearcoat paint
  ctx.fillStyle = team.primaryColor;
  ctx.fillRect(0, 0, w, h);

  // Glossy clearcoat roughness base (dark = shiny ~0.16)
  rctx.fillStyle = '#2a2a2a';
  rctx.fillRect(0, 0, w, h);

  // Subtle metallic paint flake gradient from nose to rear
  const bodyGrad = ctx.createLinearGradient(0, 0, w, 0);
  bodyGrad.addColorStop(0.0, 'rgba(255,255,255,0.12)');
  bodyGrad.addColorStop(0.45, 'rgba(255,255,255,0.0)');
  bodyGrad.addColorStop(1.0, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 0, w, h);

  // Micro metallic flake speckle
  ctx.fillStyle = 'rgba(255,255,255,0.055)';
  for (let i = 0; i < 1600; i++) {
    const fx = (i * 197.3) % w;
    const fy = (i * 93.7) % h;
    ctx.fillRect(fx, fy, 1.5, 1.5);
  }

  // 2. Sculpted secondary rear Coke-bottle color sweep (symmetric around V = 0.5 spine!)
  const drawDiagonalSlash = (x1: number, x2: number, color: string, widthPx: number, alpha = 1) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    // Upper half (right flank, V = 0.5..1.0)
    ctx.beginPath();
    ctx.moveTo(x1, h * 0.5);
    ctx.lineTo(x1 + widthPx, h * 0.5);
    ctx.lineTo(x2 + widthPx, h * 0.92);
    ctx.lineTo(x2, h * 0.92);
    ctx.closePath();
    ctx.fill();
    // Lower half mirrored (left flank, V = 0.5..0.0)
    ctx.beginPath();
    ctx.moveTo(x1, h * 0.5);
    ctx.lineTo(x1 + widthPx, h * 0.5);
    ctx.lineTo(x2 + widthPx, h * 0.08);
    ctx.lineTo(x2, h * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  // Large dramatic secondary color block wrapping mid-to-rear engine cover
  ctx.fillStyle = team.secondaryColor;
  ctx.beginPath();
  ctx.moveTo(w * 0.56, 0);
  ctx.lineTo(w, 0);
  ctx.lineTo(w, h);
  ctx.lineTo(w * 0.56, h);
  ctx.lineTo(w * 0.72, h * 0.5);
  ctx.closePath();
  ctx.fill();

  // Sharp racing chevron slashes
  drawDiagonalSlash(w * 0.48, w * 0.34, team.secondaryColor, 34, 0.96);
  drawDiagonalSlash(w * 0.525, w * 0.385, team.accentColor, 18, 1.0);
  drawDiagonalSlash(w * 0.555, w * 0.415, '#ffffff', 6, 0.85);
  drawDiagonalSlash(w * 0.70, w * 0.58, team.accentColor, 20, 0.95);

  // Sleek central nose & top spine racing stripe (around V = 0.5)
  ctx.fillStyle = team.accentColor;
  ctx.fillRect(0, h * 0.482, w * 0.55, h * 0.036);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, h * 0.495, w * 0.42, h * 0.01);

  // 3. Matte twill carbon fiber lower skirts (V < 0.17 and V > 0.83)
  const paintCarbonBand = (yStart: number, yEnd: number) => {
    ctx.fillStyle = '#12151b';
    ctx.fillRect(0, yStart, w, yEnd - yStart);
    rctx.fillStyle = '#8a8a8a'; // Satin matte carbon roughness (~0.54)
    rctx.fillRect(0, yStart, w, yEnd - yStart);

    const step = 8;
    for (let y = yStart; y < yEnd; y += step) {
      for (let x = 0; x < w; x += step) {
        if (((x / step) + (y / step)) % 2 === 0) {
          ctx.fillStyle = '#1f2530';
          ctx.fillRect(x, y, step - 1, step - 1);
        }
      }
    }
  };
  paintCarbonBand(0, Math.round(h * 0.17));
  paintCarbonBand(Math.round(h * 0.83), h);

  // Accent pinstripe separating paint from carbon skirt
  ctx.fillStyle = team.accentColor;
  ctx.fillRect(0, Math.round(h * 0.17), w, 6);
  ctx.fillRect(0, Math.round(h * 0.83) - 6, w, 6);

  // 4. Crisp technical panel lines & subtle fasteners
  ctx.strokeStyle = 'rgba(0,0,0,0.32)';
  ctx.lineWidth = 2;
  for (const px of [w * 0.22, w * 0.42, w * 0.64, w * 0.82]) {
    ctx.beginPath();
    ctx.moveTo(px, h * 0.17);
    ctx.lineTo(px, h * 0.83);
    ctx.stroke();
  }

  // 5. Bold Fictional Sponsor Decals (high contrast, properly oriented on both flanks!)
  const drawSponsor = (
    text: string,
    x: number,
    y: number,
    fontPx: number,
    color: string,
    flipY = false,
  ) => {
    ctx.save();
    ctx.translate(x, y);
    if (flipY) ctx.rotate(Math.PI);
    ctx.font = `italic 900 ${fontPx}px "Barlow Condensed", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Subtle dark drop shadow for readability over stripes
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillText(text, 2, 2);
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };

  // Detect light primary/secondary so decal text stays super readable
  const luminance = (hex: string): number => {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };
  const onPrimary = luminance(team.primaryColor) > 155 ? '#0f172a' : '#ffffff';
  const onSecondary = luminance(team.secondaryColor) > 155 ? '#0f172a' : '#ffffff';

  // Right flank (v ~= 0.73, canvas y ~= 0.27*h): rotate PI so text reads upright & forward
  // Left flank  (v ~= 0.27, canvas y ~= 0.73*h): unrotated so text reads upright & forward
  // Sidepod main hero sponsor (VELOCE)
  drawSponsor('VELOCE', w * 0.52, h * 0.27, 44, onPrimary, true);
  drawSponsor('VELOCE', w * 0.52, h * 0.73, 44, onPrimary, false);

  // Mid flank sponsor (AETHER)
  drawSponsor('AETHER', w * 0.78, h * 0.26, 36, onSecondary, true);
  drawSponsor('AETHER', w * 0.78, h * 0.74, 36, onSecondary, false);

  // Forward nosecone sponsor (KINETIX & APEX 26)
  drawSponsor('KINETIX', w * 0.29, h * 0.29, 26, onPrimary, true);
  drawSponsor('KINETIX', w * 0.29, h * 0.71, 26, onPrimary, false);

  // Top spine nose emblem & driver number
  ctx.save();
  ctx.translate(w * 0.14, h * 0.5);
  ctx.rotate(Math.PI * 0.5);
  ctx.fillStyle = onPrimary;
  ctx.font = 'italic 900 22px "Barlow Condensed", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX 26', 0, 0);
  ctx.restore();

  // Team code & crisp racing number on engine cover shoulders
  drawSponsor(team.code, w * 0.89, h * 0.31, 28, team.accentColor, true);
  drawSponsor(team.code, w * 0.89, h * 0.69, 28, team.accentColor, false);

  // Large nose racing number top badge
  const numStr = String(team.drivers[0].number);
  ctx.save();
  ctx.translate(w * 0.30, h * 0.5);
  ctx.rotate(Math.PI * 0.5);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(-34, -28, 68, 56);
  ctx.strokeStyle = team.accentColor;
  ctx.lineWidth = 3;
  ctx.strokeRect(-34, -28, 68, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 44px "Barlow Condensed", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numStr, 0, 2);
  ctx.restore();

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = 4;

  return { map, roughnessMap };
}

/** Creates a realistic rounded Formula slick tire profile revolved around the X axle. */
function getTireLatheGeometry(radius: number, width: number, isFront: boolean): THREE.LatheGeometry {
  if (isFront && cachedTireLatheGeoFront) return cachedTireLatheGeoFront;
  if (!isFront && cachedTireLatheGeoRear) return cachedTireLatheGeoRear;

  const hw = width * 0.5;
  const rRim = radius * 0.62;
  const rShoulder = radius * 0.94;
  const bulge = hw * 0.048;
  const pts = [
    new THREE.Vector2(rRim, -hw),
    new THREE.Vector2(radius * 0.78, -hw - bulge),
    new THREE.Vector2(rShoulder, -hw * 0.96),
    new THREE.Vector2(radius * 0.992, -hw * 0.80),
    new THREE.Vector2(radius, -hw * 0.55),
    new THREE.Vector2(radius, hw * 0.55),
    new THREE.Vector2(radius * 0.992, hw * 0.80),
    new THREE.Vector2(rShoulder, hw * 0.96),
    new THREE.Vector2(radius * 0.78, hw + bulge),
    new THREE.Vector2(rRim, hw),
  ];
  const geo = new THREE.LatheGeometry(pts, 32);
  geo.rotateZ(Math.PI * 0.5);
  if (isFront) {
    cachedTireLatheGeoFront = geo;
  } else {
    cachedTireLatheGeoRear = geo;
  }
  return geo;
}

export class ProceduralCarMesh {
  public readonly root = new THREE.Group();

  private vehicleClass: VehicleClassId = 'af26';
  private tireCompound: TireCompound = 'soft';
  private currentTeamId = '';
  private readonly liveryMat: THREE.MeshPhysicalMaterial;
  private readonly primaryMat: THREE.MeshPhysicalMaterial;
  private readonly secondaryMat: THREE.MeshPhysicalMaterial;
  private readonly accentMat: THREE.MeshPhysicalMaterial;
  private readonly sharedCarbonMat: THREE.MeshStandardMaterial;
  private readonly sharedDarkCavityMat: THREE.MeshStandardMaterial;
  private readonly sharedTitaniumMat: THREE.MeshStandardMaterial;
  private readonly haloMat: THREE.MeshStandardMaterial;
  private readonly haloPillarMat: THREE.MeshStandardMaterial;
  private readonly tireMat: THREE.MeshStandardMaterial;
  private readonly sidewallMat: THREE.MeshStandardMaterial;
  private readonly rearLightMat: THREE.MeshStandardMaterial;
  private readonly brakeGlowMat: THREE.MeshBasicMaterial;
  private readonly numberBadgeMat: THREE.MeshBasicMaterial;
  private readonly finNumberMat: THREE.MeshBasicMaterial;
  private readonly exhaustInnerMat: THREE.MeshStandardMaterial;
  private readonly feLedMat: THREE.MeshStandardMaterial;
  private readonly feLedAccentMat: THREE.MeshStandardMaterial;
  private readonly shiftLedMats: THREE.MeshBasicMaterial[] = [];

  private currentLiveryMap: THREE.CanvasTexture;
  private currentLiveryRough: THREE.CanvasTexture;

  // Modular 3D per-team aero package groups (rebuilt & disposed cleanly on setTeam)
  private readonly teamAf26AeroGroup = new THREE.Group();
  private readonly teamRwPylonGroup = new THREE.Group();
  private readonly teamAirboxGroup = new THREE.Group();
  private readonly teamGtTrimGroup = new THREE.Group();

  // Real Sketchfab GLB articulated rig container (swaps cleanly over proceduralGroup)
  private readonly proceduralGroup = new THREE.Group();
  private readonly glbContainerGroup = new THREE.Group();
  private readonly fbxWheelGroup = new THREE.Group();
  private readonly slsGlbLightbarGroup = new THREE.Group();
  private fbxWheelLoaded = false;
  private activeGlbRig: ArticulatedGlbCar | null = null;
  private activeGlbKey: string | null = null;
  private glbRequestToken = 0;
  private disposed = false;

  // Shared core & class-swappable lofted body groups
  private readonly haloGroup = new THREE.Group();
  private readonly haloFeGlowGroup = new THREE.Group();
  private readonly engineCoverSpineGroup = new THREE.Group();
  private readonly exhaustModernGroup = new THREE.Group();
  private readonly exhaustV12Group = new THREE.Group();
  private readonly airboxGroup = new THREE.Group();
  private readonly tCamGroup = new THREE.Group();

  private readonly af26BodyGroup = new THREE.Group();
  private readonly v10BodyGroup = new THREE.Group();
  private readonly v12BodyGroup = new THREE.Group();
  private readonly feBodyGroup = new THREE.Group();
  private readonly gtCoupeGroup = new THREE.Group();
  private readonly formulaOnlyParts: THREE.Object3D[] = [];
  private readonly contactShadowMesh: THREE.Mesh;

  private readonly gtAmberLedMats: THREE.MeshStandardMaterial[] = [];
  private readonly gtGreenLedMat: THREE.MeshStandardMaterial;
  private readonly gtWindshieldMat: THREE.MeshPhysicalMaterial;

  // Detachable / animated aero & damage groups
  private readonly frontWingGroup = new THREE.Group();
  private readonly frontWingStubGroup = new THREE.Group();
  private readonly fwAf26Group = new THREE.Group();
  private readonly fwV10Group = new THREE.Group();
  private readonly fwV12Group = new THREE.Group();
  private readonly fwFeGroup = new THREE.Group();
  private readonly fwGtGroup = new THREE.Group();

  private readonly rearWingGroup = new THREE.Group();
  private readonly rearWingStubGroup = new THREE.Group();
  private readonly rwAf26Group = new THREE.Group();
  private readonly rwV10Group = new THREE.Group();
  private readonly rwV12Group = new THREE.Group();
  private readonly rwFeGroup = new THREE.Group();
  private readonly rwGtGroup = new THREE.Group();

  private readonly frontActiveFlap: THREE.Mesh;
  private readonly frontActiveFlapUpper: THREE.Mesh;
  private readonly rearActiveFlap: THREE.Mesh;

  // Steering wheels & cockpit displays per era
  private readonly steeringWheelGroup: THREE.Group;
  private readonly wheelAf26Group = new THREE.Group();
  private readonly wheelV10Group = new THREE.Group();
  private readonly wheelV12Group = new THREE.Group();
  private readonly wheelFeGroup = new THREE.Group();
  private readonly wheelGtGroup = new THREE.Group();
  private readonly shiftLedBezelGroup = new THREE.Group();
  private readonly oledMesh: THREE.Mesh;
  private readonly helmetGroup: THREE.Group;

  // Dynamic wheels, shrouds, damage stubs, and articulated suspension
  private readonly wheelPivots: THREE.Group[] = [];
  private readonly wheelSpinners: THREE.Group[] = [];
  private readonly wheelAssemblies: THREE.Group[] = [];
  private readonly wheelBrokenStubs: THREE.Group[] = [];
  private readonly wheelSmoothSuspLen: [number, number, number, number] = [
    CAR_SPEC_2026.suspension.restLength * 0.52,
    CAR_SPEC_2026.suspension.restLength * 0.52,
    CAR_SPEC_2026.suspension.restLength * 0.52,
    CAR_SPEC_2026.suspension.restLength * 0.52,
  ];
  private wheelSmoothInitialized = false;
  private readonly feWheelShrouds: THREE.Group[] = [];
  private readonly af26WheelBrows: THREE.Object3D[] = [];
  private readonly wheelSidewallDecals: THREE.Mesh[] = [];
  private readonly suspensionRigs: SuspensionCornerRig[] = [];

  // Dynamic driver forearms connecting cockpit tub to rotating wheel grips
  private readonly leftForearm: THREE.Mesh;
  private readonly rightForearm: THREE.Mesh;
  private readonly leftShoulderLocal = new THREE.Vector3(-0.20, 0.27, -0.10);
  private readonly rightShoulderLocal = new THREE.Vector3(0.20, 0.27, -0.10);
  private readonly leftWristWheelLocal = new THREE.Vector3(-0.145, -0.02, 0.04);
  private readonly rightWristWheelLocal = new THREE.Vector3(0.145, -0.02, 0.04);

  // Live 512x256 OLED / LCD / Analog dashboard screen
  private readonly oledCanvas: HTMLCanvasElement;
  private readonly oledCtx: CanvasRenderingContext2D;
  private readonly oledTex: THREE.CanvasTexture;
  private lastOledUpdate = 0;
  private isCockpitView = false;
  private isGhost = false;
  private ghostMat: THREE.MeshPhysicalMaterial | null = null;
  private readonly ghostOriginalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private readonly ghostOriginalShadows = new Map<THREE.Mesh, { cast: boolean; receive: boolean }>();
  private flashPhase = 0;

  // Scratch vectors for zero-allocation frame updates
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly wheelLocalQuat = new THREE.Quaternion();

  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  constructor(team: TeamSpec, pbr?: PbrTextureSet, vehicleClass: VehicleClassId = 'af26') {
    const fallbackCarbon = !pbr?.carbonMap ? getFallbackCarbonTextures() : null;
    const carbonMap = pbr?.carbonMap ?? fallbackCarbon!.map;
    const carbonBump = pbr?.carbonBump ?? fallbackCarbon!.bump;

    // High-res 1024x512 livery texture set for lofted chassis & sidepods
    const liverySet = createLiveryTextureSet(team);
    this.currentLiveryMap = liverySet.map;
    this.currentLiveryRough = liverySet.roughnessMap;

    this.liveryMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: this.currentLiveryMap,
      roughnessMap: this.currentLiveryRough,
      roughness: 1.0,
      metalness: 0.48,
      clearcoat: 1.0,
      clearcoatRoughness: 0.045,
      reflectivity: 1.0,
      envMapIntensity: 1.55,
    });
    this.primaryMat = new THREE.MeshPhysicalMaterial({
      color: team.primaryColor,
      roughness: 0.16,
      metalness: 0.48,
      clearcoat: 1.0,
      clearcoatRoughness: 0.045,
      reflectivity: 1.0,
      envMapIntensity: 1.55,
    });
    this.secondaryMat = new THREE.MeshPhysicalMaterial({
      color: team.secondaryColor,
      roughness: 0.24,
      metalness: 0.48,
      clearcoat: 0.92,
      clearcoatRoughness: 0.10,
      envMapIntensity: 1.45,
    });
    this.accentMat = new THREE.MeshPhysicalMaterial({
      color: team.accentColor,
      roughness: 0.16,
      metalness: 0.40,
      clearcoat: 1.0,
      clearcoatRoughness: 0.055,
      envMapIntensity: 1.5,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: '#1b2029',
      map: carbonMap,
      normalMap: pbr?.carbonNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      bumpMap: carbonBump,
      bumpScale: 0.005,
      roughness: 0.34,
      metalness: 0.42,
      envMapIntensity: 1.4,
    });
    const doubleCarbonMat = new THREE.MeshStandardMaterial({
      color: '#1b2029',
      map: carbonMap,
      normalMap: pbr?.carbonNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      bumpMap: carbonBump,
      bumpScale: 0.0045,
      roughness: 0.34,
      metalness: 0.42,
      envMapIntensity: 1.4,
      side: THREE.DoubleSide,
    });
    const darkCavityMat = new THREE.MeshStandardMaterial({
      color: '#06080c',
      roughness: 0.94,
      metalness: 0.04,
    });
    const titaniumMat = new THREE.MeshStandardMaterial({
      color: '#a3aebc',
      roughness: 0.22,
      metalness: 0.92,
      envMapIntensity: 1.55,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.12,
      metalness: 0.98,
      envMapIntensity: 1.65,
    });
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.gtWindshieldMat = new THREE.MeshPhysicalMaterial({
      color: '#0d1520',
      roughness: 0.04,
      metalness: 0.85,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: 0.82,
      envMapIntensity: 1.6,
    });
    this.gtGreenLedMat = new THREE.MeshStandardMaterial({
      color: '#16a34a',
      emissive: '#22c55e',
      emissiveIntensity: 0.4,
      roughness: 0.15,
    });
    this.exhaustInnerMat = new THREE.MeshStandardMaterial({
      color: '#2b1e16',
      emissive: '#ff4800',
      emissiveIntensity: 0.0,
      roughness: 0.5,
      metalness: 0.8,
    });
    this.feLedMat = new THREE.MeshStandardMaterial({
      color: '#00e5ff',
      emissive: '#00d8ff',
      emissiveIntensity: 1.65,
      roughness: 0.15,
      metalness: 0.2,
    });
    this.feLedAccentMat = new THREE.MeshStandardMaterial({
      color: '#f72585',
      emissive: '#f72585',
      emissiveIntensity: 1.4,
      roughness: 0.18,
      metalness: 0.2,
    });
    const alcantaraMat = new THREE.MeshStandardMaterial({
      color: '#121316',
      roughness: 0.96,
      metalness: 0.02,
    });
    this.haloMat = new THREE.MeshStandardMaterial({
      color: team.haloColor,
      map: carbonMap,
      bumpMap: carbonBump,
      bumpScale: 0.003,
      roughness: 0.24,
      metalness: 0.58,
    });
    this.haloPillarMat = new THREE.MeshStandardMaterial({
      color: team.haloColor,
      map: carbonMap,
      roughness: 0.26,
      metalness: 0.56,
      transparent: false,
      opacity: 1.0,
    });
    const mirrorGlassMat = new THREE.MeshPhysicalMaterial({
      color: '#dbeeff',
      roughness: 0.02,
      metalness: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
    });
    const visorMat = new THREE.MeshPhysicalMaterial({
      color: '#0f172a',
      roughness: 0.03,
      metalness: 0.94,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      iridescence: 0.9,
    });
    this.tireMat = new THREE.MeshStandardMaterial({
      color: '#15171a',
      roughness: 0.86,
      metalness: 0.04,
    });
    this.sidewallMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: getTireSidewallTexture(this.tireCompound),
      transparent: true,
      roughness: 0.72,
      metalness: 0.05,
      depthWrite: false,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: '#1e242e',
      roughness: 0.22,
      metalness: 0.9,
    });
    const rimLipMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.16,
      metalness: 0.94,
    });
    const discSteelMat = new THREE.MeshStandardMaterial({
      color: '#4b5058',
      roughness: 0.34,
      metalness: 0.85,
    });
    this.brakeGlowMat = new THREE.MeshBasicMaterial({
      color: '#ff4800',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.rearLightMat = new THREE.MeshStandardMaterial({
      color: '#ff2222',
      emissive: '#ff1f1f',
      emissiveIntensity: 0.8,
      roughness: 0.18,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      color: '#181c22',
      roughness: 0.78,
      metalness: 0.08,
    });
    const brokenCarbonMat = new THREE.MeshStandardMaterial({
      color: '#22262e',
      map: carbonMap,
      roughness: 0.78,
      metalness: 0.2,
    });

    this.sharedCarbonMat = carbonMat;
    this.sharedDarkCavityMat = darkCavityMat;
    this.sharedTitaniumMat = titaniumMat;

    this.ownedMaterials.push(
      this.liveryMat,
      this.primaryMat,
      this.secondaryMat,
      this.accentMat,
      carbonMat,
      doubleCarbonMat,
      darkCavityMat,
      titaniumMat,
      chromeMat,
      this.exhaustInnerMat,
      this.feLedMat,
      this.feLedAccentMat,
      alcantaraMat,
      this.haloMat,
      this.haloPillarMat,
      mirrorGlassMat,
      visorMat,
      this.tireMat,
      this.sidewallMat,
      rimMat,
      rimLipMat,
      discSteelMat,
      this.brakeGlowMat,
      this.rearLightMat,
      gloveMat,
      brokenCarbonMat,
      contactShadowMat,
      this.gtWindshieldMat,
      this.gtGreenLedMat,
    );

    // Soft dark ground contact shadow grounding every car onto asphalt & showroom floor
    this.contactShadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.85, 5.95), contactShadowMat);
    this.contactShadowMesh.rotation.x = -Math.PI * 0.5;
    this.contactShadowMesh.position.set(0, -0.34, -0.05);
    this.contactShadowMesh.renderOrder = -1;
    this.root.add(this.contactShadowMesh);

    // Crisp 512x256 live OLED / LCD / Analog display
    this.oledCanvas = document.createElement('canvas');
    this.oledCanvas.width = 512;
    this.oledCanvas.height = 256;
    this.oledCtx = this.oledCanvas.getContext('2d')!;
    this.oledTex = new THREE.CanvasTexture(this.oledCanvas);
    this.oledTex.colorSpace = THREE.SRGBColorSpace;
    this.oledTex.anisotropy = 4;
    this.ownedTextures.push(this.oledTex);
    this.drawOledPlaceholder();

    const cast = <T extends THREE.Object3D>(obj: T): T => {
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      return obj;
    };

    const noseNumTex = this.makeNumberTexture(team.drivers[0].number, team.primaryColor);
    const finNumTex = this.makeNumberTexture(team.drivers[0].number, team.secondaryColor);
    this.ownedTextures.push(noseNumTex, finNumTex);
    this.numberBadgeMat = new THREE.MeshBasicMaterial({ map: noseNumTex, transparent: true });
    this.finNumberMat = new THREE.MeshBasicMaterial({ map: finNumTex, transparent: true });
    this.ownedMaterials.push(this.numberBadgeMat, this.finNumberMat);

    // === 1. SHARED VENTURI FLOOR & DIFFUSER ===
    const floorShape = new THREE.Shape();
    floorShape.moveTo(-0.28, -1.68);
    floorShape.lineTo(0.28, -1.68);
    floorShape.lineTo(0.75, -0.78);
    floorShape.lineTo(0.78, 1.44);
    floorShape.lineTo(0.45, 1.98);
    floorShape.lineTo(-0.45, 1.98);
    floorShape.lineTo(-0.78, 1.44);
    floorShape.lineTo(-0.75, -0.78);
    floorShape.closePath();

    const floorGeo = new THREE.ExtrudeGeometry(floorShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelThickness: 0.01,
      bevelSize: 0.014,
      bevelSegments: 2,
    });
    floorGeo.rotateX(Math.PI * 0.5);
    const floor = cast(new THREE.Mesh(floorGeo, carbonMat));
    floor.position.set(0, -0.11, 0);
    this.root.add(floor);
    this.formulaOnlyParts.push(floor);

    const skidPlank = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.014, 2.55), titaniumMat);
    skidPlank.position.set(0, -0.158, 0.25);
    this.root.add(skidPlank);
    this.formulaOnlyParts.push(skidPlank);

    const diffuser = cast(new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.16, 0.48), carbonMat));
    diffuser.position.set(0, -0.06, 2.02);
    diffuser.rotation.x = 0.29;
    this.root.add(diffuser);
    this.formulaOnlyParts.push(diffuser);
    for (let s = -2.5; s <= 2.5; s += 1) {
      const strake = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.15, 0.45), carbonMat);
      strake.position.set(s * 0.18, -0.068, 2.03);
      strake.rotation.x = 0.29;
      this.root.add(strake);
      this.formulaOnlyParts.push(strake);
    }

    // === 2. SCULPTED LOFTED MONOCOQUE (Sleek Needle Nose -> Bulkhead -> Coke-Bottle Tail) ===
    const monocoqueGeo = createLoftedBody(
      [
        { z: -2.76, yBottom: -0.055, yTop: 0.015, halfWidth: 0.085, crownPow: 2.0, lowerPow: 2.6, lowerPinch: 0.85 },
        { z: -2.52, yBottom: -0.062, yTop: 0.085, halfWidth: 0.155, crownPow: 2.1, lowerPow: 2.6, lowerPinch: 0.84 },
        { z: -2.08, yBottom: -0.075, yTop: 0.175, halfWidth: 0.215, crownPow: 2.3, lowerPow: 2.7, lowerPinch: 0.82 },
        { z: -1.52, yBottom: -0.088, yTop: 0.248, halfWidth: 0.255, crownPow: 2.4, lowerPow: 2.8, lowerPinch: 0.80 },
        { z: -0.92, yBottom: -0.095, yTop: 0.305, halfWidth: 0.278, crownPow: 2.5, lowerPow: 2.9, lowerPinch: 0.80 },
        { z: -0.58, yBottom: -0.095, yTop: 0.28, halfWidth: 0.276, crownPow: 2.4, lowerPow: 2.9, lowerPinch: 0.82 },
        { z: 0.08, yBottom: -0.095, yTop: 0.33, halfWidth: 0.272, crownPow: 2.3, lowerPow: 2.8, lowerPinch: 0.82 },
        { z: 0.26, yBottom: -0.095, yTop: 0.56, halfWidth: 0.245, crownPow: 1.9, lowerPow: 2.6, lowerPinch: 0.80, bellyShift: -0.22 },
        { z: 0.82, yBottom: -0.09, yTop: 0.48, halfWidth: 0.205, crownPow: 1.85, lowerPow: 2.5, lowerPinch: 0.72, bellyShift: -0.24 },
        { z: 1.42, yBottom: -0.085, yTop: 0.31, halfWidth: 0.148, crownPow: 1.9, lowerPow: 2.5, lowerPinch: 0.65, bellyShift: -0.18 },
        { z: 1.92, yBottom: -0.075, yTop: 0.195, halfWidth: 0.115, crownPow: 2.0, lowerPow: 2.4, lowerPinch: 0.75 },
      ],
      28,
    );
    const monocoque = cast(new THREE.Mesh(monocoqueGeo, this.liveryMat));
    this.root.add(monocoque);
    this.formulaOnlyParts.push(monocoque);

    // Subtle contoured Shark Fin / Engine Cover Spine (hidden on classic V12)
    const sharkShape = new THREE.Shape();
    sharkShape.moveTo(0.22, 0.56);
    sharkShape.lineTo(1.52, 0.52);
    sharkShape.lineTo(1.70, 0.22);
    sharkShape.lineTo(0.22, 0.35);
    sharkShape.closePath();
    const sharkGeo = new THREE.ExtrudeGeometry(sharkShape, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1 });
    sharkGeo.translate(0, 0, -0.011);
    sharkGeo.rotateY(-Math.PI * 0.5);
    this.engineCoverSpineGroup.add(cast(new THREE.Mesh(sharkGeo, this.secondaryMat)));
    for (const side of [-1, 1]) {
      const finBadge = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.22), this.finNumberMat);
      finBadge.position.set(side * 0.018, 0.42, 0.96);
      finBadge.rotation.y = side * Math.PI * 0.5;
      this.engineCoverSpineGroup.add(finBadge);
    }
    this.root.add(this.engineCoverSpineGroup);

    // Team-specific 3D airbox intake (rebuilt dynamically in rebuildTeamAeroPackage)
    this.airboxGroup.add(this.teamAirboxGroup);
    this.root.add(this.airboxGroup);

    // Modern TV T-Cam Pod (AF26 & V10)
    const tCamStem = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.11, 0.085), carbonMat);
    tCamStem.position.set(0, 0.71, 0.20);
    this.tCamGroup.add(tCamStem);
    const tCamBar = cast(new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.03, 0.105), carbonMat));
    tCamBar.position.set(0, 0.77, 0.20);
    this.tCamGroup.add(tCamBar);
    const tCamTipL = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.034, 0.115), this.accentMat);
    tCamTipL.position.set(-0.18, 0.77, 0.20);
    const tCamTipR = tCamTipL.clone();
    tCamTipR.position.x = 0.18;
    this.tCamGroup.add(tCamTipL, tCamTipR);
    this.root.add(this.tCamGroup);

    // Modern center Exhaust + Wastegates (AF26 & V10)
    const exhaustOuter = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.062, 0.34, 18), titaniumMat));
    exhaustOuter.rotation.x = Math.PI * 0.5;
    exhaustOuter.position.set(0, 0.15, 2.02);
    this.exhaustModernGroup.add(exhaustOuter);
    const exhaustInner = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.35, 16), this.exhaustInnerMat);
    exhaustInner.rotation.x = Math.PI * 0.5;
    exhaustInner.position.set(0, 0.15, 2.025);
    this.exhaustModernGroup.add(exhaustInner);
    for (const side of [-1, 1]) {
      const wastegate = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.24, 10), titaniumMat);
      wastegate.rotation.x = Math.PI * 0.5;
      wastegate.position.set(side * 0.088, 0.135, 1.98);
      this.exhaustModernGroup.add(wastegate);
    }
    this.root.add(this.exhaustModernGroup);

    // Classic V12 twin low rear chrome exhaust pipes
    for (const side of [-1, 1]) {
      const pipe = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.36, 12), chromeMat));
      pipe.rotation.x = Math.PI * 0.5;
      pipe.position.set(side * 0.22, 0.04, 2.05);
      this.exhaustV12Group.add(pipe);
      const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.37, 10), this.exhaustInnerMat);
      inner.rotation.x = Math.PI * 0.5;
      inner.position.set(side * 0.22, 0.04, 2.055);
      this.exhaustV12Group.add(inner);
    }
    this.root.add(this.exhaustV12Group);

    // Rear crash structure cone + ERS / Rain / Brake LED Strip
    const crashCone = cast(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.32), carbonMat));
    crashCone.position.set(0, 0.045, 2.11);
    this.root.add(crashCone);
    const rearLed = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.165, 0.036), this.rearLightMat);
    rearLed.position.set(0, 0.05, 2.275);
    this.root.add(rearLed);
    this.formulaOnlyParts.push(crashCone, rearLed);

    // === 2B. SCULPTED LOFTED SIDEPODS & ERA-SPECIFIC BODYWORK ===
    // (a) AF26 Team-Specific 3D Sidepods, Intakes, Appendages & Floor Fences
    this.af26BodyGroup.add(this.teamAf26AeroGroup);
    for (const side of [-1, 1]) {
      // Floor edge wings & Venturi tunnel entrance fences (shared base, enhanced by team packages)
      const edgeLip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.044, 1.88), this.accentMat);
      edgeLip.position.set(side * 0.78, -0.11, 0.34);
      const floorBlade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.016, 0.78), carbonMat);
      floorBlade.position.set(side * 0.80, -0.088, 0.70);
      floorBlade.rotation.z = side * 0.14;
      this.af26BodyGroup.add(edgeLip, floorBlade);
      for (let f = 0; f < 3; f++) {
        const fence = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.09, 0.36), carbonMat);
        fence.position.set(side * (0.42 + f * 0.11), -0.072, -0.68 + f * 0.04);
        fence.rotation.y = side * -0.16;
        this.af26BodyGroup.add(fence);
      }

      // Cooling louvers on sidepod downwash ramp
      for (let l = 0; l < 7; l++) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.012, 0.038), darkCavityMat);
        louver.position.set(side * 0.46, 0.258 - l * 0.016, 0.12 + l * 0.11);
        louver.rotation.x = 0.15;
        louver.rotation.z = side * -0.14;
        louver.rotation.y = side * -0.08;
        this.af26BodyGroup.add(louver);
      }
      for (let g = 0; g < 5; g++) {
        const gill = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.045, 0.075), darkCavityMat);
        gill.position.set(side * 0.22, 0.41 - g * 0.02, 0.62 + g * 0.12);
        gill.rotation.x = 0.22;
        gill.rotation.y = side * -0.14;
        this.af26BodyGroup.add(gill);
      }
      const noseCam = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.038, 0.15), carbonMat);
      noseCam.position.set(side * 0.24, 0.06, -2.14);
      this.af26BodyGroup.add(noseCam);
    }
    const pitotBase = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.009, 0.14, 6), titaniumMat);
    pitotBase.position.set(0, 0.34, -0.82);
    const pitotNeedle = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.09, 6), titaniumMat);
    pitotNeedle.rotation.x = Math.PI * 0.5;
    pitotNeedle.position.set(0, 0.41, -0.86);
    this.af26BodyGroup.add(pitotBase, pitotNeedle);
    this.root.add(this.af26BodyGroup);

    // (b) Classic V10 (2000s): Lofted raised tapered needle nose + sculpted 2000s sidepods & bargeboards
    const v10NoseGeo = createLoftedBody(
      [
        { z: -2.96, yBottom: 0.055, yTop: 0.145, halfWidth: 0.065, crownPow: 2.0, lowerPow: 2.2 },
        { z: -2.55, yBottom: 0.035, yTop: 0.205, halfWidth: 0.125, crownPow: 2.1, lowerPow: 2.4 },
        { z: -1.85, yBottom: 0.005, yTop: 0.26, halfWidth: 0.195, crownPow: 2.3, lowerPow: 2.5 },
        { z: -1.15, yBottom: -0.05, yTop: 0.30, halfWidth: 0.255, crownPow: 2.4, lowerPow: 2.6 },
      ],
      18,
    );
    this.v10BodyGroup.add(cast(new THREE.Mesh(v10NoseGeo, this.liveryMat)));

    for (const side of [-1, 1]) {
      const v10PodGeo = createLoftedBody(
        [
          { z: -0.36, yBottom: -0.02, yTop: 0.24, halfWidth: 0.20, offsetX: side * 0.45, crownPow: 2.2, lowerPow: 2.0, lowerPinch: 0.58, innerFlat: 0.55, sideSign: side },
          { z: 0.08, yBottom: -0.075, yTop: 0.27, halfWidth: 0.27, offsetX: side * 0.50, crownPow: 2.2, lowerPow: 2.0, lowerPinch: 0.50, innerFlat: 0.5, sideSign: side },
          { z: 0.72, yBottom: -0.085, yTop: 0.21, halfWidth: 0.22, offsetX: side * 0.44, crownPow: 2.0, lowerPow: 2.1, lowerPinch: 0.52 },
          { z: 1.46, yBottom: -0.08, yTop: 0.095, halfWidth: 0.10, offsetX: side * 0.20, crownPow: 1.9, lowerPow: 2.2, lowerPinch: 0.75 },
        ],
        18,
      );
      this.v10BodyGroup.add(cast(new THREE.Mesh(v10PodGeo, this.liveryMat)));
      const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.15, 0.08), darkCavityMat);
      scoop.position.set(side * 0.46, 0.12, -0.35);
      const barge = cast(new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.24, 0.72), this.secondaryMat));
      barge.position.set(side * 0.58, 0.03, -0.78);
      barge.rotation.y = side * 0.28;
      const chimney = cast(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.18, 0.22), this.primaryMat));
      chimney.position.set(side * 0.48, 0.30, 0.26);
      chimney.rotation.z = side * -0.18;
      const chimneySlot = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.16), darkCavityMat);
      chimneySlot.position.set(side * 0.48, 0.39, 0.26);
      const flipWingV = cast(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.22, 0.16), this.accentMat));
      flipWingV.position.set(side * 0.69, 0.12, 0.96);
      const flipWingH = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.16), carbonMat);
      flipWingH.position.set(side * 0.64, 0.23, 0.96);
      const horn = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.14, 0.26), carbonMat);
      horn.position.set(side * 0.30, 0.42, -0.18);
      horn.rotation.z = side * 0.45;
      this.v10BodyGroup.add(scoop, barge, chimney, chimneySlot, flipWingV, flipWingH, horn);
    }
    this.root.add(this.v10BodyGroup);

    // (c) Classic V12 (1990s): Lofted rounded retro nose + sculpted wide low flat sidepods + exposed roll-hoop
    const v12NoseGeo = createLoftedBody(
      [
        { z: -2.84, yBottom: -0.055, yTop: 0.075, halfWidth: 0.145, crownPow: 1.9, lowerPow: 2.2 },
        { z: -2.35, yBottom: -0.072, yTop: 0.165, halfWidth: 0.225, crownPow: 2.0, lowerPow: 2.3 },
        { z: -1.45, yBottom: -0.085, yTop: 0.255, halfWidth: 0.265, crownPow: 2.1, lowerPow: 2.4 },
      ],
      18,
    );
    this.v12BodyGroup.add(cast(new THREE.Mesh(v12NoseGeo, this.liveryMat)));

    for (const side of [-1, 1]) {
      const v12PodGeo = createLoftedBody(
        [
          { z: -0.34, yBottom: -0.08, yTop: 0.175, halfWidth: 0.22, offsetX: side * 0.56, crownPow: 3.2, lowerPow: 3.0, lowerPinch: 0.95 },
          { z: 0.32, yBottom: -0.085, yTop: 0.195, halfWidth: 0.24, offsetX: side * 0.58, crownPow: 3.4, lowerPow: 3.0, lowerPinch: 0.95 },
          { z: 1.18, yBottom: -0.085, yTop: 0.165, halfWidth: 0.22, offsetX: side * 0.55, crownPow: 3.2, lowerPow: 2.8, lowerPinch: 0.88 },
          { z: 1.62, yBottom: -0.08, yTop: 0.09, halfWidth: 0.12, offsetX: side * 0.38, crownPow: 2.6, lowerPow: 2.6, lowerPinch: 0.85 },
        ],
        16,
      );
      this.v12BodyGroup.add(cast(new THREE.Mesh(v12PodGeo, this.liveryMat)));
      const rad = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.13, 0.08), darkCavityMat);
      rad.position.set(side * 0.56, 0.05, -0.34);
      this.v12BodyGroup.add(rad);
    }
    const hoopArch = cast(new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.028, 10, 20, Math.PI), chromeMat));
    hoopArch.position.set(0, 0.52, 0.14);
    const hoopBraceL = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.52, 8), chromeMat);
    hoopBraceL.position.set(-0.11, 0.48, 0.36);
    hoopBraceL.rotation.x = 0.72;
    const hoopBraceR = hoopBraceL.clone();
    hoopBraceR.position.x = 0.11;
    this.v12BodyGroup.add(hoopArch, hoopBraceL, hoopBraceR);
    this.root.add(this.v12BodyGroup);

    // (d) Electric Formula Gen3: Angular faceted fighter-jet stealth bodywork + glowing cyan/magenta LED strips
    const feNoseGeo = createLoftedBody(
      [
        { z: -2.74, yBottom: -0.03, yTop: 0.10, halfWidth: 0.14, crownPow: 4.2, lowerPow: 3.4 },
        { z: -2.15, yBottom: -0.06, yTop: 0.21, halfWidth: 0.24, crownPow: 4.0, lowerPow: 3.4 },
        { z: -1.25, yBottom: -0.085, yTop: 0.29, halfWidth: 0.285, crownPow: 3.8, lowerPow: 3.2 },
      ],
      16,
    );
    this.feBodyGroup.add(cast(new THREE.Mesh(feNoseGeo, this.liveryMat)));

    const feSpineFin = cast(new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.28, 1.15), this.secondaryMat));
    feSpineFin.position.set(0, 0.44, 0.92);
    feSpineFin.rotation.x = -0.18;
    this.feBodyGroup.add(feSpineFin);

    for (const side of [-1, 1]) {
      const fePodGeo = createLoftedBody(
        [
          { z: -0.58, yBottom: -0.06, yTop: 0.20, halfWidth: 0.20, offsetX: side * 0.50, crownPow: 4.4, lowerPow: 3.8, lowerPinch: 0.72 },
          { z: 0.22, yBottom: -0.08, yTop: 0.24, halfWidth: 0.28, offsetX: side * 0.56, crownPow: 4.2, lowerPow: 3.6, lowerPinch: 0.68 },
          { z: 1.24, yBottom: -0.08, yTop: 0.18, halfWidth: 0.24, offsetX: side * 0.50, crownPow: 4.0, lowerPow: 3.6, lowerPinch: 0.76 },
          { z: 1.72, yBottom: -0.07, yTop: 0.10, halfWidth: 0.14, offsetX: side * 0.34, crownPow: 3.8, lowerPow: 3.2, lowerPinch: 0.85 },
        ],
        14,
      );
      this.feBodyGroup.add(cast(new THREE.Mesh(fePodGeo, this.liveryMat)));

      const sideLed = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.024, 1.85), this.feLedMat);
      sideLed.position.set(side * 0.77, 0.05, 0.32);
      const lowerLed = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.02, 1.56), this.feLedAccentMat);
      lowerLed.position.set(side * 0.79, -0.088, 0.34);
      const noseLed = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.018, 1.24), this.feLedMat);
      noseLed.position.set(side * 0.23, 0.20, -1.96);
      noseLed.rotation.x = 0.14;
      this.feBodyGroup.add(sideLed, lowerLed, noseLed);
    }
    const feDiffuserBar = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.032, 0.06), this.feLedMat);
    feDiffuserBar.position.set(0, 0.04, 2.24);
    const feDiffuserSideL = cast(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.20, 0.58), carbonMat));
    feDiffuserSideL.position.set(-0.62, -0.02, 1.98);
    const feDiffuserSideR = feDiffuserSideL.clone();
    feDiffuserSideR.position.x = 0.62;
    this.feBodyGroup.add(feDiffuserBar, feDiffuserSideL, feDiffuserSideR);
    this.root.add(this.feBodyGroup);

    // (e) APEX GT Safety Car (5th Driveable Class — sculpted AMG-GT-inspired silver/crimson coupe)
    const gtLivery = getSafetyGtLiveryTextures();
    const gtBodyMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: gtLivery.map,
      roughnessMap: gtLivery.roughnessMap,
      roughness: 1.0,
      metalness: 0.72,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      envMapIntensity: 1.65,
    });
    const gtDarkGlassMat = new THREE.MeshPhysicalMaterial({
      color: '#0a1018',
      roughness: 0.05,
      metalness: 0.9,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.6,
    });
    const gtRedAccentMat = new THREE.MeshPhysicalMaterial({
      color: '#e10600',
      roughness: 0.18,
      metalness: 0.35,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const gtDrlMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: '#e0f2fe',
      emissiveIntensity: 2.2,
      roughness: 0.1,
    });
    const gtTailLedMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#e10600',
      emissiveIntensity: 2.0,
      roughness: 0.12,
    });
    this.ownedMaterials.push(gtBodyMat, gtDarkGlassMat, gtRedAccentMat, gtDrlMat, gtTailLedMat);

    const gtShellGeo = createLoftedBody(
      [
        { z: -2.42, yBottom: -0.10, yTop: 0.25, halfWidth: 0.76, crownPow: 3.4, lowerPow: 3.6, lowerPinch: 0.92 },
        { z: -2.18, yBottom: -0.13, yTop: 0.37, halfWidth: 0.94, crownPow: 3.2, lowerPow: 3.4, lowerPinch: 0.94 },
        { z: -1.55, yBottom: -0.15, yTop: 0.44, halfWidth: 0.99, crownPow: 3.0, lowerPow: 3.2, lowerPinch: 0.95 },
        { z: -0.78, yBottom: -0.16, yTop: 0.48, halfWidth: 0.96, crownPow: 3.2, lowerPow: 3.4, lowerPinch: 0.94 },
        { z: 0.18, yBottom: -0.16, yTop: 0.50, halfWidth: 0.98, crownPow: 3.2, lowerPow: 3.4, lowerPinch: 0.94 },
        { z: 1.15, yBottom: -0.15, yTop: 0.52, halfWidth: 1.01, crownPow: 3.0, lowerPow: 3.2, lowerPinch: 0.95 },
        { z: 1.88, yBottom: -0.13, yTop: 0.46, halfWidth: 0.98, crownPow: 2.9, lowerPow: 3.2, lowerPinch: 0.92 },
        { z: 2.26, yBottom: -0.09, yTop: 0.35, halfWidth: 0.84, crownPow: 3.2, lowerPow: 3.4, lowerPinch: 0.88 },
      ],
      28,
    );
    this.gtCoupeGroup.add(cast(new THREE.Mesh(gtShellGeo, gtBodyMat)));

    // Sculpted flush GT smoked glasshouse loft (eliminates ALL sticking-out flat window panels!)
    const gtGlasshouseGeo = createLoftedBody(
      [
        { z: -0.76, yBottom: 0.45, yTop: 0.52, halfWidth: 0.72, crownPow: 3.4, lowerPow: 3.4, lowerPinch: 1.0 },
        { z: -0.44, yBottom: 0.46, yTop: 0.78, halfWidth: 0.68, crownPow: 3.0, lowerPow: 3.4, lowerPinch: 1.0 },
        { z: -0.06, yBottom: 0.47, yTop: 0.99, halfWidth: 0.62, crownPow: 2.8, lowerPow: 3.4, lowerPinch: 1.0 },
        { z: 0.36, yBottom: 0.48, yTop: 1.02, halfWidth: 0.61, crownPow: 2.8, lowerPow: 3.4, lowerPinch: 1.0 },
        { z: 0.88, yBottom: 0.48, yTop: 0.92, halfWidth: 0.60, crownPow: 2.8, lowerPow: 3.4, lowerPinch: 1.0 },
        { z: 1.44, yBottom: 0.46, yTop: 0.66, halfWidth: 0.60, crownPow: 3.0, lowerPow: 3.4, lowerPinch: 1.0 },
        { z: 1.82, yBottom: 0.43, yTop: 0.48, halfWidth: 0.56, crownPow: 3.2, lowerPow: 3.4, lowerPinch: 1.0 },
      ],
      24,
    );
    const gtGlasshouse = new THREE.Mesh(gtGlasshouseGeo, this.gtWindshieldMat);
    this.gtCoupeGroup.add(gtGlasshouse);

    // Sleek silver roof skin crowning the glasshouse flush (no protruding seams!)
    const gtRoofGeo = createLoftedBody(
      [
        { z: -0.08, yBottom: 0.97, yTop: 1.035, halfWidth: 0.54, crownPow: 3.0, lowerPow: 3.0, lowerPinch: 1.02 },
        { z: 0.34, yBottom: 0.99, yTop: 1.06, halfWidth: 0.56, crownPow: 2.8, lowerPow: 3.0, lowerPinch: 1.02 },
        { z: 0.86, yBottom: 0.90, yTop: 0.975, halfWidth: 0.54, crownPow: 2.8, lowerPow: 3.0, lowerPinch: 1.02 },
        { z: 1.02, yBottom: 0.84, yTop: 0.895, halfWidth: 0.51, crownPow: 3.0, lowerPow: 3.0, lowerPinch: 1.02 },
      ],
      20,
    );
    this.gtCoupeGroup.add(cast(new THREE.Mesh(gtRoofGeo, gtBodyMat)));

    // Slim flush A-pillars & door mirrors aligned to raised GT driver sightline
    for (const side of [-1, 1]) {
      const aPillar = cast(new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.72, 0.052), carbonMat));
      aPillar.position.set(side * 0.62, 0.74, -0.36);
      aPillar.rotation.x = 0.80;
      aPillar.rotation.z = side * 0.14;
      const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.030, 0.05), carbonMat);
      stalk.position.set(side * 0.88, 0.60, -0.46);
      const mirrorShell = cast(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.095, 0.12), gtRedAccentMat));
      mirrorShell.position.set(side * 0.99, 0.63, -0.45);
      mirrorShell.rotation.y = side * 0.18;
      const mirrorPane = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.068), mirrorGlassMat);
      mirrorPane.position.set(side * 0.99, 0.63, -0.388);
      mirrorPane.rotation.y = side * 0.18;
      this.gtCoupeGroup.add(aPillar, stalk, mirrorShell, mirrorPane);
    }

    // Dark Alcantara GT Dash shelf sitting cleanly at base of windshield
    const gtDash = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.09, 0.36), alcantaraMat);
    gtDash.position.set(0, 0.51, -0.62);
    this.gtCoupeGroup.add(gtDash);

    // Wide iconic vertical-slat front grille (13 chrome slats)
    const grilleMouth = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.28, 0.08), darkCavityMat);
    grilleMouth.position.set(0, 0.06, -2.41);
    this.gtCoupeGroup.add(grilleMouth);
    for (let s = -6; s <= 6; s++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.25, 0.045), chromeMat);
      slat.position.set(s * 0.082, 0.06, -2.445);
      this.gtCoupeGroup.add(slat);
    }
    const grilleFrameTop = new THREE.Mesh(new THREE.BoxGeometry(1.20, 0.025, 0.06), chromeMat);
    grilleFrameTop.position.set(0, 0.20, -2.435);
    const grilleBadge = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.042, 0.03), gtRedAccentMat);
    grilleBadge.position.set(0, 0.06, -2.465);
    this.gtCoupeGroup.add(grilleFrameTop, grilleBadge);

    for (const side of [-1, 1]) {
      const hlBox = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.10, 0.18), darkCavityMat);
      hlBox.position.set(side * 0.68, 0.25, -2.26);
      hlBox.rotation.y = side * -0.22;
      const drlBar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.024, 0.04), gtDrlMat);
      drlBar.position.set(side * 0.68, 0.27, -2.35);
      drlBar.rotation.y = side * -0.22;
      const hlPupil = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), gtDrlMat);
      hlPupil.position.set(side * 0.66, 0.24, -2.34);
      const hoodVent = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 0.44), darkCavityMat);
      hoodVent.position.set(side * 0.34, 0.46, -1.26);
      hoodVent.rotation.x = 0.05;
      const sideSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 2.28), carbonMat);
      sideSkirt.position.set(side * 0.96, -0.15, -0.05);
      const sideSkirtRed = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.018, 2.28), gtRedAccentMat);
      sideSkirtRed.position.set(side * 0.96, -0.11, -0.05);
      this.gtCoupeGroup.add(hlBox, drlBar, hlPupil, hoodVent, sideSkirt, sideSkirtRed);
    }

    const gtDiffuser = cast(new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.20, 0.22), carbonMat));
    gtDiffuser.position.set(0, -0.04, 2.21);
    this.gtCoupeGroup.add(gtDiffuser);
    for (let s = -2; s <= 2; s++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.17, 0.18), carbonMat);
      fin.position.set(s * 0.24, -0.04, 2.28);
      this.gtCoupeGroup.add(fin);
    }
    for (const side of [-1, 1]) {
      for (const off of [0.48, 0.60]) {
        const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.16, 12), chromeMat);
        tip.rotation.x = Math.PI * 0.5;
        tip.position.set(side * off, -0.05, 2.29);
        const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.17, 10), darkCavityMat);
        hole.rotation.x = Math.PI * 0.5;
        hole.position.set(side * off, -0.05, 2.295);
        this.gtCoupeGroup.add(tip, hole);
      }
    }
    const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.048, 0.04), gtTailLedMat);
    tailBar.position.set(0, 0.30, 2.26);
    this.gtCoupeGroup.add(tailBar);

    const lbBaseL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.16), titaniumMat);
    lbBaseL.position.set(-0.36, 1.07, 0.24);
    const lbBaseR = lbBaseL.clone();
    lbBaseR.position.x = 0.36;
    const lbHousing = cast(new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.075, 0.20), carbonMat));
    lbHousing.position.set(0, 1.12, 0.24);
    this.gtCoupeGroup.add(lbBaseL, lbBaseR, lbHousing);

    for (const side of [-1, 1]) {
      const amberMat = new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#f59e0b',
        emissiveIntensity: 0.4,
        roughness: 0.12,
      });
      this.ownedMaterials.push(amberMat);
      this.gtAmberLedMats.push(amberMat);
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.062, 0.22), amberMat);
      pod.position.set(side * 0.32, 1.12, 0.24);
      this.gtCoupeGroup.add(pod);
    }
    const greenCenter = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.062, 0.22), this.gtGreenLedMat);
    greenCenter.position.set(0, 1.12, 0.24);
    this.gtCoupeGroup.add(greenCenter);

    this.gtCoupeGroup.add(this.teamGtTrimGroup);
    this.gtCoupeGroup.visible = false;
    this.root.add(this.gtCoupeGroup);

    // === 4. PRO COCKPIT INTERIOR, HALO, MIRRORS, HELMET & STEERING WHEEL ===
    const cockpitTub = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.90), darkCavityMat);
    cockpitTub.position.set(0, 0.21, -0.32);
    this.root.add(cockpitTub);
    this.formulaOnlyParts.push(cockpitTub);

    for (const side of [-1, 1]) {
      const tubRim = cast(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.065, 0.86), carbonMat));
      tubRim.position.set(side * 0.235, 0.295, -0.30);
      this.root.add(tubRim);
      const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.058, 0.68), alcantaraMat);
      bolster.position.set(side * 0.205, 0.315, -0.18);
      this.root.add(bolster);
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.018, 0.24), this.accentMat);
      strap.position.set(side * 0.095, 0.305, -0.10);
      strap.rotation.x = 0.55;
      this.root.add(strap);
      this.formulaOnlyParts.push(tubRim, bolster, strap);
    }

    const dashCowl = cast(new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.075, 0.18), carbonMat));
    dashCowl.position.set(0, 0.315, -0.68);
    dashCowl.rotation.x = 0.18;
    this.root.add(dashCowl);

    const headrest = cast(new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.048, 10, 22, Math.PI * 1.15), this.primaryMat));
    headrest.rotation.x = Math.PI * 0.5;
    headrest.rotation.z = Math.PI * 0.925;
    headrest.position.set(0, 0.365, 0.015);
    this.root.add(headrest);

    const headrestPad = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.026, 8, 18, Math.PI * 1.05), alcantaraMat);
    headrestPad.rotation.x = Math.PI * 0.5;
    headrestPad.rotation.z = Math.PI * 0.975;
    headrestPad.position.set(0, 0.37, 0.01);
    this.root.add(headrestPad);
    this.formulaOnlyParts.push(dashCowl, headrest, headrestPad);

    // Driver Helmet Group (hidden automatically in Cockpit view)
    this.helmetGroup = new THREE.Group();
    this.helmetGroup.position.set(0, 0.425, 0.01);
    const helmetShell = cast(new THREE.Mesh(new THREE.SphereGeometry(0.128, 22, 18), this.accentMat));
    helmetShell.scale.set(0.95, 1.02, 1.12);
    this.helmetGroup.add(helmetShell);
    const helmetStripe = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.11, 0.24), this.primaryMat);
    helmetStripe.position.set(0, 0.08, 0.01);
    this.helmetGroup.add(helmetStripe);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.126, 18, 10, -Math.PI * 0.38, Math.PI * 0.76, Math.PI * 0.32, Math.PI * 0.25), visorMat);
    visor.scale.set(0.98, 1.02, 1.04);
    visor.position.set(0, 0.008, -0.020);
    visor.rotation.y = -Math.PI * 0.5;
    this.helmetGroup.add(visor);
    const visorStrip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.022, 0.032), this.secondaryMat);
    visorStrip.position.set(0, 0.058, -0.134);
    this.helmetGroup.add(visorStrip);
    this.root.add(this.helmetGroup);

    // Halo Group (visible on af26 & electric_fe)
    const haloRing = cast(new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.026, 12, 32, Math.PI * 1.24), this.haloMat));
    haloRing.rotation.x = Math.PI * 0.5;
    haloRing.rotation.z = -Math.PI * 0.12;
    haloRing.position.set(0, 0.585, -0.19);
    this.haloGroup.add(haloRing);
    const haloPillar = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.025, 0.38, 12), this.haloPillarMat));
    haloPillar.position.set(0, 0.445, -0.575);
    haloPillar.rotation.x = 0.62;
    this.haloGroup.add(haloPillar);
    const haloLedRing = new THREE.Mesh(new THREE.TorusGeometry(0.296, 0.009, 8, 32, Math.PI * 1.24), this.feLedMat);
    haloLedRing.rotation.x = Math.PI * 0.5;
    haloLedRing.rotation.z = -Math.PI * 0.12;
    haloLedRing.position.set(0, 0.608, -0.19);
    this.haloFeGlowGroup.add(haloLedRing);
    this.haloGroup.add(this.haloFeGlowGroup);
    this.root.add(this.haloGroup);

    // Aero Side Mirrors
    for (const side of [-1, 1]) {
      const stalkMain = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.016, 0.045), carbonMat);
      stalkMain.position.set(side * 0.35, 0.34, -0.51);
      const stalkOuter = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.085, 0.04), carbonMat);
      stalkOuter.position.set(side * 0.455, 0.30, -0.51);
      stalkOuter.rotation.z = side * 0.25;
      const housing = cast(new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.078, 0.095), this.primaryMat));
      housing.position.set(side * 0.46, 0.375, -0.51);
      housing.rotation.y = side * 0.18;
      const mirrorAccent = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.015, 0.098), this.accentMat);
      mirrorAccent.position.set(side * 0.46, 0.415, -0.51);
      mirrorAccent.rotation.y = side * 0.18;
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.058), mirrorGlassMat);
      glass.position.set(side * 0.46, 0.375, -0.461);
      glass.rotation.y = side * 0.18;
      this.root.add(stalkMain, stalkOuter, housing, mirrorAccent, glass);
      this.formulaOnlyParts.push(stalkMain, stalkOuter, housing, mirrorAccent, glass);
    }

    // === 4B. ERA-SPECIFIC STEERING WHEELS & LIVE 512x256 DISPLAY ===
    this.steeringWheelGroup = new THREE.Group();
    this.steeringWheelGroup.position.set(0, 0.365, -0.45);
    this.steeringWheelGroup.rotation.x = -0.34;

    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.24, 10), carbonMat);
    column.rotation.x = Math.PI * 0.5;
    column.position.set(0, 0, -0.12);
    this.steeringWheelGroup.add(column);

    const wheelTopBrow = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.024, 0.032), carbonMat);
    wheelTopBrow.position.set(0, 0.078, 0.004);
    this.shiftLedBezelGroup.add(wheelTopBrow);
    for (let i = 0; i < 9; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#1e293b' });
      this.ownedMaterials.push(mat);
      this.shiftLedMats.push(mat);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.009, 0.008), mat);
      led.position.set(-0.08 + i * 0.02, 0.078, 0.021);
      this.shiftLedBezelGroup.add(led);
    }
    this.steeringWheelGroup.add(this.shiftLedBezelGroup);

    const afWheelCore = new THREE.Mesh(new THREE.BoxGeometry(0.285, 0.155, 0.024), carbonMat);
    this.wheelAf26Group.add(afWheelCore);
    const dialColors = ['#facc15', '#00d1ff', '#ef4444', '#22c55e', '#f97316', '#a855f7'];
    for (let i = 0; i < 6; i++) {
      const side = i < 3 ? -1 : 1;
      const idx = i % 3;
      const dialMat = new THREE.MeshBasicMaterial({ color: dialColors[i] });
      this.ownedMaterials.push(dialMat);
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.014, 10), dialMat);
      dial.rotation.x = Math.PI * 0.5;
      dial.position.set(side * (0.048 + idx * 0.03), -0.048, 0.016);
      this.wheelAf26Group.add(dial);
    }
    this.steeringWheelGroup.add(this.wheelAf26Group);

    const v10Core = new THREE.Mesh(new THREE.BoxGeometry(0.255, 0.135, 0.024), carbonMat);
    this.wheelV10Group.add(v10Core);
    for (let i = 0; i < 4; i++) {
      const side = i < 2 ? -1 : 1;
      const dMat = new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? '#ef4444' : '#facc15' });
      this.ownedMaterials.push(dMat);
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.015, 8), dMat);
      dial.rotation.x = Math.PI * 0.5;
      dial.position.set(side * (0.055 + (i % 2) * 0.038), -0.038, 0.016);
      this.wheelV10Group.add(dial);
    }
    this.steeringWheelGroup.add(this.wheelV10Group);

    const v12Rim = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.018, 12, 28), alcantaraMat);
    const v12TopBand = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.0195, 10, 6, 0.22), this.accentMat);
    v12TopBand.rotation.z = Math.PI * 0.5 - 0.11;
    const v12SpokeL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.026, 0.016), chromeMat);
    v12SpokeL.position.set(-0.075, -0.01, -0.004);
    const v12SpokeR = v12SpokeL.clone();
    v12SpokeR.position.x = 0.075;
    const v12SpokeB = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.12, 0.016), chromeMat);
    v12SpokeB.position.set(0, -0.072, -0.004);
    this.wheelV12Group.add(v12Rim, v12TopBand, v12SpokeL, v12SpokeR, v12SpokeB);
    this.steeringWheelGroup.add(this.wheelV12Group);

    const feCore = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.145, 0.024), carbonMat);
    this.wheelFeGroup.add(feCore);
    for (const side of [-1, 1]) {
      const feBar = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.13, 0.028), this.feLedMat);
      feBar.position.set(side * 0.128, 0, 0.012);
      this.wheelFeGroup.add(feBar);
    }
    this.steeringWheelGroup.add(this.wheelFeGroup);

    // (e) GT Flat-Bottom Alcantara Steering Wheel with Red 12-o'clock Marker
    const gtRimTop = new THREE.Mesh(new THREE.TorusGeometry(0.142, 0.018, 10, 22, Math.PI * 1.15), alcantaraMat);
    gtRimTop.rotation.z = -Math.PI * 0.075;
    const gtFlatBot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.028), alcantaraMat);
    gtFlatBot.position.set(0, -0.105, 0);
    const gtTopStripe = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.04, 0.032), gtRedAccentMat);
    gtTopStripe.position.set(0, 0.142, 0);
    const gtSpokeH = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.032, 0.018), chromeMat);
    gtSpokeH.position.set(0, -0.01, -0.004);
    const gtHub = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.022), carbonMat);
    gtHub.position.set(0, 0.01, -0.002);
    this.wheelGtGroup.add(gtRimTop, gtFlatBot, gtTopStripe, gtSpokeH, gtHub);
    this.steeringWheelGroup.add(this.wheelGtGroup);

    for (const side of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.135, 12), alcantaraMat);
      grip.position.set(side * 0.145, -0.008, 0.002);
      this.steeringWheelGroup.add(grip);

      const handGroup = new THREE.Group();
      handGroup.position.set(side * 0.148, -0.012, 0.018);
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.088, 0.036), gloveMat);
      const knuckleStripe = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.018, 0.014), this.accentMat);
      knuckleStripe.position.set(side * 0.004, 0.02, 0.016);
      handGroup.add(palm, knuckleStripe);
      for (let f = 0; f < 4; f++) {
        const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.026, 4, 6), gloveMat);
        finger.rotation.x = Math.PI * 0.5;
        finger.position.set(side * -0.012, 0.026 - f * 0.018, -0.016);
        handGroup.add(finger);
      }
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.028, 4, 6), gloveMat);
      thumb.rotation.z = side * 0.72;
      thumb.position.set(side * -0.022, 0.038, 0.015);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.030, 0.055, 10), this.primaryMat);
      cuff.rotation.x = Math.PI * 0.42;
      cuff.position.set(0, -0.032, 0.038);
      handGroup.add(thumb, cuff);
      this.steeringWheelGroup.add(handGroup);
    }

    const oledMat = new THREE.MeshBasicMaterial({ map: this.oledTex });
    this.ownedMaterials.push(oledMat);
    this.oledMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.174, 0.087), oledMat);
    this.oledMesh.position.set(0, 0.016, 0.0135);
    this.steeringWheelGroup.add(this.oledMesh);
    this.root.add(this.steeringWheelGroup);

    const forearmGeo = new THREE.CylinderGeometry(0.028, 0.034, 1, 10);
    this.leftForearm = new THREE.Mesh(forearmGeo, this.primaryMat);
    this.rightForearm = new THREE.Mesh(forearmGeo, this.primaryMat);
    this.root.add(this.leftForearm, this.rightForearm);

    // === 5. CONTOURED AIRFOIL FRONT WINGS (ALL 4 ERAS INSIDE frontWingGroup) ===
    // (a) AF26 Swept Multi-Element Active Aero Front Wing
    const fwMain = cast(new THREE.Mesh(createSweptAirfoilGeo(1.94, 0.34, 0.24, 0.036, 0.14, -0.012, 0.014), carbonMat));
    fwMain.position.set(0, -0.095, -2.58);
    const fwLowerFlap = cast(new THREE.Mesh(createSweptAirfoilGeo(1.88, 0.22, 0.16, 0.026, 0.13, 0.008, 0.02), this.secondaryMat));
    fwLowerFlap.position.set(0, -0.062, -2.47);
    fwLowerFlap.rotation.x = -0.14;
    this.frontActiveFlap = cast(new THREE.Mesh(createSweptAirfoilGeo(1.84, 0.18, 0.13, 0.024, 0.12, 0.014, 0.022), this.accentMat));
    this.frontActiveFlap.position.set(0, -0.018, -2.38);
    this.frontActiveFlap.rotation.x = -0.32;
    this.frontActiveFlapUpper = cast(new THREE.Mesh(createSweptAirfoilGeo(1.78, 0.14, 0.10, 0.02, 0.11, 0.016, 0.018), this.primaryMat));
    this.frontActiveFlapUpper.position.set(0, 0.03, -2.32);
    this.frontActiveFlapUpper.rotation.x = -0.46;
    this.fwAf26Group.add(fwMain, fwLowerFlap, this.frontActiveFlap, this.frontActiveFlapUpper);

    const af26FrontEpGeo = createEndplateGeo(
      [
        [-0.28, -0.11],
        [0.24, -0.11],
        [0.30, 0.06],
        [0.14, 0.19],
        [-0.14, 0.15],
        [-0.26, 0.02],
      ],
      0.028,
    );
    for (const side of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.14, 0.22), carbonMat);
      pylon.position.set(side * 0.13, -0.03, -2.52);
      const ep = cast(new THREE.Mesh(af26FrontEpGeo, this.primaryMat));
      ep.position.set(side * 0.96, 0.02, -2.38);
      ep.rotation.y = side * -0.06;
      const epTrim = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.028, 0.42), this.accentMat);
      epTrim.position.set(side * 0.96, 0.16, -2.35);
      epTrim.rotation.x = -0.16;
      const footplate = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.014, 0.50), carbonMat);
      footplate.position.set(side * 0.99, -0.095, -2.40);
      const diveOuter = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.014, 0.28), carbonMat);
      diveOuter.position.set(side * 1.00, 0.02, -2.34);
      diveOuter.rotation.x = -0.28;
      diveOuter.rotation.z = side * 0.18;
      const diveInner = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.012, 0.22), this.secondaryMat);
      diveInner.position.set(side * 0.92, 0.09, -2.38);
      diveInner.rotation.x = -0.34;
      this.fwAf26Group.add(pylon, ep, epTrim, footplate, diveOuter, diveInner);
    }
    this.frontWingGroup.add(this.fwAf26Group);

    // (b) Classic V10 (2000s) Curved Spoon Airfoil Front Wing
    const v10Main = cast(new THREE.Mesh(createSweptAirfoilGeo(1.74, 0.30, 0.26, 0.034, 0.04, -0.095, 0.02), carbonMat));
    v10Main.position.set(0, -0.055, -2.62);
    const v10Flap = cast(new THREE.Mesh(createSweptAirfoilGeo(1.66, 0.18, 0.18, 0.024, 0.05, -0.05, 0.02), this.accentMat));
    v10Flap.position.set(0, 0.0, -2.50);
    v10Flap.rotation.x = -0.32;
    this.fwV10Group.add(v10Main, v10Flap);
    const v10EpGeo = createEndplateGeo(
      [
        [-0.24, -0.10],
        [0.24, -0.10],
        [0.26, 0.14],
        [-0.18, 0.14],
      ],
      0.026,
    );
    for (const side of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.24, 0.18), this.primaryMat);
      pylon.position.set(side * 0.11, -0.01, -2.60);
      const ep = cast(new THREE.Mesh(v10EpGeo, this.secondaryMat));
      ep.position.set(side * 0.87, 0.02, -2.55);
      const endFlick = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.018, 0.22), this.accentMat);
      endFlick.position.set(side * 0.91, 0.05, -2.47);
      endFlick.rotation.x = -0.38;
      this.fwV10Group.add(pylon, ep, endFlick);
    }
    this.frontWingGroup.add(this.fwV10Group);

    // (c) Classic V12 (1990s) Wide Dual-Plane Airfoil Front Wing
    const v12Main = cast(new THREE.Mesh(createSweptAirfoilGeo(1.76, 0.32, 0.30, 0.036, 0.02, 0, 0.018), this.primaryMat));
    v12Main.position.set(0, -0.09, -2.58);
    const v12Flap = cast(new THREE.Mesh(createSweptAirfoilGeo(1.74, 0.18, 0.18, 0.026, 0.02, 0, 0.018), this.secondaryMat));
    v12Flap.position.set(0, -0.03, -2.44);
    v12Flap.rotation.x = -0.34;
    this.fwV12Group.add(v12Main, v12Flap);
    const v12EpGeo = createEndplateGeo(
      [
        [-0.25, -0.10],
        [0.24, -0.10],
        [0.24, 0.15],
        [-0.24, 0.13],
      ],
      0.028,
    );
    for (const side of [-1, 1]) {
      const ep = cast(new THREE.Mesh(v12EpGeo, this.accentMat));
      ep.position.set(side * 0.89, 0.02, -2.52);
      this.fwV12Group.add(ep);
    }
    this.frontWingGroup.add(this.fwV12Group);

    // (d) Electric FE Gen3 Delta Chevron Airfoil Front Wing
    const feMain = cast(new THREE.Mesh(createSweptAirfoilGeo(1.76, 0.34, 0.24, 0.032, 0.24, 0.03, 0.014), this.secondaryMat));
    feMain.position.set(0, -0.065, -2.56);
    const feFlap = cast(new THREE.Mesh(createSweptAirfoilGeo(1.66, 0.18, 0.12, 0.022, 0.22, 0.03, 0.016), this.primaryMat));
    feFlap.position.set(0, -0.008, -2.44);
    feFlap.rotation.x = -0.26;
    this.fwFeGroup.add(feMain, feFlap);
    for (const side of [-1, 1]) {
      const leadLed = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.018, 0.024), this.feLedMat);
      leadLed.position.set(side * 0.44, -0.052, -2.56);
      leadLed.rotation.y = side * -0.26;
      const tipFin = cast(new THREE.Mesh(af26FrontEpGeo, this.accentMat));
      tipFin.position.set(side * 0.88, 0.03, -2.30);
      tipFin.rotation.z = side * -0.26;
      this.fwFeGroup.add(leadLed, tipFin);
    }
    this.frontWingGroup.add(this.fwFeGroup);

    const gtSplitter = cast(new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.032, 0.42), carbonMat));
    gtSplitter.position.set(0, -0.145, -2.36);
    const gtSplitterLip = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.018, 0.045), gtRedAccentMat);
    gtSplitterLip.position.set(0, -0.145, -2.565);
    this.fwGtGroup.add(gtSplitter, gtSplitterLip);
    for (const side of [-1, 1]) {
      const canard = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.24), carbonMat);
      canard.position.set(side * 0.90, 0.04, -2.26);
      canard.rotation.x = -0.35;
      canard.rotation.z = side * 0.18;
      this.fwGtGroup.add(canard);
    }
    this.frontWingGroup.add(this.fwGtGroup);
    this.root.add(this.frontWingGroup);

    // Front wing broken carbon stub (shown when detached)
    for (const side of [-1, 1]) {
      const stubPylon = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.085, 0.11), brokenCarbonMat);
      stubPylon.position.set(side * 0.13, -0.055, -2.58);
      stubPylon.rotation.z = side * 0.22;
      stubPylon.rotation.x = 0.25;
      this.frontWingStubGroup.add(stubPylon);
    }
    const stubEdge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.09), brokenCarbonMat);
    stubEdge.position.set(0, -0.06, -2.66);
    stubEdge.rotation.z = 0.08;
    this.frontWingStubGroup.add(stubEdge);
    this.frontWingStubGroup.visible = false;
    this.root.add(this.frontWingStubGroup);

    // === 6. CONTOURED REAR WINGS + TEAM-SPECIFIC PYLONS (ALL 4 ERAS INSIDE rearWingGroup) ===
    this.rwAf26Group.add(this.teamRwPylonGroup);

    const beamLower = cast(new THREE.Mesh(createSweptAirfoilGeo(0.92, 0.20, 0.16, 0.024, 0.05, 0, 0.018), carbonMat));
    beamLower.position.set(0, 0.17, 2.08);
    beamLower.rotation.x = -0.18;
    const beamUpper = cast(new THREE.Mesh(createSweptAirfoilGeo(0.88, 0.18, 0.14, 0.022, 0.05, 0, 0.02), this.secondaryMat));
    beamUpper.position.set(0, 0.255, 2.13);
    beamUpper.rotation.x = -0.32;
    const rwMain = cast(new THREE.Mesh(createSweptAirfoilGeo(1.08, 0.28, 0.25, 0.042, 0.03, -0.025, 0.025), this.secondaryMat));
    rwMain.position.set(0, 0.58, 2.02);
    rwMain.rotation.x = -0.22;
    this.rearActiveFlap = cast(new THREE.Mesh(createSweptAirfoilGeo(1.06, 0.22, 0.20, 0.032, 0.02, -0.02, 0.022), this.accentMat));
    this.rearActiveFlap.position.set(0, 0.72, 2.09);
    this.rearActiveFlap.rotation.x = -0.62;
    this.rwAf26Group.add(beamLower, beamUpper, rwMain, this.rearActiveFlap);

    const af26RearEpGeo = createEndplateGeo(
      [
        [-0.22, -0.30],
        [0.14, -0.24],
        [0.32, 0.18],
        [0.28, 0.30],
        [-0.22, 0.28],
        [-0.26, -0.02],
      ],
      0.03,
    );
    for (const side of [-1, 1]) {
      const ep = cast(new THREE.Mesh(af26RearEpGeo, this.primaryMat));
      ep.position.set(side * 0.54, 0.52, 2.02);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.036, 0.44), this.accentMat);
      trim.position.set(side * 0.54, 0.78, 2.02);
      this.rwAf26Group.add(ep, trim);
      for (let s = 0; s < 3; s++) {
        const slit = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.014, 0.12), darkCavityMat);
        slit.position.set(side * 0.54, 0.56 + s * 0.045, 2.16);
        slit.rotation.x = -0.35;
        this.rwAf26Group.add(slit);
      }
    }
    this.rearWingGroup.add(this.rwAf26Group);

    // (b) Classic V10 Tall High-Downforce Airfoil Rear Wing
    for (const side of [-1, 1]) {
      const p = cast(new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.76, 0.24), carbonMat));
      p.position.set(side * 0.09, 0.44, 1.98);
      this.rwV10Group.add(p);
    }
    const v10RwMain = cast(new THREE.Mesh(createSweptAirfoilGeo(0.86, 0.28, 0.28, 0.038, 0.01, 0, 0.025), this.primaryMat));
    v10RwMain.position.set(0, 0.74, 2.02);
    v10RwMain.rotation.x = -0.28;
    const v10RwUpper = cast(new THREE.Mesh(createSweptAirfoilGeo(0.84, 0.22, 0.22, 0.032, 0.01, 0, 0.024), this.accentMat));
    v10RwUpper.position.set(0, 0.87, 2.08);
    v10RwUpper.rotation.x = -0.52;
    const v10Beam = cast(new THREE.Mesh(createSweptAirfoilGeo(0.84, 0.20, 0.20, 0.026, 0, 0, 0.018), carbonMat));
    v10Beam.position.set(0, 0.22, 2.06);
    this.rwV10Group.add(v10RwMain, v10RwUpper, v10Beam);
    const v10RearEpGeo = createEndplateGeo(
      [
        [-0.24, -0.39],
        [0.24, -0.39],
        [0.24, 0.39],
        [-0.20, 0.39],
      ],
      0.028,
    );
    for (const side of [-1, 1]) {
      const ep = cast(new THREE.Mesh(v10RearEpGeo, this.secondaryMat));
      ep.position.set(side * 0.43, 0.56, 2.02);
      this.rwV10Group.add(ep);
      for (let l = 0; l < 4; l++) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.015, 0.14), this.accentMat);
        louver.position.set(side * 0.43, 0.62 + l * 0.06, 2.12);
        louver.rotation.x = -0.3;
        this.rwV10Group.add(louver);
      }
    }
    this.rearWingGroup.add(this.rwV10Group);

    // (c) Classic V12 Low Wide Flat Retro Airfoil Rear Wing
    const v12Pylon = cast(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.40, 0.24), carbonMat));
    v12Pylon.position.set(0, 0.26, 2.00);
    const v12RwMain = cast(new THREE.Mesh(createSweptAirfoilGeo(1.26, 0.34, 0.34, 0.042, 0, 0, 0.026), this.primaryMat));
    v12RwMain.position.set(0, 0.45, 2.06);
    v12RwMain.rotation.x = -0.24;
    const v12RwFlap = cast(new THREE.Mesh(createSweptAirfoilGeo(1.24, 0.20, 0.20, 0.032, 0, 0, 0.02), this.accentMat));
    v12RwFlap.position.set(0, 0.56, 2.14);
    v12RwFlap.rotation.x = -0.48;
    this.rwV12Group.add(v12Pylon, v12RwMain, v12RwFlap);
    const v12RearEpGeo = createEndplateGeo(
      [
        [-0.29, -0.19],
        [0.29, -0.19],
        [0.29, 0.19],
        [-0.27, 0.19],
      ],
      0.028,
    );
    for (const side of [-1, 1]) {
      const ep = cast(new THREE.Mesh(v12RearEpGeo, this.secondaryMat));
      ep.position.set(side * 0.63, 0.46, 2.08);
      this.rwV12Group.add(ep);
    }
    this.rearWingGroup.add(this.rwV12Group);

    // (d) Electric FE Gen3 Twin Swept Fighter-Jet Shark-Tail Winglets
    const feTailGeo = createEndplateGeo(
      [
        [-0.26, -0.26],
        [0.26, -0.20],
        [0.32, 0.30],
        [-0.08, 0.28],
      ],
      0.032,
    );
    for (const side of [-1, 1]) {
      const tailWing = cast(new THREE.Mesh(feTailGeo, this.secondaryMat));
      tailWing.position.set(side * 0.52, 0.38, 2.04);
      tailWing.rotation.z = side * -0.42;
      tailWing.rotation.y = side * -0.14;
      const tailEdgeLed = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.52, 0.026), this.feLedAccentMat);
      tailEdgeLed.position.set(side * 0.52, 0.38, 2.31);
      tailEdgeLed.rotation.z = side * -0.42;
      const lowerPodWing = cast(new THREE.Mesh(createSweptAirfoilGeo(0.46, 0.24, 0.18, 0.026, 0.08, 0, 0.015), this.primaryMat));
      lowerPodWing.position.set(side * 0.32, 0.16, 2.08);
      lowerPodWing.rotation.z = side * 0.12;
      this.rwFeGroup.add(tailWing, tailEdgeLed, lowerPodWing);
    }
    this.rearWingGroup.add(this.rwFeGroup);

    const gtWingBlade = cast(new THREE.Mesh(createSweptAirfoilGeo(1.74, 0.28, 0.24, 0.034, 0.04, 0, 0.02), carbonMat));
    gtWingBlade.position.set(0, 0.72, 2.02);
    gtWingBlade.rotation.x = -0.16;
    this.rwGtGroup.add(gtWingBlade);
    for (const side of [-1, 1]) {
      const gtStanchion = cast(new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.26, 0.16), carbonMat));
      gtStanchion.position.set(side * 0.42, 0.59, 1.98);
      const gtEp = cast(new THREE.Mesh(createEndplateGeo([[-0.18, -0.09], [0.18, -0.09], [0.18, 0.12], [-0.14, 0.12]], 0.026), gtRedAccentMat));
      gtEp.position.set(side * 0.87, 0.72, 2.02);
      this.rwGtGroup.add(gtStanchion, gtEp);
    }
    this.rearWingGroup.add(this.rwGtGroup);
    this.root.add(this.rearWingGroup);

    // Rear wing broken stub (shown when detached)
    for (const side of [-1, 1]) {
      const stump = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.16, 0.14), brokenCarbonMat);
      stump.position.set(side * 0.085, 0.17, 1.98);
      stump.rotation.x = -0.22;
      stump.rotation.z = side * -0.18;
      this.rearWingStubGroup.add(stump);
    }
    this.rearWingStubGroup.visible = false;
    this.root.add(this.rearWingStubGroup);

    // === 7. ARTICULATED SUSPENSION WISHBONES & PUSHRODS ===
    const linkGeo = new THREE.BoxGeometry(0.032, 1, 0.016);
    const rodGeo = new THREE.CylinderGeometry(0.009, 0.009, 1, 6);

    for (let i = 0; i < 4; i++) {
      const w = CAR_SPEC_2026.wheels[i];
      const sign = w.isLeft ? -1 : 1;
      const cX = w.isFront ? sign * 0.24 : sign * 0.19;
      const outerX = -sign * 0.13;

      const upperFrontMesh = new THREE.Mesh(linkGeo, carbonMat);
      const upperRearMesh = new THREE.Mesh(linkGeo, carbonMat);
      const lowerFrontMesh = new THREE.Mesh(linkGeo, carbonMat);
      const lowerRearMesh = new THREE.Mesh(linkGeo, carbonMat);
      const pushrodMesh = new THREE.Mesh(rodGeo, carbonMat);
      const trackRodMesh = w.isFront ? new THREE.Mesh(rodGeo, titaniumMat) : null;

      this.root.add(upperFrontMesh, upperRearMesh, lowerFrontMesh, lowerRearMesh, pushrodMesh);
      this.formulaOnlyParts.push(upperFrontMesh, upperRearMesh, lowerFrontMesh, lowerRearMesh, pushrodMesh);
      if (trackRodMesh) {
        this.root.add(trackRodMesh);
        this.formulaOnlyParts.push(trackRodMesh);
      }

      this.suspensionRigs.push({
        isFront: w.isFront,
        isLeft: w.isLeft,
        upperFrontChassis: new THREE.Vector3(cX, 0.145, w.mount.z - 0.17),
        upperRearChassis: new THREE.Vector3(cX, 0.155, w.mount.z + 0.19),
        lowerFrontChassis: new THREE.Vector3(cX, -0.055, w.mount.z - 0.16),
        lowerRearChassis: new THREE.Vector3(cX, -0.055, w.mount.z + 0.18),
        pushrodChassis: new THREE.Vector3(cX - sign * 0.01, 0.215, w.mount.z - 0.02),
        trackRodChassis: w.isFront ? new THREE.Vector3(cX, 0.04, w.mount.z - 0.12) : null,
        upperOuterLocal: new THREE.Vector3(outerX, 0.125, 0),
        lowerOuterLocal: new THREE.Vector3(outerX, -0.085, 0),
        pushrodOuterLocal: new THREE.Vector3(outerX, -0.065, -0.02),
        trackRodOuterLocal: w.isFront ? new THREE.Vector3(outerX + sign * 0.01, 0.015, -0.095) : null,
        upperFrontMesh,
        upperRearMesh,
        lowerFrontMesh,
        lowerRearMesh,
        pushrodMesh,
        trackRodMesh,
      });
    }

    // === 8. 4 DETAILED WHEELS (APEX SPORT Sidewalls, 10-Spoke Machined Rims, Brake Calipers & Shrouds) ===
    const wheelR = CAR_SPEC_2026.wheelRadius;
    const wheelW = CAR_SPEC_2026.wheelWidth;

    for (let i = 0; i < 4; i++) {
      const wSpec = CAR_SPEC_2026.wheels[i];
      const sign = wSpec.isLeft ? -1 : 1;
      const width = wSpec.isFront ? wheelW * 0.94 : wheelW * 1.15;

      const pivot = new THREE.Group();
      pivot.position.set(wSpec.mount.x, wSpec.mount.y - CAR_SPEC_2026.suspension.restLength * 0.5, wSpec.mount.z);

      const assembly = new THREE.Group();

      // Inner carbon brake duct & sculpted 6-piston colored caliper
      const duct = new THREE.Mesh(new THREE.CylinderGeometry(wheelR * 0.56, wheelR * 0.56, 0.08, 16), carbonMat);
      duct.rotation.z = Math.PI * 0.5;
      duct.position.x = -sign * (width * 0.42);
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.17, 0.10), this.accentMat);
      caliper.position.set(sign * (width * 0.14), 0.05, 0.11);
      assembly.add(duct, caliper);

      const discGeo = new THREE.CylinderGeometry(wheelR * 0.47, wheelR * 0.47, 0.036, 22);
      discGeo.rotateZ(Math.PI * 0.5);
      const discBase = new THREE.Mesh(discGeo, discSteelMat);
      discBase.position.x = -sign * (width * 0.10);
      assembly.add(discBase);

      const glowGeo = new THREE.CylinderGeometry(wheelR * 0.48, wheelR * 0.48, 0.044, 22);
      glowGeo.rotateZ(Math.PI * 0.5);
      const brakeGlowDisc = new THREE.Mesh(glowGeo, this.brakeGlowMat);
      brakeGlowDisc.position.x = -sign * (width * 0.10);
      assembly.add(brakeGlowDisc);

      // AF26 Aero Wheel Eyebrow (front only)
      if (wSpec.isFront) {
        const brow = new THREE.Mesh(
          new THREE.CylinderGeometry(wheelR + 0.045, wheelR + 0.045, 0.19, 14, 1, true, 0, Math.PI * 0.56),
          doubleCarbonMat,
        );
        brow.rotation.z = Math.PI * 0.5;
        brow.rotation.x = Math.PI * 0.18;
        brow.position.set(-sign * (width * 0.35), 0.02, 0.0);
        assembly.add(brow);
        this.af26WheelBrows.push(brow);
      }

      // Electric FE Gen3 Aerodynamic Wheel-Arch Shroud / Fender
      const shroudGroup = new THREE.Group();
      const shroudShell = cast(
        new THREE.Mesh(
          new THREE.CylinderGeometry(
            wheelR + 0.042,
            wheelR + 0.042,
            width + 0.065,
            18,
            1,
            true,
            Math.PI * 0.02,
            Math.PI * 0.96,
          ),
          doubleCarbonMat,
        ),
      );
      shroudShell.rotation.z = Math.PI * 0.5;
      shroudGroup.add(shroudShell);

      const fenderCap = cast(new THREE.Mesh(new THREE.BoxGeometry(width + 0.055, 0.04, wheelR * 1.48), this.primaryMat));
      fenderCap.position.set(0, wheelR + 0.042, 0);
      const archLed = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, wheelR * 1.42), this.feLedMat);
      archLed.position.set(sign * (width * 0.5 + 0.026), wheelR + 0.04, 0);
      const shroudSide = cast(new THREE.Mesh(new THREE.CircleGeometry(wheelR + 0.038, 18, 0, Math.PI), this.secondaryMat));
      shroudSide.position.x = sign * (width * 0.5 + 0.032);
      shroudSide.rotation.y = sign * Math.PI * 0.5;
      shroudGroup.add(fenderCap, archLed, shroudSide);
      assembly.add(shroudGroup);
      this.feWheelShrouds.push(shroudGroup);

      // Spinning wheel & sculpted tire
      const spinner = new THREE.Group();
      const tireMesh = cast(new THREE.Mesh(getTireLatheGeometry(wheelR, width, wSpec.isFront), this.tireMat));
      spinner.add(tireMesh);

      // Deep concave alloy rim barrel + machined silver outer rim lip
      const rimBarrelGeo = new THREE.CylinderGeometry(wheelR * 0.61, wheelR * 0.61, width * 0.78, 24, 1, true);
      rimBarrelGeo.rotateZ(Math.PI * 0.5);
      spinner.add(new THREE.Mesh(rimBarrelGeo, doubleCarbonMat));

      const rimLipGeo = new THREE.TorusGeometry(wheelR * 0.625, 0.013, 8, 32);
      rimLipGeo.rotateY(Math.PI * 0.5);
      const rimLip = new THREE.Mesh(rimLipGeo, rimLipMat);
      rimLip.position.x = sign * (width * 0.44);
      spinner.add(rimLip);

      // 10 machined alloy spoke blades (5 paired Y-spokes showing brake disc & caliper!)
      for (let sp = 0; sp < 10; sp++) {
        const angle = (sp / 10) * Math.PI * 2;
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.024, wheelR * 0.58, 0.022), rimMat);
        spoke.position.x = sign * (width * 0.34);
        spoke.position.y = Math.cos(angle) * (wheelR * 0.30);
        spoke.position.z = Math.sin(angle) * (wheelR * 0.30);
        spoke.rotation.x = -angle;
        spinner.add(spoke);

        // Bright machined spoke face highlight
        const face = new THREE.Mesh(new THREE.BoxGeometry(0.008, wheelR * 0.54, 0.010), rimLipMat);
        face.position.x = sign * (width * 0.355);
        face.position.y = Math.cos(angle) * (wheelR * 0.30);
        face.position.z = Math.sin(angle) * (wheelR * 0.30);
        face.rotation.x = -angle;
        spinner.add(face);
      }

      // High-res APEX SPORT tire sidewall decal + compound ring
      const decalGeo = new THREE.PlaneGeometry(wheelR * 1.98, wheelR * 1.98);
      const sidewallDecal = new THREE.Mesh(decalGeo, this.sidewallMat);
      sidewallDecal.position.x = sign * (width * 0.5 + 0.014);
      sidewallDecal.rotation.y = sign * Math.PI * 0.5;
      spinner.add(sidewallDecal);
      this.wheelSidewallDecals.push(sidewallDecal);

      // Center-lock anodized wheel nut
      const nutGeo = new THREE.CylinderGeometry(0.048, 0.058, 0.14, 6);
      nutGeo.rotateZ(Math.PI * 0.5);
      const nut = new THREE.Mesh(nutGeo, this.primaryMat);
      nut.position.x = sign * (width * 0.36);
      spinner.add(nut);

      assembly.add(spinner);
      pivot.add(assembly);

      // Broken wheel hub stub
      const stub = new THREE.Group();
      const axleStub = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.052, 0.16, 10), titaniumMat);
      axleStub.rotation.z = Math.PI * 0.5;
      axleStub.position.x = -sign * 0.10;
      const scrapDuct = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.15), brokenCarbonMat);
      scrapDuct.position.set(-sign * 0.13, -0.02, 0.02);
      scrapDuct.rotation.z = sign * 0.35;
      scrapDuct.rotation.x = 0.25;
      stub.add(axleStub, scrapDuct);
      stub.visible = false;
      pivot.add(stub);

      this.root.add(pivot);
      this.wheelPivots.push(pivot);
      this.wheelSpinners.push(spinner);
      this.wheelAssemblies.push(assembly);
      this.wheelBrokenStubs.push(stub);
    }

    this.rebuildTeamAeroPackage(team.id);
    this.setVehicleClass(vehicleClass);
    this.updateArticulatedLinks([false, false, false, false]);

    // Group procedural exterior meshes so real GLB models swap in/out with one visibility toggle
    const keepAtRoot = new Set<THREE.Object3D>([
      this.contactShadowMesh,
      this.steeringWheelGroup,
      this.leftForearm,
      this.rightForearm,
    ]);
    for (const child of [...this.root.children]) {
      if (!keepAtRoot.has(child)) {
        this.proceduralGroup.add(child);
      }
    }
    this.root.add(this.proceduralGroup);
    this.root.add(this.glbContainerGroup);

    // Mount flashing amber/green roof LED lightbar flush on top of real SLS roof lightbar pod
    const slsHousing = new THREE.Mesh(new THREE.BoxGeometry(0.90, 0.062, 0.18), this.sharedCarbonMat);
    slsHousing.position.set(0, 1.105, 0.52);
    this.slsGlbLightbarGroup.add(slsHousing);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.14), this.sharedTitaniumMat);
      foot.position.set(side * 0.34, 1.07, 0.52);
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.052, 0.20), this.gtAmberLedMats[i]);
      pod.position.set(side * 0.30, 1.105, 0.52);
      this.slsGlbLightbarGroup.add(foot, pod);
    }
    const slsGreenPod = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.052, 0.20), this.gtGreenLedMat);
    slsGreenPod.position.set(0, 1.105, 0.52);
    this.slsGlbLightbarGroup.add(slsGreenPod);
    this.slsGlbLightbarGroup.visible = false;
    this.glbContainerGroup.add(this.slsGlbLightbarGroup);

    // Load real 3D Formula Steering Wheel (VolanteF1.fbx) asynchronously once & mount behind OLED bezel
    this.fbxWheelGroup.position.set(0, 0.0, -0.018);
    this.fbxWheelGroup.visible = false;
    this.steeringWheelGroup.add(this.fbxWheelGroup);
    void loadFormulaSteeringWheel().then((wheel) => {
      if (this.disposed || !wheel) return;
      this.fbxWheelGroup.add(wheel);
      this.fbxWheelLoaded = true;
      this.syncWheelVisuals();
    });

    this.refreshGlbModel();
  }

  private syncWheelVisuals(): void {
    const useFbx =
      this.fbxWheelLoaded &&
      this.vehicleClass !== 'safety_gt' &&
      this.vehicleClass !== 'classic_v12';
    this.fbxWheelGroup.visible = useFbx;
    if (useFbx) {
      this.wheelAf26Group.visible = false;
      this.wheelV10Group.visible = false;
      this.wheelFeGroup.visible = false;
      this.shiftLedBezelGroup.visible = false;
      // Place live 512x256 OLED clearly in front of the recessed FBX wheel screen face
      this.oledMesh.position.set(0, 0.020, 0.044);
      this.oledMesh.scale.set(0.74, 0.74, 1);
    }
  }

  public hasActiveGlb(): boolean {
    return this.activeGlbRig !== null;
  }

  private syncGlbVisibility(): void {
    const showGlb = this.activeGlbRig !== null;
    this.proceduralGroup.visible = !showGlb;
    this.glbContainerGroup.visible = showGlb;
    this.slsGlbLightbarGroup.visible = showGlb && this.activeGlbKey === 'car_sls_safety.glb';
    // Keep our live 512x256 OLED steering wheel + gloved hands visible in Cockpit view even on GLB cars
    const showWheel = !showGlb || this.isCockpitView;
    this.steeringWheelGroup.visible = showWheel;
    this.leftForearm.visible = showWheel;
    this.rightForearm.visible = showWheel;
    if (this.activeGlbRig) {
      for (const hn of this.activeGlbRig.helmetNodes) {
        hn.visible = !this.isCockpitView;
      }
    }
  }

  private clearActiveGlb(): void {
    if (this.activeGlbRig) {
      this.glbContainerGroup.remove(this.activeGlbRig.root);
      this.activeGlbRig = null;
    }
    this.activeGlbKey = null;
    this.syncGlbVisibility();
  }

  private refreshGlbModel(): void {
    const desiredKey = resolveGlbModelKey(this.vehicleClass, this.currentTeamId);
    if (desiredKey === this.activeGlbKey && (desiredKey === null || this.activeGlbRig !== null)) {
      this.syncGlbVisibility();
      return;
    }

    const token = ++this.glbRequestToken;
    if (!desiredKey) {
      this.clearActiveGlb();
      return;
    }

    // Keep previous procedural/GLB visible until new articulated GLB finishes decoding
    this.activeGlbKey = desiredKey;
    void loadArticulatedGlbCar(desiredKey).then((rig) => {
      if (this.disposed || token !== this.glbRequestToken) return;
      if (!rig) {
        this.clearActiveGlb();
        return;
      }

      if (this.activeGlbRig) {
        this.glbContainerGroup.remove(this.activeGlbRig.root);
      }

      if (this.isGhost && this.ghostMat) {
        rig.root.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.material = this.ghostMat!;
            m.castShadow = false;
            m.receiveShadow = false;
          }
        });
      }

      this.activeGlbRig = rig;
      this.glbContainerGroup.add(rig.root);
      this.syncGlbVisibility();
    });
  }

  private clearAndDisposeGroup(group: THREE.Group): void {
    const toRemove = [...group.children];
    for (const child of toRemove) {
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      group.remove(child);
    }
  }

  /** Builds one of 10 distinct 3D Team Aero Packages (sidepods, airbox, wing pylons, appendages, GT trim). */
  private rebuildTeamAeroPackage(teamId: string): void {
    if (this.currentTeamId === teamId) return;
    this.currentTeamId = teamId;
    const pkg = TEAM_AERO_PACKAGES[teamId] ?? DEFAULT_TEAM_AERO;

    this.clearAndDisposeGroup(this.teamAf26AeroGroup);
    this.clearAndDisposeGroup(this.teamRwPylonGroup);
    this.clearAndDisposeGroup(this.teamAirboxGroup);
    this.clearAndDisposeGroup(this.teamGtTrimGroup);

    const carbonMat = this.sharedCarbonMat;
    const darkMat = this.sharedDarkCavityMat;
    const tiMat = this.sharedTitaniumMat;
    const cast = <T extends THREE.Object3D>(obj: T): T => {
      obj.traverse((ch) => {
        if ((ch as THREE.Mesh).isMesh) {
          ch.castShadow = !this.isGhost;
          ch.receiveShadow = !this.isGhost;
        }
      });
      return obj;
    };

    // 1. DISTINCT 3D SIDEPOD SILHOUETTES (10 completely different sculpted concepts!)
    for (const side of [-1, 1]) {
      let stations: LoftStation[];
      let inletW = 0.34;
      let inletH = 0.14;
      let inletY = 0.148;
      let inletX = side * 0.45;

      switch (pkg.sidepodStyle) {
        case 'zeropod':
          // Ultra-slim vertical Mercedes-style zero-pod tightly hugging monocoque
          stations = [
            { z: -0.36, yBottom: 0.02, yTop: 0.25, halfWidth: 0.095, offsetX: side * 0.34, crownPow: 2.6, lowerPow: 2.4, lowerPinch: 0.72 },
            { z: -0.05, yBottom: -0.06, yTop: 0.28, halfWidth: 0.125, offsetX: side * 0.37, crownPow: 2.6, lowerPow: 2.2, lowerPinch: 0.65 },
            { z: 0.48, yBottom: -0.08, yTop: 0.24, halfWidth: 0.12, offsetX: side * 0.35, crownPow: 2.4, lowerPow: 2.2, lowerPinch: 0.68 },
            { z: 1.15, yBottom: -0.08, yTop: 0.14, halfWidth: 0.09, offsetX: side * 0.26, crownPow: 2.2, lowerPow: 2.2, lowerPinch: 0.78 },
          ];
          inletW = 0.14;
          inletH = 0.22;
          inletX = side * 0.34;
          inletY = 0.14;
          // Tall vertical side cooling gills
          for (let g = 0; g < 6; g++) {
            const vGill = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.14, 0.036), darkMat);
            vGill.position.set(side * 0.46, 0.13, 0.08 + g * 0.12);
            this.teamAf26AeroGroup.add(vGill);
          }
          break;
        case 'bathtub':
          // Wide sculpted Ferrari-style inwash bathtub sidepods
          stations = [
            { z: -0.44, yBottom: 0.04, yTop: 0.24, halfWidth: 0.23, offsetX: side * 0.48, crownPow: 3.1, lowerPow: 2.0, lowerPinch: 0.48, innerFlat: 0.55, sideSign: side },
            { z: -0.14, yBottom: -0.04, yTop: 0.31, halfWidth: 0.34, offsetX: side * 0.54, crownPow: 3.2, lowerPow: 2.0, lowerPinch: 0.44, innerFlat: 0.55, sideSign: side },
            { z: 0.36, yBottom: -0.08, yTop: 0.30, halfWidth: 0.33, offsetX: side * 0.53, crownPow: 3.0, lowerPow: 2.1, lowerPinch: 0.52, innerFlat: 0.5, sideSign: side },
            { z: 0.96, yBottom: -0.085, yTop: 0.21, halfWidth: 0.24, offsetX: side * 0.42, crownPow: 2.6, lowerPow: 2.2, lowerPinch: 0.65 },
            { z: 1.54, yBottom: -0.08, yTop: 0.12, halfWidth: 0.12, offsetX: side * 0.24, crownPow: 2.2, lowerPow: 2.2, lowerPinch: 0.78 },
          ];
          inletW = 0.42;
          inletH = 0.13;
          inletX = side * 0.50;
          // Recessed dark bathtub cooling gully on top
          const gully = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.92), darkMat);
          gully.position.set(side * 0.52, 0.30, 0.30);
          gully.rotation.x = 0.08;
          this.teamAf26AeroGroup.add(gully);
          break;
        case 'stealth':
          // Angular faceted stealth cannon shoulders
          stations = [
            { z: -0.46, yBottom: 0.02, yTop: 0.24, halfWidth: 0.22, offsetX: side * 0.48, crownPow: 4.8, lowerPow: 4.2, lowerPinch: 0.55 },
            { z: -0.06, yBottom: -0.05, yTop: 0.32, halfWidth: 0.30, offsetX: side * 0.53, crownPow: 4.8, lowerPow: 4.2, lowerPinch: 0.50 },
            { z: 0.62, yBottom: -0.08, yTop: 0.29, halfWidth: 0.28, offsetX: side * 0.48, crownPow: 4.6, lowerPow: 4.0, lowerPinch: 0.62 },
            { z: 1.48, yBottom: -0.08, yTop: 0.19, halfWidth: 0.15, offsetX: side * 0.30, crownPow: 4.4, lowerPow: 3.8, lowerPinch: 0.74 },
          ];
          // Twin high dorsal stealth cannon blisters
          const cannon = cast(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 1.38), this.secondaryMat));
          cannon.position.set(side * 0.38, 0.32, 0.54);
          cannon.rotation.x = 0.09;
          this.teamAf26AeroGroup.add(cannon);
          break;
        case 'undercut':
          // Deep extreme undercut Red Bull-style water-slide channel
          stations = [
            { z: -0.46, yBottom: 0.11, yTop: 0.25, halfWidth: 0.23, offsetX: side * 0.48, crownPow: 2.8, lowerPow: 1.8, lowerPinch: 0.30, innerFlat: 0.6, sideSign: side },
            { z: -0.16, yBottom: 0.02, yTop: 0.28, halfWidth: 0.32, offsetX: side * 0.52, crownPow: 2.8, lowerPow: 1.8, lowerPinch: 0.32, innerFlat: 0.6, sideSign: side },
            { z: 0.42, yBottom: -0.075, yTop: 0.22, halfWidth: 0.29, offsetX: side * 0.49, crownPow: 2.5, lowerPow: 2.0, lowerPinch: 0.48 },
            { z: 1.18, yBottom: -0.085, yTop: 0.12, halfWidth: 0.20, offsetX: side * 0.34, crownPow: 2.2, lowerPow: 2.2, lowerPinch: 0.70 },
          ];
          inletW = 0.42;
          inletH = 0.085;
          inletY = 0.20;
          inletX = side * 0.49;
          const flick = cast(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.022, 0.46), this.accentMat));
          flick.position.set(side * 0.68, 0.03, -0.34);
          flick.rotation.z = side * 0.35;
          this.teamAf26AeroGroup.add(flick);
          break;
        case 'cannon':
          // Wide muscular bazooka shoulder cannons stretching to rear suspension
          stations = [
            { z: -0.42, yBottom: 0.03, yTop: 0.26, halfWidth: 0.22, offsetX: side * 0.47, crownPow: 2.4, lowerPow: 2.2, lowerPinch: 0.52 },
            { z: 0.08, yBottom: -0.07, yTop: 0.34, halfWidth: 0.32, offsetX: side * 0.53, crownPow: 2.2, lowerPow: 2.1, lowerPinch: 0.50 },
            { z: 0.85, yBottom: -0.08, yTop: 0.32, halfWidth: 0.28, offsetX: side * 0.46, crownPow: 2.1, lowerPow: 2.2, lowerPinch: 0.62 },
            { z: 1.68, yBottom: -0.07, yTop: 0.24, halfWidth: 0.15, offsetX: side * 0.28, crownPow: 2.0, lowerPow: 2.2, lowerPinch: 0.74 },
          ];
          const tube = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.115, 1.38, 14), this.accentMat));
          tube.rotation.x = Math.PI * 0.5;
          tube.position.set(side * 0.36, 0.33, 0.82);
          this.teamAf26AeroGroup.add(tube);
          break;
        case 'chimney':
          // High-waisted pods + tall vertical twin cooling chimney stacks!
          stations = [
            { z: -0.42, yBottom: 0.03, yTop: 0.28, halfWidth: 0.22, offsetX: side * 0.48, crownPow: 3.4, lowerPow: 2.4, lowerPinch: 0.55 },
            { z: 0.12, yBottom: -0.07, yTop: 0.33, halfWidth: 0.30, offsetX: side * 0.51, crownPow: 3.4, lowerPow: 2.4, lowerPinch: 0.56 },
            { z: 0.78, yBottom: -0.08, yTop: 0.26, halfWidth: 0.24, offsetX: side * 0.42, crownPow: 3.0, lowerPow: 2.4, lowerPinch: 0.68 },
            { z: 1.48, yBottom: -0.08, yTop: 0.14, halfWidth: 0.12, offsetX: side * 0.24, crownPow: 2.4, lowerPow: 2.2, lowerPinch: 0.78 },
          ];
          for (let c = 0; c < 2; c++) {
            const stack = cast(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.18, 0.22), this.secondaryMat));
            stack.position.set(side * 0.46, 0.37, 0.12 + c * 0.34);
            const hole = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.16), darkMat);
            hole.position.set(side * 0.46, 0.462, 0.12 + c * 0.34);
            this.teamAf26AeroGroup.add(stack, hole);
          }
          break;
        case 'twintunnel':
          // Bi-deck twin-tunnel sidepod + elevated upper aero bridge wing!
          stations = [
            { z: -0.42, yBottom: -0.04, yTop: 0.17, halfWidth: 0.24, offsetX: side * 0.49, crownPow: 2.8, lowerPow: 2.4, lowerPinch: 0.65 },
            { z: 0.16, yBottom: -0.08, yTop: 0.19, halfWidth: 0.29, offsetX: side * 0.51, crownPow: 2.8, lowerPow: 2.4, lowerPinch: 0.62 },
            { z: 0.92, yBottom: -0.08, yTop: 0.14, halfWidth: 0.21, offsetX: side * 0.38, crownPow: 2.4, lowerPow: 2.4, lowerPinch: 0.72 },
            { z: 1.52, yBottom: -0.08, yTop: 0.09, halfWidth: 0.11, offsetX: side * 0.22, crownPow: 2.0, lowerPow: 2.2, lowerPinch: 0.78 },
          ];
          const bridge = cast(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.028, 1.18), this.accentMat));
          bridge.position.set(side * 0.49, 0.28, 0.18);
          bridge.rotation.x = 0.06;
          const strut = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.12, 0.42), carbonMat);
          strut.position.set(side * 0.62, 0.22, 0.10);
          this.teamAf26AeroGroup.add(bridge, strut);
          inletH = 0.11;
          inletY = 0.08;
          break;
        case 'torpedo':
          // Sleek rounded torpedo cigar pods
          stations = [
            { z: -0.44, yBottom: 0.03, yTop: 0.22, halfWidth: 0.18, offsetX: side * 0.44, crownPow: 1.7, lowerPow: 1.7, lowerPinch: 0.78 },
            { z: 0.04, yBottom: -0.06, yTop: 0.27, halfWidth: 0.24, offsetX: side * 0.47, crownPow: 1.7, lowerPow: 1.7, lowerPinch: 0.75 },
            { z: 0.78, yBottom: -0.08, yTop: 0.21, halfWidth: 0.18, offsetX: side * 0.39, crownPow: 1.7, lowerPow: 1.8, lowerPinch: 0.78 },
            { z: 1.62, yBottom: -0.07, yTop: 0.11, halfWidth: 0.08, offsetX: side * 0.20, crownPow: 1.7, lowerPow: 1.8, lowerPinch: 0.85 },
          ];
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.04, 1.48), this.accentMat);
          rib.position.set(side * 0.48, 0.27, 0.28);
          rib.rotation.x = 0.07;
          this.teamAf26AeroGroup.add(rib);
          break;
        case 'bullet':
          // Compact narrow bullet pods exposing huge floor deck
          stations = [
            { z: -0.34, yBottom: 0.02, yTop: 0.20, halfWidth: 0.14, offsetX: side * 0.40, crownPow: 2.0, lowerPow: 2.0, lowerPinch: 0.70 },
            { z: 0.12, yBottom: -0.06, yTop: 0.23, halfWidth: 0.17, offsetX: side * 0.42, crownPow: 2.0, lowerPow: 2.0, lowerPinch: 0.68 },
            { z: 0.82, yBottom: -0.08, yTop: 0.16, halfWidth: 0.13, offsetX: side * 0.32, crownPow: 2.0, lowerPow: 2.0, lowerPinch: 0.74 },
            { z: 1.38, yBottom: -0.08, yTop: 0.08, halfWidth: 0.08, offsetX: side * 0.20, crownPow: 2.0, lowerPow: 2.0, lowerPinch: 0.82 },
          ];
          inletW = 0.22;
          inletH = 0.12;
          inletX = side * 0.40;
          break;
        case 'downwash':
        default:
          // Steep downwash ramp sidepods dropping sharply toward diffuser
          stations = [
            { z: -0.44, yBottom: 0.05, yTop: 0.25, halfWidth: 0.21, offsetX: side * 0.45, crownPow: 2.7, lowerPow: 2.2, lowerPinch: 0.52, innerFlat: 0.65, sideSign: side },
            { z: -0.20, yBottom: -0.03, yTop: 0.29, halfWidth: 0.29, offsetX: side * 0.50, crownPow: 2.7, lowerPow: 2.0, lowerPinch: 0.44, innerFlat: 0.65, sideSign: side },
            { z: 0.20, yBottom: -0.075, yTop: 0.26, halfWidth: 0.30, offsetX: side * 0.51, crownPow: 2.6, lowerPow: 2.1, lowerPinch: 0.52, innerFlat: 0.6, sideSign: side },
            { z: 0.72, yBottom: -0.085, yTop: 0.15, halfWidth: 0.26, offsetX: side * 0.45, crownPow: 2.4, lowerPow: 2.2, lowerPinch: 0.64 },
            { z: 1.48, yBottom: -0.08, yTop: 0.08, halfWidth: 0.12, offsetX: side * 0.24, crownPow: 2.0, lowerPow: 2.2, lowerPinch: 0.78 },
          ];
          break;
      }

      const podGeo = createLoftedBody(stations, 18);
      this.teamAf26AeroGroup.add(cast(new THREE.Mesh(podGeo, this.liveryMat)));

      // Matching team intake frame & recessed dark mouth
      const inletZ = stations[0].z + 0.02;
      const scoopFrame = cast(new THREE.Mesh(new THREE.BoxGeometry(inletW + 0.05, inletH + 0.04, 0.08), carbonMat));
      scoopFrame.position.set(inletX, inletY, inletZ);
      const scoopHole = new THREE.Mesh(new THREE.BoxGeometry(inletW, inletH, 0.086), darkMat);
      scoopHole.position.set(inletX, inletY, inletZ - 0.008);
      const scoopVane = new THREE.Mesh(new THREE.BoxGeometry(inletW + 0.02, 0.014, 0.11), this.accentMat);
      scoopVane.position.set(inletX, inletY, inletZ - 0.015);
      this.teamAf26AeroGroup.add(scoopFrame, scoopHole, scoopVane);

      // Optional Signature Team Appendages
      if (pkg.vikingHorns) {
        const horn = cast(new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.20, 0.22), this.accentMat));
        horn.position.set(side * 0.28, 0.46, -0.08);
        horn.rotation.z = side * 0.36;
        const hornTip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.16), carbonMat);
        hornTip.position.set(side * 0.34, 0.56, -0.08);
        this.teamAf26AeroGroup.add(horn, hornTip);
      }

      if (pkg.haloWinglets) {
        const hw = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.016, 0.18), this.accentMat);
        hw.position.set(side * 0.34, 0.59, -0.22);
        hw.rotation.z = side * -0.18;
        hw.rotation.y = side * -0.22;
        this.teamAf26AeroGroup.add(hw);
      }

      if (pkg.floorSawtooth) {
        for (let k = 0; k < 5; k++) {
          const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.016, 0.09), this.accentMat);
          tooth.position.set(side * 0.81, -0.10, -0.15 + k * 0.26);
          tooth.rotation.y = side * 0.42;
          this.teamAf26AeroGroup.add(tooth);
        }
      }

      if (pkg.noseWhiskers) {
        const whisker = cast(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.016, 0.14), this.accentMat));
        whisker.position.set(side * 0.27, 0.02, -2.02);
        whisker.rotation.x = -0.22;
        whisker.rotation.z = side * -0.14;
        this.teamAf26AeroGroup.add(whisker);
      }
    }

    // 2. DISTINCT 3D AIRBOX / ROLL-HOOP INTAKE SHAPES
    switch (pkg.airboxStyle) {
      case 'triangle': {
        const cone = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.19, 0.32, 3), this.accentMat));
        cone.rotation.x = Math.PI * 0.5;
        cone.position.set(0, 0.59, 0.20);
        const hole = new THREE.Mesh(new THREE.CircleGeometry(0.08, 3), darkMat);
        hole.position.set(0, 0.59, 0.036);
        hole.rotation.y = Math.PI;
        hole.rotation.z = -Math.PI * 0.5;
        this.teamAirboxGroup.add(cone, hole);
        break;
      }
      case 'oval': {
        const oval = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.14, 0.32, 16), this.accentMat));
        oval.rotation.x = Math.PI * 0.5;
        oval.scale.set(0.68, 1.0, 1.28);
        oval.position.set(0, 0.61, 0.20);
        this.teamAirboxGroup.add(oval);
        break;
      }
      case 'rect_split': {
        const box = cast(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.15, 0.28), this.primaryMat));
        box.position.set(0, 0.58, 0.20);
        const hole = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.10, 0.02), darkMat);
        hole.position.set(0, 0.58, 0.056);
        const divider = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.14, 0.04), this.accentMat);
        divider.position.set(0, 0.58, 0.055);
        this.teamAirboxGroup.add(box, hole, divider);
        break;
      }
      case 'dual_arch': {
        const arch = cast(new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.038, 10, 18, Math.PI), this.accentMat));
        arch.position.set(0, 0.50, 0.12);
        const body = cast(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.24), this.secondaryMat));
        body.position.set(0, 0.57, 0.25);
        this.teamAirboxGroup.add(arch, body);
        break;
      }
      case 'hex_stealth': {
        const hex = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.18, 0.34, 6), this.secondaryMat));
        hex.rotation.x = Math.PI * 0.5;
        hex.position.set(0, 0.60, 0.20);
        const hexHole = new THREE.Mesh(new THREE.CircleGeometry(0.095, 6), darkMat);
        hexHole.position.set(0, 0.60, 0.028);
        hexHole.rotation.y = Math.PI;
        this.teamAirboxGroup.add(hex, hexHole);
        break;
      }
      case 'triple': {
        const base = cast(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.26), this.primaryMat));
        base.position.set(0, 0.58, 0.20);
        for (const ox of [-0.11, 0, 0.11]) {
          const slot = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.095, 0.02), darkMat);
          slot.position.set(ox, 0.58, 0.068);
          this.teamAirboxGroup.add(slot);
        }
        this.teamAirboxGroup.add(base);
        break;
      }
      case 'tall_chimney': {
        const box = cast(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.30), this.accentMat));
        box.position.set(0, 0.62, 0.20);
        const hole = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.18, 0.02), darkMat);
        hole.position.set(0, 0.62, 0.048);
        this.teamAirboxGroup.add(box, hole);
        break;
      }
      case 'twin_nostril': {
        for (const side of [-1, 1]) {
          const pod = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.095, 0.30, 10), this.primaryMat));
          pod.rotation.x = Math.PI * 0.5;
          pod.position.set(side * 0.095, 0.58, 0.20);
          const hole = new THREE.Mesh(new THREE.CircleGeometry(0.055, 10), darkMat);
          hole.position.set(side * 0.095, 0.58, 0.048);
          hole.rotation.y = Math.PI;
          this.teamAirboxGroup.add(pod, hole);
        }
        break;
      }
      case 'wide_crown': {
        const crown = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.30, 8), this.accentMat));
        crown.rotation.x = Math.PI * 0.5;
        crown.scale.set(1.25, 0.85, 1.0);
        crown.position.set(0, 0.60, 0.20);
        this.teamAirboxGroup.add(crown);
        break;
      }
      case 'teardrop':
      default: {
        const airbox = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.32, 18), this.accentMat));
        airbox.rotation.x = Math.PI * 0.5;
        airbox.position.set(0, 0.575, 0.20);
        const airboxHole = new THREE.Mesh(new THREE.CircleGeometry(0.086, 16), darkMat);
        airboxHole.position.set(0, 0.575, 0.039);
        airboxHole.rotation.y = Math.PI;
        this.teamAirboxGroup.add(airbox, airboxHole);
        break;
      }
    }

    // 3. DISTINCT REAR WING PYLON ARCHITECTURES
    if (pkg.pylonStyle === 'monopylon') {
      const mono = cast(new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.58, 0.28), carbonMat));
      mono.position.set(0, 0.34, 1.98);
      this.teamRwPylonGroup.add(mono);
    } else if (pkg.pylonStyle === 'twin_vertical') {
      for (const side of [-1, 1]) {
        const p = cast(new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.56, 0.26), carbonMat));
        p.position.set(side * 0.12, 0.34, 1.98);
        this.teamRwPylonGroup.add(p);
      }
    } else if (pkg.pylonStyle === 'v_angle') {
      for (const side of [-1, 1]) {
        const vPylon = cast(new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.60, 0.24), carbonMat));
        vPylon.position.set(side * 0.13, 0.35, 1.98);
        vPylon.rotation.z = side * -0.22;
        this.teamRwPylonGroup.add(vPylon);
      }
    } else {
      for (const side of [-1, 1]) {
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 0.075, 0.08, 1.88),
          new THREE.Vector3(side * 0.075, 0.36, 1.92),
          new THREE.Vector3(side * 0.075, 0.65, 1.95),
          new THREE.Vector3(side * 0.075, 0.67, 2.08),
          new THREE.Vector3(side * 0.075, 0.60, 2.08),
        ]);
        this.teamRwPylonGroup.add(
          cast(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.018, 8, false), carbonMat)),
        );
      }
    }

    // 4. DISTINCT SHARK-FIN T-WING AERO APPENDAGES
    if (pkg.tWing === 'single') {
      const tw = cast(new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.018, 0.09), this.accentMat));
      tw.position.set(0, 0.56, 1.54);
      this.teamAf26AeroGroup.add(tw);
    } else if (pkg.tWing === 'double') {
      for (const y of [0.51, 0.59]) {
        const tw = cast(new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.016, 0.08), this.accentMat));
        tw.position.set(0, y, 1.54);
        this.teamAf26AeroGroup.add(tw);
      }
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.14, 0.08), carbonMat);
      post.position.set(0, 0.54, 1.54);
      this.teamAf26AeroGroup.add(post);
    } else if (pkg.tWing === 'arch') {
      const arch = cast(new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.014, 8, 20, Math.PI), this.accentMat));
      arch.position.set(0, 0.44, 1.54);
      this.teamAf26AeroGroup.add(arch);
    } else if (pkg.tWing === 'bowtie') {
      for (const side of [-1, 1]) {
        const wing = cast(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.018, 0.11), this.accentMat));
        wing.position.set(side * 0.21, 0.57, 1.54);
        wing.rotation.z = side * 0.20;
        this.teamAf26AeroGroup.add(wing);
      }
    }

    // 5. SUBTLE SAFETY GT TRIM VARIATIONS PER TEAM
    if (pkg.gtTrim === 'hood_scoop') {
      const scoop = cast(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.07, 0.56), this.accentMat));
      scoop.position.set(0, 0.48, -1.24);
      this.teamGtTrimGroup.add(scoop);
    } else if (pkg.gtTrim === 'ducktail') {
      const lip = cast(new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.09, 0.14), this.accentMat));
      lip.position.set(0, 0.49, 2.20);
      lip.rotation.x = -0.35;
      this.teamGtTrimGroup.add(lip);
    } else if (pkg.gtTrim === 'louvers') {
      for (let i = 0; i < 4; i++) {
        const lv = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.02, 0.07), tiMat);
        lv.position.set(0, 0.46 - i * 0.012, -1.48 + i * 0.16);
        this.teamGtTrimGroup.add(lv);
      }
    } else {
      for (const side of [-1, 1]) {
        const dive = cast(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.022, 0.28), this.accentMat));
        dive.position.set(side * 0.94, -0.02, -2.02);
        dive.rotation.x = -0.32;
        this.teamGtTrimGroup.add(dive);
      }
    }
  }

  public getVehicleClass(): VehicleClassId {
    return this.vehicleClass;
  }

  public setVehicleClass(classId: VehicleClassId): void {
    this.vehicleClass = classId;

    const isAf26 = classId === 'af26';
    const isV8 = classId === 'classic_v8';
    const isV10 = classId === 'classic_v10';
    const isV12 = classId === 'classic_v12';
    const isFe = classId === 'electric_fe';
    const isGt = classId === 'safety_gt';

    for (const part of this.formulaOnlyParts) {
      part.visible = !isGt;
    }

    this.gtCoupeGroup.visible = isGt;
    this.helmetGroup.visible = !isGt && !this.isCockpitView;
    this.haloGroup.visible = isAf26 || isFe;
    this.haloFeGlowGroup.visible = isFe;

    this.af26BodyGroup.visible = isAf26;
    this.v10BodyGroup.visible = isV10 || isV8;
    this.v12BodyGroup.visible = isV12;
    this.feBodyGroup.visible = isFe;
    this.engineCoverSpineGroup.visible = !isV12 && !isGt;
    this.tCamGroup.visible = isAf26 || isV10 || isV8;
    this.exhaustModernGroup.visible = isAf26 || isV10 || isV8;
    this.exhaustV12Group.visible = isV12;
    this.airboxGroup.visible = !isFe && !isGt;

    this.fwAf26Group.visible = isAf26;
    this.fwV10Group.visible = isV10 || isV8;
    this.fwV12Group.visible = isV12;
    this.fwFeGroup.visible = isFe;
    this.fwGtGroup.visible = isGt;

    this.rwAf26Group.visible = isAf26;
    this.rwV10Group.visible = isV10 || isV8;
    this.rwV12Group.visible = isV12;
    this.rwFeGroup.visible = isFe;
    this.rwGtGroup.visible = isGt;

    this.wheelAf26Group.visible = isAf26;
    this.wheelV10Group.visible = isV10 || isV8;
    this.wheelV12Group.visible = isV12;
    this.wheelFeGroup.visible = isFe;
    this.wheelGtGroup.visible = isGt;
    this.shiftLedBezelGroup.visible = isAf26 || isV10 || isV8 || isGt;

    if (isGt) {
      this.steeringWheelGroup.position.set(0, 0.65, -0.42);
      this.leftShoulderLocal.set(-0.20, 0.54, -0.08);
      this.rightShoulderLocal.set(0.20, 0.54, -0.08);
    } else {
      this.steeringWheelGroup.position.set(0, 0.365, -0.45);
      this.leftShoulderLocal.set(-0.20, 0.27, -0.10);
      this.rightShoulderLocal.set(0.20, 0.27, -0.10);
    }

    if (isV12) {
      this.oledMesh.position.set(0, 0.032, 0.012);
      this.oledMesh.scale.set(0.84, 0.84, 1);
    } else if (isV10 || isV8) {
      this.oledMesh.position.set(0, 0.012, 0.0135);
      this.oledMesh.scale.set(0.86, 0.86, 1);
    } else if (isGt) {
      this.oledMesh.position.set(0, 0.022, 0.015);
      this.oledMesh.scale.set(0.88, 0.88, 1);
    } else {
      this.oledMesh.position.set(0, 0.016, 0.0135);
      this.oledMesh.scale.set(1, 1, 1);
    }

    this.syncWheelVisuals();

    for (const s of this.feWheelShrouds) s.visible = isFe;
    for (const b of this.af26WheelBrows) b.visible = isAf26;
    for (const d of this.wheelSidewallDecals) d.visible = !isV12;

    if (isV10) {
      const g = getGroovedTireTextures();
      this.tireMat.map = g.map;
      this.tireMat.bumpMap = g.bump;
      this.tireMat.bumpScale = 0.008;
      this.tireMat.color.set('#202226');
    } else {
      this.tireMat.map = null;
      this.tireMat.bumpMap = null;
      this.tireMat.color.set('#15171a');
    }
    this.tireMat.needsUpdate = true;

    this.feLedMat.color.set('#00e5ff');
    this.feLedMat.emissive.set('#00d8ff');
    this.feLedMat.emissiveIntensity = 1.65;

    this.lastOledUpdate = 0;
    this.refreshGlbModel();
  }

  private orientLink(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3): void {
    this.tmpDir.subVectors(end, start);
    const len = this.tmpDir.length();
    if (len < 0.001) return;
    mesh.position.copy(start).addScaledVector(this.tmpDir, 0.5);
    mesh.scale.set(1, len, 1);
    this.tmpDir.divideScalar(len);
    mesh.quaternion.setFromUnitVectors(UP_Y, this.tmpDir);
  }

  private updateArticulatedLinks(wheelDetached: readonly [boolean, boolean, boolean, boolean]): void {
    const isGt = this.vehicleClass === 'safety_gt';
    for (let i = 0; i < 4; i++) {
      const rig = this.suspensionRigs[i];
      const pivot = this.wheelPivots[i];
      const detached = wheelDetached[i];

      if (isGt) {
        rig.upperFrontMesh.visible = false;
        rig.upperRearMesh.visible = false;
        rig.lowerFrontMesh.visible = false;
        rig.lowerRearMesh.visible = false;
        rig.pushrodMesh.visible = false;
        if (rig.trackRodMesh) rig.trackRodMesh.visible = false;
        continue;
      }

      rig.upperFrontMesh.visible = true;
      rig.upperRearMesh.visible = true;
      rig.lowerFrontMesh.visible = true;
      rig.lowerRearMesh.visible = true;

      this.wheelLocalQuat.setFromEuler(pivot.rotation);

      this.tmpA.copy(rig.upperOuterLocal).applyQuaternion(this.wheelLocalQuat).add(pivot.position);
      this.orientLink(rig.upperFrontMesh, rig.upperFrontChassis, this.tmpA);
      this.orientLink(rig.upperRearMesh, rig.upperRearChassis, this.tmpA);

      this.tmpA.copy(rig.lowerOuterLocal).applyQuaternion(this.wheelLocalQuat).add(pivot.position);
      if (detached) this.tmpA.y -= 0.14;
      this.orientLink(rig.lowerFrontMesh, rig.lowerFrontChassis, this.tmpA);
      this.orientLink(rig.lowerRearMesh, rig.lowerRearChassis, this.tmpA);

      this.tmpA.copy(rig.pushrodOuterLocal).applyQuaternion(this.wheelLocalQuat).add(pivot.position);
      rig.pushrodMesh.visible = !detached;
      if (!detached) this.orientLink(rig.pushrodMesh, rig.pushrodChassis, this.tmpA);

      if (rig.trackRodMesh && rig.trackRodChassis && rig.trackRodOuterLocal) {
        rig.trackRodMesh.visible = !detached;
        if (!detached) {
          this.tmpA.copy(rig.trackRodOuterLocal).applyQuaternion(this.wheelLocalQuat).add(pivot.position);
          this.orientLink(rig.trackRodMesh, rig.trackRodChassis, this.tmpA);
        }
      }
    }

    this.tmpQuat.setFromEuler(this.steeringWheelGroup.rotation);
    this.tmpB.copy(this.leftWristWheelLocal).applyQuaternion(this.tmpQuat).add(this.steeringWheelGroup.position);
    this.orientLink(this.leftForearm, this.leftShoulderLocal, this.tmpB);

    this.tmpB.copy(this.rightWristWheelLocal).applyQuaternion(this.tmpQuat).add(this.steeringWheelGroup.position);
    this.orientLink(this.rightForearm, this.rightShoulderLocal, this.tmpB);
  }

  private makeNumberTexture(num: number, bgHex: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 180;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 128, 180);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 112, 164);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 84px "Barlow Condensed", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), 64, 94);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private drawOledPlaceholder(): void {
    const ctx = this.oledCtx;
    ctx.fillStyle = '#05080e';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 504, 248);
    ctx.fillStyle = '#00d1ff';
    ctx.font = '900 108px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('1', 256, 128);
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('KURAPIE FORMULA 27', 256, 214);
    this.oledTex.needsUpdate = true;
  }

  public isGhostMode(): boolean {
    return this.isGhost;
  }

  public setGhostMode(enabled: boolean): void {
    if (this.isGhost === enabled) return;
    this.isGhost = enabled;

    if (enabled) {
      if (!this.ghostMat) {
        this.ghostMat = new THREE.MeshPhysicalMaterial({
          color: '#00e5ff',
          emissive: '#00b8d4',
          emissiveIntensity: 0.62,
          roughness: 0.22,
          metalness: 0.15,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
        });
        this.ownedMaterials.push(this.ghostMat);
      }
      this.ghostOriginalMaterials.clear();
      this.ghostOriginalShadows.clear();
      this.root.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          if (mesh === this.contactShadowMesh) {
            mesh.visible = false;
            return;
          }
          this.ghostOriginalMaterials.set(mesh, mesh.material);
          this.ghostOriginalShadows.set(mesh, {
            cast: mesh.castShadow,
            receive: mesh.receiveShadow,
          });
          mesh.material = this.ghostMat!;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
        }
      });
    } else {
      this.contactShadowMesh.visible = true;
      for (const [mesh, mat] of this.ghostOriginalMaterials) {
        mesh.material = mat;
      }
      for (const [mesh, sh] of this.ghostOriginalShadows) {
        mesh.castShadow = sh.cast;
        mesh.receiveShadow = sh.receive;
      }
      this.ghostOriginalMaterials.clear();
      this.ghostOriginalShadows.clear();
    }
  }

  public setCockpitViewMode(isCockpit: boolean): void {
    if (this.isCockpitView === isCockpit) return;
    this.isCockpitView = isCockpit;
    this.helmetGroup.visible = !isCockpit && this.vehicleClass !== 'safety_gt';
    this.haloPillarMat.transparent = isCockpit;
    this.haloPillarMat.opacity = isCockpit ? 0.28 : 1.0;
    this.haloPillarMat.depthWrite = !isCockpit;
    this.haloPillarMat.needsUpdate = true;
    this.gtWindshieldMat.opacity = isCockpit ? 0.09 : 0.88;
    this.gtWindshieldMat.depthWrite = !isCockpit;
    this.gtWindshieldMat.needsUpdate = true;
    this.syncGlbVisibility();
  }

  public setTireCompound(compound: TireCompound): void {
    this.tireCompound = compound;
    this.sidewallMat.map = getTireSidewallTexture(compound);
    this.sidewallMat.needsUpdate = true;
  }

  private collectDamagedParts(t: CarTelemetry): { list: string[]; severe: boolean } {
    const d = t.damage;
    if (!d) return { list: [], severe: false };
    const list: string[] = [];
    if (d.frontWingDetached || d.frontWing < 0.85) list.push('ÖK');
    if (d.rearWingDetached || d.rearWing < 0.85) list.push('AK');
    const labels = ['FL', 'FR', 'RL', 'RR'];
    for (let i = 0; i < 4; i++) {
      if (d.wheelDetached[i] || d.wheels[i] < 0.85) list.push(labels[i]);
    }
    const severe = d.frontWingDetached || d.rearWingDetached || d.wheelDetached.some(Boolean);
    return { list, severe };
  }

  public updateCockpitDisplay(t: CarTelemetry, lapTimeStr: string): void {
    if (this.isGhost) return;
    const now = performance.now();
    if (now - this.lastOledUpdate < 50) return;
    this.lastOledUpdate = now;
    this.flashPhase = Math.floor(now / 140) % 2;

    const ctx = this.oledCtx;
    const dmg = this.collectDamagedParts(t);
    const maxRpm = Math.max(t.powertrain.maxRpm, 1000);
    const startRpm = maxRpm * 0.58;
    const rpmFrac = Math.max(0, Math.min(1, (t.powertrain.rpm - startRpm) / (maxRpm - startRpm)));
    const limiterFlash = t.powertrain.limiterActive || rpmFrac > 0.96;

    const physLit = Math.round(rpmFrac * 9);
    for (let i = 0; i < 9; i++) {
      if (limiterFlash) {
        this.shiftLedMats[i].color.set(this.flashPhase === 0 ? '#00e5ff' : '#ff2222');
      } else if (i < physLit) {
        this.shiftLedMats[i].color.set(i < 3 ? '#22c55e' : i < 6 ? '#ef4444' : '#00d1ff');
      } else {
        this.shiftLedMats[i].color.set('#1e293b');
      }
    }

    if (this.vehicleClass === 'safety_gt') {
      const strobe = t.aero.requestedMode === 'straight';
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = strobe ? '#22c55e' : '#e10600';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, 504, 248);

      // 12-LED shift bar scaled to 8000 RPM
      const lit = Math.round(rpmFrac * 12);
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = limiterFlash
          ? this.flashPhase === 0 ? '#f59e0b' : '#ef4444'
          : i >= lit ? '#1f2937' : i < 5 ? '#22c55e' : i < 9 ? '#f59e0b' : '#e10600';
        ctx.fillRect(20 + i * 39.5, 14, 30, 18);
      }

      const g = t.powertrain.gear;
      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 124px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(g === -1 ? 'R' : g === 0 ? 'N' : String(g), 256, 122);
      ctx.font = 'bold 20px monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`${Math.round(t.powertrain.rpm)} RPM`, 256, 180);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 54px monospace';
      ctx.fillText(String(Math.round(t.speedKmh)).padStart(3, ' '), 20, 108);
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('KM/S', 22, 134);
      ctx.fillStyle = '#e10600';
      ctx.fillText('V8 BİTURBO', 22, 174);

      ctx.textAlign = 'right';
      ctx.fillStyle = strobe ? '#22c55e' : '#f59e0b';
      ctx.font = '900 26px system-ui, sans-serif';
      ctx.fillText('ÇAKAR IŞIK', 492, 108);
      ctx.font = 'bold 20px monospace';
      ctx.fillText(strobe ? 'YEŞİL / STROBE' : 'SARI / PACE', 492, 140);

      ctx.fillStyle = '#141922';
      ctx.fillRect(6, 200, 500, 48);
      if (dmg.list.length > 0) {
        ctx.fillStyle = dmg.severe ? '#ff4444' : '#facc15';
        ctx.font = '900 22px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`⚠ HASAR: ${dmg.list.slice(0, 4).join(' ')}`, 16, 232);
      } else {
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 20px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('SLS GT GÜVENLİK ARACI', 18, 232);
      }
      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 28px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(lapTimeStr, 492, 234);

      this.oledTex.needsUpdate = true;
      return;
    }

    if (this.vehicleClass === 'classic_v10' || this.vehicleClass === 'classic_v8') {
      const isV8 = this.vehicleClass === 'classic_v8';
      ctx.fillStyle = isV8 ? '#07111c' : '#08120c';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = isV8 ? '#1d4ed8' : '#1d4029';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, 504, 248);

      const lit = Math.round(rpmFrac * 10);
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = limiterFlash
          ? this.flashPhase === 0 ? '#38bdf8' : '#ef4444'
          : i >= lit ? '#16261d' : i < 4 ? '#4ade80' : i < 8 ? '#ef4444' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(38 + i * 48.5, 28, 13, 0, Math.PI * 2);
        ctx.fill();
      }

      const g = t.powertrain.gear;
      ctx.fillStyle = '#a3e635';
      ctx.font = '900 132px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(g === -1 ? 'R' : g === 0 ? 'N' : String(g), 256, 128);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#d9f99d';
      ctx.font = '900 52px monospace';
      ctx.fillText(String(Math.round(t.speedKmh)).padStart(3, ' '), 20, 114);
      ctx.font = 'bold 20px monospace';
      ctx.fillStyle = '#86efac';
      ctx.fillText('KM/S', 22, 140);
      ctx.fillText(this.vehicleClass === 'classic_v8' ? 'V8 NA' : 'V10 NA', 22, 178);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#fde047';
      ctx.font = '900 38px monospace';
      ctx.fillText(`${Math.round(t.powertrain.rpm)}`, 490, 112);
      ctx.font = 'bold 18px monospace';
      ctx.fillStyle = '#bef264';
      ctx.fillText('RPM', 490, 138);
      ctx.fillText(this.vehicleClass === 'classic_v8' ? '18K MAX' : '19K MAX', 490, 178);

      ctx.fillStyle = '#0d1f14';
      ctx.fillRect(8, 200, 496, 48);
      if (dmg.list.length > 0) {
        ctx.fillStyle = dmg.severe ? '#ff4444' : '#facc15';
        ctx.font = '900 24px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`⚠ HASAR: ${dmg.list.slice(0, 4).join(' ')}`, 18, 233);
      } else {
        ctx.fillStyle = '#86efac';
        ctx.font = 'bold 22px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`BB ${Math.round(t.brakeBias * 100)}%`, 18, 233);
      }
      ctx.fillStyle = '#ecfccb';
      ctx.font = '900 28px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(lapTimeStr, 490, 234);
      this.oledTex.needsUpdate = true;
      return;
    }

    if (this.vehicleClass === 'classic_v12') {
      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, 512, 256);

      const cx = 148;
      const cy = 142;
      const r = 108;
      ctx.strokeStyle = '#3f3f46';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, r, Math.PI * 0.78, Math.PI * 2.22);
      ctx.stroke();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 6, Math.PI * 1.98, Math.PI * 2.22);
      ctx.stroke();

      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let k = 0; k <= 17; k += 2) {
        const a = Math.PI * 0.78 + (k / 17) * Math.PI * 1.44;
        ctx.strokeStyle = k >= 15 ? '#ef4444' : '#e4e4e7';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (r - 18), cy + Math.sin(a) * (r - 18));
        ctx.lineTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
        ctx.stroke();
        ctx.fillStyle = k >= 15 ? '#f87171' : '#d4d4d8';
        ctx.fillText(String(k), cx + Math.cos(a) * (r - 34), cy + Math.sin(a) * (r - 34));
      }

      const norm = Math.max(0, Math.min(1, t.powertrain.rpm / 17000));
      const na = Math.PI * 0.78 + norm * Math.PI * 1.44;
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(na) * (r - 16), cy + Math.sin(na) * (r - 16));
      ctx.stroke();
      ctx.fillStyle = '#fafafa';
      ctx.beginPath();
      ctx.arc(cx, cy, 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#a1a1aa';
      ctx.font = 'bold 14px monospace';
      ctx.fillText('V12 RPM x1000', cx, cy + 52);

      ctx.fillStyle = '#1f1606';
      ctx.fillRect(284, 18, 210, 220);
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 3;
      ctx.strokeRect(284, 18, 210, 220);

      const g = t.powertrain.gear;
      ctx.fillStyle = '#fbbf24';
      ctx.font = '900 104px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(g === -1 ? 'R' : g === 0 ? 'N' : String(g), 389, 86);
      ctx.fillStyle = '#fde68a';
      ctx.font = '900 44px monospace';
      ctx.fillText(`${Math.round(t.speedKmh)} KM/S`, 389, 152);
      ctx.fillStyle = '#fcd34d';
      ctx.font = 'bold 26px monospace';
      ctx.fillText(lapTimeStr, 389, 196);

      if (dmg.list.length > 0) {
        ctx.fillStyle = dmg.severe ? '#ef4444' : '#facc15';
        ctx.font = '900 18px system-ui, sans-serif';
        ctx.fillText(`⚠ ${dmg.list.slice(0, 4).join(' ')}`, 389, 225);
      }
      this.oledTex.needsUpdate = true;
      return;
    }

    if (this.vehicleClass === 'electric_fe') {
      const isAttack = t.powertrain.overtakeEngaged;
      const isRegen = t.powertrain.mgukPowerKw < -10;
      const accent = isAttack ? '#f72585' : isRegen ? '#22c55e' : '#00e5ff';

      ctx.fillStyle = '#030812';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, 504, 248);

      const kw = t.powertrain.mgukPowerKw;
      const kwFrac = Math.max(-1, Math.min(1, kw / 420));
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(18, 16, 476, 22);
      ctx.fillStyle = accent;
      if (kwFrac >= 0) {
        ctx.fillRect(256, 16, Math.round(238 * kwFrac), 22);
      } else {
        const w = Math.round(238 * -kwFrac);
        ctx.fillRect(256 - w, 16, w, 22);
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(254, 14, 4, 26);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 104px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.round(t.speedKmh)), 256, 114);
      ctx.font = 'bold 20px system-ui, sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('KM/S  •  ' + (t.powertrain.gear === -1 ? 'R' : t.powertrain.gear === 0 ? 'N' : 'AWD D'), 256, 174);

      const batPct = Math.round(t.powertrain.ersBatteryPct);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = accent;
      ctx.font = '900 44px monospace';
      ctx.fillText(`${batPct}%`, 20, 112);
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('BATARYA', 22, 134);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(20, 144, 114, 16);
      ctx.fillStyle = accent;
      ctx.fillRect(20, 144, Math.round(114 * Math.max(0, Math.min(1, batPct / 100))), 16);

      ctx.textAlign = 'right';
      ctx.fillStyle = accent;
      ctx.font = '900 42px monospace';
      ctx.fillText(`${Math.round(kw)}`, 492, 112);
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(isRegen ? 'kW REGEN' : 'kW GÜÇ', 492, 134);
      if (isAttack) {
        ctx.fillStyle = '#831843';
        ctx.fillRect(364, 144, 128, 28);
        ctx.fillStyle = '#f9a8d4';
        ctx.font = '900 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('ATAK MODU', 428, 164);
      }

      ctx.fillStyle = '#071324';
      ctx.fillRect(6, 200, 500, 48);
      if (dmg.list.length > 0) {
        ctx.fillStyle = dmg.severe ? '#ff4444' : '#facc15';
        ctx.font = '900 22px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`⚠ HASAR: ${dmg.list.slice(0, 4).join(' ')}`, 16, 232);
      } else {
        ctx.fillStyle = accent;
        ctx.font = 'bold 19px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(isAttack ? '400 kW ATAK' : 'GEN3 ELECTRIC', 18, 232);
      }
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '900 28px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(lapTimeStr, 492, 234);

      this.oledTex.needsUpdate = true;
      return;
    }

    // AF26 Modern 2026 Hybrid V6 OLED
    ctx.fillStyle = '#04070c';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#1b2636';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, 504, 248);
    ctx.beginPath();
    ctx.moveTo(160, 44);
    ctx.lineTo(160, 198);
    ctx.moveTo(352, 44);
    ctx.lineTo(352, 198);
    ctx.moveTo(4, 200);
    ctx.lineTo(508, 200);
    ctx.stroke();

    const lit = Math.round(rpmFrac * 15);
    for (let i = 0; i < 15; i++) {
      let col = '#151e2c';
      if (limiterFlash) {
        col = this.flashPhase === 0 ? '#00e5ff' : '#ef4444';
      } else if (i < lit) {
        col = i < 5 ? '#22c55e' : i < 10 ? '#ef4444' : '#00d1ff';
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.roundRect(14 + i * 32.5, 11, 24, 22, 5);
      ctx.fill();
    }

    const g = t.powertrain.gear;
    const gearText = g === -1 ? 'R' : g === 0 ? 'N' : String(g);
    ctx.fillStyle = limiterFlash ? '#ff5555' : t.powertrain.overtakeEngaged ? '#22d3ee' : '#f8fafc';
    ctx.font = '900 128px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(gearText, 256, 122);

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(`${Math.round(t.powertrain.rpm)} RPM`, 256, 182);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 58px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(String(Math.round(t.speedKmh)).padStart(3, ' '), 18, 98);
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('KM/S', 22, 120);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(20, 134, 122, 10);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(20, 134, Math.round(122 * Math.max(0, Math.min(1, t.throttle))), 10);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(20, 148, 122, 10);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(20, 148, Math.round(122 * Math.max(0, Math.min(1, t.brake))), 10);

    const isX = t.aero.mode === 'straight';
    ctx.fillStyle = isX ? '#003e4d' : '#422c00';
    ctx.fillRect(20, 166, 122, 26);
    ctx.strokeStyle = isX ? '#00d1ff' : '#f5b700';
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 166, 122, 26);
    ctx.fillStyle = isX ? '#22d3ee' : '#facc15';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(isX ? 'AERO: X' : 'AERO: Z', 81, 185);

    const ers = Math.round(t.powertrain.ersBatteryPct);
    const ersColor = t.powertrain.overtakeEngaged
      ? '#22d3ee'
      : t.powertrain.mgukPowerKw < -20
        ? '#22c55e'
        : '#f5b700';
    ctx.fillStyle = ersColor;
    ctx.font = '900 54px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${ers}%`, 492, 98);
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('ERS BAT', 490, 120);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(368, 134, 124, 18);
    ctx.fillStyle = ersColor;
    ctx.fillRect(368, 134, Math.round(124 * Math.max(0, Math.min(1, ers / 100))), 18);

    const modeLabel = t.powertrain.overtakeEngaged
      ? 'OVERTAKE'
      : t.powertrain.mgukPowerKw < -20
        ? 'REGEN'
        : t.powertrain.ersMode.toUpperCase();
    ctx.fillStyle = t.powertrain.overtakeEngaged ? '#083344' : '#172030';
    ctx.fillRect(368, 166, 124, 26);
    ctx.fillStyle = ersColor;
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(modeLabel, 430, 185);

    if (dmg.list.length > 0) {
      ctx.fillStyle = dmg.severe && this.flashPhase === 0 ? '#7f1d1d' : '#451a03';
      ctx.fillRect(6, 202, 272, 48);
      ctx.fillStyle = dmg.severe ? '#ff4444' : '#facc15';
      ctx.font = '900 22px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`⚠ HASAR: ${dmg.list.slice(0, 4).join(' ')}`, 16, 234);
    } else {
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 20px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`BB ${Math.round(t.brakeBias * 100)}%`, 18, 234);
      if (t.assists.absEnabled || t.assists.tcEnabled) {
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 17px monospace';
        const aids = [t.assists.absEnabled ? 'ABS' : '', t.assists.tcEnabled ? 'TC' : '']
          .filter(Boolean)
          .join('·');
        ctx.fillText(aids, 128, 234);
      }
    }

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '900 28px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(lapTimeStr, 492, 236);

    this.oledTex.needsUpdate = true;
  }

  public setTeam(team: TeamSpec): void {
    this.primaryMat.color.set(team.primaryColor);
    this.secondaryMat.color.set(team.secondaryColor);
    this.accentMat.color.set(team.accentColor);
    this.haloMat.color.set(team.haloColor);
    this.haloPillarMat.color.set(team.haloColor);

    // Regenerate crisp 1024x512 livery texture set and dispose old ones cleanly
    const oldLiveryMap = this.currentLiveryMap;
    const oldLiveryRough = this.currentLiveryRough;
    const nextLivery = createLiveryTextureSet(team);
    this.currentLiveryMap = nextLivery.map;
    this.currentLiveryRough = nextLivery.roughnessMap;
    this.liveryMat.map = this.currentLiveryMap;
    this.liveryMat.roughnessMap = this.currentLiveryRough;
    this.liveryMat.needsUpdate = true;
    oldLiveryMap.dispose();
    oldLiveryRough.dispose();

    const oldNose = this.numberBadgeMat.map;
    const oldFin = this.finNumberMat.map;
    const newNose = this.makeNumberTexture(team.drivers[0].number, team.primaryColor);
    const newFin = this.makeNumberTexture(team.drivers[0].number, team.secondaryColor);
    this.numberBadgeMat.map = newNose;
    this.finNumberMat.map = newFin;
    this.numberBadgeMat.needsUpdate = true;
    this.finNumberMat.needsUpdate = true;
    if (oldNose) {
      const idx = this.ownedTextures.indexOf(oldNose);
      if (idx >= 0) this.ownedTextures.splice(idx, 1);
      oldNose.dispose();
    }
    if (oldFin) {
      const idx = this.ownedTextures.indexOf(oldFin);
      if (idx >= 0) this.ownedTextures.splice(idx, 1);
      oldFin.dispose();
    }
    this.ownedTextures.push(newNose, newFin);

    // Rebuild team-specific 3D aero bodywork package!
    this.rebuildTeamAeroPackage(team.id);
    this.refreshGlbModel();
  }

  private applyDamageVisualsInternal(
    damage?: DamageState,
  ): readonly [boolean, boolean, boolean, boolean] {
    const fwDetached = damage?.frontWingDetached ?? false;
    const rwDetached = damage?.rearWingDetached ?? false;
    const wDetached: readonly [boolean, boolean, boolean, boolean] = damage?.wheelDetached ?? [
      false,
      false,
      false,
      false,
    ];

    this.frontWingGroup.visible = !fwDetached;
    this.frontWingStubGroup.visible = fwDetached;
    this.rearWingGroup.visible = !rwDetached;
    this.rearWingStubGroup.visible = rwDetached;

    if (damage && !fwDetached) {
      const fwDmg = 1 - damage.frontWing;
      this.frontWingGroup.rotation.z = fwDmg > 0.15 ? (fwDmg - 0.15) * 0.11 : 0;
    } else {
      this.frontWingGroup.rotation.z = 0;
    }
    if (damage && !rwDetached) {
      const rwDmg = 1 - damage.rearWing;
      this.rearWingGroup.rotation.z = rwDmg > 0.15 ? (rwDmg - 0.15) * -0.09 : 0;
    } else {
      this.rearWingGroup.rotation.z = 0;
    }

    for (let i = 0; i < 4; i++) {
      this.wheelAssemblies[i].visible = !wDetached[i];
      this.wheelBrokenStubs[i].visible = wDetached[i];
    }

    // Mirror full detachment + skew onto articulated real GLB parts
    if (this.activeGlbRig) {
      const rig = this.activeGlbRig;
      rig.frontWingGroup.visible = !fwDetached;
      rig.rearWingGroup.visible = !rwDetached;

      if (damage && !fwDetached) {
        const fwDmg = 1 - damage.frontWing;
        rig.frontWingGroup.rotation.z = fwDmg > 0.25 ? (fwDmg - 0.25) * 0.14 : 0;
      } else {
        rig.frontWingGroup.rotation.z = 0;
      }
      if (damage && !rwDetached) {
        const rwDmg = 1 - damage.rearWing;
        rig.rearWingGroup.rotation.z = rwDmg > 0.25 ? (rwDmg - 0.25) * -0.13 : 0;
      } else {
        rig.rearWingGroup.rotation.z = 0;
      }

      for (let i = 0; i < 4; i++) {
        rig.wheelPivots[i].visible = !wDetached[i];
        rig.wheelStubs[i].visible = wDetached[i];
      }
    }

    return wDetached;
  }

  /** Applies crash damage visuals (wing/wheel detachments, skew, broken carbon stubs) for AI or remote cars. */
  public applyDamageVisuals(damage: DamageState): void {
    if (this.vehicleClass === 'safety_gt') {
      const phase = Math.floor(performance.now() / 260) % 4;
      if (this.gtAmberLedMats.length === 2) {
        this.gtAmberLedMats[0].emissiveIntensity = phase === 0 || phase === 2 ? 3.0 : 0.25;
        this.gtAmberLedMats[1].emissiveIntensity = phase === 1 || phase === 3 ? 3.0 : 0.25;
      }
      this.gtGreenLedMat.emissiveIntensity = phase === 0 ? 0.9 : 0.2;
    }

    const wDetached = this.applyDamageVisualsInternal(damage);
    this.updateArticulatedLinks(wDetached);
  }

  public syncTelemetry(t: CarTelemetry, lapTimeStr = '0:00.000'): void {
    if (t.vehicleClass && t.vehicleClass !== this.vehicleClass) {
      this.setVehicleClass(t.vehicleClass);
    }

    this.root.position.set(t.position.x, t.position.y, t.position.z);
    this.root.quaternion.set(t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w);

    if (this.vehicleClass === 'af26') {
      const open = t.aero.flapOpenFactor;
      this.frontActiveFlap.rotation.x = -0.32 * (1 - open) - 0.04 * open;
      this.frontActiveFlapUpper.rotation.x = -0.46 * (1 - open) - 0.02 * open;
      this.rearActiveFlap.rotation.x = -0.62 * (1 - open) + 0.05 * open;
    }

    if (this.vehicleClass === 'safety_gt') {
      // Flashing amber/green Safety Car roof LED lightbar!
      const now = performance.now();
      const strobeMode = t.aero.requestedMode === 'straight'; // [F] toggles rapid amber+green strobe
      const phase = Math.floor(now / (strobeMode ? 110 : 260)) % 4;
      if (this.gtAmberLedMats.length === 2) {
        this.gtAmberLedMats[0].emissiveIntensity = phase === 0 || phase === 2 ? 3.2 : 0.25;
        this.gtAmberLedMats[1].emissiveIntensity = phase === 1 || phase === 3 ? 3.2 : 0.25;
      }
      this.gtGreenLedMat.emissiveIntensity = strobeMode
        ? phase % 2 === 0 ? 3.4 : 0.35
        : phase === 0 ? 0.9 : 0.2;
    }

    if (this.vehicleClass === 'electric_fe') {
      if (t.powertrain.overtakeEngaged) {
        this.feLedMat.color.set('#f72585');
        this.feLedMat.emissive.set('#ff1f8e');
        this.feLedMat.emissiveIntensity = 2.4;
      } else if (t.powertrain.mgukPowerKw < -15) {
        this.feLedMat.color.set('#22c55e');
        this.feLedMat.emissive.set('#16a34a');
        this.feLedMat.emissiveIntensity = 1.9;
      } else {
        this.feLedMat.color.set('#00e5ff');
        this.feLedMat.emissive.set('#00d8ff');
        this.feLedMat.emissiveIntensity = 1.55;
      }
    }

    // Positive +Z rotation turns top of wheel toward -X (left), matching positive +Y front-wheel steer
    this.steeringWheelGroup.rotation.z = t.steerAngleRad * 2.15;

    const brakeGlow = t.brake > 0.22 && t.speedKmh > 55 ? Math.min((t.brake - 0.18) * 1.15, 0.92) : 0;
    this.brakeGlowMat.opacity = brakeGlow;

    if (this.vehicleClass !== 'electric_fe') {
      const exhaustHeat = Math.max(0, (t.powertrain.rpm / t.powertrain.maxRpm - 0.72) * 3.2) * t.throttle;
      this.exhaustInnerMat.emissiveIntensity = Math.min(exhaustHeat * 1.6, 1.4);
    } else {
      this.exhaustInnerMat.emissiveIntensity = 0;
    }

    if (t.powertrain.overtakeEngaged) {
      this.rearLightMat.color.set(this.vehicleClass === 'electric_fe' ? '#f72585' : '#00e5ff');
      this.rearLightMat.emissive.set(this.vehicleClass === 'electric_fe' ? '#f72585' : '#00e5ff');
      this.rearLightMat.emissiveIntensity = 2.6;
    } else if (t.powertrain.mgukPowerKw < -40) {
      this.rearLightMat.color.set(this.vehicleClass === 'electric_fe' ? '#22c55e' : '#ffaa00');
      this.rearLightMat.emissive.set(this.vehicleClass === 'electric_fe' ? '#22c55e' : '#ffaa00');
      this.rearLightMat.emissiveIntensity = 2.1;
    } else {
      this.rearLightMat.color.set('#ff2222');
      this.rearLightMat.emissive.set('#ff2222');
      this.rearLightMat.emissiveIntensity = t.brake > 0.1 ? 2.5 : 0.7;
    }

    const wDetached = this.applyDamageVisualsInternal(t.damage);

    for (let i = 0; i < 4; i++) {
      const wSpec = CAR_SPEC_2026.wheels[i];
      const wTel = t.wheels[i];
      if (!this.wheelSmoothInitialized) {
        this.wheelSmoothSuspLen[i] = wTel.suspensionLength;
      } else if (Math.abs(wTel.suspensionLength - this.wheelSmoothSuspLen[i]) > 0.0018) {
        this.wheelSmoothSuspLen[i] += (wTel.suspensionLength - this.wheelSmoothSuspLen[i]) * 0.28;
      }
      const smoothLen = this.wheelSmoothSuspLen[i];
      const pivot = this.wheelPivots[i];
      const spinner = this.wheelSpinners[i];
      pivot.position.set(wSpec.mount.x, wSpec.mount.y - smoothLen, wSpec.mount.z);
      pivot.rotation.y = wTel.steerAngleRad;
      spinner.rotation.x = -wTel.rotationAngle;
    }
    this.wheelSmoothInitialized = true;

    // Live steering, wheel spin, and smoothly filtered 60 Hz raycast suspension on articulated GLB wheels!
    if (this.activeGlbRig) {
      const rig = this.activeGlbRig;
      const restHalf = CAR_SPEC_2026.suspension.restLength * 0.52;
      for (let i = 0; i < 4; i++) {
        const wTel = t.wheels[i];
        const deltaY = THREE.MathUtils.clamp(restHalf - this.wheelSmoothSuspLen[i], -0.065, 0.065);
        rig.wheelPivots[i].position.y = rig.wheelBaseY[i] + deltaY;
        rig.wheelPivots[i].rotation.y = i < 2 ? wTel.steerAngleRad : 0;
        rig.wheelSpinners[i].rotation.x = -wTel.rotationAngle;
      }
    }

    this.updateArticulatedLinks(wDetached);
    this.updateCockpitDisplay(t, lapTimeStr);
  }

  public syncSimplePose(
    pos: { x: number; y: number; z: number },
    yawRad: number,
    wheelSpinRad: number,
    steerRad = 0,
    damage?: DamageState,
  ): void {
    this.root.position.set(pos.x, pos.y, pos.z);
    this.root.rotation.set(0, yawRad, 0);
    this.steeringWheelGroup.rotation.z = steerRad * 2.15;
    this.wheelSmoothInitialized = false;

    for (let i = 0; i < 4; i++) {
      const wSpec = CAR_SPEC_2026.wheels[i];
      this.wheelPivots[i].position.set(
        wSpec.mount.x,
        wSpec.mount.y - CAR_SPEC_2026.suspension.restLength * 0.72,
        wSpec.mount.z,
      );
      this.wheelPivots[i].rotation.y = wSpec.isFront ? steerRad : 0;
      this.wheelSpinners[i].rotation.x = -wheelSpinRad;
    }

    if (this.activeGlbRig) {
      const rig = this.activeGlbRig;
      for (let i = 0; i < 4; i++) {
        rig.wheelPivots[i].position.y = rig.wheelBaseY[i];
        rig.wheelPivots[i].rotation.y = i < 2 ? steerRad : 0;
        rig.wheelSpinners[i].rotation.x = -wheelSpinRad;
      }
    }

    if (this.vehicleClass === 'safety_gt') {
      const phase = Math.floor(performance.now() / 260) % 4;
      if (this.gtAmberLedMats.length === 2) {
        this.gtAmberLedMats[0].emissiveIntensity = phase === 0 || phase === 2 ? 3.0 : 0.25;
        this.gtAmberLedMats[1].emissiveIntensity = phase === 1 || phase === 3 ? 3.0 : 0.25;
      }
      this.gtGreenLedMat.emissiveIntensity = phase === 0 ? 0.9 : 0.2;
    }

    const wDetached = this.applyDamageVisualsInternal(damage);
    this.updateArticulatedLinks(wDetached);
  }

  public dispose(): void {
    this.disposed = true;
    this.glbRequestToken++;
    this.clearActiveGlb();
    this.clearAndDisposeGroup(this.teamAf26AeroGroup);
    this.clearAndDisposeGroup(this.teamRwPylonGroup);
    this.clearAndDisposeGroup(this.teamAirboxGroup);
    this.clearAndDisposeGroup(this.teamGtTrimGroup);
    this.ghostOriginalMaterials.clear();
    this.ghostOriginalShadows.clear();
    this.currentLiveryMap.dispose();
    this.currentLiveryRough.dispose();
    for (const tex of this.ownedTextures) {
      tex.dispose();
    }
    this.ownedTextures.length = 0;
    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMaterials.length = 0;
  }
}
