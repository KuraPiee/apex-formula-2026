import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {
  FICTIONAL_TEAMS,
  sampleCircuitAtDistance,
  type BuiltCircuit,
  type CircuitBiome,
  type CircuitSample,
  type Vec3,
} from '@apex/shared';
import type { PbrTextureSet } from './pbrTextures.js';
import type { WeatherPreset } from './sceneManager.js';

export interface PitBoxInfo {
  boxPos: Vec3;
  yawRad: number;
  boxS: number;
  entryS: number;
  exitS: number;
  lateralOffset: number;
  pitLanePath: Array<{ x: number; z: number }>;
}

function createSpeed80Texture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 112px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('80', 128, 134);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

interface PitCrewMember {
  group: THREE.Group;
  body: THREE.Group;
  toolMesh: THREE.Mesh;
  readyPos: THREE.Vector3;
  workPos: THREE.Vector3;
  readyYaw: number;
  workYaw: number;
  kind: 'frontJack' | 'rearJack' | 'wheelGun';
}

function createPitBoxTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 1024;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  // Subtle dark rubber pit stop pad
  ctx.fillStyle = 'rgba(15, 18, 24, 0.72)';
  ctx.fillRect(28, 36, 456, 952);

  // Outer amber/yellow FIA pit box frame
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 18;
  ctx.strokeRect(36, 44, 440, 936);

  // Bold red front wheel stop target bars
  ctx.fillStyle = '#e10600';
  ctx.fillRect(66, 210, 120, 32);
  ctx.fillRect(326, 210, 120, 32);
  ctx.fillRect(66, 720, 120, 28);
  ctx.fillRect(326, 720, 120, 28);

  // Forward stop guide chevron
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(160, 480);
  ctx.lineTo(256, 360);
  ctx.lineTo(352, 480);
  ctx.stroke();

  // Crisp labels
  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 48px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('KURAPIE PIT BOX', 256, 128);
  ctx.fillStyle = '#f59e0b';
  ctx.font = '900 54px system-ui, sans-serif';
  ctx.fillText('DUR', 256, 560);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

interface SpatialTrackCheck {
  xs: Float32Array;
  zs: Float32Array;
  minClearSq: Float32Array;
  count: number;
}

function buildSpatialCheck(circuit: BuiltCircuit, extraClear = 6.0): SpatialTrackCheck {
  const step = Math.max(1, Math.floor(circuit.samples.length / 180));
  const idxs: number[] = [];
  for (let i = 0; i < circuit.samples.length; i += step) idxs.push(i);
  const count = idxs.length;
  const xs = new Float32Array(count);
  const zs = new Float32Array(count);
  const minClearSq = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const s = circuit.samples[idxs[i]];
    xs[i] = s.pos.x;
    zs[i] = s.pos.z;
    const r = s.roadWidth * 0.5 + s.runoffWidth + extraClear;
    minClearSq[i] = r * r;
  }
  return { xs, zs, minClearSq, count };
}

function isClearOfTrack(check: SpatialTrackCheck, x: number, z: number, objectRadius = 0): boolean {
  for (let i = 0; i < check.count; i++) {
    const dx = x - check.xs[i];
    const dz = z - check.zs[i];
    const dSq = dx * dx + dz * dz;
    const baseR = Math.sqrt(check.minClearSq[i]) + objectRadius;
    if (dSq < baseR * baseR) return false;
  }
  return true;
}

function sampleFrameMatrix(
  pos: THREE.Vector3,
  right: THREE.Vector3,
  up: THREE.Vector3,
  forward: THREE.Vector3,
): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  // Object local +X = track right, +Y = track up, -Z = track forward (so +Z = -forward)
  const back = forward.clone().negate();
  m.makeBasis(right, up, back);
  m.setPosition(pos);
  return m;
}

