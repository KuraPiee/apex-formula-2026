import * as THREE from 'three';
import type { GraphicsQuality, WeatherPreset } from './sceneManager.js';

interface SkyThemeConfig {
  zenith: string;
  horizon: string;
  nadir: string;
  sunColor: string;
  sunDir: [number, number, number];
  sunGlowStrength: number;
  sunDiscSize: number;
  starIntensity: number;
  moonIntensity: number;
  overcast: number;
  cloudTop: string;
  cloudBottom: string;
  cloudOpacity: number;
  cloudDensity: number;
  fogTint: string;
}

const SKY_THEMES: Record<WeatherPreset, SkyThemeConfig> = {
  day: {
    zenith: '#13448a',
    horizon: '#b8d7f5',
    nadir: '#5a738c',
    sunColor: '#fff6de',
    sunDir: [0.54, 0.72, 0.43],
    sunGlowStrength: 0.75,
    sunDiscSize: 0.9991,
    starIntensity: 0.0,
    moonIntensity: 0.0,
    overcast: 0.0,
    cloudTop: '#ffffff',
    cloudBottom: '#9fb4cb',
    cloudOpacity: 0.72,
    cloudDensity: 1.0,
    fogTint: '#b8d4ee',
  },
  sunset: {
    zenith: '#171f4a',
    horizon: '#f08242',
    nadir: '#382330',
    sunColor: '#ffc273',
    sunDir: [0.81, 0.16, 0.56],
    sunGlowStrength: 1.35,
    sunDiscSize: 0.9982,
    starIntensity: 0.18,
    moonIntensity: 0.0,
    overcast: 0.0,
    cloudTop: '#ffd1a3',
    cloudBottom: '#6a4b6b',
    cloudOpacity: 0.78,
    cloudDensity: 1.0,
    fogTint: '#d6835c',
  },
  night: {
    zenith: '#02050d',
    horizon: '#0d1a33',
    nadir: '#05080f',
    sunColor: '#b7d4ff',
    sunDir: [-0.46, 0.76, -0.45],
    sunGlowStrength: 0.28,
    sunDiscSize: 0.9996,
    starIntensity: 1.0,
    moonIntensity: 1.0,
    overcast: 0.0,
    cloudTop: '#334d7a',
    cloudBottom: '#121b2e',
    cloudOpacity: 0.46,
    cloudDensity: 0.82,
    fogTint: '#0b1224',
  },
  rain: {
    zenith: '#202935',
    horizon: '#6d7987',
    nadir: '#323a44',
    sunColor: '#c9d6e6',
    sunDir: [0.3, 0.86, 0.4],
    sunGlowStrength: 0.16,
    sunDiscSize: 0.9999,
    starIntensity: 0.0,
    moonIntensity: 0.0,
    overcast: 1.0,
    cloudTop: '#7a8796',
    cloudBottom: '#343e4c',
    cloudOpacity: 0.9,
    cloudDensity: 1.0,
    fogTint: '#657280',
  },
};

interface CloudInstanceMeta {
  baseX: number;
  baseY: number;
  baseZ: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotY: number;
  speedMul: number;
  layer: 0 | 1 | 2;
  shadeMix: number;
}

