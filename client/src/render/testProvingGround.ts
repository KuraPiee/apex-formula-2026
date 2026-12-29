import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

function createAsphaltTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#2d3138';
  ctx.fillRect(0, 0, 512, 512);

  // Fine aggregate grain
  for (let i = 0; i < 12000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const shade = 34 + Math.floor(Math.random() * 28);
    ctx.fillStyle = `rgb(${shade},${shade + 1},${shade + 4})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle tile grid lines for clear speed perception
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(90, 90);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createDistanceBoardTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#c81d25';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 118);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 76px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 68);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildTestProvingGround(scene: THREE.Scene, world: RAPIER.World): void {
  // Large flat proving ground collider (1800 x 1800 m)
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, -350));
  world.createCollider(RAPIER.ColliderDesc.cuboid(900, 0.5, 1100).setFriction(1.0), groundBody);

  const asphaltTex = createAsphaltTexture();
  const groundGeo = new THREE.PlaneGeometry(1800, 2200);
  groundGeo.rotateX(-Math.PI * 0.5);
  const groundMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughness: 0.9,
    metalness: 0.05,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.position.set(0, 0, -350);
  groundMesh.receiveShadow = true;
  scene.add(groundMesh);

  // Main 1.2 km straightaway markings (-Z direction from z = +40 to z = -1160)
  const lineMat = new THREE.MeshBasicMaterial({ color: '#f1f5f9' });
  const yellowMat = new THREE.MeshBasicMaterial({ color: '#f5b700' });
  const kerbRedMat = new THREE.MeshStandardMaterial({ color: '#c81d25', roughness: 0.72 });
  const kerbWhiteMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.72 });

  const straightLength = 1200;
  const straightHalfW = 8.5;

  // Edge lines
  for (const side of [-1, 1]) {
    const edge = new THREE.Mesh(new THREE.PlaneGeometry(0.32, straightLength), lineMat);
    edge.rotation.x = -Math.PI * 0.5;
    edge.position.set(side * straightHalfW, 0.012, -560);
    scene.add(edge);
  }

  // Start line checkerboard stripes
  for (let i = -8; i < 8; i++) {
    const sq = new THREE.Mesh(
      new THREE.PlaneGeometry(1.05, 1.05),
      i % 2 === 0 ? lineMat : new THREE.MeshBasicMaterial({ color: '#111827' }),
    );
    sq.rotation.x = -Math.PI * 0.5;
    sq.position.set(i * 1.05 + 0.525, 0.015, -4);
    scene.add(sq);
  }

  // Active aero zone marker strip (starts at z = -110m)
  const aeroStrip = new THREE.Mesh(new THREE.PlaneGeometry(16.6, 0.8), new THREE.MeshBasicMaterial({ color: '#00d1ff' }));
  aeroStrip.rotation.x = -Math.PI * 0.5;
  aeroStrip.position.set(0, 0.014, -110);
  scene.add(aeroStrip);

  // Dashed center line via InstancedMesh (1 draw call)
  const dashCount = 60;
  const dashGeo = new THREE.PlaneGeometry(0.24, 6.5);
  dashGeo.rotateX(-Math.PI * 0.5);
  const dashes = new THREE.InstancedMesh(dashGeo, yellowMat, dashCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < dashCount; i++) {
    dummy.position.set(0, 0.012, -16 - i * 19);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    dashes.setMatrixAt(i, dummy.matrix);
  }
  scene.add(dashes);

  // Instanced braking boards & distance pylons along straight
  const markers: Array<{ z: number; label: string }> = [
    { z: -200, label: '200m' },
    { z: -400, label: '400m' },
    { z: -600, label: '600m' },
    { z: -800, label: '800m' },
    { z: -1000, label: '150m' },
    { z: -1050, label: '100m' },
    { z: -1100, label: '50m' },
  ];
  const postGeo = new THREE.BoxGeometry(0.14, 1.8, 0.14);
  const postMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.6 });
  for (const m of markers) {
    const tex = createDistanceBoardTexture(m.label);
    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 });
    for (const side of [-1, 1]) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1, 0.12), boardMat);
      board.position.set(side * (straightHalfW + 3.2), 1.9, m.z);
      board.castShadow = true;
      scene.add(board);

      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(side * (straightHalfW + 3.2), 0.9, m.z);
      scene.add(post);
    }
  }

  // Painted red/white kerb chicanes along edges for visual & speed reference
  const kerbCount = 48;
  const kerbGeo = new THREE.BoxGeometry(1.1, 0.06, 2.2);
  const kerbsRed = new THREE.InstancedMesh(kerbGeo, kerbRedMat, kerbCount);
  const kerbsWhite = new THREE.InstancedMesh(kerbGeo, kerbWhiteMat, kerbCount);
  let rIdx = 0;
  let wIdx = 0;
  for (let i = 0; i < 48; i++) {
    const zPos = -320 - i * 4.4;
    const xPos = i % 2 === 0 ? -straightHalfW - 0.55 : -straightHalfW - 0.55;
    dummy.position.set(xPos, 0.03, zPos);
    dummy.updateMatrix();
    if (i % 2 === 0) kerbsRed.setMatrixAt(rIdx++, dummy.matrix);
    else kerbsWhite.setMatrixAt(wIdx++, dummy.matrix);

    dummy.position.set(straightHalfW + 0.55, 0.03, zPos);
    dummy.updateMatrix();
    if (i % 2 === 0) kerbsWhite.setMatrixAt(wIdx++, dummy.matrix);
    else kerbsRed.setMatrixAt(rIdx++, dummy.matrix);
  }
  kerbsRed.count = rIdx;
  kerbsWhite.count = wIdx;
  scene.add(kerbsRed, kerbsWhite);

  // Skidpad circle on the right side (x = +120, z = -140, radius = 45m & 65m)
  for (const r of [35, 55, 75]) {
    const ringGeo = new THREE.RingGeometry(r - 0.25, r + 0.25, 64);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ring = new THREE.Mesh(ringGeo, lineMat);
    ring.position.set(125, 0.015, -140);
    scene.add(ring);
  }

  // Subtle suspension test bump strips on the left side (x = -38, z = -80 .. -130)
  for (let b = 0; b < 5; b++) {
    const bz = -80 - b * 8;
    const bumpBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(-38, -0.02, bz));
    world.createCollider(RAPIER.ColliderDesc.cuboid(4.5, 0.055, 0.45), bumpBody);

    const bumpMesh = new THREE.Mesh(
      new THREE.BoxGeometry(9.0, 0.07, 0.9),
      b % 2 === 0 ? kerbRedMat : kerbWhiteMat,
    );
    bumpMesh.position.set(-38, 0.03, bz);
    bumpMesh.receiveShadow = true;
    scene.add(bumpMesh);
  }

  // Instanced safety cones marking a slalom lane on the left (x = -24)
  const coneGeo = new THREE.ConeGeometry(0.28, 0.72, 10);
  const coneMat = new THREE.MeshStandardMaterial({ color: '#ff5f1f', roughness: 0.55 });
  const coneCount = 12;
  const cones = new THREE.InstancedMesh(coneGeo, coneMat, coneCount);
  for (let i = 0; i < coneCount; i++) {
    dummy.position.set(-22, 0.36, -60 - i * 24);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    cones.setMatrixAt(i, dummy.matrix);
  }
  cones.castShadow = true;
  scene.add(cones);
}
