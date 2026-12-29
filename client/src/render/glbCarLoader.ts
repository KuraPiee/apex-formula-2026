import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { VehicleClassId } from '@apex/shared';

export interface WheelRegionSpec {
  /** Approximate axle Z in normalized car space (-Z forward) */
  z: number;
  /** Inner |X| threshold so chassis/suspension arms are NOT grabbed into spinning wheel */
  innerX: number;
  /** Approximate wheel outer radius (meters) */
  radius: number;
}

export interface GlbCarProfile {
  file: string;
  /** Target total length along Z (meters) matching CAR_SPEC_2026 footprint */
  targetLengthM: number;
  /** Yaw rotation applied before bounding-box normalization so nose faces -Z */
  rotationYRad: number;
  /** Target Y coordinate for bottom of tires in ProceduralCarMesh.root local space */
  groundY: number;
  frontWheel: WheelRegionSpec;
  rearWheel: WheelRegionSpec;
  /** Z threshold in front of which low triangles belong to frontWing */
  frontWingMaxZ: number;
  /** Max Y for frontWing triangles */
  frontWingMaxY: number;
  /** Z threshold behind which upper/center triangles belong to rearWing */
  rearWingMinZ: number;
  /** Min Y for rearWing triangles */
  rearWingMinY: number;
  /** Max |X| for rearWing triangles so rear tires never mix in */
  rearWingMaxAbsX: number;
}

export interface GlbPartStats {
  flTris: number;
  frTris: number;
  rlTris: number;
  rrTris: number;
  fwTris: number;
  rwTris: number;
  chassisTris: number;
}

export interface ArticulatedGlbCar {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  wheelPivots: [THREE.Group, THREE.Group, THREE.Group, THREE.Group]; // FL, FR, RL, RR
  wheelBaseY: [number, number, number, number];
  wheelSpinners: [THREE.Group, THREE.Group, THREE.Group, THREE.Group];
  wheelStubs: [THREE.Group, THREE.Group, THREE.Group, THREE.Group];
  frontWingGroup: THREE.Group;
  rearWingGroup: THREE.Group;
  helmetNodes: THREE.Object3D[];
  partStats: GlbPartStats;
}

/**
 * Exact inspected & measured GLB normalization + wheel/wing partition profiles.
 * All 5 Sketchfab archives are Y-up world space with nose facing +Z -> rotated Math.PI to face -Z.
 */
export const GLB_MODEL_PROFILES: Record<string, GlbCarProfile> = {
  'car_2026_red.glb': {
    file: 'car_2026_red.glb',
    targetLengthM: 5.45,
    rotationYRad: Math.PI,
    groundY: -0.34,
    frontWheel: { z: -1.48, innerX: 0.61, radius: 0.37 },
    rearWheel: { z: 2.00, innerX: 0.55, radius: 0.38 },
    frontWingMaxZ: -1.89,
    frontWingMaxY: 0.14,
    rearWingMinZ: 2.08,
    rearWingMinY: -0.14,
    rearWingMaxAbsX: 0.56,
  },
  'car_2026_silver.glb': {
    file: 'car_2026_silver.glb',
    targetLengthM: 5.45,
    rotationYRad: Math.PI,
    groundY: -0.34,
    frontWheel: { z: -1.46, innerX: 0.61, radius: 0.37 },
    rearWheel: { z: 1.98, innerX: 0.53, radius: 0.38 },
    frontWingMaxZ: -1.86,
    frontWingMaxY: 0.14,
    rearWingMinZ: 2.08,
    rearWingMinY: -0.14,
    rearWingMaxAbsX: 0.56,
  },
  'car_2026_navy.glb': {
    file: 'car_2026_navy.glb',
    targetLengthM: 5.45,
    rotationYRad: Math.PI,
    groundY: -0.34,
    frontWheel: { z: -1.48, innerX: 0.61, radius: 0.37 },
    rearWheel: { z: 1.95, innerX: 0.53, radius: 0.38 },
    frontWingMaxZ: -1.88,
    frontWingMaxY: 0.14,
    rearWingMinZ: 2.06,
    rearWingMinY: -0.14,
    rearWingMaxAbsX: 0.56,
  },
  'car_2005_v10.glb': {
    file: 'car_2005_v10.glb',
    targetLengthM: 5.05,
    rotationYRad: Math.PI,
    groundY: -0.34,
    frontWheel: { z: -1.48, innerX: 0.60, radius: 0.36 },
    rearWheel: { z: 1.86, innerX: 0.57, radius: 0.36 },
    frontWingMaxZ: -1.86,
    frontWingMaxY: 0.14,
    rearWingMinZ: 1.94,
    rearWingMinY: -0.12,
    rearWingMaxAbsX: 0.57,
  },
  'car_2010_silver.glb': {
    file: 'car_2010_silver.glb',
    targetLengthM: 5.15,
    rotationYRad: Math.PI,
    groundY: -0.34,
    frontWheel: { z: -1.47, innerX: 0.59, radius: 0.36 },
    rearWheel: { z: 1.94, innerX: 0.54, radius: 0.37 },
    frontWingMaxZ: -1.86,
    frontWingMaxY: 0.14,
    rearWingMinZ: 2.02,
    rearWingMinY: -0.12,
    rearWingMaxAbsX: 0.54,
  },
};