function createCloudPuffTexture(seed: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let s = seed >>> 0;
  const rand = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Multi-puff radial cloud silhouette for soft volumetric appearance
  const puffs = 24;
  for (let i = 0; i < puffs; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = Math.pow(rand(), 0.72) * (size * 0.25);
    const cx = size * 0.5 + Math.cos(angle) * dist * 1.15;
    const cy = size * 0.52 + Math.sin(angle) * dist * 0.72;
    const r = size * (0.14 + rand() * 0.17);

    // Slight top brightening baked into alpha/brightness
    const lum = Math.floor(225 + (1 - cy / size) * 30);
    const alpha = 0.22 + rand() * 0.22;
    const grad = ctx.createRadialGradient(cx, cy - r * 0.15, r * 0.08, cx, cy, r);
    grad.addColorStop(0.0, `rgba(${lum},${lum},${Math.min(255, lum + 3)},${alpha})`);
    grad.addColorStop(0.55, `rgba(${lum - 18},${lum - 16},${lum - 10},${alpha * 0.55})`);
    grad.addColorStop(1.0, 'rgba(200,210,225,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createShowroomFloorTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;

  const bg = ctx.createRadialGradient(half, half, 40, half, half, half);
  bg.addColorStop(0.0, '#263042');
  bg.addColorStop(0.42, '#161d2a');
  bg.addColorStop(1.0, '#0a0e16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Subtle concentric telemetry rings
  ctx.strokeStyle = 'rgba(0, 209, 255, 0.14)';
  ctx.lineWidth = 2;
  for (const r of [140, 220, 310, 410, 470]) {
    ctx.beginPath();
    ctx.arc(half, half, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Fine radial protractor ticks
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const inner = i % 6 === 0 ? 186 : 206;
    const outer = 220;
    ctx.lineWidth = i % 6 === 0 ? 2.5 : 1.2;
    ctx.beginPath();
    ctx.moveTo(half + Math.cos(a) * inner, half + Math.sin(a) * inner);
    ctx.lineTo(half + Math.cos(a) * outer, half + Math.sin(a) * outer);
    ctx.stroke();
  }

  // Crisp subtle subtle crosshairs
  ctx.strokeStyle = 'rgba(0, 209, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(half - 460, half);
  ctx.lineTo(half + 460, half);
  ctx.moveTo(half, half - 460);
  ctx.lineTo(half, half + 460);
  ctx.stroke();

  // Floor branding arcs
  ctx.save();
  ctx.translate(half, half);
  ctx.fillStyle = 'rgba(0, 209, 255, 0.18)';
  ctx.font = '700 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('KURAPIE FORMULA  •  2027 SHOWROOM', 0, 174);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export class SkyAndClouds {
  public readonly skyGroup: THREE.Group;
  public readonly showroomGroup: THREE.Group;

  private readonly skyMat: THREE.ShaderMaterial;
  private readonly starPoints: THREE.Points;
  private readonly starMat: THREE.ShaderMaterial;
  private readonly cloudLayers: Array<{
    mesh: THREE.InstancedMesh;
    mat: THREE.MeshBasicMaterial;
    tex: THREE.CanvasTexture;
    metas: CloudInstanceMeta[];
  }> = [];

  private readonly showroomRimMat: THREE.MeshBasicMaterial;
  private readonly showroomInnerRimMat: THREE.MeshBasicMaterial;
  private readonly showroomFloorTex: THREE.CanvasTexture;
  private readonly dummy = new THREE.Object3D();
  private readonly colorTmp = new THREE.Color();
  private readonly topColorTmp = new THREE.Color();
  private readonly botColorTmp = new THREE.Color();

  private weather: WeatherPreset = 'day';
  private quality: GraphicsQuality = 'medium';
  private showroomMode = false;
  private elapsed = 0;
  private windX = 0;
  private windZ = 0;
  private readonly wrapRadius = 1550;
  private readonly sunDirVec = new THREE.Vector3();

  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];

  constructor(scene: THREE.Scene) {
    this.skyGroup = new THREE.Group();
    this.skyGroup.name = 'SkyAndCloudsGroup';
    scene.add(this.skyGroup);

    // 1. Atmospheric Rayleigh / Mie Sky Dome
    const skyGeo = new THREE.SphereGeometry(3200, 48, 32);
    this.ownedGeos.push(skyGeo);

    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#13448a') },
        uHorizon: { value: new THREE.Color('#b8d7f5') },
        uNadir: { value: new THREE.Color('#5a738c') },
        uSunColor: { value: new THREE.Color('#fff6de') },
        uSunDir: { value: new THREE.Vector3(0.54, 0.72, 0.43).normalize() },
        uSunGlow: { value: 0.75 },
        uSunDisc: { value: 0.9991 },
        uMoonIntensity: { value: 0.0 },
        uOvercast: { value: 0.0 },
        uLightning: { value: 0.0 },
        uShowroom: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uNadir;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform float uSunGlow;
        uniform float uSunDisc;
        uniform float uMoonIntensity;
        uniform float uOvercast;
        uniform float uLightning;
        uniform float uShowroom;
        uniform float uTime;
        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise2(p);
            p *= 2.05;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;

          // Studio showroom illuminated photography cyclorama dome
          if (uShowroom > 0.5) {
            float rad = clamp(h * 0.5 + 0.5, 0.0, 1.0);
            vec3 base = mix(vec3(0.055, 0.072, 0.105), vec3(0.11, 0.15, 0.22), smoothstep(0.35, 0.92, rad));
            float horizonBand = exp(-abs(h + 0.02) * 9.5);
            base += vec3(0.24, 0.34, 0.48) * horizonBand * 0.28;
            float overhead = smoothstep(0.75, 0.98, h);
            base += vec3(0.42, 0.48, 0.58) * overhead * 0.24;
            gl_FragColor = vec4(base, 1.0);
            return;
          }

          // Physical Rayleigh optical-depth transmittance + wavelength-dependent scattering
          float mu = max(h, 0.0);
          float rayDepth = 1.0 / (mu + 0.14);
          vec3 rayTrans = exp(-vec3(0.18, 0.42, 0.92) * clamp(rayDepth * 0.22, 0.0, 2.2));
          float rayleigh = pow(mu, 0.48);
          vec3 clearSky = mix(uHorizon, uZenith, rayleigh);
          vec3 warmScatter = mix(uHorizon, uSunColor, clamp((1.0 - mu) * 0.45 * (1.0 - uMoonIntensity), 0.0, 0.55));
          vec3 rayleighCol = mix(warmScatter, clearSky, clamp(rayTrans.b * 0.65 + rayleigh * 0.55, 0.0, 1.0));
          vec3 col = h >= 0.0
            ? rayleighCol
            : mix(uHorizon, uNadir, clamp(-h * 4.2, 0.0, 1.0));

          // Subtle ozone scattering band near horizon
          float band = exp(-abs(h) * 8.5);
          col = mix(col, mix(uHorizon, uSunColor, 0.16 * (1.0 - uMoonIntensity)) * 1.06, band * 0.34 * (1.0 - uOvercast * 0.5));

          // Henyey-Greenstein Mie forward-scattering phase function around sun direction
          float sunDot = dot(d, normalize(uSunDir));
          float g = 0.78;
          float g2 = g * g;
          float hgPhase = (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * sunDot, 0.001), 1.5));
          float mieHalo = clamp(hgPhase * 0.14, 0.0, 0.95) * uSunGlow * (1.0 - uOvercast * 0.75);
          float mieWide = pow(max(sunDot, 0.0), 4.5) * 0.26 * uSunGlow * (1.0 - uOvercast * 0.5);
          float horizonBoost = mix(1.48, 0.62, clamp(h * 1.4, 0.0, 1.0));
          col += uSunColor * (mieWide * horizonBoost + mieHalo * (0.75 + 0.35 * (1.0 - mu)));

          // Crisp sun disc + corona (suppressed when overcast)
          float clearMask = 1.0 - uOvercast * 0.92;
          float sunDisc = smoothstep(uSunDisc - 0.0005, uSunDisc + 0.0002, sunDot);
          float corona = pow(max(sunDot, 0.0), 190.0) * 0.92 * uSunGlow;
          col += uSunColor * (sunDisc * 2.6 + corona) * clearMask * (1.0 - uMoonIntensity);

          // Moon disc with soft subtle craters at night
          if (uMoonIntensity > 0.05 && h > -0.02) {
            float moonDisc = smoothstep(0.9983, 0.99875, sunDot);
            float moonHalo = pow(max(sunDot, 0.0), 42.0) * 0.25 * uMoonIntensity;
            float crater = fbm(d.xy * 65.0 + d.z * 25.0);
            vec3 moonCol = mix(vec3(0.68, 0.76, 0.9), vec3(0.94, 0.96, 1.0), crater);
            col += moonCol * moonDisc * 1.35 * uMoonIntensity;
            col += vec3(0.42, 0.58, 0.9) * moonHalo;
          }

          // Subtle high-altitude procedural cirrus / storm overcast layer
          if (h > 0.01) {
            vec2 uv = d.xz / (h + 0.22);
            float drift = uTime * (uOvercast > 0.5 ? 0.032 : 0.008);
            float n1 = fbm(uv * 1.35 + vec2(drift, drift * 0.45));
            float n2 = fbm(uv * 2.8 - vec2(drift * 0.6, -drift * 0.3));
            float wisp = smoothstep(0.48, 0.84, n1 * 0.65 + n2 * 0.35);
            float horizonFade = smoothstep(0.01, 0.24, h);

            if (uOvercast > 0.1) {
              vec3 stormDark = vec3(0.14, 0.18, 0.24);
              vec3 stormLight = vec3(0.44, 0.49, 0.55);
              vec3 stormCol = mix(stormDark, stormLight, n1 * 0.7 + n2 * 0.3);
              col = mix(col, stormCol, uOvercast * horizonFade * 0.88);
              col += vec3(0.65, 0.78, 1.0) * uLightning * horizonFade * (0.4 + 0.6 * wisp);
            } else {
              vec3 cirrusCol = mix(uHorizon * 1.05, uSunColor * 1.1, pow(max(sunDot, 0.0), 4.0) * 0.6);
              float cirrusAlpha = (1.0 - uMoonIntensity * 0.75) * 0.24 * wisp * horizonFade;
              col = mix(col, cirrusCol, cirrusAlpha);
            }
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.ownedMats.push(this.skyMat);
    const skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    skyMesh.frustumCulled = false;
    skyMesh.renderOrder = -10;
    this.skyGroup.add(skyMesh);

    // 2. Twinkling Starfield (visible at night, faint at dusk)
    const starCount = 1500;
    const starPositions = new Float32Array(starCount * 3);
    const starSeeds = new Float32Array(starCount);
    const starSizes = new Float32Array(starCount);
    const starColors = new Float32Array(starCount * 3);

    const palette = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#cce2ff'),
      new THREE.Color('#ffe7c4'),
      new THREE.Color('#b6d0ff'),
    ];
    for (let i = 0; i < starCount; i++) {
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      // Bias stars above the horizon
      const phi = Math.acos(0.04 + 0.96 * Math.pow(v, 0.65));
      const r = 2900;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      starSeeds[i] = Math.random() * 100.0;
      starSizes[i] = 1.6 + Math.pow(Math.random(), 2.8) * 3.8;
      const c = palette[Math.floor(Math.random() * palette.length)];
      starColors[i * 3] = c.r;
      starColors[i * 3 + 1] = c.g;
      starColors[i * 3 + 2] = c.b;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute('aSeed', new THREE.BufferAttribute(starSeeds, 1));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSizes, 1));
    starGeo.setAttribute('aColor', new THREE.BufferAttribute(starColors, 3));
    this.ownedGeos.push(starGeo);

    this.starMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aSize;
        attribute vec3 aColor;
        uniform float uTime;
        varying float vTwinkle;
        varying vec3 vColor;
        void main() {
          vTwinkle = 0.6 + 0.4 * sin(uTime * (1.2 + fract(aSeed) * 2.5) + aSeed);
          vColor = aColor;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIntensity;
        varying float vTwinkle;
        varying vec3 vColor;
        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c);
          if (d > 0.5) discard;
          float alpha = pow(1.0 - d * 2.0, 1.8) * vTwinkle * uIntensity;
          gl_FragColor = vec4(vColor, alpha);
        }
      `,
    });
    this.ownedMats.push(this.starMat);

    this.starPoints = new THREE.Points(starGeo, this.starMat);
    this.starPoints.frustumCulled = false;
    this.starPoints.visible = false;
    this.starPoints.renderOrder = -9;
    this.skyGroup.add(this.starPoints);

    // 3. Multi-layered 3D Drifting Volumetric-Style Cloud Banks
    const layerSpecs: Array<{
      count: number;
      minY: number;
      maxY: number;
      minScale: number;
      maxScale: number;
      speedMul: number;
      seed: number;
      layer: 0 | 1 | 2;
    }> = [
      // Low cumulus base puffs (rich, slightly shaded undersides)
      { count: 68, minY: 165, maxY: 225, minScale: 190, maxScale: 360, speedMul: 1.0, seed: 101, layer: 0 },
      // Mid volumetric billowing banks (brighter crowns)
      { count: 56, minY: 265, maxY: 365, minScale: 240, maxScale: 460, speedMul: 0.72, seed: 202, layer: 1 },
      // High soft cirrus canopies
      { count: 38, minY: 440, maxY: 560, minScale: 360, maxScale: 680, speedMul: 0.45, seed: 303, layer: 2 },
    ];

    const cloudGeo = new THREE.PlaneGeometry(1, 1);
    cloudGeo.rotateX(Math.PI * 0.5); // Horizontal facing downward (DoubleSide shows top/bottom cleanly)
    this.ownedGeos.push(cloudGeo);

    for (const spec of layerSpecs) {
      const tex = createCloudPuffTexture(spec.seed);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: true,
      });
      this.ownedMats.push(mat);

      const mesh = new THREE.InstancedMesh(cloudGeo, mat, spec.count);
      mesh.frustumCulled = false;
      mesh.renderOrder = spec.layer;
      const metas: CloudInstanceMeta[] = [];

      for (let i = 0; i < spec.count; i++) {
        // Spread clouds broadly while leaving a gentle clearing directly overhead at spawn
        const angle = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * this.wrapRadius;
        const baseX = Math.cos(angle) * r;
        const baseZ = Math.sin(angle) * r;
        const baseY = spec.minY + Math.random() * (spec.maxY - spec.minY);
        const s = spec.minScale + Math.random() * (spec.maxScale - spec.minScale);
        metas.push({
          baseX,
          baseY,
          baseZ,
          scaleX: s * (0.9 + Math.random() * 0.45),
          scaleY: 1,
          scaleZ: s * (0.75 + Math.random() * 0.4),
          rotY: Math.random() * Math.PI * 2,
          speedMul: spec.speedMul * (0.85 + Math.random() * 0.3),
          layer: spec.layer,
          shadeMix: spec.layer === 0 ? 0.18 + Math.random() * 0.25 : spec.layer === 1 ? 0.55 + Math.random() * 0.3 : 0.85 + Math.random() * 0.15,
        });
      }
      this.skyGroup.add(mesh);
      this.cloudLayers.push({ mesh, mat, tex, metas });
    }

    // 4. Sleek Dark Reflective Showroom Pedestal (shown only in Main Menu showroom mode)
    this.showroomGroup = new THREE.Group();
    this.showroomGroup.name = 'ShowroomPedestal';
    this.showroomGroup.visible = false;
    scene.add(this.showroomGroup);

    this.showroomFloorTex = createShowroomFloorTexture();
    const floorGeo = new THREE.CircleGeometry(42, 72);
    floorGeo.rotateX(-Math.PI * 0.5);
    this.ownedGeos.push(floorGeo);

    const floorMat = new THREE.MeshStandardMaterial({
      map: this.showroomFloorTex,
      roughness: 0.22,
      metalness: 0.65,
      envMapIntensity: 1.4,
    });
    this.ownedMats.push(floorMat);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = -0.04;
    floorMesh.receiveShadow = true;
    this.showroomGroup.add(floorMesh);

    // Raised sleek turntable plinth directly under car
    const plinthGeo = new THREE.CylinderGeometry(4.35, 4.7, 0.09, 64);
    this.ownedGeos.push(plinthGeo);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: '#1b2434',
      roughness: 0.2,
      metalness: 0.72,
      envMapIntensity: 1.6,
    });
    this.ownedMats.push(plinthMat);
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.015;
    plinth.receiveShadow = true;
    this.showroomGroup.add(plinth);

    // Primary cyan glowing turntable rim ring
    const outerRimGeo = new THREE.TorusGeometry(4.52, 0.032, 12, 96);
    outerRimGeo.rotateX(Math.PI * 0.5);
    this.ownedGeos.push(outerRimGeo);
    this.showroomRimMat = new THREE.MeshBasicMaterial({ color: '#009ec2' });
    this.ownedMats.push(this.showroomRimMat);
    const outerRim = new THREE.Mesh(outerRimGeo, this.showroomRimMat);
    outerRim.position.y = 0.025;
    this.showroomGroup.add(outerRim);

    // Secondary outer floor accent ring
    const farRimGeo = new THREE.TorusGeometry(8.8, 0.018, 8, 96);
    farRimGeo.rotateX(Math.PI * 0.5);
    this.ownedGeos.push(farRimGeo);
    this.showroomInnerRimMat = new THREE.MeshBasicMaterial({
      color: '#0e7490',
      transparent: true,
      opacity: 0.48,
    });
    this.ownedMats.push(this.showroomInnerRimMat);
    const farRim = new THREE.Mesh(farRimGeo, this.showroomInnerRimMat);
    farRim.position.y = -0.02;
    this.showroomGroup.add(farRim);

    // Overhead studio softbox LED light bars (cast sleek specular reflections onto car paint)
    const barGeo = new THREE.BoxGeometry(8.5, 0.08, 0.24);
    this.ownedGeos.push(barGeo);
    const whiteBarMat = new THREE.MeshBasicMaterial({ color: '#e2ecf8' });
    const cyanBarMat = new THREE.MeshBasicMaterial({ color: '#6cb6e6' });
    this.ownedMats.push(whiteBarMat, cyanBarMat);

    const barPositions: Array<[number, number, number, number, THREE.Material]> = [
      [0, 5.2, -3.2, 0, whiteBarMat],
      [0, 5.2, 3.2, 0, whiteBarMat],
      [-5.6, 4.4, 0, Math.PI * 0.5, cyanBarMat],
      [5.6, 4.4, 0, Math.PI * 0.5, cyanBarMat],
    ];
    for (const [bx, by, bz, ry, mat] of barPositions) {
      const bar = new THREE.Mesh(barGeo, mat);
      bar.position.set(bx, by, bz);
      bar.rotation.y = ry;
      this.showroomGroup.add(bar);
    }

    this.applyTheme();
    this.updateCloudInstances(0, 0, 0);
  }

  public setWeather(weather: WeatherPreset): void {
    this.weather = weather;
    this.applyTheme();
  }

  public setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    this.applyTheme();
  }

  public setShowroomMode(active: boolean): void {
    this.showroomMode = active;
    this.showroomGroup.visible = active;
    this.skyMat.uniforms.uShowroom.value = active ? 1.0 : 0.0;
    this.starPoints.visible = !active && SKY_THEMES[this.weather].starIntensity > 0.01;
    for (const layer of this.cloudLayers) {
      layer.mesh.visible = !active;
    }
    if (active) {
      this.skyGroup.position.set(0, 0, 0);
    }
  }

  public update(dt: number, carPos?: { x: number; y: number; z: number }): void {
    this.elapsed += dt;
    this.skyMat.uniforms.uTime.value = this.elapsed;
    this.starMat.uniforms.uTime.value = this.elapsed;

    if (this.showroomMode) {
      // Subtle breathing pulse on showroom cyan accent rings
      const pulse = 0.62 + 0.16 * Math.sin(this.elapsed * 2.1);
      this.showroomRimMat.color.setRGB(0.0, 0.68 * pulse, 0.85 * pulse);
      this.showroomInnerRimMat.opacity = 0.28 + 0.16 * pulse;
      return;
    }

    // Center sky dome & starfield on player car so player never approaches dome wall
    const cx = carPos ? carPos.x : 0;
    const cz = carPos ? carPos.z : 0;
    this.skyGroup.position.set(cx, 0, cz);

    // Subtle rare distant lightning flash in rain mode
    if (this.weather === 'rain') {
      const wave = Math.sin(this.elapsed * 0.47) * Math.sin(this.elapsed * 1.93) * Math.sin(this.elapsed * 7.1);
      this.skyMat.uniforms.uLightning.value = wave > 0.92 ? (wave - 0.92) * 5.0 : 0.0;
    } else {
      this.skyMat.uniforms.uLightning.value = 0.0;
    }

    // Drift cloud banks gently with wind
    const windSpeed = this.weather === 'rain' ? 18.0 : 8.5;
    this.windX += windSpeed * dt;
    this.windZ += windSpeed * 0.35 * dt;
    this.updateCloudInstances(cx, 0, cz);
  }

  private applyTheme(): void {
    const theme = SKY_THEMES[this.weather];
    this.skyMat.uniforms.uZenith.value.set(theme.zenith);
    this.skyMat.uniforms.uHorizon.value.set(theme.horizon);
    this.skyMat.uniforms.uNadir.value.set(theme.nadir);
    this.skyMat.uniforms.uSunColor.value.set(theme.sunColor);
    this.sunDirVec.set(theme.sunDir[0], theme.sunDir[1], theme.sunDir[2]).normalize();
    this.skyMat.uniforms.uSunDir.value.copy(this.sunDirVec);
    this.skyMat.uniforms.uSunGlow.value = theme.sunGlowStrength;
    this.skyMat.uniforms.uSunDisc.value = theme.sunDiscSize;
    this.skyMat.uniforms.uMoonIntensity.value = theme.moonIntensity;
    this.skyMat.uniforms.uOvercast.value = theme.overcast;

    this.starMat.uniforms.uIntensity.value = theme.starIntensity;
    this.starPoints.visible = !this.showroomMode && theme.starIntensity > 0.01;

    this.topColorTmp.set(theme.cloudTop);
    this.botColorTmp.set(theme.cloudBottom);

    const qualityFactor = this.quality === 'low' ? 0.45 : this.quality === 'medium' ? 0.78 : 1.0;

    for (const layer of this.cloudLayers) {
      const layerOpacity =
        layer === this.cloudLayers[0]
          ? theme.cloudOpacity
          : layer === this.cloudLayers[1]
            ? theme.cloudOpacity * 0.88
            : theme.cloudOpacity * 0.52;
      layer.mat.opacity = layerOpacity;
      const targetCount = Math.max(8, Math.round(layer.metas.length * theme.cloudDensity * qualityFactor));
      layer.mesh.count = targetCount;

      for (let i = 0; i < targetCount; i++) {
        this.colorTmp.copy(this.botColorTmp).lerp(this.topColorTmp, layer.metas[i].shadeMix);
        layer.mesh.setColorAt(i, this.colorTmp);
      }
      if (layer.mesh.instanceColor) {
        layer.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private updateCloudInstances(camX: number, _camY: number, camZ: number): void {
    const span = this.wrapRadius * 2;
    const half = this.wrapRadius;

    for (const layer of this.cloudLayers) {
      const count = layer.mesh.count;
      for (let i = 0; i < count; i++) {
        const m = layer.metas[i];
        // Wrap cloud positions around car in skyGroup-local space (skyGroup already sits at car X/Z)
        let lx = ((m.baseX + this.windX * m.speedMul - camX + half) % span + span) % span - half;
        let lz = ((m.baseZ + this.windZ * m.speedMul - camZ + half) % span + span) % span - half;
        this.dummy.position.set(lx, m.baseY, lz);
        this.dummy.rotation.set(0, m.rotY, 0);
        this.dummy.scale.set(m.scaleX, m.scaleY, m.scaleZ);
        this.dummy.updateMatrix();
        layer.mesh.setMatrixAt(i, this.dummy.matrix);
      }
      layer.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.skyGroup.parent?.remove(this.skyGroup);
    this.showroomGroup.parent?.remove(this.showroomGroup);
    for (const g of this.ownedGeos) g.dispose();
    for (const m of this.ownedMats) m.dispose();
    for (const l of this.cloudLayers) l.tex.dispose();
    this.showroomFloorTex.dispose();
  }
}