function createTextBannerTexture(
  text: string,
  subtext: string,
  bgHex: string,
  accentHex: string,
  textHex = '#f8fafc',
  w = 1024,
  h = 192,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, w, 12);
  ctx.fillRect(0, h - 12, w, 12);

  ctx.fillStyle = textHex;
  ctx.font = subtext ? '900 72px system-ui, sans-serif' : '900 84px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w * 0.5, subtext ? h * 0.42 : h * 0.52);

  if (subtext) {
    ctx.fillStyle = accentHex;
    ctx.font = '700 32px system-ui, sans-serif';
    ctx.fillText(subtext, w * 0.5, h * 0.77);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createBrakingBoardTexture(distText: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0b0f18';
  ctx.fillRect(0, 0, 256, 192);
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, 242, 178);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 108px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(distText, 128, 92);
  ctx.fillStyle = '#ef4444';
  ctx.font = '700 28px system-ui, sans-serif';
  ctx.fillText('METRE', 128, 154);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createCheckeredTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const cols = 16;
  const rows = 4;
  const cw = c.width / cols;
  const ch = c.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
      ctx.fillRect(col * cw, r * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createCityWindowTexture(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const w = 256;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const ec = document.createElement('canvas');
  ec.width = w;
  ec.height = h;
  const ectx = ec.getContext('2d')!;

  ctx.fillStyle = '#152033';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  const cols = 10;
  const rows = 32;
  const pw = w / cols;
  const ph = h / rows;

  for (let r = 1; r < rows - 1; r++) {
    const floorLitBias = Math.random() * 0.55 + 0.15;
    for (let col = 0; col < cols; col++) {
      const lit = Math.random() < floorLitBias;
      const x = col * pw + 4;
      const y = r * ph + 3;
      if (lit) {
        const huePick = Math.random();
        const colStr =
          huePick < 0.55 ? '#ffe1a6' : huePick < 0.85 ? '#c6e5ff' : '#7dd3fc';
        ctx.fillStyle = colStr;
        ectx.fillStyle = colStr;
      } else {
        ctx.fillStyle = '#1f2e47';
        ectx.fillStyle = '#000000';
      }
      ctx.fillRect(x, y, pw - 8, ph - 6);
      ectx.fillRect(x, y, pw - 8, ph - 6);
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  const emissive = new THREE.CanvasTexture(ec);
  emissive.colorSpace = THREE.SRGBColorSpace;
  emissive.wrapS = THREE.RepeatWrapping;
  emissive.wrapT = THREE.RepeatWrapping;
  return { map, emissive };
}

function createFenceTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.52)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 128; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(128, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

interface SpectatorEntry {
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  amp: number;
}

export class TrackRenderer {
  public readonly group: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly world: RAPIER.World;
  private readonly circuit: BuiltCircuit;
  private readonly textures: PbrTextureSet;

  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];
  private readonly ownedTexs: THREE.Texture[] = [];
  private readonly rigidBodies: RAPIER.RigidBody[] = [];

  private roadMat!: THREE.MeshPhysicalMaterial;
  private runoffMat!: THREE.MeshStandardMaterial;
  private groundMat!: THREE.MeshStandardMaterial;
  private floodEmissiveMat!: THREE.MeshBasicMaterial;
  private cityMat: THREE.MeshStandardMaterial | null = null;
  private waterMat: THREE.ShaderMaterial | null = null;
  private readonly nightPointLights: THREE.PointLight[] = [];

  private readonly startRedMats: THREE.MeshStandardMaterial[] = [];
  private readonly startGreenMats: THREE.MeshStandardMaterial[] = [];

  private pitBoxInfo!: PitBoxInfo;
  private readonly pitCrewMembers: PitCrewMember[] = [];
  private pitGantryLightMat: THREE.MeshStandardMaterial | null = null;
  private pitGunSparkMat: THREE.MeshBasicMaterial | null = null;

  private readonly leftRunoff: Float32Array;
  private readonly rightRunoff: Float32Array;
  private readonly leftBarrierPts: Float32Array;
  private readonly rightBarrierPts: Float32Array;
  private readonly leftBarrierValid: Uint8Array;
  private readonly rightBarrierValid: Uint8Array;

  private spectatorMesh: THREE.InstancedMesh | null = null;
  private readonly spectatorData: SpectatorEntry[] = [];
  private readonly dummy = new THREE.Object3D();
  private weather: WeatherPreset;
  private spectatorTimer = 0;

  constructor(
    scene: THREE.Scene,
    world: RAPIER.World,
    circuit: BuiltCircuit,
    textures: PbrTextureSet,
    weather: WeatherPreset,
  ) {
    this.scene = scene;
    this.world = world;
    this.circuit = circuit;
    this.textures = textures;
    this.weather = weather;

    this.group = new THREE.Group();
    this.group.name = `Track_${circuit.id}`;
    scene.add(this.group);

    // Compute safe non-self-intersecting runoff widths & barrier polylines BEFORE building meshes/colliders
    const safeRunoffs = this.computeSafeRunoffs();
    this.leftRunoff = safeRunoffs.left;
    this.rightRunoff = safeRunoffs.right;
    const polylines = this.buildSafeBarrierPolylines();
    this.leftBarrierPts = polylines.leftPts;
    this.rightBarrierPts = polylines.rightPts;
    this.leftBarrierValid = polylines.leftValid;
    this.rightBarrierValid = polylines.rightValid;

    const spatial = buildSpatialCheck(circuit, 5.0);

    this.buildBaseTerrainAndSafetyFloor();
    this.buildAsphaltAndRunoffs();
    this.buildKerbs();
    this.buildBarriersAndFences();
    this.buildStartGantryAndGrid();
    this.buildSectorGantries();
    this.buildAeroZones();
    this.buildPitLaneAndGarages();
    this.buildPitBoxAndCrew();
    this.buildBrakingBoards();
    this.buildGrandstandsAndSpectators(spatial);
    this.buildCornerTireWalls();
    this.buildInstancedCornerProps(spatial);
    this.buildFloodlights(spatial);
    this.buildBiomeScenery(spatial);
    this.buildIconicLandmarks(spatial);

    this.setWeather(weather);
    this.setStartLights(0, false);
  }

  /**
   * Computes safe per-sample left/right runoff widths so tight hairpins and nearby opposite
   * straights NEVER cause barriers or runoff ribbons to fold inside-out or cross the asphalt.
   */
  private computeSafeRunoffs(): { left: Float32Array; right: Float32Array } {
    const samples = this.circuit.samples;
    const n = samples.length;
    const left = new Float32Array(n);
    const right = new Float32Array(n);

    const applyCurvatureAndProximityClamp = (enforceOnly: boolean): void => {
      // A. Curvature clamp on the inside of turns (strictly <= 0.65 / |curvature|)
      for (let i = 0; i < n; i++) {
        const s = samples[i];
        const hw = s.roadWidth * 0.5;
        let lRun = enforceOnly ? left[i] : s.runoffWidth;
        let rRun = enforceOnly ? right[i] : s.runoffWidth;

        const absCurv = Math.abs(s.curvature);
        if (absCurv > 1e-4) {
          const innerTurnRadius = 1 / absCurv;
          const maxInnerOffset = Math.max(hw + 0.5, innerTurnRadius * 0.65);
          const maxInnerRunoff = Math.max(0.5, maxInnerOffset - hw);
          // curvature > 0 = left turn (center on left = -1); < 0 = right turn (center on right = +1)
          if (s.curvature > 0) {
            lRun = Math.min(lRun, maxInnerRunoff);
          } else {
            rRun = Math.min(rRun, maxInnerRunoff);
          }
        }

        left[i] = lRun;
        right[i] = rRun;
      }

      // B. Tight hairpin & non-adjacent track proximity clearance
      // Check ALL samples j with cyclicGap >= 4 whenever track bent >60 deg (dot < 0.45) OR cyclicGap > 14
      const probeDistSq = 56 * 56;
      for (let i = 0; i < n; i++) {
        const s = samples[i];
        const hw = s.roadWidth * 0.5;

        const nearby: CircuitSample[] = [];
        for (let j = 0; j < n; j++) {
          const dIdx = Math.min(Math.abs(i - j), n - Math.abs(i - j));
          if (dIdx < 4) continue;
          const o = samples[j];
          const dotT = s.tangent.x * o.tangent.x + s.tangent.z * o.tangent.z;
          if (dIdx <= 14 && dotT >= 0.45) continue;
          const dx = o.pos.x - s.pos.x;
          const dz = o.pos.z - s.pos.z;
          if (dx * dx + dz * dz < probeDistSq) {
            nearby.push(o);
          }
        }

        if (nearby.length === 0) continue;

        for (const side of [-1, 1] as const) {
          const curMax = side === -1 ? left[i] : right[i];
          let safeRun = curMax;
          for (let testRun = 0.5; testRun <= curMax; testRun += 0.45) {
            const lat = side * (hw + testRun);
            const px = s.pos.x + s.right.x * lat;
            const pz = s.pos.z + s.right.z * lat;
            let blocked = false;
            for (let k = 0; k < nearby.length; k++) {
              const o = nearby[k];
              const minClear = o.roadWidth * 0.55 + 2.2;
              const dx = px - o.pos.x;
              const dz = pz - o.pos.z;
              if (dx * dx + dz * dz < minClear * minClear) {
                blocked = true;
                break;
              }
            }
            if (blocked) {
              safeRun = Math.max(0.5, testRun - 0.45);
              break;
            }
          }
          if (side === -1) left[i] = Math.min(left[i], safeRun);
          else right[i] = Math.min(right[i], safeRun);
        }
      }
    };

    // 1. Initial hard curvature + hairpin proximity clamp
    applyCurvatureAndProximityClamp(false);

    // 2. 3-pass moving average smoothing (closed loop)
    const tmp = new Float32Array(n);
    for (const arr of [left, right]) {
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < n; i++) {
          const p = arr[(i - 1 + n) % n];
          const c = arr[i];
          const nx = arr[(i + 1) % n];
          tmp[i] = Math.max(0.5, Math.min(samples[i].runoffWidth, p * 0.25 + c * 0.5 + nx * 0.25));
        }
        arr.set(tmp);
      }
    }

    // 3. Re-enforce hard clamps so smoothing never pushes a barrier back into a hairpin
    applyCurvatureAndProximityClamp(true);

    // 4. Iterative monotonic forward progression clamp so barrier ribbons NEVER invert or fold back
    for (const side of [-1, 1] as const) {
      const arr = side === -1 ? left : right;
      for (let pass = 0; pass < 10; pass++) {
        let changed = false;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const si = samples[i];
          const sj = samples[j];
          const li = side * (si.roadWidth * 0.5 + arr[i]);
          const lj = side * (sj.roadWidth * 0.5 + arr[j]);
          const dx = sj.pos.x + sj.right.x * lj - (si.pos.x + si.right.x * li);
          const dy = sj.pos.y + sj.right.y * lj - (si.pos.y + si.right.y * li);
          const dz = sj.pos.z + sj.right.z * lj - (si.pos.z + si.right.z * li);
          const dotFwd = dx * si.tangent.x + dy * si.tangent.y + dz * si.tangent.z;
          if (dotFwd < 0.15) {
            if (arr[i] > 0.48) {
              arr[i] = Math.max(0.45, arr[i] * 0.72);
              changed = true;
            }
            if (arr[j] > 0.48) {
              arr[j] = Math.max(0.45, arr[j] * 0.72);
              changed = true;
            }
          }
        }
        if (!changed) break;
      }
    }

    // 5. Expand pitSide outer safety barrier across the dedicated Pit Lane window
    //    so all 40 circuits have a wide, open, physically separated 7.5m Pit Lane!
    const pitSide = this.circuit.profile.pitSide;
    const pitArr = pitSide === -1 ? left : right;
    for (let i = 0; i < n; i++) {
      const u = this.signedDistFromStart(samples[i].s);
      const expand = this.getPitWindowExpandFactor(u);
      if (expand > 0) {
        pitArr[i] = Math.max(pitArr[i], 9.45 * expand);
      }
    }

    return { left, right };
  }

  private signedDistFromStart(s: number): number {
    const len = this.circuit.lengthMeters;
    let u = ((s % len) + len) % len;
    if (u > len * 0.5) u -= len;
    return u;
  }

  private getPitWindowExpandFactor(signedU: number): number {
    const smooth = (t: number): number => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };
    if (signedU < -115 || signedU > 145) return 0;
    if (signedU < -62) return smooth((signedU + 115) / 53);
    if (signedU <= 82) return 1;
    return smooth((145 - signedU) / 63);
  }

  private getSafeRunoff(index: number, side: -1 | 1): number {
    const n = this.circuit.samples.length;
    const idx = ((index % n) + n) % n;
    return side === -1 ? this.leftRunoff[idx] : this.rightRunoff[idx];
  }

  /**
   * Builds explicit left/right barrier polylines, eliminates all backward/bowtie folds at
   * extreme hairpins, and marks any segment that still intrudes into a non-adjacent road leg
   * as invalid so it is omitted from both visual meshes and Rapier wall colliders.
   */
  private buildSafeBarrierPolylines(): {
    leftPts: Float32Array;
    rightPts: Float32Array;
    leftValid: Uint8Array;
    rightValid: Uint8Array;
  } {
    const samples = this.circuit.samples;
    const n = samples.length;
    const leftPts = new Float32Array(n * 3);
    const rightPts = new Float32Array(n * 3);
    const leftValid = new Uint8Array(n);
    const rightValid = new Uint8Array(n);

    const writePt = (pts: Float32Array, i: number, side: -1 | 1, runArr: Float32Array): void => {
      const s = samples[i];
      const lat = side * (s.roadWidth * 0.5 + runArr[i]);
      pts[i * 3] = s.pos.x + s.right.x * lat;
      pts[i * 3 + 1] = s.pos.y + s.right.y * lat;
      pts[i * 3 + 2] = s.pos.z + s.right.z * lat;
    };

    for (let i = 0; i < n; i++) {
      writePt(leftPts, i, -1, this.leftRunoff);
      writePt(rightPts, i, 1, this.rightRunoff);
      leftValid[i] = 1;
      rightValid[i] = 1;
    }

    // Pass 1: Eliminate ALL bowtie / backward-folded hairpin segments
    for (const side of [-1, 1] as const) {
      const pts = side === -1 ? leftPts : rightPts;
      const runArr = side === -1 ? this.leftRunoff : this.rightRunoff;

      for (let pass = 0; pass < 12; pass++) {
        let folded = false;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const si = samples[i];
          const dx = pts[j * 3] - pts[i * 3];
          const dz = pts[j * 3 + 2] - pts[i * 3 + 2];
          const dotFwd = dx * si.tangent.x + dz * si.tangent.z;
          if (dotFwd <= 0.1) {
            folded = true;
            // Pull both runoff widths inward toward safe hugging distance
            runArr[i] = Math.max(0.35, runArr[i] * 0.65);
            runArr[j] = Math.max(0.35, runArr[j] * 0.65);
            writePt(pts, i, side, runArr);
            writePt(pts, j, side, runArr);

            // Smooth the pinched vertex laterally while keeping it strictly outside halfRoad + 0.35m
            const prev = (i - 1 + n) % n;
            const avgX = (pts[prev * 3] + pts[i * 3] + pts[j * 3]) / 3;
            const avgZ = (pts[prev * 3 + 2] + pts[i * 3 + 2] + pts[j * 3 + 2]) / 3;
            const projLat =
              ((avgX - si.pos.x) * si.right.x + (avgZ - si.pos.z) * si.right.z) * side;
            const minLat = si.roadWidth * 0.5 + 0.35;
            const maxLat = si.roadWidth * 0.5 + si.runoffWidth;
            const clampedLat = Math.max(minLat, Math.min(maxLat, projLat));
            runArr[i] = clampedLat - si.roadWidth * 0.5;
            writePt(pts, i, side, runArr);
          }
        }
        if (!folded) break;
      }

      // Pass 2: Hard road-intrusion guard — omit any barrier segment touching non-adjacent road
      // or still pin-folded backwards after relaxation
      const valid = side === -1 ? leftValid : rightValid;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const si = samples[i];
        const x0 = pts[i * 3];
        const y0 = pts[i * 3 + 1];
        const z0 = pts[i * 3 + 2];
        const x1 = pts[j * 3];
        const y1 = pts[j * 3 + 1];
        const z1 = pts[j * 3 + 2];

        const dotFwd = (x1 - x0) * si.tangent.x + (z1 - z0) * si.tangent.z;
        if (dotFwd <= 0.05) {
          valid[i] = 0;
          continue;
        }

        let intrudes = false;
        // Check 25%, 50%, 75% along segment against all non-adjacent track centerlines
        for (const t of [0.25, 0.5, 0.75]) {
          const px = x0 + (x1 - x0) * t;
          const py = y0 + (y1 - y0) * t;
          const pz = z0 + (z1 - z0) * t;
          for (let k = 0; k < n; k++) {
            const dIdx = Math.min(Math.abs(i - k), n - Math.abs(i - k));
            if (dIdx < 4) continue;
            const sk = samples[k];
            if (Math.abs(py - sk.pos.y) >= 4.5) continue;
            const minClear = sk.roadWidth * 0.54 + 0.4;
            const dx = px - sk.pos.x;
            const dz = pz - sk.pos.z;
            if (dx * dx + dz * dz < minClear * minClear) {
              intrudes = true;
              break;
            }
          }
          if (intrudes) break;
        }
        if (intrudes) {
          valid[i] = 0;
        }
      }
    }

    return { leftPts, rightPts, leftValid, rightValid };
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMats.push(m);
    return m;
  }

  private trackTex<T extends THREE.Texture>(t: T): T {
    this.ownedTexs.push(t);
    return t;
  }

  private createStaticTrimesh(
    vertices: Float32Array,
    indices: Uint32Array,
    friction: number,
    restitution: number,
  ): void {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const colDesc = RAPIER.ColliderDesc.trimesh(vertices, indices)
      .setFriction(friction)
      .setRestitution(restitution);
    this.world.createCollider(colDesc, body);
    this.rigidBodies.push(body);
  }

  private buildBaseTerrainAndSafetyFloor(): void {
    const b = this.circuit.bounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) + 1800;
    const biome = this.circuit.profile.biome;

    // Ground plane sitting slightly below minY with displaced rolling hills outside safe circuit perimeter
    const groundY = b.minY - 0.8;
    const groundGeo = this.trackGeo(
      biome !== 'coastal'
        ? new THREE.PlaneGeometry(span, span, 72, 72)
        : new THREE.PlaneGeometry(span, span),
    );
    groundGeo.rotateX(-Math.PI * 0.5);

    if (biome !== 'coastal') {
      const posAttr = groundGeo.getAttribute('position') as THREE.BufferAttribute;
      const halfBoxX = (b.maxX - b.minX) * 0.5 + 32;
      const halfBoxZ = (b.maxZ - b.minZ) * 0.5 + 32;
      for (let i = 0; i < posAttr.count; i++) {
        const lx = posAttr.getX(i);
        const lz = posAttr.getZ(i);
        const dx = Math.max(0, Math.abs(lx) - halfBoxX);
        const dz = Math.max(0, Math.abs(lz) - halfBoxZ);
        const distOutside = Math.hypot(dx, dz);
        if (distOutside > 45) {
          const t = Math.min(1, Math.max(0, (distOutside - 45) / (220 - 45)));
          const blend = t * t * (3 - 2 * t);
          const wx = cx + lx;
          const wz = cz + lz;
          const height =
            (Math.sin(wx * 0.008) * Math.cos(wz * 0.007) * 16 +
              Math.sin(wx * 0.021 + wz * 0.017) * 6 +
              Math.cos(wx * 0.045 - wz * 0.038) * 2.2) *
            blend;
          posAttr.setY(i, Math.max(-1.8, height));
        }
      }
      groundGeo.computeVertexNormals();
      const uvAttr = groundGeo.getAttribute('uv');
      if (uvAttr) groundGeo.setAttribute('uv2', uvAttr);
    }

    if (biome === 'desert') {
      this.groundMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#b89464',
          map: this.textures.gravelMap,
          normalMap: this.textures.gravelNormal,
          normalScale: new THREE.Vector2(0.85, 0.85),
          aoMap: this.textures.gravelAo,
          aoMapIntensity: 0.5,
          roughness: 0.94,
          metalness: 0.02,
        }),
      );
    } else if (biome === 'city') {
      this.groundMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#2d333d',
          normalMap: this.textures.asphaltNormal,
          normalScale: new THREE.Vector2(0.45, 0.45),
          aoMap: this.textures.asphaltAo,
          aoMapIntensity: 0.35,
          roughness: 0.92,
          metalness: 0.08,
        }),
      );
    } else if (biome === 'coastal') {
      this.groundMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#34523a',
          map: this.textures.grassMap,
          normalMap: this.textures.grassNormal,
          normalScale: new THREE.Vector2(0.75, 0.75),
          aoMap: this.textures.grassAo,
          aoMapIntensity: 0.5,
          roughness: 0.92,
          metalness: 0.02,
        }),
      );
    } else {
      this.groundMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: biome === 'mountain' ? '#324d31' : '#3d6334',
          map: this.textures.grassMap,
          normalMap: this.textures.grassNormal,
          normalScale: new THREE.Vector2(0.8, 0.8),
          aoMap: this.textures.grassAo,
          aoMapIntensity: 0.5,
          roughness: 0.93,
          metalness: 0.02,
        }),
      );
    }

    if (biome !== 'coastal') {
      const groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
      groundMesh.position.set(cx, groundY, cz);
      groundMesh.receiveShadow = true;
      this.group.add(groundMesh);
    } else {
      // Coastal island apron directly around track, shimmering sea outside
      const islandW = b.maxX - b.minX + 260;
      const islandD = b.maxZ - b.minZ + 260;
      const islandGeo = this.trackGeo(new THREE.PlaneGeometry(islandW, islandD));
      islandGeo.rotateX(-Math.PI * 0.5);
      const islandMesh = new THREE.Mesh(islandGeo, this.groundMat);
      islandMesh.position.set(cx, groundY + 0.15, cz);
      islandMesh.receiveShadow = true;
      this.group.add(islandMesh);
    }

    // Invisible safety catch collider below entire circuit so nothing falls into the void
    const safetyBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, b.minY - 2.6, cz),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(span * 0.5, 0.5, span * 0.5).setFriction(0.9),
      safetyBody,
    );
    this.rigidBodies.push(safetyBody);
  }

  private buildAsphaltAndRunoffs(): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const len = this.circuit.lengthMeters;
    const isStreet = this.circuit.profile.biome === 'city' || this.circuit.profile.biome === 'coastal';
    const isDesert = this.circuit.profile.biome === 'desert';

    // 1. Main PBR Asphalt Ribbon (visual only; unified flat-across-section physics collider built below)
    const roadVerts = new Float32Array((n + 1) * 2 * 3);
    const roadUvs = new Float32Array((n + 1) * 2 * 2);
    const roadIdx = new Uint32Array(n * 6);
    // Single seamless drivable Rapier trimesh spanning left barrier to right barrier
    const unifiedPhysVerts = new Float32Array(n * 2 * 3);
    const unifiedPhysIdx = new Uint32Array(n * 6);

    for (let i = 0; i <= n; i++) {
      const s = samples[i % n];
      const hw = s.roadWidth * 0.5;
      const sDist = i === n ? len : s.s;
      const v = sDist / 13.5;

      const lx = s.pos.x - s.right.x * hw;
      const ly = s.pos.y - s.right.y * hw;
      const lz = s.pos.z - s.right.z * hw;
      const rx = s.pos.x + s.right.x * hw;
      const ry = s.pos.y + s.right.y * hw;
      const rz = s.pos.z + s.right.z * hw;

      const vBase = i * 6;
      roadVerts[vBase] = lx;
      roadVerts[vBase + 1] = ly;
      roadVerts[vBase + 2] = lz;
      roadVerts[vBase + 3] = rx;
      roadVerts[vBase + 4] = ry;
      roadVerts[vBase + 5] = rz;

      const uvBase = i * 4;
      roadUvs[uvBase] = 0;
      roadUvs[uvBase + 1] = v;
      roadUvs[uvBase + 2] = 1;
      roadUvs[uvBase + 3] = v;

      if (i < n) {
        const lOuter = hw + this.getSafeRunoff(i, -1) + 0.45;
        const rOuter = hw + this.getSafeRunoff(i, 1) + 0.45;
        unifiedPhysVerts[vBase] = s.pos.x - s.right.x * lOuter;
        unifiedPhysVerts[vBase + 1] = s.pos.y - s.right.y * lOuter;
        unifiedPhysVerts[vBase + 2] = s.pos.z - s.right.z * lOuter;
        unifiedPhysVerts[vBase + 3] = s.pos.x + s.right.x * rOuter;
        unifiedPhysVerts[vBase + 4] = s.pos.y + s.right.y * rOuter;
        unifiedPhysVerts[vBase + 5] = s.pos.z + s.right.z * rOuter;

        const i0 = i * 2;
        const i1 = i * 2 + 1;
        const i2 = (i + 1) * 2;
        const i3 = (i + 1) * 2 + 1;
        const o = i * 6;
        // CCW upward-facing triangles: (L0, R0, L1) and (R0, R1, L1)
        roadIdx[o] = i0;
        roadIdx[o + 1] = i1;
        roadIdx[o + 2] = i2;
        roadIdx[o + 3] = i1;
        roadIdx[o + 4] = i3;
        roadIdx[o + 5] = i2;

        const p2 = ((i + 1) % n) * 2;
        const p3 = p2 + 1;
        unifiedPhysIdx[o] = i0;
        unifiedPhysIdx[o + 1] = i1;
        unifiedPhysIdx[o + 2] = p2;
        unifiedPhysIdx[o + 3] = i1;
        unifiedPhysIdx[o + 4] = p3;
        unifiedPhysIdx[o + 5] = p2;
      }
    }

    const roadGeo = this.trackGeo(new THREE.BufferGeometry());
    roadGeo.setAttribute('position', new THREE.BufferAttribute(roadVerts, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(roadUvs, 2));
    roadGeo.setAttribute('uv2', new THREE.BufferAttribute(roadUvs, 2));
    roadGeo.setIndex(new THREE.BufferAttribute(roadIdx, 1));
    roadGeo.computeVertexNormals();

    this.roadMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        map: this.textures.asphaltMap,
        normalMap: this.textures.asphaltNormal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        bumpMap: this.textures.asphaltBump,
        bumpScale: 0.03,
        roughnessMap: this.textures.asphaltRough,
        aoMap: this.textures.asphaltAo,
        aoMapIntensity: 0.45,
        roughness: 0.88,
        metalness: 0.06,
        clearcoat: 0.0,
        clearcoatRoughness: 0.1,
      }),
    );

    const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    // One unified continuous flat-across-section Rapier trimesh (zero seams/steps)
    this.createStaticTrimesh(unifiedPhysVerts, unifiedPhysIdx, 1.0, 0.0);

    // 2. Left & Right Run-Off Aprons (visual only; covered by unified flat physics collider above)
    this.runoffMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: isStreet ? this.textures.asphaltMap : this.textures.gravelMap,
        normalMap: isStreet ? this.textures.asphaltNormal : this.textures.gravelNormal,
        normalScale: new THREE.Vector2(0.95, 0.95),
        bumpMap: isStreet ? this.textures.asphaltBump : this.textures.gravelDisp,
        bumpScale: isStreet ? 0.025 : 0.06,
        aoMap: isStreet ? this.textures.asphaltAo : this.textures.gravelAo,
        aoMapIntensity: 0.55,
        color: isStreet ? '#48505c' : isDesert ? '#c9a675' : '#9c9284',
        roughness: isStreet ? 0.85 : 0.96,
        metalness: 0.02,
      }),
    );

    for (const side of [-1, 1] as const) {
      const verts = new Float32Array((n + 1) * 2 * 3);
      const uvs = new Float32Array((n + 1) * 2 * 2);
      const idx = new Uint32Array(n * 6);

      for (let i = 0; i <= n; i++) {
        const s = samples[i % n];
        const hw = s.roadWidth * 0.5;
        const safeRun = this.getSafeRunoff(i, side);
        const innerLat = side * (hw - 0.12);
        const outerLat = side * (hw + safeRun + 0.35);
        const sDist = i === n ? len : s.s;
        const v = sDist / 10.0;

        // Tiny visual offset only to prevent z-fighting with road edge
        const ix = s.pos.x + s.right.x * innerLat - s.up.x * 0.012;
        const iy = s.pos.y + s.right.y * innerLat - s.up.y * 0.012;
        const iz = s.pos.z + s.right.z * innerLat - s.up.z * 0.012;

        const ox = s.pos.x + s.right.x * outerLat - s.up.x * 0.012;
        const oy = s.pos.y + s.right.y * outerLat - s.up.y * 0.012;
        const oz = s.pos.z + s.right.z * outerLat - s.up.z * 0.012;

        const vb = i * 6;
        const uvb = i * 4;
        if (side === 1) {
          verts[vb] = ix; verts[vb + 1] = iy; verts[vb + 2] = iz;
          verts[vb + 3] = ox; verts[vb + 4] = oy; verts[vb + 5] = oz;
        } else {
          verts[vb] = ox; verts[vb + 1] = oy; verts[vb + 2] = oz;
          verts[vb + 3] = ix; verts[vb + 4] = iy; verts[vb + 5] = iz;
        }
        uvs[uvb] = 0; uvs[uvb + 1] = v;
        uvs[uvb + 2] = Math.max(1, s.runoffWidth / 8.0); uvs[uvb + 3] = v;

        if (i < n) {
          const i0 = i * 2;
          const i1 = i * 2 + 1;
          const i2 = (i + 1) * 2;
          const i3 = (i + 1) * 2 + 1;
          const o = i * 6;
          idx[o] = i0; idx[o + 1] = i1; idx[o + 2] = i2;
          idx[o + 3] = i1; idx[o + 4] = i3; idx[o + 5] = i2;
        }
      }

      const geo = this.trackGeo(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setAttribute('uv2', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, this.runoffMat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    // 3. Soft sloped embankment skirt outside barriers dropping down to terrain level
    const skirtMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: isDesert ? '#ad8757' : isStreet ? '#313842' : '#2e4e2a',
        roughness: 0.96,
        metalness: 0.0,
      }),
    );
    const groundY = this.circuit.bounds.minY - 0.8;
    for (const side of [-1, 1] as const) {
      const verts = new Float32Array((n + 1) * 2 * 3);
      const idx = new Uint32Array(n * 6);
      for (let i = 0; i <= n; i++) {
        const s = samples[i % n];
        const safeRun = this.getSafeRunoff(i, side);
        const innerLat = side * (s.roadWidth * 0.5 + safeRun + 0.25);
        const outerLat = side * (s.roadWidth * 0.5 + safeRun + 18.0);
        const ix = s.pos.x + s.right.x * innerLat;
        const iy = s.pos.y + s.right.y * innerLat - 0.15;
        const iz = s.pos.z + s.right.z * innerLat;
        const ox = s.pos.x + s.right.x * outerLat;
        const oy = Math.min(groundY, s.pos.y - 2.4);
        const oz = s.pos.z + s.right.z * outerLat;
        const vb = i * 6;
        if (side === 1) {
          verts[vb] = ix; verts[vb + 1] = iy; verts[vb + 2] = iz;
          verts[vb + 3] = ox; verts[vb + 4] = oy; verts[vb + 5] = oz;
        } else {
          verts[vb] = ox; verts[vb + 1] = oy; verts[vb + 2] = oz;
          verts[vb + 3] = ix; verts[vb + 4] = iy; verts[vb + 5] = iz;
        }
        if (i < n) {
          const i0 = i * 2;
          const i1 = i * 2 + 1;
          const i2 = (i + 1) * 2;
          const i3 = (i + 1) * 2 + 1;
          const o = i * 6;
          idx[o] = i0; idx[o + 1] = i1; idx[o + 2] = i2;
          idx[o + 3] = i1; idx[o + 4] = i3; idx[o + 5] = i2;
        }
      }
      const geo = this.trackGeo(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, skirtMat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  private buildKerbs(): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const kerbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.kerbMap,
        normalMap: this.textures.kerbNormal,
        normalScale: new THREE.Vector2(1.1, 1.1),
        aoMap: this.textures.kerbAo,
        aoMapIntensity: 0.55,
        roughness: 0.68,
        metalness: 0.04,
      }),
    );

    const buildSideKerbs = (side: -1 | 1): void => {
      const flag = (s: CircuitSample) => (side === -1 ? s.kerbLeft : s.kerbRight);
      const runs: Array<number[]> = [];
      let current: number[] = [];

      for (let i = 0; i < n; i++) {
        if (flag(samples[i])) {
          current.push(i);
        } else if (current.length > 0) {
          if (current.length >= 2) runs.push(current);
          current = [];
        }
      }
      if (current.length >= 2) runs.push(current);

      for (const run of runs) {
        const m = run.length;
        // Visual-only flush low-profile kerbs (<= 0.035m) — zero collision ridge/launch hazard
        const verts = new Float32Array(m * 3 * 3);
        const uvs = new Float32Array(m * 3 * 2);
        const idx: number[] = [];

        for (let k = 0; k < m; k++) {
          const s = samples[run[k]];
          const hw = s.roadWidth * 0.5;
          const inner = side * (hw - 0.14);
          const mid = side * (hw + 0.52);
          const outer = side * (hw + 1.15);
          const v = (k * 6.0) / 4.2;

          const p0x = s.pos.x + s.right.x * inner + s.up.x * 0.005;
          const p0y = s.pos.y + s.right.y * inner + s.up.y * 0.005;
          const p0z = s.pos.z + s.right.z * inner + s.up.z * 0.005;

          const p1x = s.pos.x + s.right.x * mid + s.up.x * 0.028;
          const p1y = s.pos.y + s.right.y * mid + s.up.y * 0.028;
          const p1z = s.pos.z + s.right.z * mid + s.up.z * 0.028;

          const p2x = s.pos.x + s.right.x * outer + s.up.x * 0.004;
          const p2y = s.pos.y + s.right.y * outer + s.up.y * 0.004;
          const p2z = s.pos.z + s.right.z * outer + s.up.z * 0.004;

          const vb = k * 9;
          const uvb = k * 6;
          if (side === 1) {
            verts[vb] = p0x; verts[vb + 1] = p0y; verts[vb + 2] = p0z;
            verts[vb + 3] = p1x; verts[vb + 4] = p1y; verts[vb + 5] = p1z;
            verts[vb + 6] = p2x; verts[vb + 7] = p2y; verts[vb + 8] = p2z;
          } else {
            verts[vb] = p2x; verts[vb + 1] = p2y; verts[vb + 2] = p2z;
            verts[vb + 3] = p1x; verts[vb + 4] = p1y; verts[vb + 5] = p1z;
            verts[vb + 6] = p0x; verts[vb + 7] = p0y; verts[vb + 8] = p0z;
          }
          uvs[uvb] = 0; uvs[uvb + 1] = v;
          uvs[uvb + 2] = 0.5; uvs[uvb + 3] = v;
          uvs[uvb + 4] = 1; uvs[uvb + 5] = v;

          if (k < m - 1) {
            const a = k * 3;
            const b = (k + 1) * 3;
            idx.push(a, a + 1, b, a + 1, b + 1, b);
            idx.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
          }
        }

        const idxArr = new Uint32Array(idx);
        const geo = this.trackGeo(new THREE.BufferGeometry());
        geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        geo.setAttribute('uv2', new THREE.BufferAttribute(uvs, 2));
        geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, kerbMat);
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        this.group.add(mesh);
      }
    };

    buildSideKerbs(-1);
    buildSideKerbs(1);
  }

  private buildBarriersAndFences(): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const len = this.circuit.lengthMeters;
    const isStreet = this.circuit.profile.biome === 'city' || this.circuit.profile.biome === 'coastal';

    const barrierMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.barrierMap,
        roughness: 0.48,
        metalness: 0.25,
      }),
    );
    const capMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#94a3b8',
        roughness: 0.35,
        metalness: 0.75,
      }),
    );

    const fenceTex = isStreet ? this.trackTex(createFenceTexture()) : null;
    const fenceMat = fenceTex
      ? this.trackMat(
          new THREE.MeshBasicMaterial({
            map: fenceTex,
            transparent: true,
            opacity: 0.7,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        )
      : null;

    const wallBottom = -0.6;
    const wallTop = 1.45;
    const wallThick = 0.5;
    const physTop = 2.8;

    for (const side of [-1, 1] as const) {
      const pts = side === -1 ? this.leftBarrierPts : this.rightBarrierPts;
      const valid = side === -1 ? this.leftBarrierValid : this.rightBarrierValid;

      // Visual inner barrier ribbon with Kurapie 27 sponsor texture
      const verts = new Float32Array((n + 1) * 2 * 3);
      const uvs = new Float32Array((n + 1) * 2 * 2);
      const idx: number[] = [];

      // Top rail ribbon
      const capVerts = new Float32Array((n + 1) * 2 * 3);
      const capIdx: number[] = [];

      // Solid physics barrier wall (inner face + outer face + top cap)
      const physVerts = new Float32Array(n * 4 * 3);
      const physIdx: number[] = [];

      for (let i = 0; i <= n; i++) {
        const modI = i % n;
        const s = samples[modI];
        const ix = pts[modI * 3];
        const iy = pts[modI * 3 + 1];
        const iz = pts[modI * 3 + 2];
        const ox = ix + s.right.x * (side * wallThick);
        const oz = iz + s.right.z * (side * wallThick);
        const sDist = i === n ? len : s.s;
        // Right barrier faces -X (increasing s runs right-to-left from track view), so flip U to prevent mirroring
        const u = side === 1 ? -sDist / 16.0 : sDist / 16.0;

        const vb = i * 6;
        const uvb = i * 4;
        verts[vb] = ix; verts[vb + 1] = iy + wallBottom; verts[vb + 2] = iz;
        verts[vb + 3] = ix; verts[vb + 4] = iy + wallTop; verts[vb + 5] = iz;
        uvs[uvb] = u; uvs[uvb + 1] = 0;
        uvs[uvb + 2] = u; uvs[uvb + 3] = 1;

        capVerts[vb] = ix; capVerts[vb + 1] = iy + wallTop; capVerts[vb + 2] = iz;
        capVerts[vb + 3] = ox; capVerts[vb + 4] = iy + wallTop; capVerts[vb + 5] = oz;

        if (i < n) {
          // Physics 4-vertex ring: 0=innerBot, 1=innerTop, 2=outerTop, 3=outerBot
          const pb = i * 12;
          physVerts[pb] = ix; physVerts[pb + 1] = iy - 0.8; physVerts[pb + 2] = iz;
          physVerts[pb + 3] = ix; physVerts[pb + 4] = iy + physTop; physVerts[pb + 5] = iz;
          physVerts[pb + 6] = ox; physVerts[pb + 7] = iy + physTop; physVerts[pb + 8] = oz;
          physVerts[pb + 9] = ox; physVerts[pb + 10] = iy - 0.8; physVerts[pb + 11] = oz;

          // Omit conflicting or backward-folded barrier segments from BOTH visual mesh and Rapier collider
          if (valid[i] === 0) continue;

          const i0 = i * 2;
          const i1 = i * 2 + 1;
          const i2 = (i + 1) * 2;
          const i3 = (i + 1) * 2 + 1;

          // Inner wall faces TOWARD track center
          if (side === 1) {
            idx.push(i0, i1, i2, i1, i3, i2);
            capIdx.push(i0, i1, i2, i1, i3, i2);
          } else {
            idx.push(i0, i2, i1, i1, i2, i3);
            capIdx.push(i0, i2, i1, i1, i2, i3);
          }

          const a = i * 4;
          const b = ((i + 1) % n) * 4;
          // Inner face
          physIdx.push(a, a + 1, b, a + 1, b + 1, b);
          // Top face
          physIdx.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
          // Outer face
          physIdx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
        }
      }

      if (idx.length > 0) {
        const geo = this.trackGeo(new THREE.BufferGeometry());
        geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, barrierMat);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        this.group.add(mesh);

        const capGeo = this.trackGeo(new THREE.BufferGeometry());
        capGeo.setAttribute('position', new THREE.BufferAttribute(capVerts, 3));
        capGeo.setIndex(capIdx);
        capGeo.computeVertexNormals();
        this.group.add(new THREE.Mesh(capGeo, capMat));
      }

      if (physIdx.length > 0) {
        this.createStaticTrimesh(physVerts, new Uint32Array(physIdx), 0.2, 0.16);
      }

      // Street circuit debris catch fences above barriers (respecting valid mask)
      if (isStreet && fenceMat) {
        const fVerts = new Float32Array((n + 1) * 2 * 3);
        const fUvs = new Float32Array((n + 1) * 2 * 2);
        const fIdx: number[] = [];
        for (let i = 0; i <= n; i++) {
          const modI = i % n;
          const s = samples[modI];
          const bx = pts[modI * 3] + s.right.x * (side * 0.1);
          const by = pts[modI * 3 + 1];
          const bz = pts[modI * 3 + 2] + s.right.z * (side * 0.1);
          const vb = i * 6;
          const uvb = i * 4;
          fVerts[vb] = bx; fVerts[vb + 1] = by + wallTop; fVerts[vb + 2] = bz;
          fVerts[vb + 3] = bx; fVerts[vb + 4] = by + wallTop + 2.4; fVerts[vb + 5] = bz;
          const u = (i === n ? len : s.s) / 4.0;
          fUvs[uvb] = u; fUvs[uvb + 1] = 0;
          fUvs[uvb + 2] = u; fUvs[uvb + 3] = 1;
          if (i < n && valid[i] === 1) {
            const i0 = i * 2;
            const i1 = i * 2 + 1;
            const i2 = (i + 1) * 2;
            const i3 = (i + 1) * 2 + 1;
            fIdx.push(i0, i1, i2, i1, i3, i2);
          }
        }
        if (fIdx.length > 0) {
          const fGeo = this.trackGeo(new THREE.BufferGeometry());
          fGeo.setAttribute('position', new THREE.BufferAttribute(fVerts, 3));
          fGeo.setAttribute('uv', new THREE.BufferAttribute(fUvs, 2));
          fGeo.setIndex(fIdx);
          this.group.add(new THREE.Mesh(fGeo, fenceMat));
        }

        // Instanced vertical catch fence stanchions (only on valid segments)
        const postStep = 3;
        const postIndices: number[] = [];
        for (let idxSample = 0; idxSample < n; idxSample += postStep) {
          if (valid[idxSample] === 1) postIndices.push(idxSample);
        }
        if (postIndices.length > 0) {
          const postGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 2.5, 0.11));
          const posts = new THREE.InstancedMesh(postGeo, capMat, postIndices.length);
          for (let k = 0; k < postIndices.length; k++) {
            const idxSample = postIndices[k];
            const s = samples[idxSample];
            const px = pts[idxSample * 3] + s.right.x * (side * 0.12);
            const py = pts[idxSample * 3 + 1];
            const pz = pts[idxSample * 3 + 2] + s.right.z * (side * 0.12);
            this.dummy.position.set(px, py + wallTop + 1.25, pz);
            this.dummy.rotation.set(0, 0, 0);
            this.dummy.scale.setScalar(1);
            this.dummy.updateMatrix();
            posts.setMatrixAt(k, this.dummy.matrix);
          }
          this.group.add(posts);
        }
      }
    }
  }

  private buildStartGantryAndGrid(): void {
    const s0 = this.circuit.samples[0];
    const origin = new THREE.Vector3(s0.pos.x, s0.pos.y, s0.pos.z);
    const right = new THREE.Vector3(s0.right.x, s0.right.y, s0.right.z).normalize();
    const up = new THREE.Vector3(s0.up.x, s0.up.y, s0.up.z).normalize();
    const fwd = new THREE.Vector3(s0.tangent.x, s0.tangent.y, s0.tangent.z).normalize();

    const frameGroup = new THREE.Group();
    frameGroup.applyMatrix4(sampleFrameMatrix(origin, right, up, fwd));
    this.group.add(frameGroup);

    // 1. Checkered start/finish line across track
    const checkTex = this.trackTex(createCheckeredTexture());
    const checkGeo = this.trackGeo(new THREE.PlaneGeometry(s0.roadWidth - 0.5, 2.2));
    checkGeo.rotateX(-Math.PI * 0.5);
    const checkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ map: checkTex, roughness: 0.72, metalness: 0.04 }),
    );
    const checkMesh = new THREE.Mesh(checkGeo, checkMat);
    checkMesh.position.set(0, 0.024, 0);
    checkMesh.receiveShadow = true;
    frameGroup.add(checkMesh);

    // 2. Start/Finish Gantry Truss & Overhead Sign Bridge
    const halfSpan = s0.roadWidth * 0.5 + 3.2;
    const gantryH = 7.4;
    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#1f2937', roughness: 0.4, metalness: 0.8 }),
    );
    const trimMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.3, metalness: 0.65 }),
    );

    const pillarGeo = this.trackGeo(new THREE.BoxGeometry(0.95, gantryH, 1.35));
    const pitSide = this.circuit.profile.pitSide;
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, steelMat);
      // Anchor pitSide gantry leg directly on the Pit Wall divider so Pit Lane stays 100% open
      const px = side === pitSide ? side * (s0.roadWidth * 0.5 + 1.12) : side * halfSpan;
      p.position.set(px, gantryH * 0.5, 0);
      p.scale.set(side === pitSide ? 0.52 : 1, 1, 1);
      p.castShadow = true;
      frameGroup.add(p);
    }

    const beamGeo = this.trackGeo(new THREE.BoxGeometry(halfSpan * 2 + 1.4, 1.45, 1.65));
    const beam = new THREE.Mesh(beamGeo, trimMat);
    beam.position.set(0, gantryH - 0.35, 0);
    beam.castShadow = true;
    frameGroup.add(beam);

    // Architectural steel truss cross-beams spanning above and beside the bridge
    const trussBarGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.18, 1.9));
    const upperBeamGeo = this.trackGeo(new THREE.BoxGeometry(halfSpan * 2 + 1.2, 0.22, 0.22));
    const upperFront = new THREE.Mesh(upperBeamGeo, steelMat);
    upperFront.position.set(0, gantryH + 0.68, 0.72);
    const upperBack = new THREE.Mesh(upperBeamGeo, steelMat);
    upperBack.position.set(0, gantryH + 0.68, -0.72);
    frameGroup.add(upperFront, upperBack);
    const diagGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 1.55, 0.14));
    for (let x = -halfSpan + 1.2; x <= halfSpan - 1.2; x += 3.2) {
      const brace = new THREE.Mesh(trussBarGeo, steelMat);
      brace.position.set(x, gantryH + 0.68, 0);
      frameGroup.add(brace);
      const d1 = new THREE.Mesh(diagGeo, steelMat);
      d1.position.set(x, gantryH + 0.25, 0.72);
      d1.rotation.z = 0.55;
      const d2 = new THREE.Mesh(diagGeo, steelMat);
      d2.position.set(x + 1.6, gantryH + 0.25, 0.72);
      d2.rotation.z = -0.55;
      frameGroup.add(d1, d2);
    }

    // Illuminated KURAPIE 27 banner on both faces
    const bannerTex = this.trackTex(
      createTextBannerTexture('KURAPIE 27', this.circuit.name.toUpperCase(), '#090d16', '#00d1ff'),
    );
    const bannerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: bannerTex,
        emissiveMap: bannerTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 0.45,
        roughness: 0.35,
      }),
    );
    const bannerGeo = this.trackGeo(new THREE.PlaneGeometry(halfSpan * 1.9, 1.32));
    const backBanner = new THREE.Mesh(bannerGeo, bannerMat);
    backBanner.position.set(0, gantryH - 0.35, 0.84);
    frameGroup.add(backBanner);

    const frontBanner = new THREE.Mesh(bannerGeo, bannerMat);
    frontBanner.rotation.y = Math.PI;
    frontBanner.position.set(0, gantryH - 0.35, -0.84);
    frameGroup.add(frontBanner);

    // 3. 5 Controllable Red Start Light Pods facing the starting grid (+Z local)
    const podGeo = this.trackGeo(new THREE.BoxGeometry(0.68, 1.55, 0.42));
    const lensGeo = this.trackGeo(new THREE.CircleGeometry(0.18, 16));
    const greenBarGeo = this.trackGeo(new THREE.BoxGeometry(0.52, 0.14, 0.08));
    const spacing = 1.15;

    for (let i = 0; i < 5; i++) {
      const lx = (i - 2) * spacing;
      const pod = new THREE.Mesh(podGeo, trimMat);
      pod.position.set(lx, gantryH - 1.95, 1.1);
      frameGroup.add(pod);

      const redMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#2b0a0d',
          emissive: new THREE.Color('#ff1a1a'),
          emissiveIntensity: 0.0,
          roughness: 0.25,
          metalness: 0.2,
        }),
      );
      this.startRedMats.push(redMat);

      for (const dy of [0.34, -0.14]) {
        const lens = new THREE.Mesh(lensGeo, redMat);
        lens.position.set(lx, gantryH - 1.95 + dy, 1.32);
        frameGroup.add(lens);
      }

      const greenMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#062619',
          emissive: new THREE.Color('#10ff88'),
          emissiveIntensity: 0.0,
          roughness: 0.25,
        }),
      );
      this.startGreenMats.push(greenMat);
      const greenBar = new THREE.Mesh(greenBarGeo, greenMat);
      greenBar.position.set(lx, gantryH - 2.55, 1.31);
      frameGroup.add(greenBar);
    }

    // 4. Painted White U-Shaped Starting Grid Boxes (20 slots)
    const lineMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: '#f1f5f9', transparent: true, opacity: 0.92 }),
    );
    const barFrontGeo = this.trackGeo(new THREE.PlaneGeometry(2.6, 0.18));
    barFrontGeo.rotateX(-Math.PI * 0.5);
    const barSideGeo = this.trackGeo(new THREE.PlaneGeometry(0.18, 2.2));
    barSideGeo.rotateX(-Math.PI * 0.5);

    for (const slot of this.circuit.gridSlots) {
      const sg = new THREE.Group();
      sg.position.set(slot.position.x, slot.position.y - 0.695, slot.position.z);
      sg.rotation.y = slot.yawRad;

      const frontBar = new THREE.Mesh(barFrontGeo, lineMat);
      frontBar.position.set(0, 0, -2.5);
      sg.add(frontBar);

      const leftBar = new THREE.Mesh(barSideGeo, lineMat);
      leftBar.position.set(-1.21, 0, -1.4);
      sg.add(leftBar);

      const rightBar = new THREE.Mesh(barSideGeo, lineMat);
      rightBar.position.set(1.21, 0, -1.4);
      sg.add(rightBar);

      this.group.add(sg);
    }
  }

  private buildSectorGantries(): void {
    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.45, metalness: 0.72 }),
    );
    for (let idx = 0; idx < 2; idx++) {
      const targetS = this.circuit.sectorDistances[idx];
      const s = this.circuit.samples.find((p) => p.s >= targetS);
      if (!s) continue;
      const g = new THREE.Group();
      g.applyMatrix4(
        sampleFrameMatrix(
          new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z),
          new THREE.Vector3(s.right.x, s.right.y, s.right.z).normalize(),
          new THREE.Vector3(s.up.x, s.up.y, s.up.z).normalize(),
          new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z).normalize(),
        ),
      );
      const halfSpan = s.roadWidth * 0.5 + 2.8;
      const h = 6.2;
      const pGeo = this.trackGeo(new THREE.BoxGeometry(0.45, h, 0.45));
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(pGeo, steelMat);
        post.position.set(side * halfSpan, h * 0.5, 0);
        g.add(post);
      }
      const bGeo = this.trackGeo(new THREE.BoxGeometry(halfSpan * 2 + 0.6, 0.95, 0.55));
      const bannerTex = this.trackTex(
        createTextBannerTexture(
          `SEKTÖR ${idx + 1}`,
          'ZAMAN ÖLÇÜM',
          '#0f172a',
          idx === 0 ? '#a855f7' : '#22c55e',
          '#f8fafc',
          512,
          128,
        ),
      );
      const bMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          map: bannerTex,
          emissiveMap: bannerTex,
          emissive: new THREE.Color('#ffffff'),
          emissiveIntensity: 0.35,
        }),
      );
      const beam = new THREE.Mesh(bGeo, bMat);
      beam.position.set(0, h - 0.4, 0);
      g.add(beam);
      this.group.add(g);
    }
  }

  private buildAeroZones(): void {
    const zones = this.circuit.aeroZones;
    if (!zones || zones.length === 0) return;

    const samples = this.circuit.samples;
    const n = samples.length;

    const startLineMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: '#10b981', transparent: true, opacity: 0.92 }),
    );
    const endLineMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: '#34d399', transparent: true, opacity: 0.78 }),
    );

    const startBoardTex = this.trackTex(
      createTextBannerTexture('AERO / DRS', 'BÖLGE BAŞLANGICI', '#061a14', '#10b981', '#ecfdf5', 512, 160),
    );
    const endBoardTex = this.trackTex(
      createTextBannerTexture('DRS SONU', 'Z-MODU', '#0f172a', '#f59e0b', '#fef3c7', 512, 160),
    );
    const startBoardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: startBoardTex,
        emissiveMap: startBoardTex,
        emissive: new THREE.Color('#10b981'),
        emissiveIntensity: 0.55,
        roughness: 0.35,
      }),
    );
    const endBoardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: endBoardTex,
        emissiveMap: endBoardTex,
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 0.42,
        roughness: 0.35,
      }),
    );
    const postMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.5, metalness: 0.75 }),
    );
    const boardGeo = this.trackGeo(new THREE.BoxGeometry(2.6, 0.95, 0.14));
    const postGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 2.3, 0.12));

    const placeMarker = (sampleIdx: number, isStart: boolean): void => {
      const s = samples[((sampleIdx % n) + n) % n];
      const g = new THREE.Group();
      g.applyMatrix4(
        sampleFrameMatrix(
          new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z),
          new THREE.Vector3(s.right.x, s.right.y, s.right.z).normalize(),
          new THREE.Vector3(s.up.x, s.up.y, s.up.z).normalize(),
          new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z).normalize(),
        ),
      );

      // Glowing emerald-cyan ground line across asphalt
      const lineGeo = this.trackGeo(new THREE.PlaneGeometry(s.roadWidth - 0.5, 0.65));
      lineGeo.rotateX(-Math.PI * 0.5);
      const line = new THREE.Mesh(lineGeo, isStart ? startLineMat : endLineMat);
      line.position.set(0, 0.022, 0);
      g.add(line);

      // Side AERO / DRS activation boards mounted cleanly right above the safe barrier line
      const bMat = isStart ? startBoardMat : endBoardMat;
      for (const side of [-1, 1] as const) {
        const safeRun = this.getSafeRunoff(sampleIdx, side);
        const x = side * (s.roadWidth * 0.5 + safeRun + 0.25);
        const board = new THREE.Mesh(boardGeo, bMat);
        board.scale.set(1.25, 1.25, 1);
        board.position.set(x, 2.75, 0);
        g.add(board);

        const pL = new THREE.Mesh(postGeo, postMat);
        pL.position.set(x - 0.95, 1.15, 0);
        const pR = new THREE.Mesh(postGeo, postMat);
        pR.position.set(x + 0.95, 1.15, 0);
        g.add(pL, pR);
      }

      this.group.add(g);
    };

    for (const zone of zones) {
      placeMarker(zone.startIndex, true);
      placeMarker(zone.endIndex, false);
    }
  }

  private buildPitLaneAndGarages(): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const side = this.circuit.profile.pitSide;
    const s0 = samples[0];
    const origin = new THREE.Vector3(s0.pos.x, s0.pos.y, s0.pos.z);
    const right = new THREE.Vector3(s0.right.x, s0.right.y, s0.right.z).normalize();
    const up = new THREE.Vector3(s0.up.x, s0.up.y, s0.up.z).normalize();
    const fwd = new THREE.Vector3(s0.tangent.x, s0.tangent.y, s0.tangent.z).normalize();

    const pitGroup = new THREE.Group();
    pitGroup.applyMatrix4(sampleFrameMatrix(origin, right, up, fwd));
    this.group.add(pitGroup);

    // Place sleek pit building cleanly behind the 7.5m dedicated Pit Lane & outer safety barrier
    const baseDist = s0.roadWidth * 0.5 + 10.6;
    const pitLen = 132;
    const pitDepth = 15;
    const garageCount = 10;
    const garageW = pitLen / garageCount;

    // Pit apron concrete slab
    const slabGeo = this.trackGeo(new THREE.BoxGeometry(10.5, 0.25, pitLen + 28));
    const slabMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#333b48', roughness: 0.85, metalness: 0.08 }),
    );
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.position.set(side * (baseDist - 2.2), 0.05, 0);
    slab.receiveShadow = true;
    pitGroup.add(slab);

    // Main paddock structure body (architectural dark concrete & anodized cladding)
    const bldgX = side * (baseDist + pitDepth * 0.5 + 1.2);
    const bodyGeo = this.trackGeo(new THREE.BoxGeometry(pitDepth, 11.2, pitLen));
    const bodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#181e28', roughness: 0.42, metalness: 0.48 }),
    );
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.set(bldgX, 5.6, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    pitGroup.add(body);

    // Upper floor dark reflective smoked-glass VIP Paddock Club suites
    const glassGeo = this.trackGeo(new THREE.BoxGeometry(pitDepth + 0.38, 3.6, pitLen - 2));
    const glassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#101d2e',
        emissive: new THREE.Color('#d9b88a'),
        emissiveIntensity: this.weather === 'night' ? 0.36 : this.weather === 'sunset' ? 0.26 : 0.05,
        roughness: 0.08,
        metalness: 0.9,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
      }),
    );
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.position.set(bldgX, 7.9, 0);
    pitGroup.add(glass);

    // Vertical aluminum window mullions framing VIP suites
    const mullionGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 3.7, 0.22));
    const mullionMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.3, metalness: 0.85 }),
    );
    for (let mz = -pitLen * 0.5 + 2; mz <= pitLen * 0.5 - 2; mz += garageW * 0.5) {
      const m = new THREE.Mesh(mullionGeo, mullionMat);
      m.position.set(bldgX - side * (pitDepth * 0.5 + 0.22), 7.9, mz);
      pitGroup.add(m);
    }

    // Overhanging anodized dark-trim cantilevered roof canopy + sleek aluminum fascia
    const roofGeo = this.trackGeo(new THREE.BoxGeometry(pitDepth + 5.2, 0.65, pitLen + 6));
    const roofMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#27303f', roughness: 0.32, metalness: 0.65 }),
    );
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(bldgX - side * 1.9, 11.4, 0);
    roof.castShadow = true;
    pitGroup.add(roof);

    const fasciaGeo = this.trackGeo(new THREE.BoxGeometry(0.25, 0.28, pitLen + 6.1));
    const fasciaMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#e10600' }));
    const fascia = new THREE.Mesh(fasciaGeo, fasciaMat);
    fascia.position.set(bldgX - side * (pitDepth * 0.5 + 4.5), 11.2, 0);
    pitGroup.add(fascia);

    // 10 illuminated fictional team garages along the track-facing facade
    const bayGeo = this.trackGeo(new THREE.BoxGeometry(0.4, 3.9, garageW - 1.8));
    const bayDarkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#11161f',
        emissive: new THREE.Color('#ffe8c4'),
        emissiveIntensity: 0.22,
        roughness: 0.58,
      }),
    );
    const headerGeo = this.trackGeo(new THREE.BoxGeometry(0.5, 0.38, garageW - 0.9));

    const faceX = side * (baseDist + 1.1);
    for (let i = 0; i < garageCount; i++) {
      const gz = -pitLen * 0.5 + (i + 0.5) * garageW;
      const bay = new THREE.Mesh(bayGeo, bayDarkMat);
      bay.position.set(faceX, 1.95, gz);
      pitGroup.add(bay);

      const team = FICTIONAL_TEAMS[i % FICTIONAL_TEAMS.length];
      const hdrMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: team.primaryColor,
          roughness: 0.35,
          metalness: 0.5,
        }),
      );
      const hdr = new THREE.Mesh(headerGeo, hdrMat);
      hdr.position.set(faceX - side * 0.15, 4.18, gz);
      pitGroup.add(hdr);
    }

    // Roof paddock branding sign facing track (clean motorsport red accent)
    const paddockTex = this.trackTex(
      createTextBannerTexture('KURAPIE PADDOCK', 'VIP SUITES  •  PIT GARAGES', '#0b0c0e', '#e10600', '#f8fafc', 1024, 160),
    );
    const signMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: paddockTex,
        emissiveMap: paddockTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 0.32,
      }),
    );
    const signGeo = this.trackGeo(new THREE.PlaneGeometry(52, 5.0));
    const sign = new THREE.Mesh(signGeo, signMat);
    sign.position.set(bldgX - side * (pitDepth * 0.5 + 2.4), 14.1, 0);
    sign.rotation.y = side === 1 ? -Math.PI * 0.5 : Math.PI * 0.5;
    pitGroup.add(sign);

    // Ensure no unused warning on n
    void n;
  }

  /**
   * Builds a REAL, physically separated 7.5 m-wide Pit Lane on ALL 40 circuits:
   * dedicated asphalt ribbon, Pit Wall divider (with open entry/exit aprons & Rapier collider),
   * painted 80 speed-limit markings, entry/exit bollards, Pit Box target pad, and animated
   * 6-person Pit Crew.
   */
  private buildPitBoxAndCrew(): void {
    const side = this.circuit.profile.pitSide;
    const len = this.circuit.lengthMeters;
    const entryU = -115;
    const wallStartU = -60;
    const wallEndU = 80;
    const exitU = 145;
    const boxU = 24;

    const entryS = (len + entryU) % len;
    const boxS = (boxU + len) % len;
    const exitS = exitU % len;

    // 1. Dedicated Pit Lane Asphalt Ribbon (7.5 m wide) + white guide edges + yellow center lane line
    const segCount = 64;
    const laneVerts = new Float32Array((segCount + 1) * 2 * 3);
    const laneUvs = new Float32Array((segCount + 1) * 2 * 2);
    const laneIdx: number[] = [];
    const pitLanePath: Array<{ x: number; z: number }> = [];

    const edgeVerts = new Float32Array((segCount + 1) * 2 * 3);
    const dashGeo = this.trackGeo(new THREE.PlaneGeometry(0.18, 3.2));
    dashGeo.rotateX(-Math.PI * 0.5);
    const dashMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#f59e0b' }));
    const dashMatrices: THREE.Matrix4[] = [];

    for (let i = 0; i <= segCount; i++) {
      const frac = i / segCount;
      const u = entryU + frac * (exitU - entryU);
      const sPos = (u + len) % len;
      const sp = sampleCircuitAtDistance(this.circuit, sPos);
      const hw = sp.roadWidth * 0.5;
      const expand = this.getPitWindowExpandFactor(u);

      const innerLat = side * (hw + 1.4 * expand);
      const outerLat = side * (hw + Math.max(1.8, 8.9 * expand));
      const midLat = (innerLat + outerLat) * 0.5;

      const ix = sp.pos.x + sp.right.x * innerLat + sp.up.x * 0.016;
      const iy = sp.pos.y + sp.right.y * innerLat + sp.up.y * 0.016;
      const iz = sp.pos.z + sp.right.z * innerLat + sp.up.z * 0.016;

      const ox = sp.pos.x + sp.right.x * outerLat + sp.up.x * 0.016;
      const oy = sp.pos.y + sp.right.y * outerLat + sp.up.y * 0.016;
      const oz = sp.pos.z + sp.right.z * outerLat + sp.up.z * 0.016;

      const vb = i * 6;
      const uvb = i * 4;
      if (side === 1) {
        laneVerts[vb] = ix; laneVerts[vb + 1] = iy; laneVerts[vb + 2] = iz;
        laneVerts[vb + 3] = ox; laneVerts[vb + 4] = oy; laneVerts[vb + 5] = oz;
      } else {
        laneVerts[vb] = ox; laneVerts[vb + 1] = oy; laneVerts[vb + 2] = oz;
        laneVerts[vb + 3] = ix; laneVerts[vb + 4] = iy; laneVerts[vb + 5] = iz;
      }
      laneUvs[uvb] = 0; laneUvs[uvb + 1] = u / 11.0;
      laneUvs[uvb + 2] = 1; laneUvs[uvb + 3] = u / 11.0;

      edgeVerts[vb] = ix; edgeVerts[vb + 1] = iy + 0.008; edgeVerts[vb + 2] = iz;
      edgeVerts[vb + 3] = ox; edgeVerts[vb + 4] = oy + 0.008; edgeVerts[vb + 5] = oz;

      if (i % 2 === 0) {
        pitLanePath.push({
          x: sp.pos.x + sp.right.x * midLat,
          z: sp.pos.z + sp.right.z * midLat,
        });
      }

      if (i % 2 === 0 && u > -70 && u < 90) {
        const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
        this.dummy.position.set(
          sp.pos.x + sp.right.x * midLat,
          sp.pos.y + 0.025,
          sp.pos.z + sp.right.z * midLat,
        );
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        dashMatrices.push(this.dummy.matrix.clone());
      }

      if (i < segCount) {
        const i0 = i * 2;
        const i1 = i * 2 + 1;
        const i2 = (i + 1) * 2;
        const i3 = (i + 1) * 2 + 1;
        laneIdx.push(i0, i1, i2, i1, i3, i2);
      }
    }

    const pitAsphaltGeo = this.trackGeo(new THREE.BufferGeometry());
    pitAsphaltGeo.setAttribute('position', new THREE.BufferAttribute(laneVerts, 3));
    pitAsphaltGeo.setAttribute('uv', new THREE.BufferAttribute(laneUvs, 2));
    pitAsphaltGeo.setIndex(laneIdx);
    pitAsphaltGeo.computeVertexNormals();
    const pitAsphaltMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.asphaltMap,
        color: '#8f98a6',
        roughness: 0.78,
        metalness: 0.08,
      }),
    );
    const pitAsphalt = new THREE.Mesh(pitAsphaltGeo, pitAsphaltMat);
    pitAsphalt.receiveShadow = true;
    this.group.add(pitAsphalt);

    if (dashMatrices.length > 0) {
      const dashes = new THREE.InstancedMesh(dashGeo, dashMat, dashMatrices.length);
      for (let i = 0; i < dashMatrices.length; i++) dashes.setMatrixAt(i, dashMatrices[i]);
      this.group.add(dashes);
    }

    // 2. Concrete Pit Wall Divider (u = -60..+80 ONLY, keeping Entry & Exit wide open!)
    const wallSegs = 28;
    const wVerts = new Float32Array((wallSegs + 1) * 4 * 3);
    const wIdx: number[] = [];
    const wUvs = new Float32Array((wallSegs + 1) * 4 * 2);
    const visVerts: number[] = [];
    const visUvs: number[] = [];
    const visIdx: number[] = [];

    const wallInnerOffset = 0.85;
    const wallThick = 0.55;
    const wallH = 1.05;
    for (let i = 0; i <= wallSegs; i++) {
      const u = wallStartU + (i / wallSegs) * (wallEndU - wallStartU);
      const sp = sampleCircuitAtDistance(this.circuit, (u + len) % len);
      const hw = sp.roadWidth * 0.5;
      const latIn = side * (hw + wallInnerOffset);
      const latOut = side * (hw + wallInnerOffset + wallThick);

      const ix = sp.pos.x + sp.right.x * latIn;
      const iz = sp.pos.z + sp.right.z * latIn;
      const ox = sp.pos.x + sp.right.x * latOut;
      const oz = sp.pos.z + sp.right.z * latOut;
      const yB = sp.pos.y - 0.3;
      const yT = sp.pos.y + wallH;

      const vb = i * 12;
      wVerts[vb] = ix; wVerts[vb + 1] = yB; wVerts[vb + 2] = iz;
      wVerts[vb + 3] = ix; wVerts[vb + 4] = yT; wVerts[vb + 5] = iz;
      wVerts[vb + 6] = ox; wVerts[vb + 7] = yT; wVerts[vb + 8] = oz;
      wVerts[vb + 9] = ox; wVerts[vb + 10] = yB; wVerts[vb + 11] = oz;
      void wUvs;

      visVerts.push(ix, sp.pos.y, iz, ix, yT, iz);
      const uTex = side === 1 ? -u / 14.0 : u / 14.0;
      visUvs.push(uTex, 0, uTex, 1);

      if (i < wallSegs) {
        const a = i * 4;
        const b = (i + 1) * 4;
        wIdx.push(a, a + 1, b, a + 1, b + 1, b);
        wIdx.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
        wIdx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);

        const vi = i * 2;
        if (side === 1) {
          visIdx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
        } else {
          visIdx.push(vi, vi + 2, vi + 1, vi + 1, vi + 2, vi + 3);
        }
      }
    }

    const pitWallTex = this.trackTex(
      createTextBannerTexture('KURAPIE PIT WALL', '80 KM/S  •  PİT ŞERİDİ', '#11161f', '#f59e0b', '#f8fafc', 512, 128),
    );
    const pitWallVisMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: pitWallTex,
        roughness: 0.55,
        metalness: 0.25,
        side: THREE.DoubleSide,
      }),
    );
    const pwVisGeo = this.trackGeo(new THREE.BufferGeometry());
    pwVisGeo.setAttribute('position', new THREE.Float32BufferAttribute(visVerts, 3));
    pwVisGeo.setAttribute('uv', new THREE.Float32BufferAttribute(visUvs, 2));
    pwVisGeo.setIndex(visIdx);
    pwVisGeo.computeVertexNormals();
    this.group.add(new THREE.Mesh(pwVisGeo, pitWallVisMat));

    // Solid thick box-section top/outer visual cap
    const pwSolidGeo = this.trackGeo(new THREE.BufferGeometry());
    pwSolidGeo.setAttribute('position', new THREE.BufferAttribute(wVerts, 3));
    pwSolidGeo.setIndex(wIdx);
    pwSolidGeo.computeVertexNormals();
    const pwConcreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.85, metalness: 0.12 }),
    );
    this.group.add(new THREE.Mesh(pwSolidGeo, pwConcreteMat));

    // Rapier static wall collider ONLY along the middle Pit Wall divider
    this.createStaticTrimesh(wVerts, new Uint32Array(wIdx), 0.25, 0.12);

    // 3. Painted '80' asphalt speed-limit markings & Entry/Exit bollards
    const s80Tex = this.trackTex(createSpeed80Texture());
    const s80Geo = this.trackGeo(new THREE.PlaneGeometry(3.2, 3.2));
    s80Geo.rotateX(-Math.PI * 0.5);
    const s80Mat = this.trackMat(
      new THREE.MeshBasicMaterial({ map: s80Tex, transparent: true, opacity: 0.94 }),
    );
    for (const uMark of [-72, -16]) {
      const sp = sampleCircuitAtDistance(this.circuit, (uMark + len) % len);
      const expand = this.getPitWindowExpandFactor(uMark);
      const lat = side * (sp.roadWidth * 0.5 + (1.4 + 8.9) * 0.5 * expand);
      const mesh = new THREE.Mesh(s80Geo, s80Mat);
      mesh.position.set(sp.pos.x + sp.right.x * lat, sp.pos.y + 0.028, sp.pos.z + sp.right.z * lat);
      mesh.rotation.y = Math.atan2(-sp.tangent.x, -sp.tangent.z);
      this.group.add(mesh);
    }

    const bollardGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.85, 8));
    const bollardMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#f97316' }));
    for (const uBol of [-102, -88, -74, 92, 108, 124]) {
      const sp = sampleCircuitAtDistance(this.circuit, (uBol + len) % len);
      const lat = side * (sp.roadWidth * 0.5 + 0.95);
      const bol = new THREE.Mesh(bollardGeo, bollardMat);
      bol.position.set(sp.pos.x + sp.right.x * lat, sp.pos.y + 0.42, sp.pos.z + sp.right.z * lat);
      this.group.add(bol);
    }

    // 4. Pit Box dead-center inside the dedicated 7.5 m-wide Pit Lane
    const sBox = sampleCircuitAtDistance(this.circuit, boxS);
    const hw = sBox.roadWidth * 0.5;
    const lateralOffset = side * (hw + 5.15);

    const origin = new THREE.Vector3(
      sBox.pos.x + sBox.right.x * lateralOffset,
      sBox.pos.y,
      sBox.pos.z + sBox.right.z * lateralOffset,
    );
    const right = new THREE.Vector3(sBox.right.x, sBox.right.y, sBox.right.z).normalize();
    const up = new THREE.Vector3(sBox.up.x, sBox.up.y, sBox.up.z).normalize();
    const fwd = new THREE.Vector3(sBox.tangent.x, sBox.tangent.y, sBox.tangent.z).normalize();
    const yawRad = Math.atan2(-sBox.tangent.x, -sBox.tangent.z);

    this.pitBoxInfo = {
      boxPos: { x: origin.x, y: origin.y, z: origin.z },
      yawRad,
      boxS,
      entryS,
      exitS,
      lateralOffset,
      pitLanePath,
    };

    const boxGroup = new THREE.Group();
    boxGroup.name = 'PitBoxAndCrew';
    boxGroup.applyMatrix4(sampleFrameMatrix(origin, right, up, fwd));
    this.group.add(boxGroup);

    // 1. Painted glowing Pit Box target pad flush on asphalt
    const boxTex = this.trackTex(createPitBoxTexture());
    const padGeo = this.trackGeo(new THREE.PlaneGeometry(3.55, 6.8));
    padGeo.rotateX(-Math.PI * 0.5);
    const padMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: boxTex,
        transparent: true,
        opacity: 0.96,
      }),
    );
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(0, 0.028, 0);
    boxGroup.add(pad);

    // 2. Overhead Pit Boom Light Bar (RED while servicing, EMERALD GREEN on release)
    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.4, metalness: 0.8 }),
    );
    const mastX = side * 2.55;
    const mast = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.08, 0.11, 3.6, 8)), steelMat);
    mast.position.set(mastX, 1.8, -1.6);
    boxGroup.add(mast);

    const boom = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.8, 0.1, 0.12)), steelMat);
    boom.position.set(mastX - side * 1.35, 3.52, -1.6);
    boxGroup.add(boom);

    this.pitGantryLightMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#334155',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 0.25,
        roughness: 0.2,
      }),
    );
    const lightPod = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.1, 0.24, 0.22)),
      this.pitGantryLightMat,
    );
    lightPod.position.set(0, 3.38, -1.6);
    boxGroup.add(lightPod);

    // 3. PİT GİRİŞ • 80 and PİT ÇIKIŞ trackside boards
    const placePitSign = (sPos: number, title: string, sub: string, accent: string): void => {
      const sp = sampleCircuitAtDistance(this.circuit, sPos);
      const sg = new THREE.Group();
      sg.applyMatrix4(
        sampleFrameMatrix(
          new THREE.Vector3(sp.pos.x, sp.pos.y, sp.pos.z),
          new THREE.Vector3(sp.right.x, sp.right.y, sp.right.z).normalize(),
          new THREE.Vector3(sp.up.x, sp.up.y, sp.up.z).normalize(),
          new THREE.Vector3(sp.tangent.x, sp.tangent.y, sp.tangent.z).normalize(),
        ),
      );
      const sIdx = Math.floor((sPos / len) * this.circuit.samples.length) % this.circuit.samples.length;
      const sx = side * (sp.roadWidth * 0.5 + this.getSafeRunoff(sIdx, side) + 0.3);
      const tex = this.trackTex(
        createTextBannerTexture(title, sub, '#0b0c0e', accent, '#f8fafc', 512, 160),
      );
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({
          map: tex,
          emissiveMap: tex,
          emissive: new THREE.Color(accent),
          emissiveIntensity: 0.45,
          roughness: 0.35,
        }),
      );
      const b = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.8, 0.95, 0.14)), mat);
      b.position.set(sx, 2.55, 0);
      const pL = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.11, 2.2, 0.11)), steelMat);
      pL.position.set(sx - 0.9, 1.1, 0);
      const pR = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.11, 2.2, 0.11)), steelMat);
      pR.position.set(sx + 0.9, 1.1, 0);
      sg.add(b, pL, pR);
      this.group.add(sg);
    };
    placePitSign(entryS, 'PİT GİRİŞ • 80', 'HIZ LİMİTİ', '#f59e0b');
    placePitSign(exitS, 'PİT ÇIKIŞ', 'DİKKATLİ ÇIKIN', '#10b981');

    // 4. Animated 6-Person Pit Crew (front jack, rear jack, 4 wheel-gun mechanics)
    const suitMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#181e29', roughness: 0.72, metalness: 0.1 }),
    );
    const accentSuitMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.55, metalness: 0.15 }),
    );
    const helmetMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.18, metalness: 0.35 }),
    );
    const visorMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.08, metalness: 0.9 }),
    );
    const jackMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.28, metalness: 0.85 }),
    );
    this.pitGunSparkMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: '#facc15' }),
    );

    const legGeo = this.trackGeo(new THREE.CylinderGeometry(0.09, 0.08, 0.78, 7));
    const torsoGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.56, 0.24));
    const stripeGeo = this.trackGeo(new THREE.BoxGeometry(0.44, 0.14, 0.26));
    const headGeo = this.trackGeo(new THREE.SphereGeometry(0.15, 10, 8));
    const visorGeo = this.trackGeo(new THREE.BoxGeometry(0.2, 0.08, 0.1));
    const armGeo = this.trackGeo(new THREE.CylinderGeometry(0.06, 0.05, 0.52, 6));
    const gunGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.14, 0.38));
    const jackToolGeo = this.trackGeo(new THREE.BoxGeometry(0.55, 0.08, 0.9));

    const crewSpecs: Array<{
      kind: 'frontJack' | 'rearJack' | 'wheelGun';
      ready: [number, number];
      work: [number, number];
      readyYaw: number;
      workYaw: number;
    }> = [
      // Front jack (ahead of nose -Z)
      { kind: 'frontJack', ready: [side * 1.9, -4.1], work: [0, -3.15], readyYaw: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, workYaw: Math.PI },
      // Rear jack (behind rear +Z)
      { kind: 'rearJack', ready: [side * 1.9, 4.1], work: [0, 3.15], readyYaw: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, workYaw: 0 },
      // Front-left wheel gun
      { kind: 'wheelGun', ready: [-2.25, -1.9], work: [-1.42, -1.78], readyYaw: -Math.PI * 0.5, workYaw: -Math.PI * 0.5 },
      // Front-right wheel gun
      { kind: 'wheelGun', ready: [2.25, -1.9], work: [1.42, -1.78], readyYaw: Math.PI * 0.5, workYaw: Math.PI * 0.5 },
      // Rear-left wheel gun
      { kind: 'wheelGun', ready: [-2.25, 1.9], work: [-1.46, 1.78], readyYaw: -Math.PI * 0.5, workYaw: -Math.PI * 0.5 },
      // Rear-right wheel gun
      { kind: 'wheelGun', ready: [2.25, 1.9], work: [1.46, 1.78], readyYaw: Math.PI * 0.5, workYaw: Math.PI * 0.5 },
    ];

    for (const spec of crewSpecs) {
      const mGroup = new THREE.Group();
      const body = new THREE.Group();
      mGroup.add(body);

      const legL = new THREE.Mesh(legGeo, suitMat);
      legL.position.set(-0.11, 0.39, 0);
      const legR = new THREE.Mesh(legGeo, suitMat);
      legR.position.set(0.11, 0.39, 0);
      const torso = new THREE.Mesh(torsoGeo, suitMat);
      torso.position.set(0, 1.05, 0);
      torso.castShadow = true;
      const stripe = new THREE.Mesh(stripeGeo, accentSuitMat);
      stripe.position.set(0, 1.15, 0);
      const head = new THREE.Mesh(headGeo, helmetMat);
      head.position.set(0, 1.5, 0);
      const visor = new THREE.Mesh(visorGeo, visorMat);
      visor.position.set(0, 1.5, -0.12);
      const armL = new THREE.Mesh(armGeo, accentSuitMat);
      armL.position.set(-0.24, 1.02, -0.2);
      armL.rotation.x = Math.PI * 0.42;
      const armR = new THREE.Mesh(armGeo, accentSuitMat);
      armR.position.set(0.24, 1.02, -0.2);
      armR.rotation.x = Math.PI * 0.42;

      const isJack = spec.kind !== 'wheelGun';
      const toolMesh = new THREE.Mesh(
        isJack ? jackToolGeo : gunGeo,
        isJack ? jackMat : this.pitGunSparkMat,
      );
      if (isJack) {
        toolMesh.position.set(0, 0.14, -0.58);
      } else {
        toolMesh.position.set(0, 0.92, -0.45);
      }

      body.add(legL, legR, torso, stripe, head, visor, armL, armR, toolMesh);
      mGroup.position.set(spec.ready[0], 0, spec.ready[1]);
      mGroup.rotation.y = spec.readyYaw;
      boxGroup.add(mGroup);

      this.pitCrewMembers.push({
        group: mGroup,
        body,
        toolMesh,
        readyPos: new THREE.Vector3(spec.ready[0], 0, spec.ready[1]),
        workPos: new THREE.Vector3(spec.work[0], 0, spec.work[1]),
        readyYaw: spec.readyYaw,
        workYaw: spec.workYaw,
        kind: spec.kind,
      });
    }
  }

  public getPitBoxInfo(): PitBoxInfo {
    return {
      ...this.pitBoxInfo,
      boxPos: { ...this.pitBoxInfo.boxPos },
      pitLanePath: this.pitBoxInfo.pitLanePath.map((p) => ({ x: p.x, z: p.z })),
    };
  }

  /**
   * Animates the 6-person Pit Crew rushing in, kneeling with wheel guns & lifting jacks,
   * then clearing back out with a green overhead GO light.
   */
  public setPitCrewState(active: boolean, progress01: number): void {
    const p = Math.max(0, Math.min(1, progress01));

    if (!active) {
      for (const m of this.pitCrewMembers) {
        m.group.position.copy(m.readyPos);
        m.group.rotation.y = m.readyYaw;
        m.body.position.y = 0;
        m.body.rotation.x = 0;
      }
      if (this.pitGantryLightMat) {
        this.pitGantryLightMat.emissive.set('#f59e0b');
        this.pitGantryLightMat.emissiveIntensity = 0.25;
      }
      if (this.pitGunSparkMat) {
        this.pitGunSparkMat.color.set('#facc15');
      }
      return;
    }

    // Approach (0..0.2), Service (0.2..0.82), Step back (0.82..1.0)
    const moveFactor =
      p < 0.2 ? p / 0.2 : p > 0.82 ? Math.max(0, (1.0 - p) / 0.18) : 1.0;
    const working = p >= 0.18 && p <= 0.82;
    const vib = working ? Math.sin(p * 140) * 0.025 : 0;

    for (const m of this.pitCrewMembers) {
      m.group.position.lerpVectors(m.readyPos, m.workPos, moveFactor);
      m.group.rotation.y = m.readyYaw + (m.workYaw - m.readyYaw) * moveFactor;

      if (m.kind === 'wheelGun') {
        // Kneel cleanly beside wheel hub while operating wheel gun
        m.body.position.y = -0.34 * moveFactor + vib * 0.5;
        m.body.rotation.x = 0.24 * moveFactor;
        m.toolMesh.position.z = -0.45 + vib;
      } else {
        // Slight crouch + hydraulic jack lever lift during service
        m.body.position.y = -0.1 * moveFactor;
        m.body.rotation.x = 0.14 * moveFactor;
        m.toolMesh.position.y = working ? 0.26 : 0.14;
      }
    }

    if (this.pitGantryLightMat) {
      if (p >= 0.9) {
        // GREEN LIGHT — RELEASE!
        this.pitGantryLightMat.emissive.set('#10ff88');
        this.pitGantryLightMat.emissiveIntensity = 3.2;
      } else {
        // RED LIGHT — HOLD ON JACKS
        this.pitGantryLightMat.emissive.set('#ff1f1f');
        this.pitGantryLightMat.emissiveIntensity = 2.8;
      }
    }
    if (this.pitGunSparkMat) {
      this.pitGunSparkMat.color.set(working && Math.sin(p * 90) > 0 ? '#fef08a' : '#f59e0b');
    }
  }

  private buildBrakingBoards(): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const tex150 = this.trackTex(createBrakingBoardTexture('150'));
    const tex100 = this.trackTex(createBrakingBoardTexture('100'));
    const tex50 = this.trackTex(createBrakingBoardTexture('50'));
    const mats = [
      this.trackMat(new THREE.MeshStandardMaterial({ map: tex150, roughness: 0.45 })),
      this.trackMat(new THREE.MeshStandardMaterial({ map: tex100, roughness: 0.45 })),
      this.trackMat(new THREE.MeshStandardMaterial({ map: tex50, roughness: 0.45 })),
    ];
    const dists = [150, 100, 50];
    const boardGeo = this.trackGeo(new THREE.BoxGeometry(2.35, 1.45, 0.14));
    const postGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 1.8, 0.14));
    const postMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.65, metalness: 0.5 }),
    );

    // Detect distinct braking zone apexes
    const stepLen = this.circuit.lengthMeters / n;
    let lastZoneS = -500;
    let zonesPlaced = 0;

    for (let i = 0; i < n && zonesPlaced < 12; i++) {
      const s = samples[i];
      const ahead = samples[(i + Math.round(160 / stepLen)) % n];
      const speedDrop = s.targetSpeedMs - ahead.targetSpeedMs;
      if (speedDrop > 20 && ahead.targetSpeedMs < 46 && s.s - lastZoneS > 280) {
        lastZoneS = s.s;
        zonesPlaced++;
        const turnSign = ahead.curvature >= 0 ? 1 : -1; // outer edge of approaching turn

        for (let b = 0; b < 3; b++) {
          const offsetIdx = Math.round(((160 - dists[b]) / stepLen));
          const bs = samples[(i + offsetIdx) % n];
          const lat = turnSign * (bs.roadWidth * 0.5 + 2.4);
          const pos = new THREE.Vector3(
            bs.pos.x + bs.right.x * lat,
            bs.pos.y,
            bs.pos.z + bs.right.z * lat,
          );
          const yaw = Math.atan2(-bs.tangent.x, -bs.tangent.z);
          const g = new THREE.Group();
          g.position.copy(pos);
          g.rotation.y = yaw;

          const board = new THREE.Mesh(boardGeo, mats[b]);
          board.position.set(0, 1.9, 0);
          board.castShadow = true;
          g.add(board);

          const postL = new THREE.Mesh(postGeo, postMat);
          postL.position.set(-0.75, 0.9, 0);
          const postR = new THREE.Mesh(postGeo, postMat);
          postR.position.set(0.75, 0.9, 0);
          g.add(postL, postR);
          this.group.add(g);
        }
      }
    }
  }

  private buildGrandstandsAndSpectators(spatial: SpatialTrackCheck): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const oppSide = (-this.circuit.profile.pitSide) as -1 | 1;

    const concreteMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#3b424c', roughness: 0.88, metalness: 0.08 }),
    );
    const seatRowMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#1d222b', roughness: 0.72, metalness: 0.15 }),
    );
    const roofMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#2b3340', roughness: 0.38, metalness: 0.55 }),
    );
    const roofUnderMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.5, metalness: 0.25 }),
    );
    const fasciaAccentMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.45, metalness: 0.3 }),
    );
    const steelMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#161b24', roughness: 0.42, metalness: 0.78 }),
    );

    const placements: Array<{ s: CircuitSample; side: -1 | 1; length: number; tiers: number }> = [
      { s: samples[0], side: oppSide, length: 96, tiers: 7 },
    ];

    // Add 4 extra grandstands around major corners where clear of track
    const extraStep = Math.floor(n / 5);
    for (let k = 1; k <= 4; k++) {
      const idx = (k * extraStep) % n;
      const s = samples[idx];
      const side = (s.curvature >= 0 ? 1 : -1) as -1 | 1;
      const dist = s.roadWidth * 0.5 + s.runoffWidth + 14;
      const tx = s.pos.x + s.right.x * side * dist;
      const tz = s.pos.z + s.right.z * side * dist;
      if (isClearOfTrack(spatial, tx, tz, 8)) {
        placements.push({ s, side, length: 58, tiers: 6 });
      }
    }

    // Muted realistic motorsport spectator palette (NO neon rainbow blocks)
    const colorPalette = [
      new THREE.Color('#1f2937'), // charcoal
      new THREE.Color('#1e3a5f'), // deep navy
      new THREE.Color('#374151'), // dark slate
      new THREE.Color('#64748b'), // cool grey
      new THREE.Color('#cbd5e1'), // off-white jacket
      new THREE.Color('#7f1d1d'), // muted racing red
      new THREE.Color('#785a32'), // muted amber/tan
    ];
    const specColors: THREE.Color[] = [];

    for (const p of placements) {
      const dist = p.s.roadWidth * 0.5 + p.s.runoffWidth + 12.5;
      const pos = new THREE.Vector3(
        p.s.pos.x + p.s.right.x * p.side * dist,
        p.s.pos.y,
        p.s.pos.z + p.s.right.z * p.side * dist,
      );
      const right = new THREE.Vector3(p.s.right.x, 0, p.s.right.z).normalize();
      const fwd = new THREE.Vector3(p.s.tangent.x, 0, p.s.tangent.z).normalize();
      const standMat = sampleFrameMatrix(pos, right, new THREE.Vector3(0, 1, 0), fwd);

      const g = new THREE.Group();
      g.applyMatrix4(standMat);
      this.group.add(g);

      const tierDepth = 1.65;
      const tierH = 1.15;
      for (let t = 0; t < p.tiers; t++) {
        const tg = this.trackGeo(new THREE.BoxGeometry(tierDepth, tierH * (t + 1), p.length));
        const tm = new THREE.Mesh(tg, concreteMat);
        tm.position.set(p.side * t * tierDepth, tierH * (t + 1) * 0.5, 0);
        tm.castShadow = true;
        tm.receiveShadow = true;
        g.add(tm);

        // Dark architectural seating row strip
        const sg = this.trackGeo(new THREE.BoxGeometry(tierDepth * 0.65, 0.18, p.length - 0.6));
        const sm = new THREE.Mesh(sg, seatRowMat);
        sm.position.set(p.side * t * tierDepth, tierH * (t + 1) + 0.09, 0);
        g.add(sm);

        // Populate subtle muted animated spectators on each tier
        const count = Math.floor(p.length / 2.4);
        const worldPos = new THREE.Vector3();
        for (let c = 0; c < count; c++) {
          if (Math.random() < 0.24) continue;
          const lz = -p.length * 0.5 + 1.4 + c * 2.4 + (Math.random() - 0.5) * 0.5;
          const lx = p.side * (t * tierDepth);
          const ly = tierH * (t + 1) + 0.44;
          worldPos.set(lx, ly, lz).applyMatrix4(standMat);
          this.spectatorData.push({
            baseX: worldPos.x,
            baseY: worldPos.y,
            baseZ: worldPos.z,
            phase: Math.random() * Math.PI * 2,
            amp: 0.05 + Math.random() * 0.08,
          });
          specColors.push(colorPalette[Math.floor(Math.random() * colorPalette.length)]);
        }
      }

      // Architectural cantilevered canopy roof (dark anodized shell + light underside + red lip)
      const topH = p.tiers * tierH + 4.6;
      const roofW = p.tiers * tierDepth + 3.8;
      const roofX = p.side * (p.tiers * tierDepth * 0.5 - 0.9);
      const roofGeo = this.trackGeo(new THREE.BoxGeometry(roofW, 0.42, p.length + 2.5));
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.set(roofX, topH, 0);
      roof.rotation.z = p.side * -0.11;
      roof.castShadow = true;
      g.add(roof);

      const underGeo = this.trackGeo(new THREE.BoxGeometry(roofW - 0.3, 0.08, p.length + 2.1));
      const under = new THREE.Mesh(underGeo, roofUnderMat);
      under.position.set(roofX, topH - 0.24, 0);
      under.rotation.z = p.side * -0.11;
      g.add(under);

      const lipGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.48, p.length + 2.5));
      const lip = new THREE.Mesh(lipGeo, fasciaAccentMat);
      lip.position.set(roofX - p.side * (roofW * 0.5), topH + 0.2, 0);
      g.add(lip);

      // Rear steel support pillars + diagonal roof cantilever struts
      const pGeo = this.trackGeo(new THREE.BoxGeometry(0.42, topH, 0.42));
      const strutGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 5.4, 0.24));
      for (let z = -p.length * 0.46; z <= p.length * 0.46; z += p.length * 0.23) {
        const colX = p.side * (p.tiers * tierDepth + 0.35);
        const col = new THREE.Mesh(pGeo, steelMat);
        col.position.set(colX, topH * 0.5, z);
        g.add(col);

        const strut = new THREE.Mesh(strutGeo, steelMat);
        strut.position.set(colX - p.side * 1.9, topH - 1.45, z);
        strut.rotation.z = p.side * 0.85;
        g.add(strut);
      }
    }

    if (this.spectatorData.length > 0) {
      const specGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.24, 0.72, 6));
      const specMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0.0 }),
      );
      this.spectatorMesh = new THREE.InstancedMesh(specGeo, specMat, this.spectatorData.length);
      for (let i = 0; i < this.spectatorData.length; i++) {
        const d = this.spectatorData[i];
        this.dummy.position.set(d.baseX, d.baseY, d.baseZ);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.spectatorMesh.setMatrixAt(i, this.dummy.matrix);
        this.spectatorMesh.setColorAt(i, specColors[i]);
      }
      if (this.spectatorMesh.instanceColor) {
        this.spectatorMesh.instanceColor.needsUpdate = true;
      }
      this.group.add(this.spectatorMesh);
    }
  }

  /**
   * Places stacked red/white/black Tecpro & tire-wall impact barrier packs along the outside
   * edge of high-curvature corners for authentic motorsport visual depth.
   */
  private buildCornerTireWalls(): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const placements: Array<{ x: number; y: number; z: number; yaw: number; colorIdx: number }> = [];

    for (let i = 0; i < n; i++) {
      const s = samples[i];
      if (Math.abs(s.curvature) < 0.0082) continue;
      // Outside of corner
      const side = (s.curvature > 0 ? 1 : -1) as -1 | 1;
      const valid = side === -1 ? this.leftBarrierValid[i] : this.rightBarrierValid[i];
      if (valid === 0) continue;
      const pts = side === -1 ? this.leftBarrierPts : this.rightBarrierPts;
      const px = pts[i * 3] - s.right.x * (side * 0.42);
      const py = pts[i * 3 + 1];
      const pz = pts[i * 3 + 2] - s.right.z * (side * 0.42);
      const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
      placements.push({ x: px, y: py, z: pz, yaw, colorIdx: i % 3 });
    }
    if (placements.length === 0) return;

    const packGeo = this.trackGeo(new THREE.BoxGeometry(0.75, 1.15, 2.2));
    const packMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.72, metalness: 0.08 }),
    );
    const mesh = new THREE.InstancedMesh(packGeo, packMat, placements.length);
    const palette = [
      new THREE.Color('#c81d25'), // Tecpro red
      new THREE.Color('#e2e8f0'), // Tecpro white
      new THREE.Color('#181c22'), // Rubber tire stack
    ];

    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      this.dummy.position.set(p.x, p.y + 0.58, p.z);
      this.dummy.rotation.set(0, p.yaw, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      mesh.setColorAt(i, palette[p.colorIdx]);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
  }

  private buildFloodlights(_spatial: SpatialTrackCheck): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const poleStep = Math.max(10, Math.floor(n / 26));
    const positions: Array<{ x: number; y: number; z: number; yaw: number }> = [];

    for (let i = 0; i < n; i += poleStep) {
      const s = samples[i];
      const side = ((i / poleStep) % 2 === 0 ? 1 : -1) as -1 | 1;
      const dist = s.roadWidth * 0.5 + this.getSafeRunoff(i, side) + 3.2;
      const x = s.pos.x + s.right.x * side * dist;
      const z = s.pos.z + s.right.z * side * dist;
      // Face toward track centerline
      const yaw = Math.atan2(s.pos.x - x, s.pos.z - z);
      positions.push({ x, y: s.pos.y, z, yaw });
    }

    const poleMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.45, metalness: 0.78 }),
    );
    this.floodEmissiveMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: '#dbeafe' }),
    );

    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.34, 15.5, 8));
    const armGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.28, 4.2));
    const lampGeo = this.trackGeo(new THREE.BoxGeometry(2.8, 1.05, 0.36));

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, positions.length);
    const arms = new THREE.InstancedMesh(armGeo, poleMat, positions.length);
    const lamps = new THREE.InstancedMesh(lampGeo, this.floodEmissiveMat, positions.length);

    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      this.dummy.position.set(p.x, p.y + 7.75, p.z);
      this.dummy.rotation.set(0, p.yaw, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      poles.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(p.x + Math.sin(p.yaw) * 1.9, p.y + 15.2, p.z + Math.cos(p.yaw) * 1.9);
      this.dummy.rotation.set(0, p.yaw, 0);
      this.dummy.updateMatrix();
      arms.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(p.x + Math.sin(p.yaw) * 3.8, p.y + 14.9, p.z + Math.cos(p.yaw) * 3.8);
      this.dummy.rotation.set(0.38, p.yaw, 0);
      this.dummy.updateMatrix();
      lamps.setMatrixAt(i, this.dummy.matrix);
    }

    this.group.add(poles, arms, lamps);

    // Add 6 strategic local illumination point lights for atmospheric night races
    for (let k = 0; k < 6; k++) {
      const idx = Math.floor((k / 6) * n);
      const s = samples[idx];
      const pl = new THREE.PointLight('#dceeff', 0, 145, 1.2);
      pl.position.set(s.pos.x, s.pos.y + 16, s.pos.z);
      this.group.add(pl);
      this.nightPointLights.push(pl);
    }
  }

  private buildBiomeScenery(spatial: SpatialTrackCheck): void {
    const biome = this.circuit.profile.biome;
    const b = this.circuit.bounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const radius = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.55;

    if (biome === 'coastal') {
      this.buildCoastalOcean(cx, cz, b.minY - 2.2, radius * 4.5);
      this.buildInstancedTrees(spatial, 'palm', 260, radius + 300);
      this.buildCitySkyline(cx, cz, radius + 240, 28, true);
    } else if (biome === 'city') {
      this.buildCitySkyline(cx, cz, radius + 120, 72, false);
      this.buildInstancedTrees(spatial, 'broadleaf', 140, radius + 180);
    } else if (biome === 'desert') {
      this.buildHorizonRidges(cx, cz, radius + 280, 'desert', 78);
      this.buildInstancedTrees(spatial, 'palm', 90, radius + 160);
    } else if (biome === 'mountain') {
      this.buildHorizonRidges(cx, cz, radius + 300, 'mountain', 195);
      this.buildInstancedTrees(spatial, 'pine', 380, radius + 280);
    } else {
      // Park biome
      this.buildHorizonRidges(cx, cz, radius + 340, 'park', 105);
      this.buildInstancedTrees(spatial, 'mixed', 380, radius + 280);
    }
  }

  /**
   * Builds iconic signature landmarks per famous circuit (Monte Carlo lighted tunnel + yachts,
   * Las Vegas/Singapore neon arches + Sphere/Marina skyline, İstanbul Park arched overpass,
   * Monza/Spa historic park arches + race control tower).
   */
  private buildIconicLandmarks(spatial: SpatialTrackCheck): void {
    const id = this.circuit.id;
    const samples = this.circuit.samples;
    const n = samples.length;
    const b = this.circuit.bounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const maxRadius = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.55;

    if (id === 'mc-1929') {
      // 1. Iconic Lighted Monaco Tunnel (~58%..66% of circuit length, clear of pit box)
      const startIdx = Math.floor(n * 0.58);
      const endIdx = Math.min(n - 6, Math.floor(n * 0.66));
      const archSegs = 12;
      const count = Math.max(2, endIdx - startIdx + 1);
      const verts: number[] = [];
      const indices: number[] = [];

      for (let k = 0; k < count; k++) {
        const s = samples[startIdx + k];
        const halfSpan = s.roadWidth * 0.5 + 3.2;
        const archH = 7.2;
        for (let a = 0; a <= archSegs; a++) {
          const theta = (a / archSegs) * Math.PI; // 0 = right base, PI = left base
          const lat = Math.cos(theta) * halfSpan;
          const h = Math.sin(theta) * archH;
          verts.push(
            s.pos.x + s.right.x * lat + s.up.x * h,
            s.pos.y + s.right.y * lat + s.up.y * h - 0.3,
            s.pos.z + s.right.z * lat + s.up.z * h,
          );
        }
        if (k < count - 1) {
          const row0 = k * (archSegs + 1);
          const row1 = (k + 1) * (archSegs + 1);
          for (let a = 0; a < archSegs; a++) {
            const p0 = row0 + a;
            const p1 = row0 + a + 1;
            const p2 = row1 + a;
            const p3 = row1 + a + 1;
            indices.push(p0, p2, p1, p1, p2, p3);
          }
        }
      }

      const tunnelGeo = this.trackGeo(new THREE.BufferGeometry());
      tunnelGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      tunnelGeo.setIndex(indices);
      tunnelGeo.computeVertexNormals();
      const tunnelMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#222831',
          roughness: 0.78,
          metalness: 0.18,
          side: THREE.DoubleSide,
        }),
      );
      this.group.add(new THREE.Mesh(tunnelGeo, tunnelMat));

      // Warm glowing ceiling strip lights every ~3 samples inside tunnel
      const stripGeo = this.trackGeo(new THREE.BoxGeometry(3.8, 0.18, 0.9));
      const stripMat = this.trackMat(
        new THREE.MeshBasicMaterial({ color: '#ffdf9e' }),
      );
      for (let k = 2; k < count - 2; k += 3) {
        const s = samples[startIdx + k];
        const g = new THREE.Group();
        g.applyMatrix4(
          sampleFrameMatrix(
            new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z),
            new THREE.Vector3(s.right.x, s.right.y, s.right.z).normalize(),
            new THREE.Vector3(s.up.x, s.up.y, s.up.z).normalize(),
            new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z).normalize(),
          ),
        );
        const strip = new THREE.Mesh(stripGeo, stripMat);
        strip.position.set(0, 6.72, 0);
        g.add(strip);
        this.group.add(g);
      }

      // Tunnel warm light pools (subtle, clearcoat showcase!)
      for (const frac of [0.25, 0.75]) {
        const sp = samples[startIdx + Math.floor(count * frac)];
        const pl = new THREE.PointLight('#ffdda0', 48, 95, 1.3);
        pl.position.set(sp.pos.x, sp.pos.y + 5.6, sp.pos.z);
        this.group.add(pl);
      }

      // Tunnel entrance & exit portal headers
      const portalTex = this.trackTex(
        createTextBannerTexture('MONACO TÜNELİ', 'MONTE CARLO  •  DİKKAT', '#111827', '#f59e0b', '#f8fafc', 512, 128),
      );
      const portalMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          map: portalTex,
          emissiveMap: portalTex,
          emissive: new THREE.Color('#ffd580'),
          emissiveIntensity: 0.45,
        }),
      );
      for (const pIdx of [startIdx, endIdx]) {
        const sp = samples[pIdx];
        const pg = new THREE.Group();
        pg.applyMatrix4(
          sampleFrameMatrix(
            new THREE.Vector3(sp.pos.x, sp.pos.y, sp.pos.z),
            new THREE.Vector3(sp.right.x, sp.right.y, sp.right.z).normalize(),
            new THREE.Vector3(sp.up.x, sp.up.y, sp.up.z).normalize(),
            new THREE.Vector3(sp.tangent.x, sp.tangent.y, sp.tangent.z).normalize(),
          ),
        );
        const hdr = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(sp.roadWidth + 4.5, 1.35, 0.85)), portalMat);
        hdr.position.set(0, 7.2, 0);
        pg.add(hdr);
        this.group.add(pg);
      }

      // 2. 10 Luxury Harbor Yachts floating on the Mediterranean Sea outside island apron
      const seaY = b.minY - 2.15;
      const hullMat = this.trackMat(
        new THREE.MeshPhysicalMaterial({ color: '#f8fafc', roughness: 0.2, metalness: 0.12, clearcoat: 0.9 }),
      );
      const cabinGlassMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#0f172a',
          emissive: new THREE.Color('#ffe5b4'),
          emissiveIntensity: 0.42,
          roughness: 0.15,
          metalness: 0.85,
        }),
      );
      const deckMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#b48a5f', roughness: 0.72 }),
      );
      const mastMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.35, metalness: 0.8 }),
      );

      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2 + 0.22;
        const r = maxRadius + 165 + (i % 3) * 58;
        const yx = cx + Math.cos(ang) * r;
        const yz = cz + Math.sin(ang) * r;
        if (!isClearOfTrack(spatial, yx, yz, 36)) continue;

        const scale = 0.9 + (i % 4) * 0.24;
        const yacht = new THREE.Group();
        yacht.position.set(yx, seaY, yz);
        yacht.rotation.y = ang + Math.PI * 0.5 + (i % 2 === 0 ? 0.2 : -0.2);
        yacht.scale.setScalar(scale);

        const hull = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(9.5, 4.2, 34)), hullMat);
        hull.position.set(0, 1.8, 0);
        const bow = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(6.6, 12, 4)), hullMat);
        bow.rotation.set(-Math.PI * 0.5, Math.PI * 0.25, 0);
        bow.scale.set(1.0, 1.0, 0.45);
        bow.position.set(0, 2.0, -21.5);
        const deck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(8.6, 0.35, 31)), deckMat);
        deck.position.set(0, 4.05, 0.8);
        const cab1 = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(7.2, 3.1, 18)), hullMat);
        cab1.position.set(0, 5.6, 1.2);
        const win1 = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(7.4, 1.1, 15.5)), cabinGlassMat);
        win1.position.set(0, 5.8, 1.2);
        const cab2 = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(5.6, 2.4, 10.5)), hullMat);
        cab2.position.set(0, 8.2, 2.8);
        const mast = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.18, 0.35, 11, 8)), mastMat);
        mast.position.set(0, 14.5, 4.2);

        yacht.add(hull, bow, deck, cab1, win1, cab2, mast);
        this.group.add(yacht);
      }
      return;
    }

    if (id === 'us-2023' || id === 'sg-2008') {
      // 3 Glowing Neon Street Archways spanning across the track
      const neonColors = ['#00e5ff', '#ff2a85', '#ffbe0b'];
      const fracs = [0.22, 0.48, 0.74];
      for (let i = 0; i < 3; i++) {
        const s = samples[Math.floor(n * fracs[i])];
        const g = new THREE.Group();
        g.applyMatrix4(
          sampleFrameMatrix(
            new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z),
            new THREE.Vector3(s.right.x, s.right.y, s.right.z).normalize(),
            new THREE.Vector3(s.up.x, s.up.y, s.up.z).normalize(),
            new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z).normalize(),
          ),
        );
        const archR = s.roadWidth * 0.5 + 3.4;
        const archGeo = this.trackGeo(new THREE.TorusGeometry(archR, 0.42, 10, 32, Math.PI));
        const archMat = this.trackMat(new THREE.MeshBasicMaterial({ color: neonColors[i] }));
        const arch = new THREE.Mesh(archGeo, archMat);
        arch.position.set(0, 0.2, 0);
        g.add(arch);
        this.group.add(g);
      }

      if (id === 'us-2023') {
        // Giant Illuminated LED Sphere Landmark outside track bounds
        const sphereTex = this.trackTex(
          createTextBannerTexture('KURAPIE VEGAS', '2027 NIGHT GP', '#110a2e', '#ff2a85', '#00e5ff', 1024, 512),
        );
        const sphereMat = this.trackMat(
          new THREE.MeshStandardMaterial({
            map: sphereTex,
            emissiveMap: sphereTex,
            emissive: new THREE.Color('#ffffff'),
            emissiveIntensity: 1.15,
            roughness: 0.25,
          }),
        );
        const sphere = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(48, 32, 24)), sphereMat);
        sphere.position.set(cx + maxRadius + 150, b.minY + 42, cz - 80);
        this.group.add(sphere);
      } else {
        // Iconic 3-Tower Marina SkyPark Landmark for Singapore
        const towerMat = this.trackMat(
          new THREE.MeshStandardMaterial({
            color: '#1b2b42',
            emissive: new THREE.Color('#38bdf8'),
            emissiveIntensity: 0.28,
            roughness: 0.22,
            metalness: 0.8,
          }),
        );
        const deckGlowMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#e2f4ff' }));
        const marina = new THREE.Group();
        marina.position.set(cx - maxRadius - 140, b.minY - 1, cz + 60);
        for (const tz of [-42, 0, 42]) {
          const tower = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(22, 145, 22)), towerMat);
          tower.position.set(0, 72.5, tz);
          marina.add(tower);
        }
        const skyDeck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(30, 8, 138)), deckGlowMat);
        skyDeck.position.set(4, 148, 0);
        marina.add(skyDeck);
        this.group.add(marina);
      }
      return;
    }

    if (id === 'tr-2005') {
      // Iconic White Arched Pedestrian Overpass Bridge spanning İstanbul Park
      const s = samples[Math.floor(n * 0.32)];
      const g = new THREE.Group();
      g.applyMatrix4(
        sampleFrameMatrix(
          new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z),
          new THREE.Vector3(s.right.x, s.right.y, s.right.z).normalize(),
          new THREE.Vector3(s.up.x, s.up.y, s.up.z).normalize(),
          new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z).normalize(),
        ),
      );
      const halfSpan = s.roadWidth * 0.5 + 5.2;
      const whiteSteel = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.32, metalness: 0.35 }),
      );
      const redTrim = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.4 }),
      );
      const glassWalk = this.trackMat(
        new THREE.MeshPhysicalMaterial({ color: '#1e293b', roughness: 0.12, metalness: 0.85, clearcoat: 1.0 }),
      );

      const bridgeDeck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(halfSpan * 2 + 2, 2.2, 4.2)), glassWalk);
      bridgeDeck.position.set(0, 8.6, 0);
      const trimTop = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(halfSpan * 2 + 2.2, 0.38, 4.4)), redTrim);
      trimTop.position.set(0, 9.8, 0);
      const archGeo = this.trackGeo(new THREE.TorusGeometry(halfSpan + 1.0, 0.42, 10, 36, Math.PI));
      const archF = new THREE.Mesh(archGeo, whiteSteel);
      archF.position.set(0, 4.0, 2.2);
      const archB = new THREE.Mesh(archGeo, whiteSteel);
      archB.position.set(0, 4.0, -2.2);
      const pierGeo = this.trackGeo(new THREE.BoxGeometry(2.2, 8.8, 4.6));
      const pierL = new THREE.Mesh(pierGeo, whiteSteel);
      pierL.position.set(-halfSpan - 1.0, 4.4, 0);
      const pierR = new THREE.Mesh(pierGeo, whiteSteel);
      pierR.position.set(halfSpan + 1.0, 4.4, 0);
      g.add(bridgeDeck, trimTop, archF, archB, pierL, pierR);
      this.group.add(g);

      // Red/white hillside paddock banners along Turn 8/9 sweeping hillside
      const bannerTex = this.trackTex(
        createTextBannerTexture('İSTANBUL PARK', 'TÜRKİYE GRAND PRIX', '#b91c1c', '#f8fafc', '#ffffff', 512, 128),
      );
      const bMat = this.trackMat(new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.6 }));
      const hsIdx = Math.floor(n * 0.56);
      const hs = samples[hsIdx];
      const hSide = (hs.curvature >= 0 ? 1 : -1) as -1 | 1;
      for (let k = -1; k <= 1; k++) {
        const sp = samples[(hsIdx + k * 6 + n) % n];
        const dist = sp.roadWidth * 0.5 + this.getSafeRunoff(hsIdx + k * 6, hSide) + 6.5;
        const bx = sp.pos.x + sp.right.x * hSide * dist;
        const bz = sp.pos.z + sp.right.z * hSide * dist;
        if (!isClearOfTrack(spatial, bx, bz, 3.5)) continue;
        const bm = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(10, 2.4, 0.3)), bMat);
        bm.position.set(bx, sp.pos.y + 3.2, bz);
        bm.lookAt(sp.pos.x, sp.pos.y + 2.0, sp.pos.z);
        this.group.add(bm);
      }
      return;
    }

    if (id === 'it-1922' || id === 'be-1925') {
      // Historic Stone/Steel Park Overpass Arch + Hillside Race Control Tower
      const s = samples[Math.floor(n * 0.38)];
      const g = new THREE.Group();
      g.applyMatrix4(
        sampleFrameMatrix(
          new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z),
          new THREE.Vector3(s.right.x, s.right.y, s.right.z).normalize(),
          new THREE.Vector3(s.up.x, s.up.y, s.up.z).normalize(),
          new THREE.Vector3(s.tangent.x, s.tangent.y, s.tangent.z).normalize(),
        ),
      );
      const halfSpan = s.roadWidth * 0.5 + 4.4;
      const stoneMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#6b655c', roughness: 0.92 }));
      const steelMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#27303d', roughness: 0.45, metalness: 0.72 }));
      const pGeo = this.trackGeo(new THREE.BoxGeometry(2.6, 8.6, 4.2));
      const pL = new THREE.Mesh(pGeo, stoneMat);
      pL.position.set(-halfSpan - 1.2, 4.3, 0);
      const pR = new THREE.Mesh(pGeo, stoneMat);
      pR.position.set(halfSpan + 1.2, 4.3, 0);
      const labelTex = this.trackTex(
        createTextBannerTexture(
          id === 'it-1922' ? 'AUTODROMO' : 'ARDENNES',
          id === 'it-1922' ? 'MONZA  •  1922' : 'SPA  •  1925',
          '#181c22',
          id === 'it-1922' ? '#e10600' : '#f59e0b',
          '#f8fafc',
          512,
          128,
        ),
      );
      const deckMat = this.trackMat(new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.5 }));
      const deck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(halfSpan * 2 + 2.8, 2.1, 3.6)), steelMat);
      deck.position.set(0, 8.4, 0);
      const signF = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(halfSpan * 1.9, 1.8)), deckMat);
      signF.position.set(0, 8.4, 1.84);
      const signB = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(halfSpan * 1.9, 1.8)), deckMat);
      signB.rotation.y = Math.PI;
      signB.position.set(0, 8.4, -1.84);
      g.add(pL, pR, deck, signF, signB);
      this.group.add(g);

      // Hillside Race Control Observation Tower
      const s0 = samples[0];
      const oppSide = (-this.circuit.profile.pitSide) as -1 | 1;
      const dist = s0.roadWidth * 0.5 + s0.runoffWidth + 28;
      const tx = s0.pos.x + s0.right.x * oppSide * dist;
      const tz = s0.pos.z + s0.right.z * oppSide * dist;
      const tower = new THREE.Group();
      tower.position.set(tx, s0.pos.y, tz);
      const base = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(9, 22, 9)), stoneMat);
      base.position.set(0, 11, 0);
      const glassTop = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(11.5, 4.6, 11.5)),
        this.trackMat(
          new THREE.MeshPhysicalMaterial({
            color: '#0f1c2e',
            emissive: new THREE.Color('#ffe8c4'),
            emissiveIntensity: this.weather === 'night' ? 0.5 : 0.1,
            roughness: 0.1,
            metalness: 0.9,
          }),
        ),
      );
      glassTop.position.set(0, 24, 0);
      const cap = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(12.2, 0.8, 12.2)), steelMat);
      cap.position.set(0, 26.6, 0);
      const spire = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.14, 0.28, 10, 6)), steelMat);
      spire.position.set(0, 31.8, 0);
      tower.add(base, glassTop, cap, spire);
      this.group.add(tower);
      return;
    }

    if (id === 'gb-1948') {
      // Dedicated Silverstone Iconic Landmarks (clean zero-z-fighting architectural suite):
      // 1. Iconic Silverstone Wing slanted cantilevered roof accents framing the pit building
      const s0 = samples[0];
      const pitSide = this.circuit.profile.pitSide;
      const wingGroup = new THREE.Group();
      wingGroup.applyMatrix4(
        sampleFrameMatrix(
          new THREE.Vector3(s0.pos.x, s0.pos.y, s0.pos.z),
          new THREE.Vector3(s0.right.x, s0.right.y, s0.right.z).normalize(),
          new THREE.Vector3(s0.up.x, s0.up.y, s0.up.z).normalize(),
          new THREE.Vector3(s0.tangent.x, s0.tangent.y, s0.tangent.z).normalize(),
        ),
      );
      const wingMat = this.trackMat(
        new THREE.MeshPhysicalMaterial({ color: '#dde5ed', roughness: 0.25, metalness: 0.45, clearcoat: 0.8 }),
      );
      const wingTrim = this.trackMat(new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.35 }));
      const wingBaseX = pitSide * (s0.roadWidth * 0.5 + 18.5);
      for (const wz of [-42, 42]) {
        const blade = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(22, 1.35, 62)), wingMat);
        blade.position.set(wingBaseX, 13.8, wz);
        blade.rotation.z = pitSide * 0.14;
        blade.rotation.y = wz < 0 ? 0.08 : -0.08;
        const redEdge = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.45, 1.4, 62.2)), wingTrim);
        redEdge.position.set(wingBaseX - pitSide * 10.9, 12.2, wz);
        redEdge.rotation.y = wz < 0 ? 0.08 : -0.08;
        wingGroup.add(blade, redEdge);
      }
      this.group.add(wingGroup);

      // 2. Trackside Silverstone Hotel opposite the Wing
      const oppSide = (-pitSide) as -1 | 1;
      const hx = s0.pos.x + s0.right.x * oppSide * (s0.roadWidth * 0.5 + s0.runoffWidth + 44);
      const hz = s0.pos.z + s0.right.z * oppSide * (s0.roadWidth * 0.5 + s0.runoffWidth + 44);
      if (isClearOfTrack(spatial, hx, hz, 18)) {
        const hotel = new THREE.Group();
        hotel.position.set(hx, s0.pos.y, hz);
        hotel.rotation.y = Math.atan2(-s0.tangent.x, -s0.tangent.z);
        const hBody = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(22, 26, 76)),
          this.trackMat(new THREE.MeshStandardMaterial({ color: '#1e2633', roughness: 0.48, metalness: 0.4 })),
        );
        hBody.position.set(0, 13, 0);
        const hGlassMat = this.trackMat(
          new THREE.MeshPhysicalMaterial({
            color: '#102033',
            emissive: new THREE.Color('#ffdca3'),
            emissiveIntensity: this.weather === 'night' ? 0.5 : this.weather === 'sunset' ? 0.3 : 0.08,
            roughness: 0.1,
            metalness: 0.9,
          }),
        );
        for (let fl = 0; fl < 4; fl++) {
          const band = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(22.5, 2.4, 72)), hGlassMat);
          band.position.set(0, 6.5 + fl * 5.4, 0);
          hotel.add(band);
        }
        const hSignTex = this.trackTex(
          createTextBannerTexture('SILVERSTONE', 'HOTEL  •  KURAPIE 27', '#0b0c0e', '#e10600', '#f8fafc', 512, 128),
        );
        const hSign = new THREE.Mesh(
          this.trackGeo(new THREE.PlaneGeometry(34, 4.5)),
          this.trackMat(new THREE.MeshStandardMaterial({ map: hSignTex, emissiveMap: hSignTex, emissive: '#ffffff', emissiveIntensity: 0.35 })),
        );
        hSign.position.set(oppSide * -11.4, 24.5, 0);
        hSign.rotation.y = oppSide === 1 ? -Math.PI * 0.5 : Math.PI * 0.5;
        hotel.add(hBody, hSign);
        this.group.add(hotel);
      }

      // 3. Two Signature Silverstone Steel-Truss Pedestrian Overpass Bridges
      const darkSteel = this.trackMat(new THREE.MeshStandardMaterial({ color: '#1f2937', roughness: 0.4, metalness: 0.8 }));
      const bridgeSpecs: Array<{ frac: number; title: string }> = [
        { frac: 0.28, title: 'MAGGOTTS  •  BECKETTS' },
        { frac: 0.64, title: 'HANGAR STRAIGHT' },
      ];
      for (const spec of bridgeSpecs) {
        const sp = samples[Math.floor(n * spec.frac)];
        const bg = new THREE.Group();
        bg.applyMatrix4(
          sampleFrameMatrix(
            new THREE.Vector3(sp.pos.x, sp.pos.y, sp.pos.z),
            new THREE.Vector3(sp.right.x, sp.right.y, sp.right.z).normalize(),
            new THREE.Vector3(sp.up.x, sp.up.y, sp.up.z).normalize(),
            new THREE.Vector3(sp.tangent.x, sp.tangent.y, sp.tangent.z).normalize(),
          ),
        );
        const span = sp.roadWidth * 0.5 + 4.8;
        const pGeo = this.trackGeo(new THREE.BoxGeometry(2.0, 9.2, 4.0));
        const pL = new THREE.Mesh(pGeo, darkSteel); pL.position.set(-span - 1.0, 4.6, 0);
        const pR = new THREE.Mesh(pGeo, darkSteel); pR.position.set(span + 1.0, 4.6, 0);
        const deck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(span * 2 + 2.4, 2.3, 3.8)), wingMat);
        deck.position.set(0, 8.6, 0);
        const tex = this.trackTex(createTextBannerTexture('SILVERSTONE', spec.title, '#0b1019', '#00d1ff', '#f8fafc', 512, 128));
        const bMat = this.trackMat(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }));
        const sF = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(span * 1.8, 1.9)), bMat);
        sF.position.set(0, 8.6, 1.94);
        const sB = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(span * 1.8, 1.9)), bMat);
        sB.rotation.y = Math.PI;
        sB.position.set(0, 8.6, -1.94);
        bg.add(pL, pR, deck, sF, sB);
        this.group.add(bg);
      }

      // 4. BRDC Clubhouse Tower
      const sClub = samples[Math.floor(n * 0.88)];
      const cxClub = sClub.pos.x + sClub.right.x * oppSide * (sClub.roadWidth * 0.5 + sClub.runoffWidth + 24);
      const czClub = sClub.pos.z + sClub.right.z * oppSide * (sClub.roadWidth * 0.5 + sClub.runoffWidth + 24);
      if (isClearOfTrack(spatial, cxClub, czClub, 12)) {
        const club = new THREE.Group();
        club.position.set(cxClub, sClub.pos.y, czClub);
        const cBase = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(10, 18, 10)), wingMat);
        cBase.position.set(0, 9, 0);
        const cCap = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(12, 2.2, 12)), darkSteel);
        cCap.position.set(0, 19, 0);
        const cSpire = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.14, 0.28, 11, 6)), darkSteel);
        cSpire.position.set(0, 25, 0);
        club.add(cBase, cCap, cSpire);
        this.group.add(club);
      }
    }
  }

  private buildCoastalOcean(cx: number, cz: number, y: number, span: number): void {
    const geo = this.trackGeo(new THREE.PlaneGeometry(span, span, 1, 1));
    geo.rotateX(-Math.PI * 0.5);
    this.waterMat = this.trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uDeepColor: { value: new THREE.Color('#0a4d7a') },
          uShallowColor: { value: new THREE.Color('#1385b0') },
          uGlintColor: { value: new THREE.Color('#e0f4ff') },
        },
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorld = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform vec3 uDeepColor;
          uniform vec3 uShallowColor;
          uniform vec3 uGlintColor;
          varying vec3 vWorld;
          void main() {
            float w1 = sin(vWorld.x * 0.04 + uTime * 0.9) * cos(vWorld.z * 0.035 + uTime * 0.7);
            float w2 = sin((vWorld.x + vWorld.z) * 0.09 - uTime * 1.3);
            float ripple = (w1 + w2 * 0.5) * 0.5 + 0.5;
            vec3 col = mix(uDeepColor, uShallowColor, ripple * 0.65);
            float glint = smoothstep(0.84, 0.98, ripple);
            col += uGlintColor * glint * 0.3;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    const sea = new THREE.Mesh(geo, this.waterMat);
    sea.position.set(cx, y, cz);
    this.group.add(sea);
  }

  /**
   * Builds a smooth continuous procedural horizon mountain / dune ridge ring using
   * periodic multi-octave harmonics and vertex-colored elevation bands.
   */
  private buildHorizonRidges(
    cx: number,
    cz: number,
    ringRadius: number,
    style: 'mountain' | 'park' | 'desert',
    maxHeight: number,
  ): void {
    const radialSegs = 128;
    const depthSegs = 14;
    const bandWidth = 820;
    const baseY = this.circuit.bounds.minY - 3.0;

    const vertCount = (radialSegs + 1) * (depthSegs + 1);
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices: number[] = [];

    const colLow = new THREE.Color(
      style === 'desert' ? '#b08655' : style === 'mountain' ? '#2c422c' : '#335231',
    );
    const colMid = new THREE.Color(
      style === 'desert' ? '#cca26e' : style === 'mountain' ? '#4a5565' : '#4a6448',
    );
    const colHigh = new THREE.Color(
      style === 'desert' ? '#e3c497' : style === 'mountain' ? '#c8d2de' : '#6f8275',
    );
    const tmpCol = new THREE.Color();

    // Periodic multi-octave ridge profile wrapped cleanly around 0..2PI
    const fbmRidge = (theta: number, dNorm: number): number => {
      const h1 = 0.5 + 0.5 * Math.sin(theta * 3 + 0.4 + dNorm * 1.4);
      const h2 = 0.5 + 0.5 * Math.sin(theta * 7 + 1.9 - dNorm * 2.1);
      const h3 = 0.5 + 0.5 * Math.cos(theta * 13 + 0.8 + dNorm * 3.2);
      const h4 = 0.5 + 0.5 * Math.sin(theta * 21 + 2.7 - dNorm * 1.7);
      const raw = h1 * 0.46 + h2 * 0.28 + h3 * 0.16 + h4 * 0.1;
      // Slightly sharpen mountain crests while keeping hills & dunes rolling smoothly
      return style === 'mountain' ? Math.pow(raw, 1.35) : Math.pow(raw, 1.1);
    };

    for (let rIdx = 0; rIdx <= depthSegs; rIdx++) {
      const dNorm = rIdx / depthSegs;
      const radius = ringRadius + dNorm * bandWidth;
      // Smooth envelope: starts flush at ground level, rises to twin ridge crests, tapers gently far out
      const ridgeEnv =
        Math.sin(Math.min(1, dNorm * 1.25) * Math.PI) * 0.85 +
        Math.pow(Math.sin(dNorm * Math.PI), 0.7) * 0.35;
      const secondaryEnv = 0.65 + 0.55 * Math.sin(Math.max(0, dNorm - 0.2) * Math.PI * 1.25);

      for (let aIdx = 0; aIdx <= radialSegs; aIdx++) {
        const theta = (aIdx / radialSegs) * Math.PI * 2;
        const nVal = fbmRidge(theta, dNorm);
        const yNorm = rIdx === 0 || rIdx === depthSegs ? 0 : Math.min(1, nVal * ridgeEnv * secondaryEnv);
        const y = baseY + yNorm * maxHeight;

        const vIdx = rIdx * (radialSegs + 1) + aIdx;
        positions[vIdx * 3] = cx + Math.cos(theta) * radius;
        positions[vIdx * 3 + 1] = y;
        positions[vIdx * 3 + 2] = cz + Math.sin(theta) * radius;

        if (yNorm < 0.42) {
          tmpCol.copy(colLow).lerp(colMid, yNorm / 0.42);
        } else {
          const t = Math.min(1, (yNorm - 0.42) / 0.52);
          tmpCol.copy(colMid).lerp(colHigh, style === 'mountain' ? Math.pow(t, 1.3) : t);
        }
        colors[vIdx * 3] = tmpCol.r;
        colors[vIdx * 3 + 1] = tmpCol.g;
        colors[vIdx * 3 + 2] = tmpCol.b;
      }
    }

    for (let rIdx = 0; rIdx < depthSegs; rIdx++) {
      for (let aIdx = 0; aIdx < radialSegs; aIdx++) {
        const a = rIdx * (radialSegs + 1) + aIdx;
        const b = a + 1;
        const c = (rIdx + 1) * (radialSegs + 1) + aIdx;
        const d = c + 1;
        // CCW upward-facing (+Y) normals so sunlight shades ridges cleanly
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = this.trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.95,
        metalness: 0.0,
        side: THREE.DoubleSide,
      }),
    );

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    this.group.add(mesh);
  }

  private buildCitySkyline(
    cx: number,
    cz: number,
    ringRadius: number,
    count: number,
    harborMode: boolean,
  ): void {
    const { map, emissive } = createCityWindowTexture();
    this.trackTex(map);
    this.trackTex(emissive);
    this.cityMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map,
        emissiveMap: emissive,
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: this.weather === 'night' ? 1.15 : this.weather === 'sunset' ? 0.55 : 0.08,
        roughness: 0.32,
        metalness: 0.55,
      }),
    );

    const bGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const mesh = new THREE.InstancedMesh(bGeo, this.cityMat, count);
    const baseY = this.circuit.bounds.minY - 1;

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.1;
      const r = ringRadius + Math.random() * (harborMode ? 180 : 320);
      const w = 22 + Math.random() * 34;
      const d = 22 + Math.random() * 34;
      const h = (harborMode ? 35 : 55) + Math.pow(Math.random(), 1.3) * (harborMode ? 95 : 165);
      this.dummy.position.set(cx + Math.cos(a) * r, baseY + h * 0.5, cz + Math.sin(a) * r);
      this.dummy.rotation.set(0, Math.random() * Math.PI * 0.5, 0);
      this.dummy.scale.set(w, h, d);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.group.add(mesh);
  }

  private buildInstancedTrees(
    spatial: SpatialTrackCheck,
    style: 'pine' | 'broadleaf' | 'palm' | 'mixed',
    targetCount: number,
    maxSpread: number,
  ): void {
    const b = this.circuit.bounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const baseY = b.minY - 0.7;

    const coords: Array<{ x: number; z: number; scale: number; rot: number; kind: number }> = [];
    let attempts = 0;
    while (coords.length < targetCount && attempts < targetCount * 8) {
      attempts++;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * maxSpread;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!isClearOfTrack(spatial, x, z, 6.5)) continue;
      coords.push({
        x,
        z,
        scale: 0.75 + Math.random() * 0.9,
        rot: Math.random() * Math.PI * 2,
        kind: style === 'mixed' ? (Math.random() < 0.5 ? 0 : 1) : style === 'pine' ? 0 : style === 'palm' ? 2 : 1,
      });
    }
    if (coords.length === 0) return;

    const trunkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#453224', roughness: 0.96, metalness: 0.0 }),
    );
    const foliageMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0.0 }),
    );

    const pineList = coords.filter((c) => c.kind === 0);
    const leafList = coords.filter((c) => c.kind === 1);
    const palmList = coords.filter((c) => c.kind === 2);

    // Tapered organic bark trunks
    const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.42, 4.4, 7));
    const allTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, coords.length);
    for (let i = 0; i < coords.length; i++) {
      const c = coords[i];
      const hMul = c.kind === 2 ? 2.1 : c.kind === 0 ? 1.15 : 1.0;
      this.dummy.position.set(c.x, baseY + 2.2 * hMul * c.scale, c.z);
      this.dummy.rotation.set(c.kind === 2 ? 0.08 : 0, c.rot, 0);
      this.dummy.scale.set(c.scale, c.scale * hMul, c.scale);
      this.dummy.updateMatrix();
      allTrunks.setMatrixAt(i, this.dummy.matrix);
    }
    this.group.add(allTrunks);

    // Multi-layered foliage clusters (3 stacked/offset Icosahedrons per tree — NO flat cones!)
    const clusterList = [...pineList, ...leafList];
    if (clusterList.length > 0) {
      const crownGeo = this.trackGeo(new THREE.IcosahedronGeometry(1.0, 0));
      const totalClusters = clusterList.length * 3;
      const crowns = new THREE.InstancedMesh(crownGeo, foliageMat, totalClusters);
      const pinePalette = [
        new THREE.Color('#234229'),
        new THREE.Color('#2c5231'),
        new THREE.Color('#1d3822'),
        new THREE.Color('#385c34'),
      ];
      const leafPalette = [
        new THREE.Color('#325c2f'),
        new THREE.Color('#426b34'),
        new THREE.Color('#294d29'),
        new THREE.Color('#4e7037'),
      ];
      const offsets: Array<[number, number, number, number, number]> = [
        [0, 5.1, 0, 2.5, 2.1],
        [0.75, 6.4, -0.5, 2.1, 1.85],
        [-0.65, 7.2, 0.55, 1.65, 1.6],
      ];
      let cIdx = 0;
      for (let i = 0; i < clusterList.length; i++) {
        const c = clusterList[i];
        const isPine = c.kind === 0;
        const pal = isPine ? pinePalette : leafPalette;
        const baseCol = pal[i % pal.length];
        for (let k = 0; k < 3; k++) {
          const [ox, oy, oz, radXZ, radY] = offsets[k];
          const cos = Math.cos(c.rot);
          const sin = Math.sin(c.rot);
          const wx = c.x + (ox * cos - oz * sin) * c.scale;
          const wz = c.z + (ox * sin + oz * cos) * c.scale;
          const wy = baseY + (isPine ? oy * 1.12 : oy) * c.scale;
          this.dummy.position.set(wx, wy, wz);
          this.dummy.rotation.set(k * 0.4, c.rot + k * 1.1, k * 0.25);
          this.dummy.scale.set(
            radXZ * c.scale * (isPine ? 0.9 - k * 0.14 : 1.08),
            radY * c.scale * (isPine ? 1.18 : 0.92),
            radXZ * c.scale * (isPine ? 0.9 - k * 0.14 : 1.0),
          );
          this.dummy.updateMatrix();
          crowns.setMatrixAt(cIdx, this.dummy.matrix);
          crowns.setColorAt(cIdx, baseCol);
          cIdx++;
        }
      }
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      this.group.add(crowns);
    }

    // Palm trees with 6 radiating arched frond blades per palm
    if (palmList.length > 0) {
      const frondGeo = this.trackGeo(new THREE.BoxGeometry(0.65, 0.12, 3.8));
      const fronds = new THREE.InstancedMesh(frondGeo, foliageMat, palmList.length * 6);
      const palmPalette = [
        new THREE.Color('#3b6e32'),
        new THREE.Color('#477838'),
        new THREE.Color('#2f5928'),
      ];
      let fIdx = 0;
      for (let i = 0; i < palmList.length; i++) {
        const c = palmList[i];
        const col = palmPalette[i % palmPalette.length];
        const crownY = baseY + 8.9 * c.scale;
        for (let k = 0; k < 6; k++) {
          const ang = c.rot + (k / 6) * Math.PI * 2;
          const dist = 1.65 * c.scale;
          this.dummy.position.set(
            c.x + Math.sin(ang) * dist,
            crownY - 0.18 * c.scale,
            c.z + Math.cos(ang) * dist,
          );
          this.dummy.rotation.set(0.38, ang, 0);
          this.dummy.scale.set(c.scale, c.scale, c.scale);
          this.dummy.updateMatrix();
          fronds.setMatrixAt(fIdx, this.dummy.matrix);
          fronds.setColorAt(fIdx, col);
          fIdx++;
        }
      }
      if (fronds.instanceColor) fronds.instanceColor.needsUpdate = true;
      this.group.add(fronds);
    }
  }

  public setStartLights(litCount: number, green = false): void {
    const clamped = Math.max(0, Math.min(5, Math.floor(litCount)));
    for (let i = 0; i < 5; i++) {
      if (green) {
        this.startRedMats[i].emissiveIntensity = 0.0;
        this.startRedMats[i].color.set('#1f0a0c');
        this.startGreenMats[i].emissiveIntensity = 3.2;
        this.startGreenMats[i].color.set('#10b981');
      } else {
        const lit = i < clamped;
        this.startRedMats[i].emissiveIntensity = lit ? 3.5 : 0.0;
        this.startRedMats[i].color.set(lit ? '#ff3333' : '#2b0a0d');
        this.startGreenMats[i].emissiveIntensity = 0.0;
        this.startGreenMats[i].color.set('#062619');
      }
    }
  }

  /**
   * Builds instanced 3D corner tire stacks (with ribbed normal maps), broadcast/marshal towers,
   * and displaced low-poly trackside shrub/grass clumps — all strictly clear of track & pit lane.
   */
  private buildInstancedCornerProps(spatial: SpatialTrackCheck): void {
    const samples = this.circuit.samples;
    const n = samples.length;
    const biome = this.circuit.profile.biome;
    const dummy = new THREE.Object3D();

    // 1. Instanced 3D Tire Barrier Stacks on high-curvature outer corners
    const tireMats: THREE.Matrix4[] = [];
    for (let i = 0; i < n; i += 2) {
      const s = samples[i];
      if (Math.abs(s.curvature) < 0.0065) continue;
      const outerSide: -1 | 1 = s.curvature > 0 ? -1 : 1;
      const dist = s.roadWidth * 0.5 + this.getSafeRunoff(i, outerSide) + 2.4;
      const tx = s.pos.x + s.right.x * outerSide * dist;
      const tz = s.pos.z + s.right.z * outerSide * dist;
      if (!isClearOfTrack(spatial, tx, tz, 1.3)) continue;
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);
      dummy.position.set(tx, s.pos.y + 0.55, tz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tireMats.push(dummy.matrix.clone());
    }

    if (tireMats.length > 0) {
      const stackGeo = this.trackGeo(new THREE.CylinderGeometry(0.42, 0.44, 1.15, 14, 1));
      const stackMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          map: this.textures.tireStackMap,
          normalMap: this.textures.tireStackNormal,
          normalScale: new THREE.Vector2(1.25, 1.25),
          roughness: 0.88,
          metalness: 0.08,
        }),
      );
      const stacks = new THREE.InstancedMesh(stackGeo, stackMat, tireMats.length);
      stacks.castShadow = true;
      stacks.receiveShadow = true;
      for (let k = 0; k < tireMats.length; k++) {
        stacks.setMatrixAt(k, tireMats[k]);
      }
      stacks.instanceMatrix.needsUpdate = true;
      this.group.add(stacks);
    }

    // 2. Instanced 3D Broadcast / Marshal Towers (~14–18 scenic intervals)
    const towerCountTarget = 16;
    const step = Math.max(10, Math.floor(n / towerCountTarget));
    const towerPlacements: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    for (let i = Math.floor(step * 0.5); i < n; i += step) {
      const s = samples[i];
      const side: -1 | 1 = (towerPlacements.length % 2 === 0 ? 1 : -1);
      const dist = s.roadWidth * 0.5 + this.getSafeRunoff(i, side) + 8.5;
      const tx = s.pos.x + s.right.x * side * dist;
      const tz = s.pos.z + s.right.z * side * dist;
      if (!isClearOfTrack(spatial, tx, tz, 4.0)) continue;
      const yaw = Math.atan2(-s.right.x * side, -s.right.z * side);
      towerPlacements.push({ x: tx, y: s.pos.y, z: tz, yaw });
    }

    if (towerPlacements.length > 0) {
      const frameGeo = this.trackGeo(new THREE.BoxGeometry(1.6, 5.4, 1.6));
      const frameMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.55, metalness: 0.72 }),
      );
      const canopyGeo = this.trackGeo(new THREE.BoxGeometry(3.2, 0.35, 2.8));
      const canopyMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.45, metalness: 0.25 }),
      );
      const camGeo = this.trackGeo(new THREE.BoxGeometry(0.95, 0.65, 1.25));
      const camMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.35, metalness: 0.35 }),
      );

      const frames = new THREE.InstancedMesh(frameGeo, frameMat, towerPlacements.length);
      const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, towerPlacements.length);
      const cams = new THREE.InstancedMesh(camGeo, camMat, towerPlacements.length);
      frames.castShadow = true;
      frames.receiveShadow = true;
      canopies.castShadow = true;
      cams.castShadow = true;

      for (let k = 0; k < towerPlacements.length; k++) {
        const tp = towerPlacements[k];
        dummy.rotation.set(0, tp.yaw, 0);
        dummy.scale.set(1, 1, 1);

        dummy.position.set(tp.x, tp.y + 2.7, tp.z);
        dummy.updateMatrix();
        frames.setMatrixAt(k, dummy.matrix);

        dummy.position.set(tp.x, tp.y + 6.9, tp.z);
        dummy.updateMatrix();
        canopies.setMatrixAt(k, dummy.matrix);

        dummy.position.set(tp.x, tp.y + 5.75, tp.z);
        dummy.updateMatrix();
        cams.setMatrixAt(k, dummy.matrix);
      }
      frames.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      cams.instanceMatrix.needsUpdate = true;
      this.group.add(frames, canopies, cams);
    }

    // 3. Instanced 3D Displaced Trackside Shrub / Grass Clumps (non-city, non-desert)
    if (biome !== 'city' && biome !== 'desert') {
      const shrubPlacements: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number; color: string }> = [];
      const palette =
        biome === 'mountain'
          ? ['#294a29', '#315830', '#3d6833', '#496e35']
          : ['#345f2c', '#3d6e30', '#4a7a36', '#557d3b'];

      for (let i = 0; i < n; i += 3) {
        const s = samples[i];
        const side: -1 | 1 = i % 2 === 0 ? 1 : -1;
        const offset = s.roadWidth * 0.5 + this.getSafeRunoff(i, side) + 5.5 + ((i * 7) % 14);
        const sxPos = s.pos.x + s.right.x * side * offset;
        const szPos = s.pos.z + s.right.z * side * offset;
        if (!isClearOfTrack(spatial, sxPos, szPos, 2.2)) continue;
        shrubPlacements.push({
          x: sxPos,
          y: s.pos.y - 0.15,
          z: szPos,
          sx: 0.9 + ((i * 13) % 10) * 0.12,
          sy: 0.65 + ((i * 5) % 8) * 0.08,
          sz: 0.9 + ((i * 17) % 10) * 0.12,
          yaw: ((i * 31) % 360) * (Math.PI / 180),
          color: palette[i % palette.length],
        });
      }

      if (shrubPlacements.length > 0) {
        const shrubGeo = this.trackGeo(new THREE.IcosahedronGeometry(0.95, 1));
        const sp = shrubGeo.getAttribute('position') as THREE.BufferAttribute;
        for (let vi = 0; vi < sp.count; vi++) {
          const x = sp.getX(vi);
          const y = sp.getY(vi);
          const z = sp.getZ(vi);
          const wobble = 1 + 0.22 * Math.sin(x * 3.7 + y * 4.1) * Math.cos(z * 3.3);
          sp.setXYZ(vi, x * wobble, Math.max(-0.25, y * wobble), z * wobble);
        }
        shrubGeo.computeVertexNormals();

        const shrubMat = this.trackMat(
          new THREE.MeshStandardMaterial({
            color: '#ffffff',
            roughness: 0.92,
            metalness: 0.02,
          }),
        );
        const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubPlacements.length);
        shrubs.castShadow = true;
        shrubs.receiveShadow = true;
        const colTmp = new THREE.Color();
        for (let k = 0; k < shrubPlacements.length; k++) {
          const p = shrubPlacements[k];
          dummy.position.set(p.x, p.y, p.z);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(p.sx, p.sy, p.sz);
          dummy.updateMatrix();
          shrubs.setMatrixAt(k, dummy.matrix);
          colTmp.set(p.color);
          shrubs.setColorAt(k, colTmp);
        }
        shrubs.instanceMatrix.needsUpdate = true;
        if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
        this.group.add(shrubs);
      }
    }
  }

  public setWeather(weather: WeatherPreset): void {
    this.weather = weather;
    const isRain = weather === 'rain';
    const isNight = weather === 'night';
    const isSunset = weather === 'sunset';

    // Wet low-roughness glossy asphalt reflections in rain!
    this.roadMat.roughness = isRain ? 0.19 : 0.88;
    this.roadMat.metalness = isRain ? 0.3 : 0.06;
    this.roadMat.clearcoat = isRain ? 1.0 : 0.0;
    this.roadMat.clearcoatRoughness = isRain ? 0.07 : 0.25;
    this.roadMat.color.set(isRain ? '#808d9c' : '#ffffff');
    this.roadMat.envMapIntensity = isRain ? 2.1 : 1.0;
    this.roadMat.needsUpdate = true;

    this.runoffMat.roughness = isRain ? 0.38 : 0.94;
    this.runoffMat.envMapIntensity = isRain ? 1.4 : 1.0;

    // Floodlight emissive intensity + night pools
    if (isNight) {
      this.floodEmissiveMat.color.set('#ffffff');
    } else if (isSunset) {
      this.floodEmissiveMat.color.set('#ffe5b8');
    } else {
      this.floodEmissiveMat.color.set('#64748b');
    }
    const poolIntensity = isNight ? 85 : isSunset ? 22 : 0;
    for (const pl of this.nightPointLights) {
      pl.intensity = poolIntensity;
    }

    if (this.cityMat) {
      this.cityMat.emissiveIntensity = isNight ? 1.25 : isSunset ? 0.6 : 0.08;
    }

    if (this.waterMat) {
      if (isNight) {
        this.waterMat.uniforms.uDeepColor.value.set('#051429');
        this.waterMat.uniforms.uShallowColor.value.set('#0c2e4f');
        this.waterMat.uniforms.uGlintColor.value.set('#80bfff');
      } else if (isSunset) {
        this.waterMat.uniforms.uDeepColor.value.set('#142f54');
        this.waterMat.uniforms.uShallowColor.value.set('#59496b');
        this.waterMat.uniforms.uGlintColor.value.set('#ffb370');
      } else if (isRain) {
        this.waterMat.uniforms.uDeepColor.value.set('#1c2e3d');
        this.waterMat.uniforms.uShallowColor.value.set('#384d5e');
        this.waterMat.uniforms.uGlintColor.value.set('#b8cadb');
      } else {
        this.waterMat.uniforms.uDeepColor.value.set('#0a4d7a');
        this.waterMat.uniforms.uShallowColor.value.set('#1385b0');
        this.waterMat.uniforms.uGlintColor.value.set('#e0f4ff');
      }
    }
  }

  public update(dt: number, timeSec: number): void {
    if (this.waterMat) {
      this.waterMat.uniforms.uTime.value = timeSec;
    }

    // Animate colorful grandstand spectators at ~20 Hz to keep CPU overhead negligible
    if (this.spectatorMesh) {
      this.spectatorTimer += dt;
      if (this.spectatorTimer >= 0.05) {
        this.spectatorTimer = 0;
        for (let i = 0; i < this.spectatorData.length; i++) {
          const d = this.spectatorData[i];
          const bounce = Math.abs(Math.sin(timeSec * 3.8 + d.phase)) * d.amp;
          this.dummy.position.set(d.baseX, d.baseY + bounce, d.baseZ);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.setScalar(1);
          this.dummy.updateMatrix();
          this.spectatorMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.spectatorMesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  public getBiome(): CircuitBiome {
    return this.circuit.profile.biome;
  }

  public dispose(): void {
    this.scene.remove(this.group);
    for (const body of this.rigidBodies) {
      this.world.removeRigidBody(body);
    }
    this.rigidBodies.length = 0;
    for (const g of this.ownedGeos) g.dispose();
    for (const m of this.ownedMats) m.dispose();
    for (const t of this.ownedTexs) t.dispose();
    this.ownedGeos.length = 0;
    this.ownedMats.length = 0;
    this.ownedTexs.length = 0;
  }
}
