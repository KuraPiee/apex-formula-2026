import * as THREE from 'three';

export class SafetyCarMesh {
  public readonly root: THREE.Group;

  private readonly wheelPivots: THREE.Group[] = [];
  private readonly wheelMeshes: THREE.Object3D[] = [];
  private readonly amberLeftMat: THREE.MeshStandardMaterial;
  private readonly amberRightMat: THREE.MeshStandardMaterial;
  private readonly headlightMat: THREE.MeshBasicMaterial;
  private readonly taillightMat: THREE.MeshBasicMaterial;
  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];

  private flashTime = 0;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'SafetyCar_GT';

    // Materials
    const bodyMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#b8c4d0',
        metalness: 0.78,
        roughness: 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
      }),
    );
    const darkTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#171b22',
        metalness: 0.4,
        roughness: 0.45,
      }),
    );
    const glassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#0e1726',
        metalness: 0.85,
        roughness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
      }),
    );
    const accentStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e10600',
        metalness: 0.35,
        roughness: 0.25,
      }),
    );
    const tireMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#14171c', roughness: 0.82, metalness: 0.08 }),
    );
    const rimMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.26, metalness: 0.88 }),
    );
    const caliperMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.32, metalness: 0.55 }),
    );
    this.headlightMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#f0f7ff' }));
    this.taillightMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#ff1f1f' }));

    this.amberLeftMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#2b200c',
        emissive: new THREE.Color('#ffaa00'),
        emissiveIntensity: 0.0,
        roughness: 0.2,
      }),
    );
    this.amberRightMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#2b200c',
        emissive: new THREE.Color('#ffaa00'),
        emissiveIntensity: 0.0,
        roughness: 0.2,
      }),
    );

    // 1. Lower sculpted GT coupe chassis (faces -Z forward)
    const chassis = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.94, 0.54, 4.56)),
      bodyMat,
    );
    chassis.position.set(0, 0.56, 0);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    this.root.add(chassis);

    // Hood / sculpted nose bevel
    const hood = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.86, 0.24, 1.5)),
      bodyMat,
    );
    hood.position.set(0, 0.78, -1.42);
    hood.rotation.x = 0.08;
    hood.castShadow = true;
    this.root.add(hood);

    // Side racing accent stripes
    const stripeGeo = this.trackGeo(new THREE.BoxGeometry(0.03, 0.09, 3.6));
    for (const sx of [-0.975, 0.975]) {
      const s = new THREE.Mesh(stripeGeo, accentStripeMat);
      s.position.set(sx, 0.54, 0);
      this.root.add(s);
    }

    // Front splitter & side skirts & rear diffuser
    const splitter = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(2.04, 0.07, 0.58)),
      darkTrimMat,
    );
    splitter.position.set(0, 0.26, -2.14);
    this.root.add(splitter);

    const skirtGeo = this.trackGeo(new THREE.BoxGeometry(2.02, 0.1, 2.5));
    const skirts = new THREE.Mesh(skirtGeo, darkTrimMat);
    skirts.position.set(0, 0.29, 0);
    this.root.add(skirts);

    const diffuser = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.84, 0.2, 0.32)),
      darkTrimMat,
    );
    diffuser.position.set(0, 0.32, 2.24);
    this.root.add(diffuser);

    // 2. Fastback tinted glass greenhouse cabin
    const cabin = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.56, 0.44, 2.05)),
      glassMat,
    );
    cabin.position.set(0, 1.04, 0.18);
    cabin.castShadow = true;
    this.root.add(cabin);

    const roof = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.52, 0.08, 1.48)),
      bodyMat,
    );
    roof.position.set(0, 1.28, 0.14);
    this.root.add(roof);

    // Front windshield & fastback rear glass slopes
    const windshield = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.52, 0.08, 0.78)),
      glassMat,
    );
    windshield.position.set(0, 1.07, -0.84);
    windshield.rotation.x = 0.56;
    this.root.add(windshield);

    const rearGlass = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.52, 0.08, 0.92)),
      glassMat,
    );
    rearGlass.position.set(0, 1.08, 1.28);
    rearGlass.rotation.x = -0.44;
    this.root.add(rearGlass);

    // 3. Aggressive GT Rear Spoiler Wing
    const wingBlade = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.9, 0.06, 0.32)),
      darkTrimMat,
    );
    wingBlade.position.set(0, 1.14, 2.08);
    wingBlade.rotation.x = 0.08;
    wingBlade.castShadow = true;
    this.root.add(wingBlade);

    const pylonGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.34, 0.22));
    for (const px of [-0.54, 0.54]) {
      const pylon = new THREE.Mesh(pylonGeo, darkTrimMat);
      pylon.position.set(px, 0.98, 2.06);
      this.root.add(pylon);
    }

    // 4. Side Mirrors
    const mirrorGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.1, 0.14));
    for (const side of [-1, 1]) {
      const mirror = new THREE.Mesh(mirrorGeo, bodyMat);
      mirror.position.set(side * 0.94, 0.92, -0.78);
      this.root.add(mirror);
    }

    // 5. Headlights & Taillight Bar
    const hlGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.11, 0.08));
    for (const hx of [-0.66, 0.66]) {
      const hl = new THREE.Mesh(hlGeo, this.headlightMat);
      hl.position.set(hx, 0.62, -2.28);
      this.root.add(hl);
    }
    const tlBar = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.74, 0.09, 0.06)),
      this.taillightMat,
    );
    tlBar.position.set(0, 0.68, 2.28);
    this.root.add(tlBar);

    // 6. Roof Safety Lightbar (alternating flashing amber strobes)
    const barHousing = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.18, 0.11, 0.22)),
      darkTrimMat,
    );
    barHousing.position.set(0, 1.38, 0.05);
    this.root.add(barHousing);

    const lampGeo = this.trackGeo(new THREE.BoxGeometry(0.48, 0.09, 0.24));
    const leftLamp = new THREE.Mesh(lampGeo, this.amberLeftMat);
    leftLamp.position.set(-0.34, 1.39, 0.05);
    const rightLamp = new THREE.Mesh(lampGeo, this.amberRightMat);
    rightLamp.position.set(0.34, 1.39, 0.05);
    this.root.add(leftLamp, rightLamp);

    // 7. Four GT Wheels with spinning alloy rims & calipers
    const tireGeo = this.trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.28, 18));
    tireGeo.rotateZ(Math.PI * 0.5);
    const rimGeo = this.trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.295, 12));
    rimGeo.rotateZ(Math.PI * 0.5);
    const spokeGeo = this.trackGeo(new THREE.BoxGeometry(0.31, 0.04, 0.4));
    const caliperGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.18, 0.1));

    const wheelCoords: Array<[number, number, number, boolean]> = [
      [-0.92, 0.34, -1.36, true],
      [0.92, 0.34, -1.36, true],
      [-0.92, 0.34, 1.36, false],
      [0.92, 0.34, 1.36, false],
    ];

    for (const [wx, wy, wz, isFront] of wheelCoords) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, wy, wz);
      this.root.add(pivot);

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
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMats.push(m);
    return m;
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
      this.amberLeftMat.emissiveIntensity = 0.0;
      this.amberRightMat.emissiveIntensity = 0.0;
      return;
    }
    this.flashTime += dt;
    // Double-pulse F1 safety car amber roof lightbar strobe
    const cycle = (this.flashTime * 3.8) % 2.0;
    const leftOn = cycle < 0.25 || (cycle > 0.42 && cycle < 0.65);
    const rightOn = cycle > 1.0 && (cycle < 1.25 || (cycle > 1.42 && cycle < 1.65));
    this.amberLeftMat.emissiveIntensity = leftOn ? 4.2 : 0.15;
    this.amberRightMat.emissiveIntensity = rightOn ? 4.2 : 0.15;
  }

  public dispose(): void {
    this.root.parent?.remove(this.root);
    for (const g of this.ownedGeos) g.dispose();
    for (const m of this.ownedMats) m.dispose();
  }
}
