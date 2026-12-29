import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { VehicleClassId } from '@apex/shared';

export interface GlbCarProfile {
  file: string;
  /** Target total length along Z (meters) matching CAR_SPEC_2026 footprint */
  targetLengthM: number;
  /** Yaw rotation applied before bounding-box normalization so nose faces -Z */
  rotationYRad: number;
  /** Target Y coordinate for bottom of tires in ProceduralCarMesh.root local space */
  groundY: number;
}

/**
 * Exact inspected GLB normalization profiles:
 * All 5 Sketchfab archives are Y-up world space with nose facing +Z -> rotated Math.PI to face -Z.
 */
export const GLB_MODEL_PROFILES: Record<string, GlbCarProfile> = {
  'car_2026_red.glb': {
    file: 'car_2026_red.glb',
    targetLengthM: 5.45,
    rotationYRad: Math.PI,
    groundY: -0.34,
  },
  'car_2026_silver.glb': {
    file: 'car_2026_silver.glb',
    targetLengthM: 5.45,
    rotationYRad: Math.PI,
    groundY: -0.34,
  },
  'car_2026_navy.glb': {
    file: 'car_2026_navy.glb',
    targetLengthM: 5.45,
    rotationYRad: Math.PI,
    groundY: -0.34,
  },
  'car_2005_v10.glb': {
    file: 'car_2005_v10.glb',
    targetLengthM: 5.05,
    rotationYRad: Math.PI,
    groundY: -0.34,
  },
  'car_2010_silver.glb': {
    file: 'car_2010_silver.glb',
    targetLengthM: 5.15,
    rotationYRad: Math.PI,
    groundY: -0.34,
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

let sharedLoader: GLTFLoader | null = null;
let sharedDraco: DRACOLoader | null = null;
const glbCache = new Map<string, Promise<THREE.Group | null>>();

function getLoader(): GLTFLoader {
  if (sharedLoader) return sharedLoader;
  sharedDraco = new DRACOLoader();
  // Local Draco decoders copied to client/public/draco/ (works offline & on GitHub Pages)
  sharedDraco.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
  sharedLoader = new GLTFLoader();
  sharedLoader.setDRACOLoader(sharedDraco);
  return sharedLoader;
}

function tuneMaterial(mat: THREE.Material): void {
  const m = mat as THREE.MeshStandardMaterial;
  if (typeof m.envMapIntensity === 'number') {
    m.envMapIntensity = 1.35;
  }
  if (m.map) {
    m.map.anisotropy = 8;
  }
  // Ensure clearcoat / metalness PBR stays crisp under scene environment lighting
  m.needsUpdate = true;
}

function normalizeGlbScene(raw: THREE.Group, profile: GlbCarProfile): THREE.Group {
  const wrapper = new THREE.Group();
  wrapper.name = `glb_${profile.file}`;

  raw.rotation.set(0, profile.rotationYRad, 0);
  raw.updateMatrixWorld(true);

  const rawBox = new THREE.Box3().setFromObject(raw);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  const rawLen = Math.max(rawSize.z, 0.001);
  const scale = profile.targetLengthM / rawLen;

  raw.scale.setScalar(scale);
  raw.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(raw);
  const center = new THREE.Vector3();
  scaledBox.getCenter(center);

  // Center horizontally & rest tire bottoms cleanly on groundY (-0.34)
  raw.position.x -= center.x;
  raw.position.z -= center.z;
  raw.position.y += profile.groundY - scaledBox.min.y;

  raw.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (Array.isArray(mesh.material)) {
        for (const m of mesh.material) tuneMaterial(m);
      } else if (mesh.material) {
        tuneMaterial(mesh.material);
      }
    }
  });

  wrapper.add(raw);
  return wrapper;
}

/**
 * Asynchronously loads, Draco-decodes, normalizes, and caches a real `.glb` Formula car model.
 * Resolves to a fresh cloned `THREE.Group` per caller (or `null` if loading fails).
 */
export async function loadNormalizedGlbCar(modelKey: string): Promise<THREE.Group | null> {
  const profile = GLB_MODEL_PROFILES[modelKey];
  if (!profile) return null;

  let promise = glbCache.get(modelKey);
  if (!promise) {
    const url = `${import.meta.env.BASE_URL}assets/models/${profile.file}`;
    promise = new Promise<THREE.Group | null>((resolve) => {
      getLoader().load(
        url,
        (gltf) => {
          resolve(normalizeGlbScene(gltf.scene, profile));
        },
        undefined,
        (err) => {
          console.warn(`[glbCarLoader] Failed to load ${url}:`, err);
          resolve(null);
        },
      );
    });
    glbCache.set(modelKey, promise);
  }

  const master = await promise;
  if (!master) return null;
  return master.clone(true);
}
