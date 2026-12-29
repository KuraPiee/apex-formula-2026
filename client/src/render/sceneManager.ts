import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SkyAndClouds } from './skyClouds.js';

export type GraphicsQuality = 'low' | 'medium' | 'high';
export type WeatherPreset = 'day' | 'sunset' | 'night' | 'rain';

interface WeatherConfig {
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  exposure: number;
  fogNear: number;
  fogFar: number;
}

const WEATHER_CONFIGS: Record<WeatherPreset, WeatherConfig> = {
  day: {
    skyTop: '#13448a',
    skyHorizon: '#b8d7f5',
    fogColor: '#b8d4ee',
    sunColor: '#fff5e0',
    sunIntensity: 2.85,
    sunPos: [108, 144, 86],
    hemiSky: '#d4ebff',
    hemiGround: '#3d4a3a',
    hemiIntensity: 1.02,
    exposure: 1.08,
    fogNear: 420,
    fogFar: 2650,
  },
  sunset: {
    skyTop: '#171f4a',
    skyHorizon: '#f08242',
    fogColor: '#d6835c',
    sunColor: '#ffc073',
    sunIntensity: 2.65,
    sunPos: [162, 34, 112],
    hemiSky: '#ffd3a8',
    hemiGround: '#2f2533',
    hemiIntensity: 0.82,
    exposure: 1.05,
    fogNear: 340,
    fogFar: 2200,
  },
  night: {
    skyTop: '#02050d',
    skyHorizon: '#0d1a33',
    fogColor: '#0b1224',
    sunColor: '#a6c8ff',
    sunIntensity: 0.72,
    sunPos: [-92, 152, -90],
    hemiSky: '#243d63',
    hemiGround: '#111520',
    hemiIntensity: 0.58,
    exposure: 1.08,
    fogNear: 260,
    fogFar: 1750,
  },
  rain: {
    skyTop: '#202935',
    skyHorizon: '#6d7987',
    fogColor: '#657280',
    sunColor: '#d4e2f2',
    sunIntensity: 1.22,
    sunPos: [60, 170, 80],
    hemiSky: '#98a7b8',
    hemiGround: '#2a3036',
    hemiIntensity: 0.95,
    exposure: 1.06,
    fogNear: 180,
    fogFar: 1380,
  },
};

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly rimLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly carHeadPool: THREE.PointLight;
  public readonly skyClouds: SkyAndClouds;

  private readonly showroomFillLight: THREE.DirectionalLight;
  private readonly showroomTopLight: THREE.PointLight;
  private readonly container: HTMLElement;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;

  private quality: GraphicsQuality = 'high';
  private weather: WeatherPreset = 'day';
  private showroomMode = false;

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

    // Procedural PMREM environment map for crisp metallic paint, carbon, visor & wet asphalt reflections
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    // Lights
    this.hemiLight = new THREE.HemisphereLight('#d4ebff', '#3d4a3a', 1.02);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff5e0', 2.85);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 480;
    this.sunLight.shadow.camera.left = -65;
    this.sunLight.shadow.camera.right = 65;
    this.sunLight.shadow.camera.top = 65;
    this.sunLight.shadow.camera.bottom = -65;
    this.sunLight.shadow.bias = -0.0004;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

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

    // Atmospheric shader sky dome, starfield, moon, volumetric-style drifting clouds & showroom pedestal
    this.skyClouds = new SkyAndClouds(this.scene);

    // Post-processing pipeline (RenderPass -> UnrealBloom -> OutputPass)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.26, // strength
      0.38, // radius
      0.86, // threshold
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.setWeather('day');
    this.setQuality('medium');
    window.addEventListener('resize', this.handleResize);
  }

  private rebuildEnvironmentMap(topHex: string, horizonHex: string, accentHex: string): void {
    const envScene = new THREE.Scene();
    const domeGeo = new THREE.SphereGeometry(20, 16, 12);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        topColor: { value: new THREE.Color(topHex) },
        horizonColor: { value: new THREE.Color(horizonHex) },
      },
      vertexShader: `
        varying vec3 vPos;
        void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        varying vec3 vPos;
        void main() {
          float h = clamp(normalize(vPos).y * 0.5 + 0.5, 0.0, 1.0);
          gl_FragColor = vec4(mix(horizonColor * 0.58, topColor, pow(h, 1.15)), 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(domeGeo, domeMat));

    // Studio softbox panels for crisp specular car bodywork & wet asphalt streaks
    const panelGeo = new THREE.PlaneGeometry(14, 3);
    const warmMat = new THREE.MeshBasicMaterial({ color: '#fff8ea', side: THREE.DoubleSide });
    const coolMat = new THREE.MeshBasicMaterial({ color: accentHex, side: THREE.DoubleSide });

    const p1 = new THREE.Mesh(panelGeo, warmMat);
    p1.position.set(0, 11, 0);
    p1.rotation.x = Math.PI * 0.5;
    envScene.add(p1);

    const p2 = new THREE.Mesh(panelGeo, coolMat);
    p2.position.set(10, 4, -8);
    p2.lookAt(0, 0, 0);
    envScene.add(p2);

    const p3 = new THREE.Mesh(panelGeo, warmMat);
    p3.position.set(-10, 4, 8);
    p3.lookAt(0, 0, 0);
    envScene.add(p3);

    const prevEnv = this.envRT;
    this.envRT = this.pmremGenerator.fromScene(envScene, 0.03);
    this.scene.environment = this.envRT.texture;
    if (prevEnv) prevEnv.dispose();
    domeGeo.dispose();
    domeMat.dispose();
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
      // Soft front-left fill + overhead softbox pool so metallic paint & carbon weave gleam
      this.showroomFillLight.intensity = 1.45;
      this.showroomTopLight.intensity = 34;
      // Crisp cool-silver edge rim light (no harsh neon glare)
      this.rimLight.color.set('#93c5fd');
      this.rimLight.intensity = 1.35;
      this.rimLight.position.set(-8, 6, -10);
      this.hemiLight.color.set('#e2eeff');
      this.hemiLight.groundColor.set('#283344');
      this.hemiLight.intensity = 1.35;
      this.carHeadPool.intensity = 0;
      this.renderer.toneMappingExposure = 1.24;
      this.bloomPass.strength = 0.16;
      this.bloomPass.threshold = 0.96;
      this.rebuildEnvironmentMap('#4f6d91', '#2c4059', '#99c4e8');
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
    this.hemiLight.color.set(cfg.hemiSky);
    this.hemiLight.groundColor.set(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;
    this.rimLight.color.set(preset === 'sunset' ? '#ff9d52' : '#60d5ff');
    this.rimLight.intensity = preset === 'night' ? 0.65 : preset === 'sunset' ? 0.55 : 0.38;
    this.carHeadPool.intensity = preset === 'night' ? 5.5 : 0;
    this.renderer.toneMappingExposure = cfg.exposure;
    this.bloomPass.strength = preset === 'night' ? 0.22 : preset === 'sunset' ? 0.3 : 0.22;
    this.bloomPass.threshold = preset === 'night' ? 0.94 : 0.86;

    this.rebuildEnvironmentMap(
      cfg.skyTop,
      cfg.skyHorizon,
      preset === 'sunset' ? '#ff9d52' : preset === 'night' ? '#38bdf8' : preset === 'rain' ? '#a7b8cc' : '#e6f4ff',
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
      this.bloomPass.enabled = false;
    } else if (quality === 'medium') {
      this.renderer.setPixelRatio(Math.min(dpr, 1.5));
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      this.bloomPass.enabled = true;
    } else {
      this.renderer.setPixelRatio(Math.min(dpr, 2.0));
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(2048, 2048);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      this.bloomPass.enabled = true;
    }
    this.composer.setSize(
      this.container.clientWidth || window.innerWidth,
      this.container.clientHeight || window.innerHeight,
    );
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
    this.sunLight.position.set(x + cfg.sunPos[0], y + cfg.sunPos[1], z + cfg.sunPos[2]);
    this.sunLight.target.position.set(x, y, z);
    this.sunLight.target.updateMatrixWorld();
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
    this.bloomPass.resolution.set(w, h);
  };
}
