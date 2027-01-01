import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SkyAndClouds } from './skyClouds.js';

export type GraphicsQuality = 'low' | 'medium' | 'high';
export type WeatherPreset = 'day' | 'sunset' | 'night' | 'rain';

interface ColorGradeConfig {
  contrast: number;
  saturation: number;
  temp: number;
  tint: number;
  lift: [number, number, number];
  gain: [number, number, number];
  vignette: number;
}

interface WeatherConfig {
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  bounceColor: string;
  bounceIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  exposure: number;
  fogNear: number;
  fogFar: number;
  envIntensity: number;
  grade: ColorGradeConfig;
}

const WEATHER_CONFIGS: Record<WeatherPreset, WeatherConfig> = {
  day: {
    skyTop: '#13448a',
    skyHorizon: '#b8d7f5',
    fogColor: '#b8d4ee',
    sunColor: '#fff5e0',
    sunIntensity: 2.85,
    sunPos: [108, 144, 86],
    bounceColor: '#ffe1bd',
    bounceIntensity: 0.58,
    hemiSky: '#d4ebff',
    hemiGround: '#3d4a3a',
    hemiIntensity: 1.02,
    exposure: 1.08,
    fogNear: 420,
    fogFar: 2650,
    envIntensity: 1.2,
    grade: {
      contrast: 1.06,
      saturation: 1.08,
      temp: 0.03,
      tint: 0.0,
      lift: [0.0, 0.005, 0.012],
      gain: [1.03, 1.01, 0.98],
      vignette: 0.16,
    },
  },
  sunset: {
    skyTop: '#171f4a',
    skyHorizon: '#f08242',
    fogColor: '#d6835c',
    sunColor: '#ffc073',
    sunIntensity: 2.65,
    sunPos: [162, 34, 112],
    bounceColor: '#ff9e66',
    bounceIntensity: 0.68,
    hemiSky: '#ffd3a8',
    hemiGround: '#2f2533',
    hemiIntensity: 0.82,
    exposure: 1.05,
    fogNear: 340,
    fogFar: 2200,
    envIntensity: 1.22,
    grade: {
      contrast: 1.09,
      saturation: 1.12,
      temp: 0.08,
      tint: 0.02,
      lift: [0.015, 0.0, 0.025],
      gain: [1.08, 1.0, 0.92],
      vignette: 0.22,
    },
  },
  night: {
    skyTop: '#02050d',
    skyHorizon: '#0d1a33',
    fogColor: '#0b1224',
    sunColor: '#a6c8ff',
    sunIntensity: 0.72,
    sunPos: [-92, 152, -90],
    bounceColor: '#79a8e8',
    bounceIntensity: 0.42,
    hemiSky: '#243d63',
    hemiGround: '#111520',
    hemiIntensity: 0.58,
    exposure: 1.08,
    fogNear: 260,
    fogFar: 1750,
    envIntensity: 1.18,
    grade: {
      contrast: 1.12,
      saturation: 1.04,
      temp: -0.05,
      tint: 0.01,
      lift: [-0.01, 0.0, 0.032],
      gain: [0.96, 1.0, 1.07],
      vignette: 0.28,
    },
  },
  rain: {
    skyTop: '#202935',
    skyHorizon: '#6d7987',
    fogColor: '#657280',
    sunColor: '#d4e2f2',
    sunIntensity: 1.22,
    sunPos: [60, 170, 80],
    bounceColor: '#8fb4d9',
    bounceIntensity: 0.55,
    hemiSky: '#98a7b8',
    hemiGround: '#2a3036',
    hemiIntensity: 0.95,
    exposure: 1.06,
    fogNear: 180,
    fogFar: 1380,
    envIntensity: 1.35,
    grade: {
      contrast: 1.07,
      saturation: 0.9,
      temp: -0.06,
      tint: -0.01,
      lift: [0.0, 0.008, 0.02],
      gain: [0.95, 0.99, 1.05],
      vignette: 0.24,
    },
  },
};

const SHOWROOM_GRADE: ColorGradeConfig = {
  contrast: 1.06,
  saturation: 1.06,
  temp: 0.01,
  tint: 0.0,
  lift: [0.0, 0.004, 0.01],
  gain: [1.02, 1.02, 1.03],
  vignette: 0.14,
};

