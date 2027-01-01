import * as THREE from 'three';

export interface PbrTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  asphaltNormal: THREE.CanvasTexture;
  asphaltRough: THREE.CanvasTexture;
  asphaltAo: THREE.CanvasTexture;
  carbonMap: THREE.CanvasTexture;
  carbonBump: THREE.CanvasTexture;
  carbonNormal: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  grassNormal: THREE.CanvasTexture;
  grassAo: THREE.CanvasTexture;
  gravelMap: THREE.CanvasTexture;
  gravelNormal: THREE.CanvasTexture;
  gravelDisp: THREE.CanvasTexture;
  gravelAo: THREE.CanvasTexture;
  kerbMap: THREE.CanvasTexture;
  kerbNormal: THREE.CanvasTexture;
  kerbAo: THREE.CanvasTexture;
  barrierMap: THREE.CanvasTexture;
  tireStackMap: THREE.CanvasTexture;
  tireStackNormal: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function configureRepeat(
  tex: THREE.CanvasTexture,
  rx: number,
  ry: number,
  srgb: boolean,
): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

/**
 * Generates a tileable tangent-space Normal Map from a grayscale height canvas using Sobel X/Y filters.
 */
function heightCanvasToNormal(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  rx: number,
  ry: number,
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const sctx = heightCanvas.getContext('2d')!;
  const src = sctx.getImageData(0, 0, w, h).data;

  const [nc, nctx] = makeCanvas(w, h);
  const out = nctx.createImageData(w, h);
  const dst = out.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const tc = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const ml = sample(x - 1, y);
      const mr = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const bc = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const dy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      const nx = -dx * strength;
      const ny = -dy * strength;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  nctx.putImageData(out, 0, 0);
  return configureRepeat(new THREE.CanvasTexture(nc), rx, ry, false);
}

/**
 * Generates an Ambient Occlusion cavity map from a grayscale height canvas.
 */
function heightCanvasToAo(
  heightCanvas: HTMLCanvasElement,
  contrast: number,
  rx: number,
  ry: number,
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const sctx = heightCanvas.getContext('2d')!;
  const src = sctx.getImageData(0, 0, w, h).data;

  const [ac, actx] = makeCanvas(w, h);
  const out = actx.createImageData(w, h);
  const dst = out.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const center = sample(x, y);
      const ring =
        (sample(x - 2, y) + sample(x + 2, y) + sample(x, y - 2) + sample(x, y + 2)) * 0.25;
      const cavity = Math.max(0, ring - center);
      const ao = Math.max(0.28, Math.min(1, 0.72 + center * 0.28 - cavity * contrast));
      const v = Math.round(ao * 255);
      const idx = (y * w + x) * 4;
      dst[idx] = v;
      dst[idx + 1] = v;
      dst[idx + 2] = v;
      dst[idx + 3] = 255;
    }
  }

  actx.putImageData(out, 0, 0);
  return configureRepeat(new THREE.CanvasTexture(ac), rx, ry, false);
}

