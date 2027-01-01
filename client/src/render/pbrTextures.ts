import * as THREE from 'three';

export interface PbrTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  asphaltRough: THREE.CanvasTexture;
  carbonMap: THREE.CanvasTexture;
  carbonBump: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  gravelMap: THREE.CanvasTexture;
  kerbMap: THREE.CanvasTexture;
  barrierMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function configureRepeat(tex: THREE.CanvasTexture, rx: number, ry: number, srgb: boolean): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

export function createPbrTextureSet(): PbrTextureSet {
  // 1. High-detail PBR Asphalt (albedo + bump + roughness with rubbered racing groove)
  const [ac, actx] = makeCanvas(512, 512);
  const [abc, abctx] = makeCanvas(512, 512);
  const [arc, arctx] = makeCanvas(512, 512);

  actx.fillStyle = '#252930';
  actx.fillRect(0, 0, 512, 512);
  abctx.fillStyle = '#808080';
  abctx.fillRect(0, 0, 512, 512);
  arctx.fillStyle = '#d4d4d4';
  arctx.fillRect(0, 0, 512, 512);

  // Subtle dark rubbered racing line in the middle band (U axis)
  const grooveGrad = actx.createLinearGradient(0, 0, 512, 0);
  grooveGrad.addColorStop(0.0, 'rgba(18,20,24,0.0)');
  grooveGrad.addColorStop(0.32, 'rgba(10,12,15,0.28)');
  grooveGrad.addColorStop(0.5, 'rgba(8,10,13,0.42)');
  grooveGrad.addColorStop(0.68, 'rgba(10,12,15,0.28)');
  grooveGrad.addColorStop(1.0, 'rgba(18,20,24,0.0)');
  actx.fillStyle = grooveGrad;
  actx.fillRect(0, 0, 512, 512);

  const roughGrad = arctx.createLinearGradient(0, 0, 512, 0);
  roughGrad.addColorStop(0.0, 'rgba(255,255,255,0.12)');
  roughGrad.addColorStop(0.5, 'rgba(110,110,110,0.48)');
  roughGrad.addColorStop(1.0, 'rgba(255,255,255,0.12)');
  arctx.fillStyle = roughGrad;
  arctx.fillRect(0, 0, 512, 512);

  // White track edge painted lines
  actx.fillStyle = '#e8eef5';
  actx.fillRect(10, 0, 9, 512);
  actx.fillRect(493, 0, 9, 512);

  // Aggregate mineral speckles
  for (let i = 0; i < 24000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 24 + Math.floor(Math.random() * 44);
    actx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    actx.fillRect(x, y, 2, 2);

    const b = 95 + Math.floor(Math.random() * 95);
    abctx.fillStyle = `rgb(${b},${b},${b})`;
    abctx.fillRect(x, y, 2, 2);

    const r = 155 + Math.floor(Math.random() * 85);
    arctx.fillStyle = `rgba(${r},${r},${r},0.35)`;
    arctx.fillRect(x, y, 3, 3);
  }

  const asphaltMap = configureRepeat(new THREE.CanvasTexture(ac), 1, 1, true);
  const asphaltBump = configureRepeat(new THREE.CanvasTexture(abc), 1, 1, false);
  const asphaltRough = configureRepeat(new THREE.CanvasTexture(arc), 1, 1, false);

  // 2. Twill Carbon Fiber (wings, halo, floor, cockpit)
  const [cc, cctx] = makeCanvas(128, 128);
  const [cbc, cbctx] = makeCanvas(128, 128);
  cctx.fillStyle = '#12151a';
  cctx.fillRect(0, 0, 128, 128);
  cbctx.fillStyle = '#606060';
  cbctx.fillRect(0, 0, 128, 128);
  const step = 8;
  for (let y = 0; y < 128; y += step) {
    for (let x = 0; x < 128; x += step) {
      const alt = ((x / step) + (y / step)) % 2 === 0;
      cctx.fillStyle = alt ? '#1d222a' : '#0f1216';
      cctx.fillRect(x, y, step - 1, step - 1);
      cbctx.fillStyle = alt ? '#b5b5b5' : '#4a4a4a';
      cbctx.fillRect(x, y, step - 1, step - 1);
    }
  }
  const carbonMap = configureRepeat(new THREE.CanvasTexture(cc), 6, 6, true);
  const carbonBump = configureRepeat(new THREE.CanvasTexture(cbc), 6, 6, false);

  // 3. Grass texture
  const [gc, gctx] = makeCanvas(256, 256);
  gctx.fillStyle = '#2d4e27';
  gctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8000; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const g = 60 + Math.floor(Math.random() * 52);
    gctx.fillStyle = `rgb(${Math.floor(g * 0.58)},${g},${Math.floor(g * 0.48)})`;
    gctx.fillRect(x, y, 2, 3);
  }
  const grassMap = configureRepeat(new THREE.CanvasTexture(gc), 95, 95, true);

  // 4. Gravel run-off texture
  const [grc, grctx] = makeCanvas(256, 256);
  grctx.fillStyle = '#8b8378';
  grctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 7000; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const v = 95 + Math.floor(Math.random() * 80);
    grctx.fillStyle = `rgb(${v},${v - 5},${v - 12})`;
    grctx.fillRect(x, y, 2, 2);
  }
  const gravelMap = configureRepeat(new THREE.CanvasTexture(grc), 1, 1, true);

  // 5. Red/white kerb stripe
  const [kc, kctx] = makeCanvas(128, 256);
  for (let i = 0; i < 4; i++) {
    kctx.fillStyle = i % 2 === 0 ? '#c81d25' : '#f1f5f9';
    kctx.fillRect(0, i * 64, 128, 64);
  }
  const kerbMap = configureRepeat(new THREE.CanvasTexture(kc), 1, 1, true);

  // 6. Trackside sponsor/safety barrier (fictional Kurapie branding)
  const [bc, bctx] = makeCanvas(512, 128);
  bctx.fillStyle = '#111827';
  bctx.fillRect(0, 0, 512, 128);
  bctx.fillStyle = '#00d1ff';
  bctx.fillRect(0, 0, 512, 10);
  bctx.fillRect(0, 118, 512, 10);
  bctx.fillStyle = '#e2e8f0';
  bctx.font = 'bold 31px system-ui, sans-serif';
  bctx.textAlign = 'center';
  bctx.textBaseline = 'middle';
  bctx.fillText('KURAPIE 27 • FORMULA GP', 256, 66);
  const barrierMap = configureRepeat(new THREE.CanvasTexture(bc), 1, 1, true);

  return {
    asphaltMap,
    asphaltBump,
    asphaltRough,
    carbonMap,
    carbonBump,
    grassMap,
    gravelMap,
    kerbMap,
    barrierMap,
    dispose: () => {
      asphaltMap.dispose();
      asphaltBump.dispose();
      asphaltRough.dispose();
      carbonMap.dispose();
      carbonBump.dispose();
      grassMap.dispose();
      gravelMap.dispose();
      kerbMap.dispose();
      barrierMap.dispose();
    },
  };
}