export function resolveGlbModelKey(vehicleClass: VehicleClassId, teamId: string): string | null {
  if (vehicleClass === 'classic_v10') return 'car_2005_v10.glb';
  if (vehicleClass === 'classic_v12') return 'car_2010_silver.glb';
  if (vehicleClass === 'af26') {
    if (teamId === 'kizil-oklar') return 'car_2026_red.glb';
    if (teamId === 'borealis' || teamId === 'obsidian') return 'car_2026_silver.glb';
    if (teamId === 'cobalt' || teamId === 'alabaster') return 'car_2026_navy.glb';
  }
  return null;
}

type PartBucket = 'fl' | 'fr' | 'rl' | 'rr' | 'fw' | 'rw' | 'chassis';
const ALL_BUCKETS: readonly PartBucket[] = ['fl', 'fr', 'rl', 'rr', 'fw', 'rw', 'chassis'];

let sharedLoader: GLTFLoader | null = null;
let sharedDraco: DRACOLoader | null = null;
let sharedStubMat: THREE.MeshStandardMaterial | null = null;
let sharedStubGeo: THREE.CylinderGeometry | null = null;
const rigCache = new Map<string, Promise<ArticulatedGlbCar | null>>();

function getLoader(): GLTFLoader {
  if (sharedLoader) return sharedLoader;
  sharedDraco = new DRACOLoader();
  sharedDraco.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
  sharedLoader = new GLTFLoader();
  sharedLoader.setDRACOLoader(sharedDraco);
  return sharedLoader;
}

function getStubAssets(): { geo: THREE.CylinderGeometry; mat: THREE.MeshStandardMaterial } {
  if (!sharedStubGeo) {
    sharedStubGeo = new THREE.CylinderGeometry(0.048, 0.056, 0.16, 10);
    sharedStubGeo.rotateZ(Math.PI * 0.5);
  }
  if (!sharedStubMat) {
    sharedStubMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.45,
      metalness: 0.85,
    });
  }
  return { geo: sharedStubGeo, mat: sharedStubMat };
}

function tuneMaterial(mat: THREE.Material): void {
  const m = mat as THREE.MeshStandardMaterial;
  if (typeof m.envMapIntensity === 'number') {
    m.envMapIntensity = 1.35;
  }
  if (m.map) {
    m.map.anisotropy = 8;
  }
  m.needsUpdate = true;
}

function classifyTriangle(
  cx: number,
  cy: number,
  cz: number,
  profile: GlbCarProfile,
): PartBucket {
  const fw = profile.frontWheel;
  const rw = profile.rearWheel;
  const absX = Math.abs(cx);

  // 1. Exact cylindrical wheel checks FIRST so tires/rims never mix into wings/chassis
  const fCenterY = profile.groundY + fw.radius;
  const dfz = cz - fw.z;
  const dfy = cy - fCenterY;
  if (absX >= fw.innerX && dfz * dfz + dfy * dfy <= (fw.radius + 0.055) * (fw.radius + 0.055)) {
    return cx < 0 ? 'fl' : 'fr';
  }

  const rCenterY = profile.groundY + rw.radius;
  const drz = cz - rw.z;
  const dry = cy - rCenterY;
  if (absX >= rw.innerX && drz * drz + dry * dry <= (rw.radius + 0.055) * (rw.radius + 0.055)) {
    return cx < 0 ? 'rl' : 'rr';
  }

  // 2. Front wing (ahead of front tires & low to ground)
  if (cz <= profile.frontWingMaxZ && cy <= profile.frontWingMaxY) {
    return 'fw';
  }

  // 3. Rear wing (behind rear axle, excluding rear tires)
  if (cz >= profile.rearWingMinZ && cy >= profile.rearWingMinY && absX <= profile.rearWingMaxAbsX) {
    return 'rw';
  }

  return 'chassis';
}

