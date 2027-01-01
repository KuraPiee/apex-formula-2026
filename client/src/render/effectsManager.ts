import * as THREE from 'three';
import type { CarTelemetry, DamagePart, Vec3 } from '@apex/shared';
import type { WeatherPreset } from './sceneManager.js';

export type { DamagePart };

interface SmokeParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  r: number;
  g: number;
  b: number;
  seed: number;
  life: number;
  maxLife: number;
  scale: number;
}

interface SparkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
}

interface DebrisPiece {
  mesh: THREE.Object3D;
  kind: 'shard' | 'wheel';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  radius: number;
  restitution: number;
  life: number;
  maxLife: number;
  groundY: number;
}

export class EffectsManager {
  private readonly scene: THREE.Scene;
  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly rainPoints: THREE.Points;
  private readonly rainPositions: Float32Array;
  private readonly smokeParticles: SmokeParticle[] = [];
  private readonly sparkParticles: SparkParticle[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly maxSmoke = 420;
  private readonly maxSparks = 110;
  private readonly rainCount = 1100;
  private rainEnabled = false;
  private smokeCursor = 0;
  private sparkCursor = 0;
  private simTime = 0;

  // Crash debris system
  private readonly debrisGroup: THREE.Group;
  private readonly debrisPieces: DebrisPiece[] = [];
  private readonly maxDebris = 44;
  private readonly shardGeos: THREE.BufferGeometry[] = [];
  private readonly shardMats: THREE.MeshStandardMaterial[] = [];
  private readonly wheelTireGeo: THREE.CylinderGeometry;
  private readonly wheelRimGeo: THREE.CylinderGeometry;
  private readonly wheelNutGeo: THREE.CylinderGeometry;
  private readonly tireMat: THREE.MeshStandardMaterial;
  private readonly rimMat: THREE.MeshStandardMaterial;
  private readonly nutMat: THREE.MeshStandardMaterial;
  private lastKnownGroundY = 0;

  // 3D exhaust backfire flames (HDR blue-hot inner core + HDR orange outer jet + flicker light)
  private readonly flameGroup: THREE.Group;
  private readonly flameOuterMat: THREE.MeshBasicMaterial;
  private readonly flameInnerMat: THREE.MeshBasicMaterial;
  private readonly flameLight: THREE.PointLight;
  private readonly flameOuterL: THREE.Mesh;
  private readonly flameInnerL: THREE.Mesh;
  private readonly flameOuterR: THREE.Mesh;
  private readonly flameInnerR: THREE.Mesh;
  private readonly flameGeoOuter: THREE.ConeGeometry;
  private readonly flameGeoInner: THREE.ConeGeometry;
  private flamePulse = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Voxel Micro-Cube Volumetric Computed Smoke Particle System (single InstancedMesh)
    const smokeGeo = new THREE.BoxGeometry(1, 1, 1);
    const smokeMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.92,
      metalness: 0.02,
      transparent: true,
      opacity: 0.82,
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, this.maxSmoke);
    this.smokeMesh.name = 'MicroCubeSmokeSystem';
    this.smokeMesh.castShadow = true;
    this.smokeMesh.receiveShadow = true;
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.count = 0;
    // Initialize instanceColor buffer
    this.tmpColor.setRGB(0.9, 0.92, 0.94);
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokeMesh.setColorAt(i, this.tmpColor);
    }
    if (this.smokeMesh.instanceColor) {
      this.smokeMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    scene.add(this.smokeMesh);

    // 2. HDR Titanium Floor Sparks (bloom cleanly under UnrealBloomPass)
    const sparkGeo = new THREE.BoxGeometry(0.045, 0.035, 0.52);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.6, 1.5, 0.35),
      transparent: true,
      opacity: 0.98,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.count = 0;
    scene.add(this.sparkMesh);

    // 3. Rain particle box following player car
    this.rainPositions = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainPositions[i * 3] = (Math.random() - 0.5) * 52;
      this.rainPositions[i * 3 + 1] = Math.random() * 26;
      this.rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 52;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.PointsMaterial({
      color: '#d4e6f8',
      size: 0.17,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.rainPoints = new THREE.Points(rainGeo, rainMat);
    this.rainPoints.visible = false;
    this.rainPoints.frustumCulled = false;
    scene.add(this.rainPoints);

    // 4. Shared 3D crash debris geometries & materials
    this.debrisGroup = new THREE.Group();
    this.debrisGroup.name = 'CrashDebrisGroup';
    scene.add(this.debrisGroup);

    this.shardGeos.push(
      new THREE.BoxGeometry(0.46, 0.032, 0.22), // wing flap strip
      new THREE.BoxGeometry(0.28, 0.24, 0.035), // wing endplate shard
      new THREE.BoxGeometry(0.55, 0.04, 0.05),  // carbon wishbone strut
      new THREE.BoxGeometry(0.18, 0.03, 0.14),  // small carbon flake
    );
    this.shardMats.push(
      new THREE.MeshStandardMaterial({ color: '#141820', roughness: 0.34, metalness: 0.5 }),
      new THREE.MeshStandardMaterial({ color: '#222834', roughness: 0.38, metalness: 0.45 }),
      new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.26, metalness: 0.65 }),
    );

    this.wheelTireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.36, 18);
    this.wheelTireGeo.rotateZ(Math.PI * 0.5);
    this.wheelRimGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.375, 14);
    this.wheelRimGeo.rotateZ(Math.PI * 0.5);
    this.wheelNutGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.4, 8);
    this.wheelNutGeo.rotateZ(Math.PI * 0.5);

    this.tireMat = new THREE.MeshStandardMaterial({ color: '#16181c', roughness: 0.85, metalness: 0.08 });
    this.rimMat = new THREE.MeshStandardMaterial({ color: '#2d3748', roughness: 0.32, metalness: 0.82 });
    this.nutMat = new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.3, metalness: 0.8 });

    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokeParticles.push({
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
        r: 0.9,
        g: 0.92,
        b: 0.94,
        seed: i * 1.37,
        life: 0,
        maxLife: 1,
        scale: 0.14,
      });
    }
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkParticles.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, scale: 1 });
    }

    // 5. HDR 3D Exhaust Backfire Flames (blue-hot core + orange-gold outer cone + flicker light)
    this.flameGroup = new THREE.Group();
    this.flameGroup.name = 'ExhaustBackfireFlames';
    this.flameGroup.visible = false;
    scene.add(this.flameGroup);

    this.flameGeoOuter = new THREE.ConeGeometry(0.16, 0.95, 10, 1, true);
    this.flameGeoOuter.rotateX(Math.PI * 0.5); // Tip points backward (+Z)
    this.flameGeoOuter.translate(0, 0, 0.48);

    this.flameGeoInner = new THREE.ConeGeometry(0.085, 0.52, 8, 1, true);
    this.flameGeoInner.rotateX(Math.PI * 0.5);
    this.flameGeoInner.translate(0, 0, 0.26);

    this.flameOuterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.2, 0.85, 0.12),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.flameInnerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.5, 1.9, 2.8),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.flameOuterL = new THREE.Mesh(this.flameGeoOuter, this.flameOuterMat);
    this.flameInnerL = new THREE.Mesh(this.flameGeoInner, this.flameInnerMat);
    this.flameOuterR = new THREE.Mesh(this.flameGeoOuter, this.flameOuterMat);
    this.flameInnerR = new THREE.Mesh(this.flameGeoInner, this.flameInnerMat);
    this.flameGroup.add(this.flameOuterL, this.flameInnerL, this.flameOuterR, this.flameInnerR);

    this.flameLight = new THREE.PointLight('#ff8822', 0, 9.5, 1.8);
    this.flameLight.position.set(0, 0.1, 0.35);
    this.flameGroup.add(this.flameLight);
  }

  public setWeather(weather: WeatherPreset): void {
    this.rainEnabled = weather === 'rain';
    this.rainPoints.visible = this.rainEnabled;
  }

  public reset(): void {
    for (let i = 0; i < this.smokeParticles.length; i++) {
      this.smokeParticles[i].life = 0;
    }
    this.smokeMesh.count = 0;
    for (const p of this.sparkParticles) p.life = 0;
    this.sparkMesh.count = 0;
    for (const d of this.debrisPieces) {
      this.debrisGroup.remove(d.mesh);
    }
    this.debrisPieces.length = 0;
    this.flameGroup.visible = false;
    this.flameLight.intensity = 0;
    this.flamePulse = 0;
    this.simTime = 0;
  }

  private emitSmokeCube(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    scale: number,
    life: number,
  ): void {
    const p = this.smokeParticles[this.smokeCursor % this.maxSmoke];
    this.smokeCursor++;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.rx = Math.random() * Math.PI * 2;
    p.ry = Math.random() * Math.PI * 2;
    p.rz = Math.random() * Math.PI * 2;
    p.vrx = (Math.random() - 0.5) * 4.2;
    p.vry = (Math.random() - 0.5) * 4.2;
    p.vrz = (Math.random() - 0.5) * 4.2;
    p.r = r;
    p.g = g;
    p.b = b;
    p.seed = Math.random() * 100;
    p.scale = scale;
    p.life = life;
    p.maxLife = life;
  }

  private spawnImpactSmoke(pos: Vec3, vel: Vec3, count: number): void {
    for (let i = 0; i < count; i++) {
      const shade = 0.22 + Math.random() * 0.16;
      this.emitSmokeCube(
        pos.x + (Math.random() - 0.5) * 0.6,
        pos.y + Math.random() * 0.35,
        pos.z + (Math.random() - 0.5) * 0.6,
        vel.x * 0.2 + (Math.random() - 0.5) * 5.2,
        1.1 + Math.random() * 2.8,
        vel.z * 0.2 + (Math.random() - 0.5) * 5.2,
        shade,
        shade,
        shade + 0.02,
        0.12 + Math.random() * 0.14,
        0.65 + Math.random() * 0.55,
      );
    }
  }

  private pushDebrisPiece(piece: DebrisPiece): void {
    if (this.debrisPieces.length >= this.maxDebris) {
      const oldest = this.debrisPieces.shift()!;
      this.debrisGroup.remove(oldest.mesh);
    }
    this.debrisPieces.push(piece);
    this.debrisGroup.add(piece.mesh);
  }

  private buildDetachedWheelMesh(isRear: boolean): THREE.Group {
    const g = new THREE.Group();
    const widthScale = isRear ? 1.18 : 0.92;
    const tire = new THREE.Mesh(this.wheelTireGeo, this.tireMat);
    tire.scale.set(widthScale, 1, 1);
    tire.castShadow = true;
    const rim = new THREE.Mesh(this.wheelRimGeo, this.rimMat);
    rim.scale.set(widthScale, 1, 1);
    const nut = new THREE.Mesh(this.wheelNutGeo, this.nutMat);
    nut.scale.set(widthScale, 1, 1);
    g.add(tire, rim, nut);
    return g;
  }

  /**
   * Spawns tumbling 3D carbon wing shards or a bouncing detached Formula wheel assembly.
   */
  public spawnDebris(part: DamagePart, pos: Vec3, vel: Vec3): void {
    const groundY = Math.min(this.lastKnownGroundY, pos.y - 0.15);

    if (part === 'frontWing' || part === 'rearWing') {
      const shardCount = part === 'frontWing' ? 8 : 7;
      for (let i = 0; i < shardCount; i++) {
        const geo = this.shardGeos[i % this.shardGeos.length];
        const mat = this.shardMats[i === 0 ? 2 : i % 2];
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.position.set(pos.x, pos.y, pos.z);
        const life = 7.5 + Math.random() * 4.5;
        this.pushDebrisPiece({
          mesh,
          kind: 'shard',
          x: pos.x + (Math.random() - 0.5) * 0.45,
          y: pos.y + Math.random() * 0.25,
          z: pos.z + (Math.random() - 0.5) * 0.45,
          vx: vel.x * (0.45 + Math.random() * 0.55) + (Math.random() - 0.5) * 9.5,
          vy: Math.max(2.0, vel.y * 0.4 + 2.8 + Math.random() * 5.2),
          vz: vel.z * (0.45 + Math.random() * 0.55) + (Math.random() - 0.5) * 9.5,
          rx: Math.random() * Math.PI * 2,
          ry: Math.random() * Math.PI * 2,
          rz: Math.random() * Math.PI * 2,
          vrx: (Math.random() - 0.5) * 16,
          vry: (Math.random() - 0.5) * 16,
          vrz: (Math.random() - 0.5) * 16,
          radius: 0.08,
          restitution: 0.34,
          life,
          maxLife: life,
          groundY,
        });
      }
      this.spawnImpactSmoke(pos, vel, 18);
      this.spawnImpactSparks(pos, vel, 22);
      return;
    }

    // Wheel detachment ('FL' | 'FR' | 'RL' | 'RR')
    const isRear = part === 'RL' || part === 'RR';
    const sideSign = part === 'FL' || part === 'RL' ? -1 : 1;
    const wheelMesh = this.buildDetachedWheelMesh(isRear);
    wheelMesh.position.set(pos.x, pos.y, pos.z);
    const wheelLife = 11.0 + Math.random() * 3.0;
    this.pushDebrisPiece({
      mesh: wheelMesh,
      kind: 'wheel',
      x: pos.x,
      y: Math.max(pos.y, groundY + 0.38),
      z: pos.z,
      vx: vel.x * 0.72 + sideSign * (3.5 + Math.random() * 3.5),
      vy: Math.max(3.6, vel.y * 0.4 + 4.2 + Math.random() * 2.5),
      vz: vel.z * 0.72 + (Math.random() - 0.5) * 4.5,
      rx: Math.random() * Math.PI,
      ry: Math.random() * Math.PI,
      rz: Math.random() * 0.6,
      vrx: (Math.random() - 0.5) * 12,
      vry: (Math.random() - 0.5) * 6,
      vrz: sideSign * (6 + Math.random() * 5),
      radius: 0.36,
      restitution: 0.54,
      life: wheelLife,
      maxLife: wheelLife,
      groundY,
    });

    // Accompanying broken suspension wishbone shards
    for (let k = 0; k < 4; k++) {
      const geo = this.shardGeos[k % 3 === 0 ? 2 : 3];
      const mat = this.shardMats[k % 2];
      const mesh = new THREE.Mesh(geo, mat);
      const life = 7.0 + Math.random() * 3.5;
      this.pushDebrisPiece({
        mesh,
        kind: 'shard',
        x: pos.x + (Math.random() - 0.5) * 0.3,
        y: pos.y + Math.random() * 0.25,
        z: pos.z + (Math.random() - 0.5) * 0.3,
        vx: vel.x * 0.55 + sideSign * (2 + Math.random() * 5),
        vy: 3.0 + Math.random() * 4.5,
        vz: vel.z * 0.55 + (Math.random() - 0.5) * 7,
        rx: Math.random() * Math.PI,
        ry: Math.random() * Math.PI,
        rz: Math.random() * Math.PI,
        vrx: (Math.random() - 0.5) * 18,
        vry: (Math.random() - 0.5) * 18,
        vrz: (Math.random() - 0.5) * 18,
        radius: 0.06,
        restitution: 0.32,
        life,
        maxLife: life,
        groundY,
      });
    }

    this.spawnImpactSmoke(pos, vel, 22);
    this.spawnImpactSparks(pos, vel, 26);
  }

  private spawnImpactSparks(pos: Vec3, vel: Vec3, count: number): void {
    for (let k = 0; k < count; k++) {
      const p = this.sparkParticles[this.sparkCursor % this.maxSparks];
      this.sparkCursor++;
      p.x = pos.x + (Math.random() - 0.5) * 0.4;
      p.y = pos.y + (Math.random() - 0.5) * 0.2;
      p.z = pos.z + (Math.random() - 0.5) * 0.4;
      p.vx = vel.x * 0.18 + (Math.random() - 0.5) * 12;
      p.vy = 2.0 + Math.random() * 6.5;
      p.vz = vel.z * 0.18 + (Math.random() - 0.5) * 12;
      p.life = 0.28 + Math.random() * 0.26;
      p.maxLife = p.life;
      p.scale = 1.15;
    }
  }

  public update(telemetry: CarTelemetry, dt: number, groundYOverride?: number): void {
    this.simTime += dt;

    // Track ground Y beneath car so debris, sparks & smoke stay anchored on elevated circuits
    if (groundYOverride !== undefined) {
      this.lastKnownGroundY = groundYOverride;
    } else {
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < 4; i++) {
        if (telemetry.wheels[i].grounded) {
          sum += telemetry.wheels[i].contactPoint.y;
          cnt++;
        }
      }
      if (cnt > 0) {
        this.lastKnownGroundY = sum / cnt;
      } else {
        this.lastKnownGroundY = telemetry.position.y - 0.55;
      }
    }

    // 1. Emit volumetric micro-cube smoke / wet spray clusters
    for (let i = 0; i < 4; i++) {
      const w = telemetry.wheels[i];
      if (!w.grounded) continue;
      const slipMag = Math.abs(w.slipRatio) + Math.abs(w.slipAngleRad) * 1.4;
      const isRollingOrSpinning =
        telemetry.speedKmh > 18 || (!w.isFront && Math.abs(w.angularVelocity) > 28);
      const shouldSpray = this.rainEnabled && telemetry.speedKmh > 58 && !w.isFront;
      const shouldSmoke = isRollingOrSpinning && slipMag > 0.28;

      if (shouldSmoke) {
        const count = Math.min(6, Math.max(3, Math.round(slipMag * 4.5)));
        for (let c = 0; c < count; c++) {
          const lum = 0.86 + Math.random() * 0.1;
          this.emitSmokeCube(
            w.contactPoint.x + (Math.random() - 0.5) * 0.34,
            w.contactPoint.y + 0.08 + Math.random() * 0.14,
            w.contactPoint.z + (Math.random() - 0.5) * 0.34,
            -telemetry.velocity.x * (0.04 + Math.random() * 0.06) + (Math.random() - 0.5) * 2.1,
            0.45 + Math.random() * 1.15,
            -telemetry.velocity.z * (0.04 + Math.random() * 0.06) + (Math.random() - 0.5) * 2.1,
            lum,
            lum,
            lum * 0.99,
            0.06 + Math.random() * 0.14,
            0.52 + Math.random() * 0.42,
          );
        }
      } else if (shouldSpray) {
        const count = 3;
        for (let c = 0; c < count; c++) {
          const tint = Math.random() * 0.08;
          this.emitSmokeCube(
            w.contactPoint.x + (Math.random() - 0.5) * 0.36,
            w.contactPoint.y + 0.14 + Math.random() * 0.22,
            w.contactPoint.z + (Math.random() - 0.5) * 0.36,
            -telemetry.velocity.x * 0.1 + (Math.random() - 0.5) * 2.6,
            1.1 + Math.random() * 2.1,
            -telemetry.velocity.z * 0.1 + (Math.random() - 0.5) * 2.6,
            0.78 + tint,
            0.87 + tint * 0.7,
            0.96,
            0.07 + Math.random() * 0.19,
            0.44 + Math.random() * 0.28,
          );
        }
      }
    }

    // 2. Emit HDR titanium floor sparks at high speed + high downforce compression
    const avgComp =
      (telemetry.wheels[2].compression + telemetry.wheels[3].compression) * 0.5;
    if (telemetry.speedKmh > 225 && avgComp > 0.24 && Math.random() < 0.78) {
      for (let k = 0; k < 3; k++) {
        const p = this.sparkParticles[this.sparkCursor % this.maxSparks];
        this.sparkCursor++;
        p.x = telemetry.position.x + (Math.random() - 0.5) * 0.65;
        p.y = telemetry.position.y - 0.14;
        p.z = telemetry.position.z + (Math.random() - 0.5) * 0.5;
        p.vx = -telemetry.velocity.x * 0.28 + (Math.random() - 0.5) * 4.0;
        p.vy = 1.2 + Math.random() * 2.5;
        p.vz = -telemetry.velocity.z * 0.28 + (Math.random() - 0.5) * 4.0;
        p.life = 0.24 + Math.random() * 0.18;
        p.maxLife = p.life;
        p.scale = 1.0;
      }
    }

    // 2b. Continuous scraping sparks from any detached wheel corner!
    if (telemetry.speedKmh > 12 && telemetry.damage?.wheelDetached) {
      for (let i = 0; i < 4; i++) {
        if (!telemetry.damage.wheelDetached[i]) continue;
        const w = telemetry.wheels[i];
        const sx = w.contactPoint.x || telemetry.position.x;
        const sy = Math.max(this.lastKnownGroundY + 0.05, (w.contactPoint.y || telemetry.position.y - 0.35));
        const sz = w.contactPoint.z || telemetry.position.z;
        for (let k = 0; k < 3; k++) {
          const p = this.sparkParticles[this.sparkCursor % this.maxSparks];
          this.sparkCursor++;
          p.x = sx + (Math.random() - 0.5) * 0.22;
          p.y = sy;
          p.z = sz + (Math.random() - 0.5) * 0.22;
          p.vx = -telemetry.velocity.x * (0.25 + Math.random() * 0.2) + (Math.random() - 0.5) * 4.8;
          p.vy = 1.6 + Math.random() * 3.2;
          p.vz = -telemetry.velocity.z * (0.25 + Math.random() * 0.2) + (Math.random() - 0.5) * 4.8;
          p.life = 0.26 + Math.random() * 0.2;
          p.maxLife = p.life;
          p.scale = 1.25;
        }
      }
    }

    // 2c. Authentic front-nose scraping sparks when front wing is heavily damaged and hanging
    if (
      telemetry.damage &&
      telemetry.damage.frontWing < 0.45 &&
      !telemetry.damage.frontWingDetached &&
      telemetry.speedKmh > 60
    ) {
      this.tmpQuat.set(
        telemetry.rotation.x,
        telemetry.rotation.y,
        telemetry.rotation.z,
        telemetry.rotation.w,
      );
      this.tmpVec.set(0, -0.36, -2.45).applyQuaternion(this.tmpQuat);
      const nx = telemetry.position.x + this.tmpVec.x;
      const ny = Math.max(this.lastKnownGroundY + 0.05, telemetry.position.y + this.tmpVec.y);
      const nz = telemetry.position.z + this.tmpVec.z;
      for (let k = 0; k < 2; k++) {
        const p = this.sparkParticles[this.sparkCursor % this.maxSparks];
        this.sparkCursor++;
        p.x = nx + (Math.random() - 0.5) * 0.55;
        p.y = ny;
        p.z = nz + (Math.random() - 0.5) * 0.25;
        p.vx = -telemetry.velocity.x * (0.22 + Math.random() * 0.2) + (Math.random() - 0.5) * 4.2;
        p.vy = 1.2 + Math.random() * 2.8;
        p.vz = -telemetry.velocity.z * (0.22 + Math.random() * 0.2) + (Math.random() - 0.5) * 4.2;
        p.life = 0.22 + Math.random() * 0.18;
        p.maxLife = p.life;
        p.scale = 1.15;
      }
    }

    // 3. Update micro-cube volumetric smoke with computed 3D curl-vortex turbulence, buoyancy & drag
    const drag = Math.exp(-2.1 * dt);
    let smCount = 0;
    for (let i = 0; i < this.smokeParticles.length; i++) {
      const p = this.smokeParticles[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) continue;

      // Sinusoidal 3D curl-vortex wake perturbation
      const curlX = Math.sin(p.y * 1.9 + this.simTime * 3.1 + p.seed) * 1.35;
      const curlZ = Math.cos(p.x * 1.7 - this.simTime * 2.8 + p.seed) * 1.35;
      p.vx = (p.vx + curlX * dt) * drag;
      p.vz = (p.vz + curlZ * dt) * drag;
      // Thermal upward buoyancy
      p.vy = (p.vy + 0.9 * dt) * drag;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < this.lastKnownGroundY + 0.05) {
        p.y = this.lastKnownGroundY + 0.05;
        p.vy = Math.abs(p.vy) * 0.25;
      }

      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;
      p.rz += p.vrz * dt;

      // Smooth grow-then-shrink cube volume curve (zero pop)
      const lifeNorm = 1 - p.life / p.maxLife;
      const env = Math.sin(lifeNorm * Math.PI);
      const size = Math.max(0.001, p.scale * (0.55 + lifeNorm * 1.35) * env);

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rx, p.ry, p.rz);
      this.dummy.scale.set(size, size, size);
      this.dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(smCount, this.dummy.matrix);
      this.tmpColor.setRGB(p.r, p.g, p.b);
      this.smokeMesh.setColorAt(smCount, this.tmpColor);
      smCount++;
    }
    this.smokeMesh.count = smCount;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) {
      this.smokeMesh.instanceColor.needsUpdate = true;
    }

    // 4. Update HDR titanium sparks instances with realistic asphalt bounce
    let spCount = 0;
    for (const p of this.sparkParticles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy -= 9.8 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < this.lastKnownGroundY + 0.04) {
        p.y = this.lastKnownGroundY + 0.04;
        p.vy = Math.abs(p.vy) * 0.42;
      }
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.lookAt(p.x + p.vx, p.y + p.vy, p.z + p.vz);
      this.dummy.scale.set(1, 1, p.scale * 1.3 * (p.life / p.maxLife));
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(spCount++, this.dummy.matrix);
    }
    this.sparkMesh.count = spCount;
    this.sparkMesh.instanceMatrix.needsUpdate = true;

    // 5. Update 3D tumbling crash debris (gravity, ground bounce, spin damping, fade shrink)
    for (let i = this.debrisPieces.length - 1; i >= 0; i--) {
      const d = this.debrisPieces[i];
      d.life -= dt;
      if (d.life <= 0) {
        this.debrisGroup.remove(d.mesh);
        this.debrisPieces.splice(i, 1);
        continue;
      }

      d.vy -= 9.81 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;

      const floorY = d.groundY + d.radius;
      if (d.y < floorY) {
        d.y = floorY;
        if (Math.abs(d.vy) > 0.75) {
          d.vy = -d.vy * d.restitution;
          d.vrx *= 0.82;
          d.vry *= 0.85;
          d.vrz *= 0.82;
        } else {
          d.vy = 0;
        }
        const damp = d.kind === 'wheel' ? Math.pow(0.55, dt) : Math.pow(0.18, dt);
        d.vx *= damp;
        d.vz *= damp;
        d.vrx *= Math.pow(0.35, dt);
        d.vry *= Math.pow(0.35, dt);
        d.vrz *= Math.pow(0.35, dt);
      }

      d.rx += d.vrx * dt;
      d.ry += d.vry * dt;
      d.rz += d.vrz * dt;

      d.mesh.position.set(d.x, d.y, d.z);
      d.mesh.rotation.set(d.rx, d.ry, d.rz);
      const s = d.life < 1.2 ? Math.max(0.01, d.life / 1.2) : 1.0;
      d.mesh.scale.setScalar(s);
    }

    // 6. Update rain box centered on player car
    if (this.rainEnabled) {
      this.rainPoints.position.set(telemetry.position.x, telemetry.position.y, telemetry.position.z);
      for (let i = 0; i < this.rainCount; i++) {
        this.rainPositions[i * 3 + 1] -= dt * 38;
        if (this.rainPositions[i * 3 + 1] < -2) {
          this.rainPositions[i * 3 + 1] = 24;
          this.rainPositions[i * 3] = (Math.random() - 0.5) * 52;
          this.rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 52;
        }
      }
      this.rainPoints.geometry.attributes.position.needsUpdate = true;
    }

    // 7. HDR 3D Exhaust Backfire Flames (blue-core + orange outer jet + flickering PointLight)
    const backfire = telemetry.powertrain.exhaustBackfire ?? 0;
    const isElectric = telemetry.engineKind === 'electric';
    if (!isElectric && backfire > 0.1) {
      this.flamePulse += dt * 48;
      this.tmpQuat.set(
        telemetry.rotation.x,
        telemetry.rotation.y,
        telemetry.rotation.z,
        telemetry.rotation.w,
      );
      const isGt = telemetry.vehicleClass === 'safety_gt';
      this.tmpVec.set(0, isGt ? -0.14 : 0.12, isGt ? 2.38 : 2.36).applyQuaternion(this.tmpQuat);
      this.flameGroup.position.set(
        telemetry.position.x + this.tmpVec.x,
        telemetry.position.y + this.tmpVec.y,
        telemetry.position.z + this.tmpVec.z,
      );
      this.flameGroup.quaternion.copy(this.tmpQuat);

      const flicker = 0.78 + 0.35 * Math.sin(this.flamePulse) + Math.random() * 0.22;
      const lenScale = Math.max(0.35, backfire * flicker * (isGt ? 0.92 : 1.15));
      const widScale = 0.75 + backfire * 0.48;

      if (isGt) {
        this.flameOuterL.position.set(-0.54, 0, 0);
        this.flameInnerL.position.set(-0.54, 0, 0);
        this.flameOuterR.visible = true;
        this.flameInnerR.visible = true;
        this.flameOuterR.position.set(0.54, 0, 0);
        this.flameInnerR.position.set(0.54, 0, 0);
      } else {
        this.flameOuterL.position.set(0, 0, 0);
        this.flameInnerL.position.set(0, 0, 0);
        this.flameOuterR.visible = false;
        this.flameInnerR.visible = false;
      }

      this.flameOuterL.scale.set(widScale, widScale, lenScale);
      this.flameInnerL.scale.set(widScale * 0.95, widScale * 0.95, lenScale * 0.85);
      this.flameOuterR.scale.set(widScale, widScale, lenScale);
      this.flameInnerR.scale.set(widScale * 0.95, widScale * 0.95, lenScale * 0.85);

      this.flameOuterMat.opacity = Math.min(1, backfire * 0.95);
      this.flameInnerMat.opacity = Math.min(1, backfire * 1.0);
      this.flameLight.intensity = backfire * flicker * 14;
      this.flameGroup.visible = true;
    } else {
      this.flameGroup.visible = false;
      this.flameLight.intensity = 0;
    }
  }

  public dispose(): void {
    this.reset();
    this.scene.remove(this.smokeMesh, this.sparkMesh, this.rainPoints, this.debrisGroup, this.flameGroup);
    this.flameGeoOuter.dispose();
    this.flameGeoInner.dispose();
    this.flameOuterMat.dispose();
    this.flameInnerMat.dispose();
    this.smokeMesh.geometry.dispose();
    (this.smokeMesh.material as THREE.Material).dispose();
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.rainPoints.geometry.dispose();
    (this.rainPoints.material as THREE.Material).dispose();
    for (const g of this.shardGeos) g.dispose();
    for (const m of this.shardMats) m.dispose();
    this.wheelTireGeo.dispose();
    this.wheelRimGeo.dispose();
    this.wheelNutGeo.dispose();
    this.tireMat.dispose();
    this.rimMat.dispose();
    this.nutMat.dispose();
  }
}