const ColorGradingShader = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.08 },
    uTemp: { value: 0.03 },
    uTint: { value: 0.0 },
    uLift: { value: new THREE.Vector3(0.0, 0.005, 0.012) },
    uGain: { value: new THREE.Vector3(1.03, 1.01, 0.98) },
    uVignette: { value: 0.16 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uTemp;
    uniform float uTint;
    uniform vec3 uLift;
    uniform vec3 uGain;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = max(tex.rgb, vec3(0.0));

      // Subtle color temperature & tint balance
      col.r *= 1.0 + uTemp * 0.55;
      col.b *= 1.0 - uTemp * 0.55;
      col.g *= 1.0 + uTint * 0.35;

      // Lift / Gain grading (shadow tint + highlight gain)
      vec3 lifted = max(col + uLift * (1.0 - clamp(col, 0.0, 1.0)), vec3(0.0));
      col = lifted * uGain;

      // Filmic soft S-curve contrast around mid-grey
      vec3 mid = vec3(0.18);
      col = max((col - mid) * uContrast + mid, vec3(0.0));
      vec3 sCurve = col / (col + vec3(1.0));
      col = mix(col, sCurve * 1.18, 0.12);

      // Luminance-preserving saturation
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = max(mix(vec3(luma), col, uSaturation), vec3(0.0));

      // Subtle optical lens vignette
      vec2 centered = vUv * 2.0 - 1.0;
      float vig = 1.0 - smoothstep(0.68, 1.48, dot(centered, centered)) * uVignette;
      col *= vig;

      gl_FragColor = vec4(col, tex.a);
    }
  `,
};

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly bounceLight: THREE.DirectionalLight;
  public readonly rimLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly carHeadPool: THREE.PointLight;
  public readonly skyClouds: SkyAndClouds;

  private readonly showroomFillLight: THREE.DirectionalLight;
  private readonly showroomTopLight: THREE.PointLight;
  private readonly container: HTMLElement;
  private readonly composer: EffectComposer;
  private readonly gtaoPass: GTAOPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly colorGradePass: ShaderPass;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;

  private quality: GraphicsQuality = 'high';
  private weather: WeatherPreset = 'day';
  private showroomMode = false;
  private currentShadowMapSize = 2048;

  constructor(container: HTMLElement) {
    this.container = container;
    this.scene = new THREE.Scene();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.06, 4400);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Procedural HDR PMREM environment map for crisp metallic paint, carbon, visor & wet asphalt reflections
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    // Hemisphere ambient sky/ground light
    this.hemiLight = new THREE.HemisphereLight('#d4ebff', '#3d4a3a', 1.02);
    this.scene.add(this.hemiLight);

    // Primary sun directional light with tight texel-snapped PCFSoft shadows
    this.sunLight = new THREE.DirectionalLight('#fff5e0', 2.85);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 360;
    this.sunLight.shadow.camera.left = -52;
    this.sunLight.shadow.camera.right = 52;
    this.sunLight.shadow.camera.top = 52;
    this.sunLight.shadow.camera.bottom = -52;
    this.sunLight.shadow.bias = -0.0008;
    this.sunLight.shadow.normalBias = 0.055;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Dynamic bounced global-illumination light simulating tarmac/ground bounce onto underside & sidepods
    this.bounceLight = new THREE.DirectionalLight('#ffe1bd', 0.58);
    this.bounceLight.castShadow = false;
    this.bounceLight.position.set(-18, -16, -15);
    this.scene.add(this.bounceLight);
    this.scene.add(this.bounceLight.target);

    // Studio rim light (boosted in showroom & night mode)
    this.rimLight = new THREE.DirectionalLight('#60d5ff', 0.45);
    this.rimLight.position.set(-40, 22, -50);
    this.scene.add(this.rimLight);

    // Local fill/car light for night race visibility
    this.carHeadPool = new THREE.PointLight('#dcecff', 0, 75, 1.4);
    this.scene.add(this.carHeadPool);

    // Dedicated Showroom photography studio fill lights (active only in showroom mode)
    this.showroomFillLight = new THREE.DirectionalLight('#fff2e0', 0);
    this.showroomFillLight.position.set(-9, 6.5, 10);
    this.scene.add(this.showroomFillLight);

    this.showroomTopLight = new THREE.PointLight('#f5f9ff', 0, 26, 1.35);
    this.showroomTopLight.position.set(0, 7.2, 0.5);
    this.scene.add(this.showroomTopLight);

    // Atmospheric Rayleigh/Mie sky dome, starfield, moon, drifting clouds & showroom pedestal
    this.skyClouds = new SkyAndClouds(this.scene);

    // Post-processing pipeline: RenderPass -> GTAOPass -> UnrealBloomPass -> ColorGrade -> OutputPass
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    const aoW = Math.max(128, Math.floor(width * 0.5));
    const aoH = Math.max(128, Math.floor(height * 0.5));
    this.gtaoPass = new GTAOPass(this.scene, this.camera, aoW, aoH);
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = 0.58;
    this.gtaoPass.updateGtaoMaterial({
      radius: 0.42,
      distanceExponent: 1.75,
      thickness: 1.1,
      scale: 1.12,
      samples: 8,
    });
    this.gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 6,
      samples: 8,
    });
    this.composer.addPass(this.gtaoPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.24, // strength
      0.38, // radius
      0.86, // threshold
    );
    this.composer.addPass(this.bloomPass);

    this.colorGradePass = new ShaderPass(ColorGradingShader);
    this.composer.addPass(this.colorGradePass);

    this.composer.addPass(new OutputPass());

    this.setWeather('day');
    this.setQuality('medium');
    window.addEventListener('resize', this.handleResize);
  }

  private applyColorGrade(cfg: ColorGradeConfig): void {
    const u = this.colorGradePass.uniforms;
    u.uContrast.value = cfg.contrast;
    u.uSaturation.value = cfg.saturation;
    u.uTemp.value = cfg.temp;
    u.uTint.value = cfg.tint;
    (u.uLift.value as THREE.Vector3).set(cfg.lift[0], cfg.lift[1], cfg.lift[2]);
    (u.uGain.value as THREE.Vector3).set(cfg.gain[0], cfg.gain[1], cfg.gain[2]);
    u.uVignette.value = cfg.vignette;
  }

  private rebuildEnvironmentMap(
    topHex: string,
    horizonHex: string,
    groundHex: string,
    accentHex: string,
    sunColorHex: string,
    sunDirVec: [number, number, number],
    sunHdrScale: number,
  ): void {
    const envScene = new THREE.Scene();

    // HDR sky-to-ground gradient dome including realistic ground bounce lower hemisphere
    const domeGeo = new THREE.SphereGeometry(24, 24, 16);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        topColor: { value: new THREE.Color(topHex).multiplyScalar(1.25) },
        horizonColor: { value: new THREE.Color(horizonHex).multiplyScalar(1.18) },
        groundColor: { value: new THREE.Color(groundHex).multiplyScalar(0.75) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 groundColor;
        varying vec3 vPos;
        void main() {
          float y = normalize(vPos).y;
          vec3 col = y >= 0.0
            ? mix(horizonColor, topColor, pow(y, 0.72))
            : mix(horizonColor * 0.62, groundColor, pow(-y, 0.65));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(domeGeo, domeMat));

    // Bright HDR sun disc for crisp specular clearcoat/helmet/wet-asphalt glints
    const sunGeo = new THREE.SphereGeometry(1.7, 12, 10);
    const sunMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(sunColorHex).multiplyScalar(sunHdrScale),
    });
    const sunMesh = new THREE.Mesh(sunGeo, sunMat);
    const sd = new THREE.Vector3(sunDirVec[0], sunDirVec[1], sunDirVec[2]).normalize().multiplyScalar(16);
    sunMesh.position.copy(sd);
    envScene.add(sunMesh);

    // HDR studio softbox panels for sharp glossy bodywork & visor highlight bands
    const panelGeo = new THREE.PlaneGeometry(14, 3);
    const warmMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#fff8ea').multiplyScalar(2.4),
      side: THREE.DoubleSide,
    });
    const coolMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(accentHex).multiplyScalar(2.1),
      side: THREE.DoubleSide,
    });

    const p1 = new THREE.Mesh(panelGeo, warmMat);
    p1.position.set(0, 12, 0);
    p1.rotation.x = Math.PI * 0.5;
    envScene.add(p1);

    const p2 = new THREE.Mesh(panelGeo, coolMat);
    p2.position.set(11, 4.5, -8);
    p2.lookAt(0, 0, 0);
    envScene.add(p2);

    const p3 = new THREE.Mesh(panelGeo, warmMat);
    p3.position.set(-11, 4.5, 8);
    p3.lookAt(0, 0, 0);
    envScene.add(p3);

    const prevEnv = this.envRT;
    this.envRT = this.pmremGenerator.fromScene(envScene, 0.025);
    this.scene.environment = this.envRT.texture;
    if (prevEnv) prevEnv.dispose();
    domeGeo.dispose();
    domeMat.dispose();
    sunGeo.dispose();
    sunMat.dispose();
    panelGeo.dispose();
    warmMat.dispose();
    coolMat.dispose();
  }

  public getQuality(): GraphicsQuality {
    return this.quality;
  }

  public getWeather(): WeatherPreset {
    return this.weather;
  }

  public isShowroomMode(): boolean {
    return this.showroomMode;
  }

  public setShowroomMode(active: boolean): void {
    this.showroomMode = active;
    this.skyClouds.setShowroomMode(active);
    if (active) {
      this.scene.background = new THREE.Color('#101622');
      this.scene.fog = new THREE.Fog('#101622', 24, 78);
      // Warm photography key light
      this.sunLight.color.set('#fff3e0');
      this.sunLight.intensity = 3.1;
      this.sunLight.position.set(9.5, 12.5, 9.5);
      this.sunLight.target.position.set(0, 0.5, 0);
      this.sunLight.target.updateMatrixWorld();
      // Cool studio floor bounce onto chassis underside & aero tunnels
      this.bounceLight.color.set('#c8dff7');
      this.bounceLight.intensity = 0.85;
      this.bounceLight.position.set(0, -10, 4);
      this.bounceLight.target.position.set(0, 0.5, 0);
      this.bounceLight.target.updateMatrixWorld();
      // Soft front-left fill + overhead softbox pool
      this.showroomFillLight.intensity = 1.45;
      this.showroomTopLight.intensity = 34;
      // Crisp cool-silver edge rim light
      this.rimLight.color.set('#93c5fd');
      this.rimLight.intensity = 1.35;
      this.rimLight.position.set(-8, 6, -10);
      this.hemiLight.color.set('#e2eeff');
      this.hemiLight.groundColor.set('#283344');
      this.hemiLight.intensity = 1.35;
      this.carHeadPool.intensity = 0;
      this.renderer.toneMappingExposure = 1.24;
      this.scene.environmentIntensity = 1.35;
      this.bloomPass.strength = 0.16;
      this.bloomPass.threshold = 0.96;
      this.applyColorGrade(SHOWROOM_GRADE);
      this.rebuildEnvironmentMap('#4f6d91', '#2c4059', '#1e2736', '#99c4e8', '#fff5e0', [9.5, 12.5, 9.5], 3.2);
    } else {
      this.showroomFillLight.intensity = 0;
      this.showroomTopLight.intensity = 0;
      this.rimLight.position.set(-40, 22, -50);
      this.bloomPass.threshold = 0.86;
      this.setWeather(this.weather);
    }
  }

  public setWeather(preset: WeatherPreset): void {
    this.weather = preset;
    this.skyClouds.setWeather(preset);
    if (this.showroomMode) return;
    const cfg = WEATHER_CONFIGS[preset];
    this.scene.background = new THREE.Color(cfg.skyHorizon);
    this.scene.fog = new THREE.Fog(cfg.fogColor, cfg.fogNear, cfg.fogFar);

    this.sunLight.color.set(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity;
    this.bounceLight.color.set(cfg.bounceColor);
    this.bounceLight.intensity = cfg.bounceIntensity;
    this.hemiLight.color.set(cfg.hemiSky);
    this.hemiLight.groundColor.set(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;
    this.rimLight.color.set(preset === 'sunset' ? '#ff9d52' : '#60d5ff');
    this.rimLight.intensity = preset === 'night' ? 0.65 : preset === 'sunset' ? 0.55 : 0.38;
    this.carHeadPool.intensity = preset === 'night' ? 5.5 : 0;
    this.renderer.toneMappingExposure = cfg.exposure;
    this.scene.environmentIntensity = cfg.envIntensity;
    this.bloomPass.strength = preset === 'night' ? 0.24 : preset === 'sunset' ? 0.3 : 0.24;
    this.bloomPass.threshold = preset === 'night' ? 0.92 : 0.86;
    this.applyColorGrade(cfg.grade);

    const sunHdr = preset === 'day' || preset === 'sunset' ? 5.5 : 1.8;
    this.rebuildEnvironmentMap(
      cfg.skyTop,
      cfg.skyHorizon,
      cfg.hemiGround,
      preset === 'sunset' ? '#ff9d52' : preset === 'night' ? '#38bdf8' : preset === 'rain' ? '#a7b8cc' : '#e6f4ff',
      cfg.sunColor,
      cfg.sunPos,
      sunHdr,
    );
  }

  public setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    this.skyClouds.setQuality(quality);
    const dpr = window.devicePixelRatio || 1;
    if (quality === 'low') {
      this.renderer.setPixelRatio(Math.min(dpr, 1.0));
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      this.gtaoPass.enabled = false;
      this.bloomPass.enabled = false;
      this.colorGradePass.enabled = true;
    } else if (quality === 'medium') {
      this.renderer.setPixelRatio(Math.min(dpr, 1.5));
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.currentShadowMapSize = 2048;
      this.sunLight.shadow.mapSize.set(2048, 2048);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      this.gtaoPass.enabled = true;
      this.gtaoPass.blendIntensity = 0.52;
      this.gtaoPass.updateGtaoMaterial({
        radius: 0.42,
        distanceExponent: 1.75,
        thickness: 1.1,
        scale: 1.12,
        samples: 6,
      });
      this.bloomPass.enabled = true;
      this.colorGradePass.enabled = true;
    } else {
      this.renderer.setPixelRatio(Math.min(dpr, 2.0));
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      const cap = this.renderer.capabilities.maxTextureSize || 2048;
      const mapSize = cap >= 4096 ? 4096 : 2048;
      this.currentShadowMapSize = mapSize;
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      this.gtaoPass.enabled = true;
      this.gtaoPass.blendIntensity = 0.65;
      this.gtaoPass.updateGtaoMaterial({
        radius: 0.42,
        distanceExponent: 1.75,
        thickness: 1.1,
        scale: 1.12,
        samples: 10,
      });
      this.bloomPass.enabled = true;
      this.colorGradePass.enabled = true;
    }
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.composer.setSize(w, h);
    this.gtaoPass.setSize(Math.max(128, Math.floor(w * 0.5)), Math.max(128, Math.floor(h * 0.5)));
  }

  public update(dt: number, carPos?: { x: number; y: number; z: number }): void {
    this.skyClouds.update(dt, carPos);
    if (carPos && !this.showroomMode) {
      this.followShadowTarget(carPos.x, carPos.y, carPos.z);
    }
  }

  public followShadowTarget(x: number, y: number, z: number): void {
    if (this.showroomMode) return;
    const cfg = WEATHER_CONFIGS[this.weather];

    // Texel-snap shadow frustum center to eliminate shadow edge swimming at high speed
    const texelSize = 104 / Math.max(512, this.currentShadowMapSize);
    const snapX = Math.floor(x / texelSize) * texelSize;
    const snapZ = Math.floor(z / texelSize) * texelSize;

    this.sunLight.position.set(snapX + cfg.sunPos[0], y + cfg.sunPos[1], snapZ + cfg.sunPos[2]);
    this.sunLight.target.position.set(snapX, y, snapZ);
    this.sunLight.target.updateMatrixWorld();

    // Upward dynamic ground bounce illuminating undersides, sidepods & diffuser
    this.bounceLight.position.set(
      x - cfg.sunPos[0] * 0.18,
      y - 16,
      z - cfg.sunPos[2] * 0.18,
    );
    this.bounceLight.target.position.set(x, y, z);
    this.bounceLight.target.updateMatrixWorld();

    this.carHeadPool.position.set(x, y + 7.2, z);
  }

  public render(): void {
    if (this.quality === 'low') {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }
  }

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.skyClouds.dispose();
    this.envRT?.dispose();
    this.pmremGenerator.dispose();
    this.gtaoPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private readonly handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.gtaoPass.setSize(Math.max(128, Math.floor(w * 0.5)), Math.max(128, Math.floor(h * 0.5)));
    this.bloomPass.resolution.set(w, h);
  };
}
