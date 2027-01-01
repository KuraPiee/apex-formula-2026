import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

let slsLoader: GLTFLoader | null = null;
let slsDraco: DRACOLoader | null = null;
let slsTemplatePromise: Promise<THREE.Group | null> | null = null;

function loadSlsSafetyCarTemplate(): Promise<THREE.Group | null> {
  if (slsTemplatePromise) return slsTemplatePromise;
  slsTemplatePromise = new Promise((resolve) => {
    try {
      if (!slsLoader) {
        slsDraco = new DRACOLoader();
        slsDraco.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
        slsLoader = new GLTFLoader();
        slsLoader.setDRACOLoader(slsDraco);
      }
      const url = `${import.meta.env.BASE_URL}assets/models/car_sls_safety.glb`;
      slsLoader.load(
        url,
        (gltf) => {
          const holder = new THREE.Group();
          const model = gltf.scene;
          // Nose faces +Z in raw Sketchfab export -> rotate Math.PI to face -Z forward
          model.rotation.y = Math.PI;
          model.updateMatrixWorld(true);

          const rawBox = new THREE.Box3().setFromObject(model);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          rawBox.getSize(size);
          rawBox.getCenter(center);

          const maxLen = Math.max(size.z, 0.01);
          const scale = 4.65 / maxLen;
          model.scale.setScalar(scale);
          model.updateMatrixWorld(true);

          const scaledBox = new THREE.Box3().setFromObject(model);
          scaledBox.getCenter(center);
          model.position.x -= center.x;
          model.position.z -= center.z;
          model.position.y -= scaledBox.min.y;

          model.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const mesh = obj as THREE.Mesh;
              mesh.castShadow = true;
              mesh.receiveShadow = true;
              const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              for (const mat of mats) {
                const sm = mat as THREE.MeshStandardMaterial;
                if (typeof sm.envMapIntensity === 'number') sm.envMapIntensity = 1.45;
                if (sm.map) sm.map.anisotropy = 8;
              }
            }
          });

          holder.add(model);
          resolve(holder);
        },
        undefined,
        () => resolve(null),
      );
    } catch {
      resolve(null);
    }
  });
  return slsTemplatePromise;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.save();
  ctx.translate(128, 256);
  ctx.scale(1.0, 2.05);
  const grad = ctx.createRadialGradient(0, 0, 20, 0, 0, 118);
  grad.addColorStop(0.0, 'rgba(0,0,0,0.88)');
  grad.addColorStop(0.58, 'rgba(0,0,0,0.52)');
  grad.addColorStop(0.84, 'rgba(0,0,0,0.16)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 118, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class SafetyCarMesh {
  public readonly root: THREE.Group;

  private readonly proceduralGroup: THREE.Group;
  private readonly glbGroup: THREE.Group;
  private readonly lightbarGroup: THREE.Group;
  private readonly wheelPivots: THREE.Group[] = [];
  private readonly wheelMeshes: THREE.Object3D[] = [];
  private readonly strobeLeftMat: THREE.MeshStandardMaterial;
  private readonly strobeRightMat: THREE.MeshStandardMaterial;
  private readonly headlightMat: THREE.MeshBasicMaterial;
  private readonly taillightMat: THREE.MeshBasicMaterial;
  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];
  private readonly ownedTexs: THREE.Texture[] = [];

  private flashTime = 0;
  private greenMode = false;
  private disposed = false;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'SafetyCar_SLS_GT';
    this.proceduralGroup = new THREE.Group();
    this.glbGroup = new THREE.Group();
    this.lightbarGroup = new THREE.Group();
    this.root.add(this.proceduralGroup, this.glbGroup, this.lightbarGroup);

    // Materials — AMG-GT-inspired metallic silver & racing-red coupe
    const bodyMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#c4cdd6',
        metalness: 0.84,
        roughness: 0.16,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.5,
      }),
    );
    const carbonMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#151920',
        metalness: 0.48,
        roughness: 0.36,
      }),
    );
    const chromeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        metalness: 0.96,
        roughness: 0.14,
      }),
    );
    const glassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#0c1522',
        metalness: 0.88,
        roughness: 0.05,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
      }),
    );
    const accentRedMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#d90429',
        metalness: 0.42,
        roughness: 0.22,
        clearcoat: 0.9,
      }),
    );
    const tireMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#14171c', roughness: 0.82, metalness: 0.08 }),
    );
    const rimMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#cfd8e3', roughness: 0.22, metalness: 0.9 }),
    );
    const caliperMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#d90429', roughness: 0.28, metalness: 0.55 }),
    );
    this.headlightMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#f0f7ff' }));
    this.taillightMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#ff1f1f' }));

    this.strobeLeftMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#2b200c',
        emissive: new THREE.Color('#ffaa00'),
        emissiveIntensity: 0.0,
        roughness: 0.18,
      }),
    );
    this.strobeRightMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#2b200c',
        emissive: new THREE.Color('#ffaa00'),
        emissiveIntensity: 0.0,
        roughness: 0.18,
      }),
    );

    // 0. Soft ground contact-shadow plane grounding GT coupe onto asphalt
    const shadowTex = this.trackTex(createContactShadowTexture());
    const shadowGeo = this.trackGeo(new THREE.PlaneGeometry(2.65, 5.25));
    shadowGeo.rotateX(-Math.PI * 0.5);
    const shadowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      }),
    );
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(0, 0.025, 0);
    this.root.add(shadowMesh);

    // 1. Sculpted long-hood GT coupe chassis (faces -Z forward) — instant fallback while GLB loads
    const chassis = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.98, 0.52, 4.62)),
      bodyMat,
    );
    chassis.position.set(0, 0.55, 0);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    this.proceduralGroup.add(chassis);

    // Muscular widened front & rear haunches / fender flares
    const flareGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.34, 1.05));
    for (const sx of [-0.99, 0.99]) {
      const fFlare = new THREE.Mesh(flareGeo, bodyMat);
      fFlare.position.set(sx, 0.54, -1.36);
      const rFlare = new THREE.Mesh(flareGeo, bodyMat);
      rFlare.position.set(sx, 0.56, 1.36);
      rFlare.scale.set(1.25, 1.06, 1.12);
      this.root.add(fFlare, rFlare);
    }

    // Long sculpted hood + twin recessed carbon air extractor vents
    const hood = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.84, 0.22, 1.72)),
      bodyMat,
    );
    hood.position.set(0, 0.78, -1.34);
    hood.rotation.x = 0.075;
    hood.castShadow = true;
    this.root.add(hood);

    const ventGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.04, 0.44));
    for (const vx of [-0.46, 0.46]) {
      const vent = new THREE.Mesh(ventGeo, carbonMat);
      vent.position.set(vx, 0.905, -1.38);
      vent.rotation.x = 0.075;
      this.root.add(vent);
    }

    // Bold crimson GT racing side stripes + roof center stripe
    const stripeGeo = this.trackGeo(new THREE.BoxGeometry(0.03, 0.11, 3.85));
    for (const sx of [-0.998, 0.998]) {
      const s = new THREE.Mesh(stripeGeo, accentRedMat);
      s.position.set(sx, 0.54, 0);
      this.root.add(s);
    }
    const hoodStripe = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.32, 0.025, 1.65)),
      accentRedMat,
    );
    hoodStripe.position.set(0, 0.902, -1.32);
    hoodStripe.rotation.x = 0.075;
    this.root.add(hoodStripe);

    // 2. Wide Vertical-Slat Chrome/Dark Front Grille (signature GT look)
    const grilleBg = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.24, 0.31, 0.09)),
      carbonMat,
    );
    grilleBg.position.set(0, 0.44, -2.31);
    this.root.add(grilleBg);

    const slatGeo = this.trackGeo(new THREE.BoxGeometry(0.024, 0.27, 0.05));
    for (let i = -5; i <= 5; i++) {
      const slat = new THREE.Mesh(slatGeo, chromeMat);
      slat.position.set(i * 0.102, 0.44, -2.345);
      this.root.add(slat);
    }

    // Lower carbon front splitter + side air intakes + side skirts + rear diffuser
    const splitter = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(2.08, 0.065, 0.56)),
      carbonMat,
    );
    splitter.position.set(0, 0.24, -2.18);
    this.root.add(splitter);

    const splitterLip = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(2.06, 0.03, 0.06)),
      accentRedMat,
    );
    splitterLip.position.set(0, 0.24, -2.45);
    this.root.add(splitterLip);

    const intakeGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.2, 0.08));
    for (const ix of [-0.78, 0.78]) {
      const intake = new THREE.Mesh(intakeGeo, carbonMat);
      intake.position.set(ix, 0.38, -2.3);
      this.root.add(intake);
    }

    const skirts = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(2.06, 0.1, 2.58)),
      carbonMat,
    );
    skirts.position.set(0, 0.27, 0);
    this.root.add(skirts);

    const diffuser = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.88, 0.22, 0.32)),
      carbonMat,
    );
    diffuser.position.set(0, 0.32, 2.26);
    this.root.add(diffuser);

    // Quad chrome exhaust tips tucked inside diffuser
    const tipGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.18, 10));
    tipGeo.rotateX(Math.PI * 0.5);
    for (const ex of [-0.62, -0.46, 0.46, 0.62]) {
      const tip = new THREE.Mesh(tipGeo, chromeMat);
      tip.position.set(ex, 0.33, 2.38);
      this.root.add(tip);
    }

    // 3. Fastback smoked glass cabin greenhouse
    const cabin = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.56, 0.42, 2.02)),
      glassMat,
    );
    cabin.position.set(0, 1.03, 0.22);
    cabin.castShadow = true;
    this.root.add(cabin);

    const roof = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.5, 0.075, 1.44)),
      bodyMat,
    );
    roof.position.set(0, 1.26, 0.18);
    this.root.add(roof);

    const roofStripe = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.28, 0.02, 1.42)),
      accentRedMat,
    );
    roofStripe.position.set(0, 1.305, 0.18);
    this.root.add(roofStripe);

    const windshield = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.52, 0.075, 0.8)),
      glassMat,
    );
    windshield.position.set(0, 1.05, -0.8);
    windshield.rotation.x = 0.55;
    this.root.add(windshield);

    const rearGlass = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.52, 0.075, 0.96)),
      glassMat,
    );
    rearGlass.position.set(0, 1.06, 1.32);
    rearGlass.rotation.x = -0.44;
    this.root.add(rearGlass);

    // 4. Carbon GT Rear Spoiler Wing with sculpted red-edged endplates
    const wingBlade = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.94, 0.055, 0.34)),
      carbonMat,
    );
    wingBlade.position.set(0, 1.15, 2.12);
    wingBlade.rotation.x = 0.08;
    wingBlade.castShadow = true;
    this.root.add(wingBlade);

    const endplateGeo = this.trackGeo(new THREE.BoxGeometry(0.04, 0.24, 0.42));
    for (const ex of [-0.97, 0.97]) {
      const ep = new THREE.Mesh(endplateGeo, accentRedMat);
      ep.position.set(ex, 1.12, 2.12);
      this.root.add(ep);
    }

    const pylonGeo = this.trackGeo(new THREE.BoxGeometry(0.055, 0.36, 0.22));
    for (const px of [-0.52, 0.52]) {
      const pylon = new THREE.Mesh(pylonGeo, carbonMat);
      pylon.position.set(px, 0.98, 2.08);
      this.root.add(pylon);
    }

    // 5. Aerodynamic Side Mirrors
    const mirrorGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.095, 0.14));
    for (const side of [-1, 1]) {
      const mirror = new THREE.Mesh(mirrorGeo, carbonMat);
      mirror.position.set(side * 0.96, 0.92, -0.74);
      this.root.add(mirror);
    }

    // 6. Glowing LED DRL Headlights & Continuous Red Taillight Bar
    const hlGeo = this.trackGeo(new THREE.BoxGeometry(0.44, 0.095, 0.08));
    for (const hx of [-0.7, 0.7]) {
      const hl = new THREE.Mesh(hlGeo, this.headlightMat);
      hl.position.set(hx, 0.64, -2.31);
      hl.rotation.z = hx > 0 ? -0.1 : 0.1;
      this.root.add(hl);
    }
    const tlBar = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.78, 0.085, 0.06)),
      this.taillightMat,
    );
    tlBar.position.set(0, 0.68, 2.31);
    this.root.add(tlBar);

    // 7. Vivid Roof Safety LED Lightbar (always mounted cleanly atop roof for BOTH procedural & SLS GLB)
    const barHousing = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.16, 0.1, 0.24)),
      carbonMat,
    );
    const lampGeo = this.trackGeo(new THREE.BoxGeometry(0.48, 0.09, 0.26));
    const leftLamp = new THREE.Mesh(lampGeo, this.strobeLeftMat);
    leftLamp.position.set(-0.33, 0.01, 0);
    const rightLamp = new THREE.Mesh(lampGeo, this.strobeRightMat);
    rightLamp.position.set(0.33, 0.01, 0);
    this.lightbarGroup.add(barHousing, leftLamp, rightLamp);
    this.lightbarGroup.position.set(0, 1.37, 0.1);

    // Move procedural exterior meshes into proceduralGroup so GLB swaps cleanly while preserving shadow + lightbar
    const toMove = this.root.children.filter(
      (c) => c !== this.proceduralGroup && c !== this.glbGroup && c !== this.lightbarGroup && c !== shadowMesh,
    );
    for (const c of toMove) {
      this.proceduralGroup.add(c);
    }

    // 8. Four GT Wheels with multi-spoke machined alloy rims & crimson calipers (procedural fallback)
    const tireGeo = this.trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.29, 20));
    tireGeo.rotateZ(Math.PI * 0.5);
    const rimGeo = this.trackGeo(new THREE.CylinderGeometry(0.23, 0.23, 0.305, 14));
    rimGeo.rotateZ(Math.PI * 0.5);
    const spokeGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.036, 0.42));
    const caliperGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.19, 0.1));

    const wheelCoords: Array<[number, number, number, boolean]> = [
      [-0.95, 0.34, -1.36, true],
      [0.95, 0.34, -1.36, true],
      [-0.97, 0.34, 1.36, false],
      [0.97, 0.34, 1.36, false],
    ];

    for (const [wx, wy, wz, isFront] of wheelCoords) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, wy, wz);
      this.proceduralGroup.add(pivot);

      const spin = new THREE.Group();
      pivot.add(spin);

      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, rimMat);
      spin.add(tire, rim);

      for (let k = 0; k < 5; k++) {
        const spoke = new THREE.Mesh(spokeGeo, rimMat);
        spoke.rotation.x = (k / 5) * Math.PI;
        spin.add(spoke);
      }

      const cal = new THREE.Mesh(caliperGeo, caliperMat);
      cal.position.set(wx > 0 ? -0.05 : 0.05, 0, isFront ? 0.18 : -0.18);
      pivot.add(cal);

      this.wheelPivots.push(pivot);
      this.wheelMeshes.push(spin);
    }

    // Async load real 3D SLS Safety Car GLB & swap in cleanly while preserving contact shadow + roof lightbar
    void loadSlsSafetyCarTemplate().then((template) => {
      if (this.disposed || !template) return;
      const clone = template.clone(true);
      this.glbGroup.add(clone);
      this.glbGroup.updateMatrixWorld(true);
      const glbBox = new THREE.Box3().setFromObject(clone);
      // Place flashing roof LED lightbar flush atop the SLS roof lightbar pod
      this.lightbarGroup.position.set(0, Math.max(1.09, glbBox.max.y - 0.14), 0.5);
      this.proceduralGroup.visible = false;
    });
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

  public setGreenMode(green: boolean): void {
    this.greenMode = green;
    const col = green ? '#10ff88' : '#ffaa00';
    this.strobeLeftMat.emissive.set(col);
    this.strobeRightMat.emissive.set(col);
  }

  public syncPose(
    pos: { x: number; y: number; z: number },
    yawRad: number,
    wheelSpinRad: number,
    steerRad = 0,
  ): void {
    this.root.position.set(pos.x, pos.y, pos.z);
    this.root.rotation.set(0, yawRad, 0);

    for (let i = 0; i < 4; i++) {
      const isFront = i < 2;
      this.wheelPivots[i].rotation.y = isFront ? steerRad : 0;
      this.wheelMeshes[i].rotation.x = -wheelSpinRad;
    }
  }

  public updateLights(dt: number, active: boolean): void {
    if (!active) {
      this.strobeLeftMat.emissiveIntensity = 0.0;
      this.strobeRightMat.emissiveIntensity = 0.0;
      return;
    }
    this.flashTime += dt;
    // Double-pulse F1 safety car LED roof lightbar strobe
    const cycle = (this.flashTime * 3.8) % 2.0;
    const leftOn = cycle < 0.25 || (cycle > 0.42 && cycle < 0.65);
    const rightOn = cycle > 1.0 && (cycle < 1.25 || (cycle > 1.42 && cycle < 1.65));
    if (this.greenMode) {
      this.strobeLeftMat.emissiveIntensity = 3.8;
      this.strobeRightMat.emissiveIntensity = 3.8;
    } else {
      this.strobeLeftMat.emissiveIntensity = leftOn ? 4.4 : 0.15;
      this.strobeRightMat.emissiveIntensity = rightOn ? 4.4 : 0.15;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.root.parent?.remove(this.root);
    for (const g of this.ownedGeos) g.dispose();
    for (const m of this.ownedMats) m.dispose();
    for (const t of this.ownedTexs) t.dispose();
  }
}