export function createPbrTextureSet(): PbrTextureSet {
  // 1. High-detail PBR Asphalt (albedo + bump + normal + roughness + AO with rubbered racing groove)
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
  const asphaltNormal = heightCanvasToNormal(abc, 2.4, 1, 1);
  const asphaltRough = configureRepeat(new THREE.CanvasTexture(arc), 1, 1, false);
  const asphaltAo = heightCanvasToAo(abc, 1.35, 1, 1);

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
  const carbonNormal = heightCanvasToNormal(cbc, 2.8, 6, 6);

  // 3. Grass texture + blade height -> normal & AO
  const [gc, gctx] = makeCanvas(256, 256);
  const [ghc, ghctx] = makeCanvas(256, 256);
  gctx.fillStyle = '#2d4e27';
  gctx.fillRect(0, 0, 256, 256);
  ghctx.fillStyle = '#787878';
  ghctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8500; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const g = 60 + Math.floor(Math.random() * 52);
    gctx.fillStyle = `rgb(${Math.floor(g * 0.58)},${g},${Math.floor(g * 0.48)})`;
    gctx.fillRect(x, y, 2, 3);

    const hv = 85 + Math.floor(Math.random() * 140);
    ghctx.fillStyle = `rgb(${hv},${hv},${hv})`;
    ghctx.fillRect(x, y, 2, 3);
  }
  const grassMap = configureRepeat(new THREE.CanvasTexture(gc), 95, 95, true);
  const grassNormal = heightCanvasToNormal(ghc, 2.1, 95, 95);
  const grassAo = heightCanvasToAo(ghc, 1.25, 95, 95);

  // 4. Raked Gravel run-off texture + height/displacement -> normal & AO
  const [grc, grctx] = makeCanvas(256, 256);
  const [grhc, grhctx] = makeCanvas(256, 256);
  grctx.fillStyle = '#8b8378';
  grctx.fillRect(0, 0, 256, 256);
  grhctx.fillStyle = '#7f7f7f';
  grhctx.fillRect(0, 0, 256, 256);

  // Parallel raked gravel-trap grooves
  for (let y = 0; y < 256; y++) {
    const wave = 0.5 + 0.5 * Math.sin((y / 256) * Math.PI * 16);
    const hv = Math.round(92 + wave * 88);
    grhctx.fillStyle = `rgb(${hv},${hv},${hv})`;
    grhctx.fillRect(0, y, 256, 1);

    const shade = Math.round(126 + (wave - 0.5) * 20);
    grctx.fillStyle = `rgba(${shade},${shade - 6},${shade - 12},0.3)`;
    grctx.fillRect(0, y, 256, 1);
  }
  for (let i = 0; i < 8000; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const v = 95 + Math.floor(Math.random() * 82);
    grctx.fillStyle = `rgb(${v},${v - 5},${v - 12})`;
    grctx.fillRect(x, y, 2, 2);

    const hv = 75 + Math.floor(Math.random() * 175);
    grhctx.fillStyle = `rgba(${hv},${hv},${hv},0.55)`;
    grhctx.fillRect(x, y, 2, 2);
  }
  const gravelMap = configureRepeat(new THREE.CanvasTexture(grc), 1, 1, true);
  const gravelDisp = configureRepeat(new THREE.CanvasTexture(grhc), 1, 1, false);
  const gravelNormal = heightCanvasToNormal(grhc, 3.0, 1, 1);
  const gravelAo = heightCanvasToAo(grhc, 1.5, 1, 1);

  // 5. Red/white serrated kerb stripe + beveled rib height -> normal & AO
  const [kc, kctx] = makeCanvas(128, 256);
  const [khc, khctx] = makeCanvas(128, 256);
  khctx.fillStyle = '#505050';
  khctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 4; i++) {
    const y0 = i * 64;
    kctx.fillStyle = i % 2 === 0 ? '#c81d25' : '#f1f5f9';
    kctx.fillRect(0, y0, 128, 64);

    // Subtle beveled sawtooth rib profile
    const ribGrad = khctx.createLinearGradient(0, y0, 0, y0 + 64);
    ribGrad.addColorStop(0.0, '#606060');
    ribGrad.addColorStop(0.18, '#dcdcdc');
    ribGrad.addColorStop(0.82, '#e8e8e8');
    ribGrad.addColorStop(1.0, '#585858');
    khctx.fillStyle = ribGrad;
    khctx.fillRect(0, y0, 128, 64);
  }
  // Micro seam lines along rib edges
  khctx.fillStyle = '#383838';
  for (let i = 0; i < 4; i++) {
    khctx.fillRect(0, i * 64, 128, 3);
  }
  const kerbMap = configureRepeat(new THREE.CanvasTexture(kc), 1, 1, true);
  const kerbNormal = heightCanvasToNormal(khc, 3.2, 1, 1);
  const kerbAo = heightCanvasToAo(khc, 1.45, 1, 1);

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

  // 7. Stacked tire barrier sidewall/tread texture + ribbed normal map
  const [tc, tctx] = makeCanvas(128, 128);
  const [thc, thctx] = makeCanvas(128, 128);
  tctx.fillStyle = '#1b1d21';
  tctx.fillRect(0, 0, 128, 128);
  thctx.fillStyle = '#686868';
  thctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 4; i++) {
    const y0 = i * 32;
    tctx.fillStyle = '#14161a';
    tctx.fillRect(0, y0, 128, 4);
    tctx.fillStyle = i % 2 === 0 ? '#272a30' : '#1f2228';
    tctx.fillRect(0, y0 + 4, 128, 24);
    tctx.fillStyle = '#121417';
    tctx.fillRect(0, y0 + 28, 128, 4);

    // Ribbed height profile for each stacked tire
    const tg = thctx.createLinearGradient(0, y0, 0, y0 + 32);
    tg.addColorStop(0.0, '#222222');
    tg.addColorStop(0.25, '#dcdcdc');
    tg.addColorStop(0.5, '#f2f2f2');
    tg.addColorStop(0.75, '#dcdcdc');
    tg.addColorStop(1.0, '#222222');
    thctx.fillStyle = tg;
    thctx.fillRect(0, y0, 128, 32);
  }
  const tireStackMap = configureRepeat(new THREE.CanvasTexture(tc), 1, 1, true);
  const tireStackNormal = heightCanvasToNormal(thc, 3.4, 1, 1);

  return {
    asphaltMap,
    asphaltBump,
    asphaltNormal,
    asphaltRough,
    asphaltAo,
    carbonMap,
    carbonBump,
    carbonNormal,
    grassMap,
    grassNormal,
    grassAo,
    gravelMap,
    gravelNormal,
    gravelDisp,
    gravelAo,
    kerbMap,
    kerbNormal,
    kerbAo,
    barrierMap,
    tireStackMap,
    tireStackNormal,
    dispose: () => {
      asphaltMap.dispose();
      asphaltBump.dispose();
      asphaltNormal.dispose();
      asphaltRough.dispose();
      asphaltAo.dispose();
      carbonMap.dispose();
      carbonBump.dispose();
      carbonNormal.dispose();
      grassMap.dispose();
      grassNormal.dispose();
      grassAo.dispose();
      gravelMap.dispose();
      gravelNormal.dispose();
      gravelDisp.dispose();
      gravelAo.dispose();
      kerbMap.dispose();
      kerbNormal.dispose();
      kerbAo.dispose();
      barrierMap.dispose();
      tireStackMap.dispose();
      tireStackNormal.dispose();
    },
  };
}