function buildBucketGeometry(
  sourceGeo: THREE.BufferGeometry,
  triIndices: number[],
  indexAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null,
  worldMatrix: THREE.Matrix4,
  normalMatrix: THREE.Matrix3,
): THREE.BufferGeometry {
  const posAttr = sourceGeo.getAttribute('position') as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
  const normAttr = sourceGeo.getAttribute('normal') as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
  const uvAttr = sourceGeo.getAttribute('uv') as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
  const colorAttr = sourceGeo.getAttribute('color') as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;

  const vertCount = triIndices.length * 3;
  const positions = new Float32Array(vertCount * 3);
  const normals = normAttr ? new Float32Array(vertCount * 3) : null;
  const uvs = uvAttr ? new Float32Array(vertCount * 2) : null;
  const colors = colorAttr ? new Float32Array(vertCount * 3) : null;

  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  let dst = 0;
  let dstUv = 0;
  for (let t = 0; t < triIndices.length; t++) {
    const triBase = triIndices[t] * 3;
    for (let k = 0; k < 3; k++) {
      const vi = indexAttr ? indexAttr.getX(triBase + k) : triBase + k;
      tmpV.fromBufferAttribute(posAttr, vi).applyMatrix4(worldMatrix);
      positions[dst] = tmpV.x;
      positions[dst + 1] = tmpV.y;
      positions[dst + 2] = tmpV.z;

      if (normals && normAttr) {
        tmpN.fromBufferAttribute(normAttr, vi).applyMatrix3(normalMatrix).normalize();
        normals[dst] = tmpN.x;
        normals[dst + 1] = tmpN.y;
        normals[dst + 2] = tmpN.z;
      }
      if (uvs && uvAttr) {
        uvs[dstUv] = uvAttr.getX(vi);
        uvs[dstUv + 1] = uvAttr.getY(vi);
      }
      if (colors && colorAttr) {
        colors[dst] = colorAttr.getX(vi);
        colors[dst + 1] = colorAttr.getY(vi);
        colors[dst + 2] = colorAttr.getZ(vi);
      }
      dst += 3;
      dstUv += 2;
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normals) out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  else out.computeVertexNormals();
  if (uvs) out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return out;
}

/**
 * Normalizes a loaded GLB scene to (-Z forward, groundY = -0.34, targetLengthM),
 * then splits every mesh by triangle centroid into articulated FL/FR/RL/RR wheels,
 * detachable frontWing/rearWing groups, and chassisGroup.
 */
function buildArticulatedGlbRig(raw: THREE.Group, profile: GlbCarProfile): ArticulatedGlbCar {
  raw.rotation.set(0, profile.rotationYRad, 0);
  raw.updateMatrixWorld(true);

  const rawBox = new THREE.Box3().setFromObject(raw);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  const scale = profile.targetLengthM / Math.max(rawSize.z, 0.001);

  raw.scale.setScalar(scale);
  raw.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(raw);
  const center = new THREE.Vector3();
  scaledBox.getCenter(center);

  raw.position.x -= center.x;
  raw.position.z -= center.z;
  raw.position.y += profile.groundY - scaledBox.min.y;
  raw.updateMatrixWorld(true);

  const root = new THREE.Group();
  root.name = `glb_rig_${profile.file}`;
  const chassisGroup = new THREE.Group();
  const frontWingGroup = new THREE.Group();
  const rearWingGroup = new THREE.Group();

  const tempWheelMeshes: Record<'fl' | 'fr' | 'rl' | 'rr', THREE.Mesh[]> = {
    fl: [],
    fr: [],
    rl: [],
    rr: [],
  };
  const helmetNodes: THREE.Object3D[] = [];
  const stats: GlbPartStats = {
    flTris: 0,
    frTris: 0,
    rlTris: 0,
    rrTris: 0,
    fwTris: 0,
    rwTris: 0,
    chassisTris: 0,
  };

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();

  // Collect meshes first so traversing doesn't mutate live scene graph mid-walk
  const sourceMeshes: THREE.Mesh[] = [];
  raw.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      sourceMeshes.push(obj as THREE.Mesh);
    }
  });

  for (const mesh of sourceMeshes) {
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) tuneMaterial(m);
    } else if (mat) {
      tuneMaterial(mat);
    }

    const geo = mesh.geometry as THREE.BufferGeometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr) continue;

    // Handle multi-material groups safely (only split per-material geometry slice)
    const indexAttr = geo.getIndex();
    const groups = geo.groups && geo.groups.length > 0 && Array.isArray(mat)
      ? geo.groups
      : [{ start: 0, count: indexAttr ? indexAttr.count : posAttr.count, materialIndex: 0 }];

    normalMatrix.getNormalMatrix(mesh.matrixWorld);

    for (const grp of groups) {
      const grpMat = Array.isArray(mat) ? mat[grp.materialIndex ?? 0] ?? mat[0] : mat;
      const triStart = Math.floor(grp.start / 3);
      const triCount = Math.floor(grp.count / 3);
      if (triCount <= 0) continue;

      const buckets: Record<PartBucket, number[]> = {
        fl: [],
        fr: [],
        rl: [],
        rr: [],
        fw: [],
        rw: [],
        chassis: [],
      };

      for (let t = triStart; t < triStart + triCount; t++) {
        const b = t * 3;
        const i0 = indexAttr ? indexAttr.getX(b) : b;
        const i1 = indexAttr ? indexAttr.getX(b + 1) : b + 1;
        const i2 = indexAttr ? indexAttr.getX(b + 2) : b + 2;

        v0.fromBufferAttribute(posAttr, i0).applyMatrix4(mesh.matrixWorld);
        v1.fromBufferAttribute(posAttr, i1).applyMatrix4(mesh.matrixWorld);
        v2.fromBufferAttribute(posAttr, i2).applyMatrix4(mesh.matrixWorld);

        const cx = (v0.x + v1.x + v2.x) / 3;
        const cy = (v0.y + v1.y + v2.y) / 3;
        const cz = (v0.z + v1.z + v2.z) / 3;
        buckets[classifyTriangle(cx, cy, cz, profile)].push(t);
      }

      for (const bucket of ALL_BUCKETS) {
        const tris = buckets[bucket];
        if (tris.length === 0) continue;
        const partGeo = buildBucketGeometry(geo, tris, indexAttr, mesh.matrixWorld, normalMatrix);
        const partMesh = new THREE.Mesh(partGeo, grpMat);
        partMesh.castShadow = true;
        partMesh.receiveShadow = true;
        partMesh.name = `${mesh.name}_${bucket}`;

        if (bucket === 'chassis') {
          chassisGroup.add(partMesh);
          stats.chassisTris += tris.length;
          if (mesh.name && /helmet|driver/i.test(mesh.name)) {
            helmetNodes.push(partMesh);
          }
        } else if (bucket === 'fw') {
          frontWingGroup.add(partMesh);
          stats.fwTris += tris.length;
        } else if (bucket === 'rw') {
          rearWingGroup.add(partMesh);
          stats.rwTris += tris.length;
        } else {
          tempWheelMeshes[bucket].push(partMesh);
          if (bucket === 'fl') stats.flTris += tris.length;
          else if (bucket === 'fr') stats.frTris += tris.length;
          else if (bucket === 'rl') stats.rlTris += tris.length;
          else stats.rrTris += tris.length;
        }
      }
    }
  }

  // Re-center each wheel bucket onto its exact hub center so spinning & steering have zero wobble
  const wheelKeys: readonly ['fl', 'fr', 'rl', 'rr'] = ['fl', 'fr', 'rl', 'rr'];
  const wheelPivots: THREE.Group[] = [];
  const wheelSpinners: THREE.Group[] = [];
  const wheelBaseY: number[] = [];
  const wheelStubs: THREE.Group[] = [];
  const stubAssets = getStubAssets();

  for (let i = 0; i < 4; i++) {
    const key = wheelKeys[i];
    const meshes = tempWheelMeshes[key];
    const pivot = new THREE.Group();
    pivot.name = `glb_wheel_pivot_${key}`;
    const spinner = new THREE.Group();
    spinner.name = `glb_wheel_spinner_${key}`;

    const isFront = i < 2;
    const isLeft = i === 0 || i === 2;
    const fallbackX = (isLeft ? -1 : 1) * (isFront ? 0.79 : 0.75);
    const fallbackR = isFront ? profile.frontWheel.radius : profile.rearWheel.radius;
    const fallbackZ = isFront ? profile.frontWheel.z : profile.rearWheel.z;

    let hubCenter = new THREE.Vector3(fallbackX, profile.groundY + fallbackR, fallbackZ);

    if (meshes.length > 0) {
      const box = new THREE.Box3();
      for (const m of meshes) {
        m.geometry.computeBoundingBox();
        if (m.geometry.boundingBox) box.union(m.geometry.boundingBox);
      }
      if (!box.isEmpty()) {
        box.getCenter(hubCenter);
      }
      for (const m of meshes) {
        m.geometry.translate(-hubCenter.x, -hubCenter.y, -hubCenter.z);
        spinner.add(m);
      }
    }

    pivot.position.copy(hubCenter);
    pivot.add(spinner);
    wheelPivots.push(pivot);
    wheelSpinners.push(spinner);
    wheelBaseY.push(hubCenter.y);

    // Broken hub axle stub (revealed only when this GLB wheel detaches in a crash)
    const stub = new THREE.Group();
    const stubMesh = new THREE.Mesh(stubAssets.geo, stubAssets.mat);
    stubMesh.position.set(hubCenter.x + (isLeft ? 0.14 : -0.14), hubCenter.y, hubCenter.z);
    stub.add(stubMesh);
    stub.visible = false;
    wheelStubs.push(stub);

    root.add(pivot, stub);
  }

  root.add(chassisGroup, frontWingGroup, rearWingGroup);

  console.info(
    `[glbCarLoader] Articulated ${profile.file}: FL=${stats.flTris} FR=${stats.frTris} RL=${stats.rlTris} RR=${stats.rrTris} FW=${stats.fwTris} RW=${stats.rwTris} CH=${stats.chassisTris}`,
  );

  return {
    root,
    chassisGroup,
    wheelPivots: wheelPivots as [THREE.Group, THREE.Group, THREE.Group, THREE.Group],
    wheelBaseY: wheelBaseY as [number, number, number, number],
    wheelSpinners: wheelSpinners as [THREE.Group, THREE.Group, THREE.Group, THREE.Group],
    wheelStubs: wheelStubs as [THREE.Group, THREE.Group, THREE.Group, THREE.Group],
    frontWingGroup,
    rearWingGroup,
    helmetNodes,
    partStats: stats,
  };
}

