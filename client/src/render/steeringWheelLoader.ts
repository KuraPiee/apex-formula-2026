import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

let cachedWheelPromise: Promise<THREE.Group | null> | null = null;

function makeWheelPbrMaterial(baseUrl: string): THREE.MeshStandardMaterial {
  const texLoader = new THREE.TextureLoader();
  const wheelBase = `${baseUrl}assets/models/wheel/`;

  const albedo = texLoader.load(`${wheelBase}DefaultMaterial_1001_albedo.jpg`);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 4;

  const normalMap = texLoader.load(`${wheelBase}DefaultMaterial_1001_normal.png`);
  normalMap.colorSpace = THREE.NoColorSpace;

  const roughnessMap = texLoader.load(`${wheelBase}DefaultMaterial_1001_roughness.jpg`);
  roughnessMap.colorSpace = THREE.NoColorSpace;

  const metalnessMap = texLoader.load(`${wheelBase}DefaultMaterial_1001_metallic.jpg`);
  metalnessMap.colorSpace = THREE.NoColorSpace;

  const aoMap = texLoader.load(`${wheelBase}DefaultMaterial_1001_AO.jpg`);
  aoMap.colorSpace = THREE.NoColorSpace;

  return new THREE.MeshStandardMaterial({
    map: albedo,
    normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap,
    roughness: 1.0,
    metalnessMap,
    metalness: 0.9,
    aoMap,
    aoMapIntensity: 0.75,
    envMapIntensity: 1.4,
  });
}

function normalizeWheel(raw: THREE.Group, mat: THREE.MeshStandardMaterial): THREE.Group {
  const wrapper = new THREE.Group();
  wrapper.name = 'fbx_formula_wheel';

  raw.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(raw);
  const size = new THREE.Vector3();
  box.getSize(size);

  // Align widest axis to X, thinnest (depth) to Z
  if (size.z > size.x && size.z > size.y) {
    raw.rotation.y = Math.PI * 0.5;
  } else if (size.y > size.x && size.y > size.z) {
    raw.rotation.z = Math.PI * 0.5;
  }
  raw.updateMatrixWorld(true);

  const alignedBox = new THREE.Box3().setFromObject(raw);
  const alignedSize = new THREE.Vector3();
  alignedBox.getSize(alignedSize);

  // If still thicker on Y than Z (laid flat), pitch up 90°
  if (alignedSize.y < alignedSize.z) {
    raw.rotation.x += Math.PI * 0.5;
    raw.updateMatrixWorld(true);
  }

  const finalBox = new THREE.Box3().setFromObject(raw);
  const finalSize = new THREE.Vector3();
  const finalCenter = new THREE.Vector3();
  finalBox.getSize(finalSize);
  finalBox.getCenter(finalCenter);

  const targetWidth = 0.295;
  const scale = targetWidth / Math.max(finalSize.x, 0.001);
  raw.scale.multiplyScalar(scale);
  raw.position.sub(finalCenter.multiplyScalar(scale));

  raw.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.material = mat;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      // Ensure uv2 exists for aoMap if model has uv
      if (mesh.geometry && mesh.geometry.getAttribute('uv') && !mesh.geometry.getAttribute('uv2')) {
        mesh.geometry.setAttribute('uv2', mesh.geometry.getAttribute('uv'));
      }
    }
  });

  wrapper.add(raw);
  return wrapper;
}

/**
 * Loads, PBR-textures, normalizes, and caches the real `VolanteF1.fbx` Formula steering wheel.
 */
export function loadFormulaSteeringWheel(): Promise<THREE.Group | null> {
  if (!cachedWheelPromise) {
    const baseUrl = import.meta.env.BASE_URL;
    const fbxUrl = `${baseUrl}assets/models/wheel/VolanteF1.fbx`;
    cachedWheelPromise = new Promise<THREE.Group | null>((resolve) => {
      const mat = makeWheelPbrMaterial(baseUrl);
      const loader = new FBXLoader();
      loader.load(
        fbxUrl,
        (fbx) => {
          resolve(normalizeWheel(fbx, mat));
        },
        undefined,
        (err) => {
          console.warn(`[steeringWheelLoader] Failed to load ${fbxUrl}:`, err);
          resolve(null);
        },
      );
    });
  }
  return cachedWheelPromise.then((master) => (master ? master.clone(true) : null));
}