function cloneArticulatedRig(master: ArticulatedGlbCar): ArticulatedGlbCar {
  const root = master.root.clone(true);
  // Locate cloned structural groups by predictable order/names
  const wheelKeys: readonly ['fl', 'fr', 'rl', 'rr'] = ['fl', 'fr', 'rl', 'rr'];
  const wheelPivots: THREE.Group[] = [];
  const wheelSpinners: THREE.Group[] = [];
  const wheelStubs: THREE.Group[] = [];

  for (let i = 0; i < 4; i++) {
    const key = wheelKeys[i];
    const p = root.children.find((c) => c.name === `glb_wheel_pivot_${key}`) as THREE.Group;
    const sp = p.children[0] as THREE.Group;
    const stubIdx = root.children.indexOf(p) + 1;
    wheelPivots.push(p);
    wheelSpinners.push(sp);
    wheelStubs.push(root.children[stubIdx] as THREE.Group);
  }

  const tailStart = root.children.length - 3;
  const chassisGroup = root.children[tailStart] as THREE.Group;
  const frontWingGroup = root.children[tailStart + 1] as THREE.Group;
  const rearWingGroup = root.children[tailStart + 2] as THREE.Group;

  const helmetNodes: THREE.Object3D[] = [];
  chassisGroup.traverse((o) => {
    if (o.name && /helmet|driver/i.test(o.name)) helmetNodes.push(o);
  });

  return {
    root,
    chassisGroup,
    wheelPivots: wheelPivots as [THREE.Group, THREE.Group, THREE.Group, THREE.Group],
    wheelBaseY: [...master.wheelBaseY] as [number, number, number, number],
    wheelSpinners: wheelSpinners as [THREE.Group, THREE.Group, THREE.Group, THREE.Group],
    wheelStubs: wheelStubs as [THREE.Group, THREE.Group, THREE.Group, THREE.Group],
    frontWingGroup,
    rearWingGroup,
    helmetNodes,
    partStats: master.partStats,
  };
}

/**
 * Loads, Draco-decodes, normalizes, splits into articulated FL/FR/RL/RR wheels + detachable
 * front/rear wings, and caches a real `.glb` Formula car model.
 */
export async function loadArticulatedGlbCar(modelKey: string): Promise<ArticulatedGlbCar | null> {
  const profile = GLB_MODEL_PROFILES[modelKey];
  if (!profile) return null;

  let promise = rigCache.get(modelKey);
  if (!promise) {
    const url = `${import.meta.env.BASE_URL}assets/models/${profile.file}`;
    promise = new Promise<ArticulatedGlbCar | null>((resolve) => {
      getLoader().load(
        url,
        (gltf) => {
          resolve(buildArticulatedGlbRig(gltf.scene, profile));
        },
        undefined,
        (err) => {
          console.warn(`[glbCarLoader] Failed to load ${url}:`, err);
          resolve(null);
        },
      );
    });
    rigCache.set(modelKey, promise);
  }

  const master = await promise;
  if (!master) return null;
  return cloneArticulatedRig(master);
}
