import {
  type AeroZone,
  CAR_SETUP_PRESETS,
  type CarSetupConfig,
  type CarSetupPresetId,
  CIRCUIT_HORIZONTAL_SCALE,
  type CircuitBiome,
  DEFAULT_CAR_SETUP,
  FICTIONAL_TEAMS,
  type GeoJsonCircuitCollection,
  type GeoJsonCircuitFeature,
  type TeamSpec,
  VEHICLE_CLASSES,
  type VehicleClassId,
  buildCircuitFromGeoJson,
  clampCarSetup,
  getCircuitProfile,
} from '@apex/shared';
import type { InputManager } from '../input/inputManager.js';
import {
  ACTION_LABELS_TR,
  BINDABLE_ACTIONS,
  type BindableAction,
  formatKeyCode,
} from '../input/keyBindings.js';
import {
  type AuthSession,
  getSavedAuthSession,
  loginAccount,
  logoutAccount,
  registerAccount,
} from '../net/authClient.js';
import {
  type LeaderboardEntry,
  fetchLeaderboard,
  getSavedNickname,
  saveNickname,
} from '../net/leaderboardClient.js';
import type { MultiplayerClient, RoomStateSnapshot } from '../net/multiplayerClient.js';
import { AI_DIFFICULTY_LABELS_TR, type AiDifficulty } from '../race/aiDriver.js';
import type { ChampionshipManager } from '../race/championshipManager.js';
import {
  type PenaltyLogEntry,
  SESSION_MODE_LABELS_TR,
  type SessionMode,
  type StandingEntry,
  formatLapTime,
} from '../race/raceManager.js';
import type { TireCompound } from '../render/proceduralCarMesh.js';
import type { GraphicsQuality, WeatherPreset } from '../render/sceneManager.js';
import {
  USER_PREFS_STORAGE_KEY,
  type UserPrefs,
  applyRemotePrefs,
  loadUserPrefs,
  saveUserPrefs,
} from './userPrefs.js';

export interface RaceLaunchConfig {
  feature: GeoJsonCircuitFeature;
  circuitId: string;
  vehicleClass: VehicleClassId;
  team: TeamSpec;
  tireCompound: TireCompound;
  weather: WeatherPreset;
  sessionMode: SessionMode;
  lapCount: number;
  aiDifficulty: AiDifficulty;
  aiCount?: number;
  collisionsEnabled?: boolean;
  damageEnabled?: boolean;
  penaltiesEnabled?: boolean;
  tireWearEnabled?: boolean;
  quality: GraphicsQuality;
  masterVolume: number;
  isMultiplayer?: boolean;
  isChampionship?: boolean;
  setup?: CarSetupConfig;
}

export interface MainMenuCallbacks {
  onSelectVehicleClass: (classId: VehicleClassId) => void;
  onSelectTeam: (team: TeamSpec) => void;
  onSelectTireCompound: (compound: TireCompound) => void;
  onChangeSetup: (setup: CarSetupConfig) => void;
  onSelectQuality: (quality: GraphicsQuality) => void;
  onChangeVolume: (volume: number) => void;
  onToggleRadio: (enabled: boolean) => void;
  onToggleTouch: (enabled: boolean) => void;
  onApplyPrefs?: (prefs: UserPrefs) => void;
  onStartRace: (config: RaceLaunchConfig) => void;
  onResume: () => void;
  onRestart: () => void;
  onStartReplay: () => void;
  onReturnToMenu: () => void;
}

interface CircuitPreviewGeometry {
  svgPath: string;
  startPoint: { x: number; y: number };
  aeroPaths: string[];
  sectorTicks: Array<{ label: string; x: number; y: number }>;
}

interface CircuitListEntry {
  feature: GeoJsonCircuitFeature;
  id: string;
  nameTr: string;
  countryTr: string;
  biome: CircuitBiome;
  lengthMeters: number;
  turns: number;
  featured: boolean;
  recommendedWeather: WeatherPreset;
}

const BIOME_LABELS_TR: Record<CircuitBiome, string> = {
  park: 'Park',
  mountain: 'Dağ',
  city: 'Şehir',
  desert: 'Çöl',
  coastal: 'Sahil',
};

const WEATHER_LABELS_TR: Record<WeatherPreset, string> = {
  day: 'Gündüz',
  sunset: 'Gün Batımı',
  night: 'Gece',
  rain: 'Yağmur',
};

function mapPoint(
  x: number,
  z: number,
  minX: number,
  minZ: number,
  maxSpan: number,
  offX: number,
  offZ: number,
): { x: number; y: number } {
  return {
    x: 8 + ((x - minX + offX) / maxSpan) * 84,
    y: 8 + ((z - minZ + offZ) / maxSpan) * 84,
  };
}

const DEFAULT_SERVER_URL =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'ws://localhost:2567'
    : 'wss://apex-formula-2026-server.onrender.com';

type MenuTab = 'yaris' | 'pistler' | 'garaj' | 'sampiyona' | 'siralama' | 'coklu' | 'ayarlar';
type WizardMode = 'none' | 'solo' | 'coop_host';

const SETUP_STORAGE_PREFIX = 'apex26_setup_';

export class MainMenu {
  private readonly menuRoot: HTMLElement;
  private readonly pauseRoot: HTMLElement;
  private readonly finishRoot: HTMLElement;
  private readonly inputManager: InputManager;
  private readonly mpClient: MultiplayerClient;
  private readonly champManager: ChampionshipManager;
  private readonly callbacks: MainMenuCallbacks;

  private circuits: CircuitListEntry[] = [];
  private readonly previewCache = new Map<string, CircuitPreviewGeometry>();
  private activeTab: MenuTab = 'yaris';
  private wizardMode: WizardMode = 'none';
  private wizardStep: 1 | 2 | 3 = 1;
  private searchQuery = '';

  // Auth / Account state
  private authSession: AuthSession | null = null;
  private collisionsEnabled = true;
  private damageEnabled = true;
  private penaltiesEnabled = true;
  private tireWearEnabled = true;
  private wizardHostAiEnabled = true;
  private wizardHostAiCount = 4;

  private selectedCircuitId = 'tr-2005';
  private selectedVehicleClass: VehicleClassId = 'af26';
  private selectedTeam: TeamSpec;
  private selectedTireCompound: TireCompound = 'soft';
  private selectedWeather: WeatherPreset = 'sunset';
  private selectedSession: SessionMode = 'race';
  private selectedLapCount = 3;
  private selectedDifficulty: AiDifficulty = 'normal';
  private selectedQuality: GraphicsQuality;
  private masterVolume = 0.7;
  private readonly hadSavedPrefs: boolean;

  // Nickname & Leaderboard state
  private nickname: string;
  private nickModalEl!: HTMLElement;
  private nickPillBtnEl!: HTMLButtonElement;
  private lbCircuitId = 'tr-2005';
  private lbVehicleClass: VehicleClassId = 'af26';
  private lbEntries: LeaderboardEntry[] = [];
  private lbSource: 'server' | 'local' = 'local';
  private lbLoading = false;

  // Car Setup, Radio & Touch state
  private radioEnabled = true;
  private touchEnabled = false;

  // Custom key rebinding capture state
  private listeningAction: BindableAction | null = null;
  private keyCaptureHandler: ((ev: KeyboardEvent) => void) | null = null;

  // Multiplayer form state
  private mpPlayerName = 'Pilot';
  private mpServerUrl = DEFAULT_SERVER_URL;
  private mpJoinCode = '';
  private mpStatusText = '';
  private mpStatusOk = false;
  private mpBusy = false;
  private mpSnapshot: RoomStateSnapshot | null = null;
  private mpReady = false;
  private mpLastAiCount = 4;

  private stageEl!: HTMLElement;
  private wizardBarEl!: HTMLElement;
  private footerEl!: HTMLElement;
  private circuitCountEl!: HTMLElement;
  private deviceRefreshTimer: number | null = null;

  constructor(
    menuRoot: HTMLElement,
    pauseRoot: HTMLElement,
    finishRoot: HTMLElement,
    inputManager: InputManager,
    mpClient: MultiplayerClient,
    champManager: ChampionshipManager,
    callbacks: MainMenuCallbacks,
    initialTeam: TeamSpec,
    initialQuality: GraphicsQuality,
    initialVolume = 0.7,
    initialTouchEnabled = false,
  ) {
    this.menuRoot = menuRoot;
    this.pauseRoot = pauseRoot;
    this.finishRoot = finishRoot;
    this.inputManager = inputManager;
    this.mpClient = mpClient;
    this.champManager = champManager;
    this.callbacks = callbacks;
    this.selectedTeam = initialTeam;
    const prefs = loadUserPrefs();
    let hasPrefs = false;
    try {
      hasPrefs = Boolean(localStorage.getItem(USER_PREFS_STORAGE_KEY));
    } catch {
      hasPrefs = false;
    }
    this.hadSavedPrefs = hasPrefs;

    this.selectedCircuitId = prefs.circuitId;
    this.lbCircuitId = prefs.circuitId;
    this.selectedVehicleClass =
      VEHICLE_CLASSES.some((v) => v.id === prefs.vehicleClass) ? prefs.vehicleClass : 'af26';
    this.lbVehicleClass = this.selectedVehicleClass;
    this.selectedTireCompound = prefs.tireCompound;
    this.selectedWeather = prefs.weather;
    this.selectedSession = prefs.sessionMode;
    this.selectedLapCount = prefs.raceLaps;
    this.selectedDifficulty = prefs.aiDifficulty;
    this.selectedQuality = hasPrefs ? prefs.graphicsQuality : initialQuality;
    this.masterVolume = hasPrefs ? prefs.masterVolume : initialVolume;
    this.radioEnabled = prefs.radioEnabled;
    this.touchEnabled = hasPrefs ? prefs.touchEnabled : initialTouchEnabled;
    this.collisionsEnabled = prefs.collisionsEnabled;
    this.damageEnabled = prefs.damageEnabled;
    this.penaltiesEnabled = prefs.penaltiesEnabled;
    this.tireWearEnabled = prefs.tireWearEnabled;
    this.mpServerUrl = prefs.customServerUrl ?? DEFAULT_SERVER_URL;
    this.authSession = getSavedAuthSession();
    this.nickname = this.authSession?.nickname ?? getSavedNickname() ?? 'Pilot';
    this.mpPlayerName = this.nickname;

    this.mpClient.onStateChange((snap) => {
      this.mpSnapshot = snap;
      if (
        VEHICLE_CLASSES.some((v) => v.id === snap.vehicleClass) &&
        this.selectedVehicleClass !== snap.vehicleClass
      ) {
        this.selectedVehicleClass = snap.vehicleClass as VehicleClassId;
        this.callbacks.onSelectVehicleClass(this.selectedVehicleClass);
      }
      if (this.activeTab === 'coklu' && !this.menuRoot.classList.contains('hidden')) {
        this.renderMultiplayerTab();
      }
    });
    this.mpClient.onDisconnected((reason) => {
      this.mpSnapshot = null;
      this.mpReady = false;
      this.mpStatusText = `Bağlantı kesildi: ${reason}`;
      this.mpStatusOk = false;
      if (this.activeTab === 'coklu' && !this.menuRoot.classList.contains('hidden')) {
        this.renderMultiplayerTab();
      }
    });

    this.buildMenuShell();
    this.buildPauseDom();
  }

  public async loadCircuits(): Promise<void> {
    const resp = await fetch(`${import.meta.env.BASE_URL}data/circuits.geojson`);
    if (!resp.ok) {
      throw new Error(`circuits.geojson yüklenemedi (HTTP ${resp.status})`);
    }
    const data = (await resp.json()) as GeoJsonCircuitCollection;

    const entries: CircuitListEntry[] = data.features.map((f) => {
      const p = f.properties;
      const profile = getCircuitProfile(p.id, p.Name, p.Location);
      const scaledLen = Math.round((p.length ?? 5000) * CIRCUIT_HORIZONTAL_SCALE);
      return {
        feature: f,
        id: p.id,
        nameTr: profile.displayNameTr,
        countryTr: profile.countryTr,
        biome: profile.biome,
        lengthMeters: scaledLen,
        turns: profile.turnsApprox,
        featured: Boolean(profile.featured),
        recommendedWeather: profile.recommendedWeather,
      };
    });

    entries.sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return a.nameTr.localeCompare(b.nameTr, 'tr');
    });

    this.circuits = entries;
    const savedCircuit = entries.find((c) => c.id === this.selectedCircuitId);
    const defaultCircuit =
      savedCircuit ??
      entries.find((c) => c.id === 'tr-2005') ??
      entries.find((c) => c.id === 'it-1922') ??
      entries[0];
    if (defaultCircuit) {
      this.selectedCircuitId = defaultCircuit.id;
      this.lbCircuitId = defaultCircuit.id;
      if (!this.hadSavedPrefs || !savedCircuit) {
        this.selectedWeather = defaultCircuit.recommendedWeather;
      }
    }

    this.circuitCountEl.textContent = String(this.circuits.length);
    this.renderView();
  }

  public getNickname(): string {
    return this.nickname;
  }

  public applyAuthSession(session: AuthSession | null): void {
    this.authSession = session;
    if (session) {
      this.nickname = session.nickname;
      this.mpPlayerName = session.nickname;
      saveNickname(session.nickname);
      if (session.prefs) {
        const merged = applyRemotePrefs(session.prefs);
        this.applyPrefsInternal(merged);
        this.callbacks.onApplyPrefs?.(merged);
      }
    }
    this.syncNickBadge();
    if (!this.menuRoot.classList.contains('hidden')) {
      this.renderView();
    }
  }

  private applyPrefsInternal(prefs: UserPrefs): void {
    this.selectedCircuitId = prefs.circuitId;
    this.lbCircuitId = prefs.circuitId;
    this.selectedVehicleClass = VEHICLE_CLASSES.some((v) => v.id === prefs.vehicleClass)
      ? prefs.vehicleClass
      : 'af26';
    this.lbVehicleClass = this.selectedVehicleClass;
    this.selectedTireCompound = prefs.tireCompound;
    this.selectedWeather = prefs.weather;
    this.selectedSession = prefs.sessionMode;
    this.selectedLapCount = prefs.raceLaps;
    this.selectedDifficulty = prefs.aiDifficulty;
    this.selectedQuality = prefs.graphicsQuality;
    this.masterVolume = prefs.masterVolume;
    this.radioEnabled = prefs.radioEnabled;
    this.touchEnabled = prefs.touchEnabled;
    this.collisionsEnabled = prefs.collisionsEnabled;
    this.damageEnabled = prefs.damageEnabled;
    this.penaltiesEnabled = prefs.penaltiesEnabled;
    this.tireWearEnabled = prefs.tireWearEnabled;
    const foundTeam = FICTIONAL_TEAMS.find((t) => t.id === prefs.teamId);
    if (foundTeam) this.selectedTeam = foundTeam;
    if (prefs.customServerUrl) this.mpServerUrl = prefs.customServerUrl;
  }

  private syncNickBadge(): void {
    const lbl = this.menuRoot.querySelector('#pilot-nick-label');
    if (this.authSession) {
      if (lbl) lbl.textContent = this.authSession.nickname;
      this.nickPillBtnEl?.classList.remove('logged-out');
    } else {
      if (lbl) lbl.textContent = 'GİRİŞ / KAYIT';
      this.nickPillBtnEl?.classList.add('logged-out');
    }
  }

  public getServerUrl(): string {
    return this.mpServerUrl.trim() || DEFAULT_SERVER_URL;
  }

  public getCircuitFeatureById(id: string): GeoJsonCircuitFeature | undefined {
    return this.circuits.find((c) => c.id === id)?.feature;
  }

  public getDefaultFeature(): GeoJsonCircuitFeature | null {
    return this.getSelectedCircuit()?.feature ?? this.circuits[0]?.feature ?? null;
  }

  public getSetupForCircuit(circuitId: string): CarSetupConfig {
    try {
      const raw = localStorage.getItem(`${SETUP_STORAGE_PREFIX}${circuitId}`);
      if (raw) return clampCarSetup(JSON.parse(raw) as Partial<CarSetupConfig>);
    } catch {
      // ignore
    }
    return { ...DEFAULT_CAR_SETUP };
  }

  private saveSetupForCircuit(circuitId: string, setup: CarSetupConfig): void {
    try {
      localStorage.setItem(`${SETUP_STORAGE_PREFIX}${circuitId}`, JSON.stringify(setup));
    } catch {
      // ignore
    }
    this.callbacks.onChangeSetup(setup);
  }

  public getSelectedConfig(): RaceLaunchConfig | null {
    const c = this.getSelectedCircuit();
    if (!c) return null;
    return {
      feature: c.feature,
      circuitId: c.id,
      vehicleClass: this.selectedVehicleClass,
      team: this.selectedTeam,
      tireCompound: this.selectedTireCompound,
      weather: this.selectedWeather,
      sessionMode: this.selectedSession,
      lapCount: this.selectedLapCount,
      aiDifficulty: this.selectedDifficulty,
      quality: this.selectedQuality,
      masterVolume: this.masterVolume,
      collisionsEnabled: this.collisionsEnabled,
      damageEnabled: this.damageEnabled,
      penaltiesEnabled: this.penaltiesEnabled,
      tireWearEnabled: this.tireWearEnabled,
      setup: this.getSetupForCircuit(c.id),
    };
  }

  public showMenu(): void {
    this.pauseRoot.classList.add('hidden');
    this.finishRoot.classList.add('hidden');
    this.cancelKeyCapture();
    this.activeTab = 'yaris';
    this.wizardMode = 'none';
    this.wizardStep = 1;
    this.syncTabButtons();
    this.syncNickBadge();
    this.menuRoot.classList.remove('hidden');
    this.renderView();

    if (this.deviceRefreshTimer === null) {
      this.deviceRefreshTimer = window.setInterval(() => {
        const el = this.menuRoot.querySelector('#ms-pad-status');
        if (el) {
          const pad = this.inputManager.getConnectedGamepadName();
          el.textContent = pad
            ? `Bağlı kontrolcü: ${pad}`
            : 'Klavye hazır • Gamepad veya direksiyon bağlı değil.';
        }
      }, 1200);
    }
  }

  public hideMenu(): void {
    this.cancelKeyCapture();
    this.menuRoot.classList.add('hidden');
    if (this.deviceRefreshTimer !== null) {
      window.clearInterval(this.deviceRefreshTimer);
      this.deviceRefreshTimer = null;
    }
  }

  public setPaused(paused: boolean, subtitle?: string, canReplay = false): void {
    if (paused) {
      const sub = this.pauseRoot.querySelector('#pause-subtitle');
      if (sub && subtitle) sub.textContent = subtitle;
      const repBtn = this.pauseRoot.querySelector<HTMLButtonElement>('#pause-replay-btn');
      if (repBtn) repBtn.disabled = !canReplay;
      const vol = this.pauseRoot.querySelector<HTMLInputElement>('#pause-vol-slider');
      if (vol) vol.value = String(this.masterVolume);
      const volTxt = this.pauseRoot.querySelector('#pause-vol-pct');
      if (volTxt) volTxt.textContent = `%${Math.round(this.masterVolume * 100)}`;
      this.syncPauseAssistButtons();
      this.pauseRoot.classList.remove('hidden');
    } else {
      this.pauseRoot.classList.add('hidden');
    }
  }

  public showFinishSummary(
    circuitName: string,
    standings: StandingEntry[],
    bestLapSec: number | null,
    totalTimeSec: number,
    penaltyLog: readonly PenaltyLogEntry[] = [],
  ): void {
    const playerStanding = standings.find((s) => s.isPlayer);
    const penaltyHtml =
      penaltyLog.length > 0
        ? `<div style="margin-top:8px;padding:8px 10px;background:rgba(225,6,0,0.12);border-left:3px solid #e10600;font-size:11px;color:#fecaca;">
            <b>Komiserler Kurulu Cezaları:</b> ${penaltyLog
              .map((p) => `Tur ${p.lap}: +${p.seconds}s (${p.reason})`)
              .join(' • ')}
          </div>`
        : '';
    const rows = standings
      .map(
        (s) => `
      <tr class="${s.isPlayer ? 'player-row' : ''}">
        <td>P${s.position}</td>
        <td><span style="display:inline-block;width:4px;height:12px;background:${s.teamColor};transform:skewX(-12deg);margin-right:8px;vertical-align:middle;"></span>${s.name}${s.dnf ? ' <span style="color:#ef4444;font-size:10px;font-weight:900;">DNF</span>' : ''}${s.penaltiesSec > 0 ? ` <span style="color:#ef4444;font-size:10px;font-weight:800;">+${s.penaltiesSec}s</span>` : ''}</td>
        <td>${s.teamName}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;${s.dnf ? 'color:#ef4444;font-weight:900;' : ''}">${s.dnf ? 'DNF' : s.gapText}</td>
      </tr>`,
      )
      .join('');

    const titleText = playerStanding?.dnf ? 'YARIŞ DIŞI (DNF)' : 'YARIŞ SONUCU';
    const subStatus = playerStanding?.dnf
      ? `DNF${playerStanding.dnfReason ? ` (${playerStanding.dnfReason})` : ''}`
      : `P${playerStanding?.position ?? 1}`;
    this.finishRoot.innerHTML = `
      <div class="finish-card">
        <div>
          <div class="finish-title" ${playerStanding?.dnf ? 'style="color:#ef4444;"' : ''}>${titleText}</div>
          <div class="finish-sub">${circuitName} • ${subStatus} • EN İYİ ${formatLapTime(bestLapSec)} • TOPLAM ${formatLapTime(totalTimeSec)}</div>
        </div>
        <table class="finish-table">
          <thead>
            <tr><th>Sıra</th><th>Pilot</th><th>Takım</th><th style="text-align:right;">Fark</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        ${penaltyHtml}
        <div class="finish-actions">
          <button class="pause-btn" id="finish-replay-btn">TEKRAR İZLE (REPLAY)</button>
          <button class="pause-btn primary" id="finish-restart-btn">Yeniden Başlat</button>
          <button class="pause-btn" id="finish-menu-btn">Ana Menü</button>
        </div>
      </div>
    `;

    this.finishRoot.querySelector('#finish-replay-btn')!.addEventListener('click', () => {
      this.finishRoot.classList.add('hidden');
      this.callbacks.onStartReplay();
    });
    this.finishRoot.querySelector('#finish-restart-btn')!.addEventListener('click', () => {
      this.finishRoot.classList.add('hidden');
      this.callbacks.onRestart();
    });
    this.finishRoot.querySelector('#finish-menu-btn')!.addEventListener('click', () => {
      this.finishRoot.classList.add('hidden');
      this.callbacks.onReturnToMenu();
    });

    this.finishRoot.classList.remove('hidden');
  }

  public hideFinishSummary(): void {
    this.finishRoot.classList.add('hidden');
  }

  private getSelectedCircuit(): CircuitListEntry | undefined {
    return this.circuits.find((c) => c.id === this.selectedCircuitId) ?? this.circuits[0];
  }

  private getVehicleClassMeta(id: VehicleClassId) {
    return VEHICLE_CLASSES.find((v) => v.id === id) ?? VEHICLE_CLASSES[0];
  }

  private getPreviewGeometry(entry: CircuitListEntry): CircuitPreviewGeometry {
    const cached = this.previewCache.get(entry.id);
    if (cached) return cached;

    const built = buildCircuitFromGeoJson(entry.feature, 12);
    const b = built.bounds;
    const spanX = Math.max(b.maxX - b.minX, 1);
    const spanZ = Math.max(b.maxZ - b.minZ, 1);
    const maxSpan = Math.max(spanX, spanZ);
    const offX = (maxSpan - spanX) * 0.5;
    const offZ = (maxSpan - spanZ) * 0.5;

    const samples = built.samples;
    const n = samples.length;
    const step = Math.max(1, Math.floor(n / 180));
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < n; i += step) {
      pts.push(mapPoint(samples[i].pos.x, samples[i].pos.z, b.minX, b.minZ, maxSpan, offX, offZ));
    }
    const svgPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') + ' Z';
    const startPoint = mapPoint(samples[0].pos.x, samples[0].pos.z, b.minX, b.minZ, maxSpan, offX, offZ);

    // Emerald-green Aero / DRS zone paths
    const aeroPaths: string[] = [];
    const zones: AeroZone[] = built.aeroZones ?? [];
    for (const z of zones) {
      const seg: string[] = [];
      let idx = z.startIndex % n;
      const end = z.endIndex % n;
      let safety = 0;
      while (safety++ < n) {
        const p = mapPoint(samples[idx].pos.x, samples[idx].pos.z, b.minX, b.minZ, maxSpan, offX, offZ);
        seg.push(`${seg.length === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
        if (idx === end) break;
        idx = (idx + 1) % n;
      }
      if (seg.length > 1) aeroPaths.push(seg.join(' '));
    }

    // Sector ticks (S1, S2, S3)
    const s1Idx = Math.floor(n * 0.333) % n;
    const s2Idx = Math.floor(n * 0.666) % n;
    const pS1 = mapPoint(samples[s1Idx].pos.x, samples[s1Idx].pos.z, b.minX, b.minZ, maxSpan, offX, offZ);
    const pS2 = mapPoint(samples[s2Idx].pos.x, samples[s2Idx].pos.z, b.minX, b.minZ, maxSpan, offX, offZ);
    const sectorTicks = [
      { label: 'S1', x: startPoint.x, y: startPoint.y },
      { label: 'S2', x: pS1.x, y: pS1.y },
      { label: 'S3', x: pS2.x, y: pS2.y },
    ];

    const geom: CircuitPreviewGeometry = { svgPath, startPoint, aeroPaths, sectorTicks };
    this.previewCache.set(entry.id, geom);
    return geom;
  }

  private cancelKeyCapture(): void {
    if (this.keyCaptureHandler) {
      window.removeEventListener('keydown', this.keyCaptureHandler, true);
      this.keyCaptureHandler = null;
    }
    this.listeningAction = null;
    this.inputManager.setRebindingActive(false);
  }

  private buildMenuShell(): void {
    this.menuRoot.innerHTML = `
      <header class="menu-header menu-interactive">
        <div class="menu-brand-lockup">
          <div class="menu-title">KURAPIE FORMULA <span class="brand-slash">/</span> <span class="brand-yr">27</span></div>
        </div>
        <div class="nav-right-group">
          <nav class="menu-header-tabs">
            <button class="menu-tab-btn active" data-tab="yaris">ANA EKRAN</button>
            <button class="menu-tab-btn" data-tab="sampiyona">ŞAMPİYONA</button>
            <button class="menu-tab-btn" data-tab="coklu">ÇOK OYUNCULU</button>
            <button class="menu-tab-btn" data-tab="siralama">SIRALAMA</button>
            <button class="menu-tab-btn" data-tab="ayarlar">AYARLAR</button>
          </nav>
          <span id="nav-circuit-count" style="display:none;">40</span>
          <button class="feedback-header-btn" id="feedback-open-btn" title="Öneri, Hata veya Şikayet Gönder">GERİ BİLDİRİM</button>
          <button class="pilot-nick-btn ${this.authSession ? '' : 'logged-out'}" id="pilot-nick-btn" title="Hesap: Giriş / Kayıt">
            <span class="pilot-nick-dot"></span>
            <span id="pilot-nick-label">${this.authSession ? this.authSession.nickname : 'GİRİŞ / KAYIT'}</span>
          </button>
        </div>
      </header>

      <div class="wizard-stepper-bar hidden" id="wizard-stepper-bar"></div>
      <div class="menu-stage" id="menu-stage"></div>
      <div class="menu-footer-hero menu-interactive" id="menu-footer-hero"></div>
      <div class="nick-modal-backdrop hidden menu-interactive" id="nick-modal"></div>
      <div class="nick-modal-backdrop hidden menu-interactive" id="feedback-modal"></div>
    `;

    this.wizardBarEl = this.menuRoot.querySelector('#wizard-stepper-bar')!;
    this.stageEl = this.menuRoot.querySelector('#menu-stage')!;
    this.footerEl = this.menuRoot.querySelector('#menu-footer-hero')!;
    this.circuitCountEl = this.menuRoot.querySelector('#nav-circuit-count')!;
    this.nickPillBtnEl = this.menuRoot.querySelector('#pilot-nick-btn')!;
    this.nickModalEl = this.menuRoot.querySelector('#nick-modal')!;

    this.nickPillBtnEl.addEventListener('click', () => this.openNicknameModal());
    this.menuRoot.querySelector('#feedback-open-btn')!.addEventListener('click', () => this.openFeedbackModal());

    this.menuRoot.querySelectorAll<HTMLButtonElement>('.menu-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cancelKeyCapture();
        this.wizardMode = 'none';
        this.activeTab = btn.dataset.tab as MenuTab;
        this.syncTabButtons();
        this.renderView();
      });
    });
  }

  private syncTabButtons(): void {
    this.menuRoot.querySelectorAll<HTMLButtonElement>('.menu-tab-btn').forEach((b) => {
      b.classList.toggle('active', this.wizardMode === 'none' && b.dataset.tab === this.activeTab);
    });
    const isPanel =
      (this.wizardMode !== 'none' && (this.wizardStep === 1 || this.wizardStep === 3)) ||
      (this.wizardMode === 'none' &&
        (this.activeTab === 'pistler' ||
          this.activeTab === 'ayarlar' ||
          this.activeTab === 'coklu' ||
          this.activeTab === 'siralama' ||
          this.activeTab === 'sampiyona'));
    this.menuRoot.classList.toggle('menu-panel-open', isPanel);
  }

  private buildPauseDom(): void {
    this.pauseRoot.innerHTML = `
      <div class="pause-card">
        <div class="pause-title">DURAKLATILDI</div>
        <div class="pause-sub" id="pause-subtitle">KURAPIE FORMULA 27</div>
        <button class="pause-btn primary" id="pause-resume-btn">Devam Et</button>
        <button class="pause-btn" id="pause-replay-btn">Tekrar İzle (Replay)</button>
        <button class="pause-btn" id="pause-restart-btn">Yeniden Başlat</button>
        <button class="pause-btn" id="pause-menu-btn">Ana Menü</button>

        <div class="pause-quick-controls">
          <div class="pause-ctrl-row">
            <span>Ana Ses (<b id="pause-vol-pct">%70</b>)</span>
            <input type="range" id="pause-vol-slider" min="0" max="1" step="0.05" value="${this.masterVolume}" />
          </div>
          <div class="pause-ctrl-row">
            <span>Sürüş Yardımları</span>
            <div style="display:flex;gap:5px;">
              <button class="pause-mini-btn active" id="pause-abs-btn">ABS</button>
              <button class="pause-mini-btn active" id="pause-tc-btn">TC</button>
              <button class="pause-mini-btn active" id="pause-shift-btn">OTO</button>
            </div>
          </div>
          <div class="pause-hotkeys">
            <b>W/S</b> Gaz-Fren · <b>A/D</b> Direksiyon · <b>C</b> Kamera · <b>R</b> Piste Dön · <b>P</b> Pit/Onarım · <b>F</b> Aero · <b>G</b> Geçiş/Atak · <b>T</b> TC · <b>Y</b> ABS · <b>M</b> Vites
          </div>
        </div>
      </div>
    `;

    this.pauseRoot.querySelector('#pause-resume-btn')!.addEventListener('click', () => this.callbacks.onResume());
    this.pauseRoot.querySelector('#pause-replay-btn')!.addEventListener('click', () => this.callbacks.onStartReplay());
    this.pauseRoot.querySelector('#pause-restart-btn')!.addEventListener('click', () => this.callbacks.onRestart());
    this.pauseRoot.querySelector('#pause-menu-btn')!.addEventListener('click', () => this.callbacks.onReturnToMenu());

    const volSlider = this.pauseRoot.querySelector<HTMLInputElement>('#pause-vol-slider')!;
    const volPct = this.pauseRoot.querySelector('#pause-vol-pct')!;
    volSlider.addEventListener('input', () => {
      this.masterVolume = parseFloat(volSlider.value);
      volPct.textContent = `%${Math.round(this.masterVolume * 100)}`;
      saveUserPrefs({ masterVolume: this.masterVolume });
      this.callbacks.onChangeVolume(this.masterVolume);
    });

    this.pauseRoot.querySelector('#pause-abs-btn')!.addEventListener('click', () => {
      this.inputManager.toggleAbs();
      const a = this.inputManager.getAssists();
      saveUserPrefs({ absEnabled: a.absEnabled });
      this.syncPauseAssistButtons();
    });
    this.pauseRoot.querySelector('#pause-tc-btn')!.addEventListener('click', () => {
      this.inputManager.toggleTc();
      const a = this.inputManager.getAssists();
      saveUserPrefs({ tcEnabled: a.tcEnabled });
      this.syncPauseAssistButtons();
    });
    this.pauseRoot.querySelector('#pause-shift-btn')!.addEventListener('click', () => {
      this.inputManager.toggleAutoShift();
      const a = this.inputManager.getAssists();
      saveUserPrefs({ autoShift: a.autoShift });
      this.syncPauseAssistButtons();
    });
  }

  private syncPauseAssistButtons(): void {
    const a = this.inputManager.getAssists();
    this.pauseRoot.querySelector('#pause-abs-btn')?.classList.toggle('active', a.absEnabled);
    this.pauseRoot.querySelector('#pause-tc-btn')?.classList.toggle('active', a.tcEnabled);
    this.pauseRoot.querySelector('#pause-shift-btn')?.classList.toggle('active', a.autoShift);
  }

  private renderWizardStepper(): void {
    if (this.wizardMode === 'none') {
      this.wizardBarEl.classList.add('hidden');
      this.wizardBarEl.innerHTML = '';
      return;
    }
    const isCoop = this.wizardMode === 'coop_host';
    const labels: [string, string, string] = isCoop
      ? ['PİST SEÇİMİ', 'ARAÇ & TAKIM', 'ODA KURALLARI & OLUŞTUR']
      : ['PİST SEÇİMİ', 'ARAÇ & KURULUM', 'AYARLAR & BAŞLA'];

    this.wizardBarEl.classList.remove('hidden');
    this.wizardBarEl.innerHTML = `
      <span class="wizard-mode-tag ${isCoop ? 'coop' : ''}">${isCoop ? 'CO-OP ODA KUR' : 'TEK OYUNCULU'}</span>
      ${([1, 2, 3] as const)
        .map(
          (step, idx) =>
            `${idx > 0 ? '<span class="wizard-step-sep">›</span>' : ''}
            <button class="wizard-step-btn ${this.wizardStep === step ? 'active' : this.wizardStep > step ? 'done' : ''}" data-wstep="${step}">
              <span class="w-num">${step}</span>
              <span>${labels[idx]}</span>
            </button>`,
        )
        .join('')}
      <button class="wizard-cancel-btn" id="wizard-cancel-btn">✕ İPTAL</button>
    `;

    this.wizardBarEl.querySelectorAll<HTMLButtonElement>('[data-wstep]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.wizardStep = parseInt(btn.dataset.wstep!, 10) as 1 | 2 | 3;
        this.syncTabButtons();
        this.renderView();
      });
    });
    this.wizardBarEl.querySelector('#wizard-cancel-btn')?.addEventListener('click', () => {
      this.wizardMode = 'none';
      this.wizardStep = 1;
      this.syncTabButtons();
      this.renderView();
    });
  }

  private renderView(): void {
    const c = this.getSelectedCircuit();
    const vc = this.getVehicleClassMeta(this.selectedVehicleClass);
    this.syncTabButtons();
    this.renderWizardStepper();

    if (this.wizardMode !== 'none') {
      this.footerEl.classList.add('hidden');
      if (this.wizardStep === 1) {
        this.renderTracksShowcase(c);
      } else if (this.wizardStep === 2) {
        this.renderGarageDock();
      } else {
        this.renderWizardStep3(c, vc);
      }
      return;
    }

    if (this.activeTab === 'yaris') {
      this.stageEl.innerHTML = '';
      this.footerEl.classList.remove('hidden');
      this.renderHeroFooter(c, vc);
      return;
    }

    if (this.activeTab === 'pistler') {
      // Hide bottom hero block completely so huge centered SVG track map never overlaps!
      this.footerEl.classList.add('hidden');
      this.renderTracksShowcase(c);
      return;
    }

    if (this.activeTab === 'garaj') {
      this.footerEl.classList.add('hidden');
      this.renderGarageDock();
      return;
    }

    if (this.activeTab === 'sampiyona') {
      this.footerEl.classList.add('hidden');
      this.renderChampionshipTab();
      return;
    }

    if (this.activeTab === 'siralama') {
      this.footerEl.classList.add('hidden');
      this.renderLeaderboardTab();
      void this.refreshLeaderboard();
      return;
    }

    if (this.activeTab === 'coklu') {
      this.footerEl.classList.add('hidden');
      this.renderMultiplayerTab();
      return;
    }

    // Ayarlar
    this.footerEl.classList.add('hidden');
    this.renderSettingsAndKeybinds();
  }

  private renderHeroFooter(c: CircuitListEntry | undefined, vc: (typeof VEHICLE_CLASSES)[number]): void {
    const ctaSub = `${c?.nameTr ?? '-'} · ${vc.nameTr} · ${this.selectedTeam.code} · ${WEATHER_LABELS_TR[this.selectedWeather]}`;

    this.footerEl.innerHTML = `
      <div class="hero-left">
        <div class="hero-eyebrow">
          <span class="hero-eyebrow-bar"></span>
          <span>${c?.countryTr ?? 'TÜRKİYE'} • ${c ? BIOME_LABELS_TR[c.biome] : 'PİST'}</span>
        </div>
        <div class="hero-circuit-name">${c?.nameTr ?? 'İSTANBUL PARK'}</div>
        <div class="hero-meta-line">
          <span>${c ? (c.lengthMeters / 1000).toFixed(2) : '0.00'} KM</span>
          <span class="hero-sep"></span>
          <span>${c?.turns ?? 14} VİRAJ</span>
          <span class="hero-sep"></span>
          <span>${WEATHER_LABELS_TR[this.selectedWeather]}</span>
          <span class="hero-sep"></span>
          <span style="color:${vc.accentHex};">${vc.nameTr}</span>
          <span class="hero-sep"></span>
          <span class="hero-team-pill">
            <span class="hero-team-slash" style="background:${this.selectedTeam.primaryColor};"></span>
            ${this.selectedTeam.name}
          </span>
        </div>
      </div>

      <div class="hero-cta-wrap">
        <button class="menu-cta-btn" id="menu-cta-btn"><span>YARIŞA BAŞLA</span></button>
        <div class="cta-sub-meta">${ctaSub}</div>
      </div>
    `;

    this.footerEl.querySelector('#menu-cta-btn')!.addEventListener('click', () => {
      this.wizardMode = 'solo';
      this.wizardStep = 1;
      this.renderView();
    });
  }

  private renderWizardStep3(c: CircuitListEntry | undefined, vc: (typeof VEHICLE_CLASSES)[number]): void {
    const isCoop = this.wizardMode === 'coop_host';
    const tireLabels: Record<TireCompound, string> = {
      soft: 'Yumuşak (S)',
      medium: 'Orta (M)',
      hard: 'Sert (H)',
      inter: 'Geçiş (I)',
      wet: 'Yağmur (W)',
    };
    const weathers: WeatherPreset[] = ['day', 'sunset', 'night', 'rain'];

    const summaryChips = `
      <div class="wizard-summary-grid">
        <div class="ws-chip" style="border-left-color:#e10600;">
          <span class="ws-chip-lbl">Pist</span>
          <span class="ws-chip-val">${c?.nameTr ?? '-'}</span>
        </div>
        <div class="ws-chip" style="border-left-color:${vc.accentHex};">
          <span class="ws-chip-lbl">Araç</span>
          <span class="ws-chip-val">${vc.nameTr}</span>
        </div>
        <div class="ws-chip" style="border-left-color:${this.selectedTeam.primaryColor};">
          <span class="ws-chip-lbl">Takım</span>
          <span class="ws-chip-val">${this.selectedTeam.name}</span>
        </div>
        <div class="ws-chip" style="border-left-color:#f5b700;">
          <span class="ws-chip-lbl">Lastik</span>
          <span class="ws-chip-val">${tireLabels[this.selectedTireCompound]}</span>
        </div>
      </div>
    `;

    if (!isCoop) {
      const modes: SessionMode[] = ['practice', 'qualifying', 'race'];
      const laps = [3, 5, 10, 20];
      const diffs: AiDifficulty[] = ['easy', 'normal', 'hard'];
      const ctaLabel = this.selectedSession === 'race' ? 'YARIŞI BAŞLAT' : 'PİSTE ÇIK';

      this.stageEl.innerHTML = `
        <div class="wizard-summary-wrap menu-interactive">
          <div class="wizard-summary-card">
            <div class="ms-drawer-head">
              <div class="ms-drawer-title">Adım 3 — Seans &amp; Yarış Ayarları</div>
              <div class="ms-drawer-badge">Hazır</div>
            </div>
            ${summaryChips}
            <div class="wizard-summary-body">
              <div class="wizard-opt-row">
                <div class="ms-setting-label">Seans Modu</div>
                <div class="inline-seg-group">
                  ${modes.map((m) => `<button class="seg-btn ${this.selectedSession === m ? 'active' : ''}" data-mode="${m}">${SESSION_MODE_LABELS_TR[m]}</button>`).join('')}
                </div>
              </div>
              ${
                this.selectedSession === 'race'
                  ? `
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
                <div class="wizard-opt-row">
                  <div class="ms-setting-label">Tur Sayısı</div>
                  <div class="inline-seg-group">
                    ${laps.map((l) => `<button class="seg-btn ${this.selectedLapCount === l ? 'active' : ''}" data-laps="${l}">${l} Tur</button>`).join('')}
                  </div>
                </div>
                <div class="wizard-opt-row">
                  <div class="ms-setting-label">AI Zorluğu</div>
                  <div class="inline-seg-group">
                    ${diffs.map((d) => `<button class="seg-btn ${this.selectedDifficulty === d ? 'active' : ''}" data-diff="${d}">${AI_DIFFICULTY_LABELS_TR[d]}</button>`).join('')}
                  </div>
                </div>
              </div>`
                  : ''
              }
              <div class="wizard-opt-row">
                <div class="ms-setting-label">Hava &amp; Işık Durumu</div>
                <div class="inline-seg-group">
                  ${weathers.map((w) => `<button class="seg-btn ${this.selectedWeather === w ? 'active' : ''}" data-weather="${w}">${WEATHER_LABELS_TR[w]}</button>`).join('')}
                </div>
              </div>
              <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;padding:8px 12px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);font-size:12px;">
                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                  <input type="checkbox" id="ws-col-chk" ${this.collisionsEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Çarpışmalar
                </label>
                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                  <input type="checkbox" id="ws-dmg-chk" ${this.damageEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Hasar
                </label>
                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                  <input type="checkbox" id="ws-pen-chk" ${this.penaltiesEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Cezalar
                </label>
                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                  <input type="checkbox" id="ws-wear-chk" ${this.tireWearEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Lastik Aşınması
                </label>
              </div>
            </div>
            <div class="wizard-summary-footer">
              <button class="wizard-back-btn" id="w3-back-btn">← GERİ</button>
              <button class="menu-cta-btn" id="w3-go-btn"><span>${ctaLabel}</span></button>
            </div>
          </div>
        </div>
      `;

      this.stageEl.querySelector('#w3-back-btn')?.addEventListener('click', () => {
        this.wizardStep = 2;
        this.renderView();
      });
      this.stageEl.querySelector('#w3-go-btn')?.addEventListener('click', () => {
        const cfg = this.getSelectedConfig();
        if (cfg) {
          this.wizardMode = 'none';
          this.callbacks.onStartRace(cfg);
        }
      });
      this.stageEl.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
        b.addEventListener('click', () => {
          this.selectedSession = b.dataset.mode as SessionMode;
          saveUserPrefs({ sessionMode: this.selectedSession });
          this.renderView();
        });
      });
      this.stageEl.querySelectorAll<HTMLButtonElement>('[data-laps]').forEach((b) => {
        b.addEventListener('click', () => {
          this.selectedLapCount = parseInt(b.dataset.laps!, 10);
          saveUserPrefs({ raceLaps: this.selectedLapCount });
          this.renderView();
        });
      });
      this.stageEl.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((b) => {
        b.addEventListener('click', () => {
          this.selectedDifficulty = b.dataset.diff as AiDifficulty;
          saveUserPrefs({ aiDifficulty: this.selectedDifficulty });
          this.renderView();
        });
      });
      this.stageEl.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((b) => {
        b.addEventListener('click', () => {
          this.selectedWeather = b.dataset.weather as WeatherPreset;
          saveUserPrefs({ weather: this.selectedWeather });
          this.renderView();
        });
      });
      this.stageEl.querySelector<HTMLInputElement>('#ws-col-chk')?.addEventListener('change', (e) => {
        this.collisionsEnabled = (e.target as HTMLInputElement).checked;
        saveUserPrefs({ collisionsEnabled: this.collisionsEnabled });
      });
      this.stageEl.querySelector<HTMLInputElement>('#ws-dmg-chk')?.addEventListener('change', (e) => {
        this.damageEnabled = (e.target as HTMLInputElement).checked;
        saveUserPrefs({ damageEnabled: this.damageEnabled });
      });
      this.stageEl.querySelector<HTMLInputElement>('#ws-pen-chk')?.addEventListener('change', (e) => {
        this.penaltiesEnabled = (e.target as HTMLInputElement).checked;
        saveUserPrefs({ penaltiesEnabled: this.penaltiesEnabled });
      });
      this.stageEl.querySelector<HTMLInputElement>('#ws-wear-chk')?.addEventListener('change', (e) => {
        this.tireWearEnabled = (e.target as HTMLInputElement).checked;
        saveUserPrefs({ tireWearEnabled: this.tireWearEnabled });
      });
      return;
    }

    // Co-op Host Step 3: Oda Kuralları & Odayı Oluştur
    this.stageEl.innerHTML = `
      <div class="wizard-summary-wrap menu-interactive">
        <div class="wizard-summary-card" style="border-top-color:#10b981;">
          <div class="ms-drawer-head">
            <div class="ms-drawer-title">Adım 3 — Oda Kuralları &amp; Oluştur</div>
            <div class="ms-drawer-badge">20 Kişilik Co-op</div>
          </div>
          ${summaryChips}
          <div class="wizard-summary-body">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
              <div>
                <div class="mp-field-label">Pilot Adı</div>
                <input type="text" class="mp-input" id="wh-name-input" maxlength="18" value="${this.mpPlayerName.replace(/"/g, '&quot;')}" />
              </div>
              <div>
                <div class="mp-field-label">Sunucu Adresi (WebSocket)</div>
                <input type="text" class="mp-input" id="wh-server-input" value="${this.mpServerUrl.replace(/"/g, '&quot;')}" />
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;">
              <div>
                <div class="mp-field-label">Hava</div>
                <select class="mp-select" id="wh-weather-sel">
                  ${weathers.map((w) => `<option value="${w}" ${this.selectedWeather === w ? 'selected' : ''}>${WEATHER_LABELS_TR[w]}</option>`).join('')}
                </select>
              </div>
              <div>
                <div class="mp-field-label">Tur Sayısı</div>
                <select class="mp-select" id="wh-laps-sel">
                  ${[1, 3, 5, 10, 15, 25, 50].map((l) => `<option value="${l}" ${this.selectedLapCount === l ? 'selected' : ''}>${l} Tur</option>`).join('')}
                </select>
              </div>
              <div>
                <div class="mp-field-label">AI Zorluğu</div>
                <select class="mp-select" id="wh-aidiff-sel">
                  <option value="easy" ${this.selectedDifficulty === 'easy' ? 'selected' : ''}>Kolay</option>
                  <option value="normal" ${this.selectedDifficulty === 'normal' ? 'selected' : ''}>Normal</option>
                  <option value="hard" ${this.selectedDifficulty === 'hard' ? 'selected' : ''}>Zor</option>
                </select>
              </div>
            </div>
            <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;padding:8px 12px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);font-size:12px;">
              <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                <input type="checkbox" id="wh-ai-chk" ${this.wizardHostAiEnabled ? 'checked' : ''} style="accent-color:#10b981;" /> AI Rakipler
              </label>
              <select class="mp-select" style="width:90px;padding:4px 8px;" id="wh-aicount-sel" ${this.wizardHostAiEnabled ? '' : 'disabled'}>
                ${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${this.wizardHostAiCount === n ? 'selected' : ''}>${n} AI</option>`).join('')}
              </select>
              <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                <input type="checkbox" id="wh-col-chk" ${this.collisionsEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Çarpışmalar
              </label>
              <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                <input type="checkbox" id="wh-dmg-chk" ${this.damageEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Hasar
              </label>
              <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                <input type="checkbox" id="wh-pen-chk" ${this.penaltiesEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Cezalar
              </label>
              <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                <input type="checkbox" id="wh-wear-chk" ${this.tireWearEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Lastik Aşınması
              </label>
            </div>
            ${this.mpStatusText ? `<div class="mp-status-note ${this.mpStatusOk ? 'ok' : ''}">${this.mpStatusText}</div>` : ''}
          </div>
          <div class="wizard-summary-footer">
            <button class="wizard-back-btn" id="w3-back-btn">← GERİ</button>
            <button class="menu-cta-btn" id="w3-create-room-btn" ${this.mpBusy ? 'disabled' : ''}><span>${this.mpBusy ? 'OLUŞTURULUYOR...' : 'ODAYI OLUŞTUR'}</span></button>
          </div>
        </div>
      </div>
    `;

    this.stageEl.querySelector('#w3-back-btn')?.addEventListener('click', () => {
      this.wizardStep = 2;
      this.renderView();
    });
    const nameEl = this.stageEl.querySelector<HTMLInputElement>('#wh-name-input')!;
    const urlEl = this.stageEl.querySelector<HTMLInputElement>('#wh-server-input')!;
    nameEl.addEventListener('input', () => (this.mpPlayerName = nameEl.value));
    urlEl.addEventListener('input', () => {
      this.mpServerUrl = urlEl.value;
      const trimmed = urlEl.value.trim();
      saveUserPrefs({ customServerUrl: !trimmed || trimmed === DEFAULT_SERVER_URL ? '' : trimmed });
    });
    this.stageEl.querySelector<HTMLSelectElement>('#wh-weather-sel')?.addEventListener('change', (e) => {
      this.selectedWeather = (e.target as HTMLSelectElement).value as WeatherPreset;
      saveUserPrefs({ weather: this.selectedWeather });
    });
    this.stageEl.querySelector<HTMLSelectElement>('#wh-laps-sel')?.addEventListener('change', (e) => {
      const l = parseInt((e.target as HTMLSelectElement).value, 10);
      this.selectedLapCount = l;
      if ([1, 3, 5, 10, 20].includes(l)) saveUserPrefs({ raceLaps: l });
    });
    this.stageEl.querySelector<HTMLSelectElement>('#wh-aidiff-sel')?.addEventListener('change', (e) => {
      this.selectedDifficulty = (e.target as HTMLSelectElement).value as AiDifficulty;
      saveUserPrefs({ aiDifficulty: this.selectedDifficulty });
    });
    this.stageEl.querySelector<HTMLInputElement>('#wh-ai-chk')?.addEventListener('change', (e) => {
      this.wizardHostAiEnabled = (e.target as HTMLInputElement).checked;
      this.renderView();
    });
    this.stageEl.querySelector<HTMLSelectElement>('#wh-aicount-sel')?.addEventListener('change', (e) => {
      this.wizardHostAiCount = parseInt((e.target as HTMLSelectElement).value, 10);
    });
    this.stageEl.querySelector<HTMLInputElement>('#wh-col-chk')?.addEventListener('change', (e) => {
      this.collisionsEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ collisionsEnabled: this.collisionsEnabled });
    });
    this.stageEl.querySelector<HTMLInputElement>('#wh-dmg-chk')?.addEventListener('change', (e) => {
      this.damageEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ damageEnabled: this.damageEnabled });
    });
    this.stageEl.querySelector<HTMLInputElement>('#wh-pen-chk')?.addEventListener('change', (e) => {
      this.penaltiesEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ penaltiesEnabled: this.penaltiesEnabled });
    });
    this.stageEl.querySelector<HTMLInputElement>('#wh-wear-chk')?.addEventListener('change', (e) => {
      this.tireWearEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ tireWearEnabled: this.tireWearEnabled });
    });

    this.stageEl.querySelector('#w3-create-room-btn')?.addEventListener('click', async () => {
      this.mpBusy = true;
      this.mpStatusText = 'Sunucuya bağlanılıyor...';
      this.mpStatusOk = true;
      this.renderView();
      try {
        const res = await this.mpClient.hostRoom(this.mpServerUrl.trim(), {
          name: this.mpPlayerName.trim() || this.nickname || 'Host Pilot',
          teamId: this.selectedTeam.id,
          circuitId: this.selectedCircuitId,
          weather: this.selectedWeather,
          vehicleClass: this.selectedVehicleClass,
          totalLaps: this.selectedLapCount,
          aiCount: this.wizardHostAiEnabled ? this.wizardHostAiCount : 0,
          aiDifficulty: this.selectedDifficulty,
          collisionsEnabled: this.collisionsEnabled,
          damageEnabled: this.damageEnabled,
          penaltiesEnabled: this.penaltiesEnabled,
          tireWearEnabled: this.tireWearEnabled,
        });
        this.mpStatusText = `Oda kuruldu! Kod: ${res.roomCode}`;
        this.mpStatusOk = true;
        this.mpSnapshot = this.mpClient.getSnapshot();
        this.wizardMode = 'none';
        this.activeTab = 'coklu';
      } catch (err) {
        this.mpStatusText = `Sunucuya bağlanılamadı (${err instanceof Error ? err.message : String(err)}).`;
        this.mpStatusOk = false;
      } finally {
        this.mpBusy = false;
        this.renderView();
      }
    });
  }

  private renderTracksShowcase(c: CircuitListEntry | undefined): void {
    const q = this.searchQuery.trim().toLocaleLowerCase('tr');
    const filtered = this.circuits.filter(
      (item) =>
        !q ||
        item.nameTr.toLocaleLowerCase('tr').includes(q) ||
        item.countryTr.toLocaleLowerCase('tr').includes(q) ||
        item.id.toLowerCase().includes(q),
    );

    const rowsHtml = filtered
      .map(
        (item) => `
      <button class="track-row ${item.id === this.selectedCircuitId ? 'selected' : ''}" data-circuit-id="${item.id}">
        <div>
          <div class="track-row-name">${item.id === 'gb-1948' ? '<span class="track-star-gold">★</span>' : item.featured ? '<span class="track-star-gold">★</span>' : ''}${item.nameTr}${item.id === 'gb-1948' ? '<span class="track-special-badge">3D ÖZEL</span>' : ''}</div>
          <div class="track-row-meta">${item.countryTr} · ${(item.lengthMeters / 1000).toFixed(2)} KM · ${item.turns} Viraj</div>
        </div>
        <span class="track-row-biome">${BIOME_LABELS_TR[item.biome]}</span>
      </button>`,
      )
      .join('');

    const geom = c ? this.getPreviewGeometry(c) : null;
    const aeroSvg = geom
      ? geom.aeroPaths
          .map(
            (d) =>
              `<path d="${d}" fill="none" stroke="#10b981" stroke-width="4.2" stroke-linejoin="round" stroke-linecap="round" opacity="0.92" />`,
          )
          .join('')
      : '';
    const ticksSvg = geom
      ? geom.sectorTicks
          .map(
            (t) =>
              `<g><circle cx="${t.x.toFixed(1)}" cy="${t.y.toFixed(1)}" r="2.2" fill="#f8fafc" stroke="#0b0c0e" stroke-width="0.9" /><text x="${(t.x + 3.2).toFixed(1)}" y="${(t.y - 2.6).toFixed(1)}" fill="#e5e7eb" font-size="3.8" font-weight="700" font-family="Barlow Condensed, sans-serif">${t.label}</text></g>`,
          )
          .join('')
      : '';

    this.stageEl.innerHTML = `
      <div class="tracks-layout">
        <div class="ms-drawer-left menu-interactive">
          <div class="ms-drawer-head">
            <div class="ms-drawer-title">Pist Listesi</div>
            <div class="ms-drawer-badge">${filtered.length} / ${this.circuits.length}</div>
          </div>
          <div class="ms-search-wrap">
            <input type="text" class="ms-search-input" id="ms-track-search" placeholder="Pist veya ülke ara..." value="${this.searchQuery.replace(/"/g, '&quot;')}" />
          </div>
          <div class="ms-scroll">
            ${rowsHtml || '<div style="padding:18px;font-size:12px;color:#9ca3af;text-align:center;">Eşleşen pist bulunamadı.</div>'}
          </div>
        </div>

        ${
          c && geom
            ? `
        <div class="track-showcase menu-interactive">
          <div class="track-showcase-head">
            <div>
              <div class="track-showcase-eyebrow">${c.countryTr} • ${BIOME_LABELS_TR[c.biome]} • ${WEATHER_LABELS_TR[this.selectedWeather]}</div>
              <div class="track-showcase-name">${c.nameTr}</div>
            </div>
            <div class="track-showcase-legend">
              <span><span class="legend-dot" style="background:#e10600;"></span>Start</span>
              <span><span class="legend-dot" style="background:#10b981;"></span>Aero / DRS (${geom.aeroPaths.length})</span>
            </div>
          </div>

          <div class="track-showcase-svg-wrap">
            <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet">
              <path d="${geom.svgPath}" fill="none" stroke="rgba(0,0,0,0.75)" stroke-width="5.6" stroke-linejoin="round" stroke-linecap="round" />
              <path d="${geom.svgPath}" fill="none" stroke="#f1f5f9" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" />
              ${aeroSvg}
              ${ticksSvg}
              <circle cx="${geom.startPoint.x.toFixed(1)}" cy="${geom.startPoint.y.toFixed(1)}" r="3.4" fill="#e10600" stroke="#ffffff" stroke-width="1.2" />
            </svg>
          </div>

          <div class="track-showcase-footer">
            <div class="track-showcase-stats">
              <div>
                <div class="float-stat-val">${(c.lengthMeters / 1000).toFixed(2)}</div>
                <div class="float-stat-lbl">Kilometre</div>
              </div>
              <div>
                <div class="float-stat-val">${c.turns}</div>
                <div class="float-stat-lbl">Viraj</div>
              </div>
              <div>
                <div class="float-stat-val">${BIOME_LABELS_TR[c.biome]}</div>
                <div class="float-stat-lbl">Ortam</div>
              </div>
              <div>
                <div class="float-stat-val" style="color:#10b981;">${geom.aeroPaths.length}</div>
                <div class="float-stat-lbl">DRS Bölge</div>
              </div>
            </div>
            <button class="menu-cta-btn" id="showcase-race-btn"><span>${this.wizardMode !== 'none' ? 'SONRAKİ: ARAÇ SEÇ →' : 'BU PİSTTE YARIŞ'}</span></button>
          </div>
        </div>`
            : ''
        }
      </div>
    `;

    const searchInput = this.stageEl.querySelector<HTMLInputElement>('#ms-track-search')!;
    searchInput.addEventListener('input', () => {
      const pos = searchInput.selectionStart ?? searchInput.value.length;
      this.searchQuery = searchInput.value;
      this.renderTracksShowcase(this.getSelectedCircuit());
      const next = this.stageEl.querySelector<HTMLInputElement>('#ms-track-search');
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    this.stageEl.querySelectorAll<HTMLButtonElement>('[data-circuit-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedCircuitId = btn.dataset.circuitId!;
        const sel = this.getSelectedCircuit();
        if (sel) this.selectedWeather = sel.recommendedWeather;
        saveUserPrefs({ circuitId: this.selectedCircuitId, weather: this.selectedWeather });
        this.callbacks.onChangeSetup(this.getSetupForCircuit(this.selectedCircuitId));
        this.renderTracksShowcase(sel);
      });
    });

    this.stageEl.querySelector('#showcase-race-btn')?.addEventListener('click', () => {
      if (this.wizardMode !== 'none') {
        this.wizardStep = 2;
        this.renderView();
      } else {
        const cfg = this.getSelectedConfig();
        if (cfg) this.callbacks.onStartRace(cfg);
      }
    });
  }

  private renderGarageDock(): void {
    const classCards = VEHICLE_CLASSES.map(
      (vc) => `
      <button class="garage-class-card ${vc.id === this.selectedVehicleClass ? 'selected' : ''}" data-class-id="${vc.id}" style="--class-accent:${vc.accentHex};">
        <div class="gc-top">
          <div class="gc-name">${vc.nameTr}</div>
          <span class="gc-era">${vc.eraTr}</span>
        </div>
        <div class="gc-specs">${vc.powerLabelTr} · ${vc.maxRpmLabel} · ${vc.weightLabel} · ${vc.gearsLabel}</div>
      </button>`,
    ).join('');

    const liveries = FICTIONAL_TEAMS.map(
      (t) => `
      <button class="livery-swatch ${t.id === this.selectedTeam.id ? 'selected' : ''}" data-team-id="${t.id}" title="${t.name}">
        <span class="livery-bar" style="background:linear-gradient(180deg, ${t.primaryColor}, ${t.accentColor});"></span>
        <span>${t.code}</span>
      </button>`,
    ).join('');

    const compounds: Array<{ id: TireCompound; label: string; color: string }> = [
      { id: 'soft', label: 'YUMUŞAK', color: '#e10600' },
      { id: 'medium', label: 'ORTA', color: '#f5b700' },
      { id: 'hard', label: 'SERT', color: '#e5e7eb' },
      { id: 'wet', label: 'YAĞMUR', color: '#38bdf8' },
    ];
    const tireBtns = compounds
      .map(
        (cp) =>
          `<button class="seg-btn ${this.selectedTireCompound === cp.id ? 'active' : ''}" data-tire="${cp.id}" style="border-bottom:2px solid ${cp.color};">${cp.label}</button>`,
      )
      .join('');

    const setup = this.getSetupForCircuit(this.selectedCircuitId);
    const presetButtons = (Object.keys(CAR_SETUP_PRESETS) as CarSetupPresetId[])
      .map(
        (id) =>
          `<button class="pause-mini-btn" data-setup-preset="${id}">${CAR_SETUP_PRESETS[id].labelTr}</button>`,
      )
      .join('');

    this.stageEl.innerHTML = `
      <div class="garage-dock menu-interactive">
        <div class="garage-row-top">${classCards}</div>
        <div class="garage-row-bottom">
          <div class="livery-strip">${liveries}</div>
          <div class="inline-seg-group">${tireBtns}</div>
          <div class="wizard-nav-inline">
            ${this.wizardMode !== 'none' ? `<button class="wizard-back-btn" id="garage-back-btn">← GERİ</button>` : ''}
            <button class="garage-mini-cta" id="garage-go-btn"><span>${this.wizardMode === 'coop_host' ? 'SONRAKİ: ODA KURALLARI →' : this.wizardMode === 'solo' ? 'SONRAKİ: AYARLAR →' : this.selectedSession === 'race' ? 'YARIŞA BAŞLA' : 'PİSTE ÇIK'}</span></button>
          </div>
        </div>
        <div class="garage-setup-row">
          <div class="setup-presets">
            <span class="ms-setting-label" style="margin:0 4px 0 0;">KURULUM:</span>
            ${presetButtons}
          </div>
          <div class="setup-sliders-grid">
            <div class="setup-slider-item">
              <span>Ön Kanat: <b id="sv-fw">${setup.frontWing}</b></span>
              <input type="range" id="sl-fw" min="1" max="10" step="1" value="${setup.frontWing}" />
            </div>
            <div class="setup-slider-item">
              <span>Arka Kanat: <b id="sv-rw">${setup.rearWing}</b></span>
              <input type="range" id="sl-rw" min="1" max="10" step="1" value="${setup.rearWing}" />
            </div>
            <div class="setup-slider-item">
              <span>Süspansiyon: <b id="sv-st">${setup.suspensionStiffness}</b></span>
              <input type="range" id="sl-st" min="1" max="10" step="1" value="${setup.suspensionStiffness}" />
            </div>
            <div class="setup-slider-item">
              <span>Yükseklik: <b id="sv-rh">${setup.rideHeight}</b></span>
              <input type="range" id="sl-rh" min="1" max="10" step="1" value="${setup.rideHeight}" />
            </div>
            <div class="setup-slider-item">
              <span>Fren Bas.: <b id="sv-bp">%${Math.round(setup.brakePressure * 100)}</b></span>
              <input type="range" id="sl-bp" min="0.70" max="1.05" step="0.01" value="${setup.brakePressure}" />
            </div>
          </div>
          <div class="setup-preview-bars">
            <div class="setup-perf-item">
              <div style="display:flex;justify-content:space-between;"><span>Maks Hız</span><b id="sp-spd-val">0</b></div>
              <div class="setup-perf-track"><div class="setup-perf-fill" id="sp-spd-bar" style="background:#38bdf8;"></div></div>
            </div>
            <div class="setup-perf-item">
              <div style="display:flex;justify-content:space-between;"><span>Viraj Tutuşu</span><b id="sp-grp-val">0</b></div>
              <div class="setup-perf-track"><div class="setup-perf-fill" id="sp-grp-bar" style="background:#22c55e;"></div></div>
            </div>
            <div class="setup-perf-item">
              <div style="display:flex;justify-content:space-between;"><span>Fren Gücü</span><b id="sp-brk-val">0</b></div>
              <div class="setup-perf-track"><div class="setup-perf-fill" id="sp-brk-bar" style="background:#e10600;"></div></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const updateSetupBars = (s: CarSetupConfig): void => {
      const avgWing = (s.frontWing + s.rearWing) * 0.5;
      const spdPct = Math.round(Math.max(25, Math.min(100, 100 - (avgWing - 1) * 5.8 + (s.rideHeight - 5) * 0.8)));
      const grpPct = Math.round(Math.max(25, Math.min(100, 38 + (avgWing - 1) * 5.6 + (10 - s.rideHeight) * 1.1 + (s.suspensionStiffness - 5) * 0.9)));
      const brkPct = Math.round(Math.max(25, Math.min(100, ((s.brakePressure - 0.65) / 0.4) * 100)));
      const spdVal = this.stageEl.querySelector('#sp-spd-val');
      const spdBar = this.stageEl.querySelector<HTMLElement>('#sp-spd-bar');
      const grpVal = this.stageEl.querySelector('#sp-grp-val');
      const grpBar = this.stageEl.querySelector<HTMLElement>('#sp-grp-bar');
      const brkVal = this.stageEl.querySelector('#sp-brk-val');
      const brkBar = this.stageEl.querySelector<HTMLElement>('#sp-brk-bar');
      if (spdVal) spdVal.textContent = `%${spdPct}`;
      if (spdBar) spdBar.style.width = `${spdPct}%`;
      if (grpVal) grpVal.textContent = `%${grpPct}`;
      if (grpBar) grpBar.style.width = `${grpPct}%`;
      if (brkVal) brkVal.textContent = `%${brkPct}`;
      if (brkBar) brkBar.style.width = `${brkPct}%`;
    };
    updateSetupBars(setup);

    this.stageEl.querySelectorAll<HTMLButtonElement>('[data-setup-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.setupPreset as CarSetupPresetId;
        this.saveSetupForCircuit(this.selectedCircuitId, { ...CAR_SETUP_PRESETS[pid].setup });
        this.renderGarageDock();
      });
    });

    const wireSlider = (id: string, lblId: string, apply: (s: CarSetupConfig, v: number) => void, fmt: (v: number) => string): void => {
      const sl = this.stageEl.querySelector<HTMLInputElement>(id);
      const lbl = this.stageEl.querySelector(lblId);
      sl?.addEventListener('input', () => {
        const v = parseFloat(sl.value);
        const cur = this.getSetupForCircuit(this.selectedCircuitId);
        apply(cur, v);
        const clamped = clampCarSetup(cur);
        this.saveSetupForCircuit(this.selectedCircuitId, clamped);
        updateSetupBars(clamped);
        if (lbl) lbl.textContent = fmt(v);
      });
    };
    wireSlider('#sl-fw', '#sv-fw', (s, v) => (s.frontWing = v), (v) => String(v));
    wireSlider('#sl-rw', '#sv-rw', (s, v) => (s.rearWing = v), (v) => String(v));
    wireSlider('#sl-st', '#sv-st', (s, v) => (s.suspensionStiffness = v), (v) => String(v));
    wireSlider('#sl-rh', '#sv-rh', (s, v) => (s.rideHeight = v), (v) => String(v));
    wireSlider('#sl-bp', '#sv-bp', (s, v) => (s.brakePressure = v), (v) => `%${Math.round(v * 100)}`);

    this.stageEl.querySelectorAll<HTMLButtonElement>('[data-tire]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const comp = btn.dataset.tire as TireCompound;
        this.selectedTireCompound = comp;
        saveUserPrefs({ tireCompound: comp });
        this.callbacks.onSelectTireCompound(comp);
        this.renderGarageDock();
      });
    });

    this.stageEl.querySelectorAll<HTMLButtonElement>('[data-class-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const classId = btn.dataset.classId as VehicleClassId;
        if (this.selectedVehicleClass !== classId) {
          this.selectedVehicleClass = classId;
          saveUserPrefs({ vehicleClass: classId });
          this.callbacks.onSelectVehicleClass(classId);
          this.renderGarageDock();
        }
      });
    });

    this.stageEl.querySelectorAll<HTMLButtonElement>('[data-team-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const team = FICTIONAL_TEAMS.find((t) => t.id === btn.dataset.teamId);
        if (team) {
          this.selectedTeam = team;
          saveUserPrefs({ teamId: team.id });
          this.callbacks.onSelectTeam(team);
          this.renderGarageDock();
        }
      });
    });

    this.stageEl.querySelector('#garage-back-btn')?.addEventListener('click', () => {
      this.wizardStep = 1;
      this.renderView();
    });
    this.stageEl.querySelector('#garage-go-btn')!.addEventListener('click', () => {
      if (this.wizardMode !== 'none') {
        this.wizardStep = 3;
        this.renderView();
      } else {
        const cfg = this.getSelectedConfig();
        if (cfg) this.callbacks.onStartRace(cfg);
      }
    });
  }

  private openNicknameModal(): void {
    let authTab: 'login' | 'register' = 'login';

    const renderLoggedIn = (): void => {
      const sess = this.authSession!;
      this.nickModalEl.innerHTML = `
        <div class="nick-modal-card">
          <div class="pause-title" style="font-size:26px;">PİLOT HESABI</div>
          <div class="pause-sub" style="margin:0;">${sess.offline ? 'Çevrimdışı önbellek aktif' : 'Sunucu senkronizasyonu aktif'}</div>
          <div style="padding:12px 14px;background:rgba(34,197,94,0.12);border-left:3px solid #22c55e;border-radius:2px;">
            <div style="font-size:10px;text-transform:uppercase;letter-spacing:1.2px;color:#86efac;font-weight:700;">Giriş Yapıldı</div>
            <div style="font-family:var(--font-display);font-size:26px;font-weight:900;color:#fff;margin-top:2px;">${sess.nickname}</div>
          </div>
          <div class="ms-device-note">
            Tüm ayarların, araç kurulumların ve tercihlerin hesabınla otomatik kaydedilir.
          </div>
          <div class="mp-actions-row">
            <button class="mp-btn primary" id="auth-logout-btn">ÇIKIŞ YAP</button>
            <button class="mp-btn" style="flex:0 0 auto;" id="nick-cancel-btn">KAPAT</button>
          </div>
        </div>
      `;
      this.nickModalEl.querySelector('#nick-cancel-btn')!.addEventListener('click', () => {
        this.nickModalEl.classList.add('hidden');
      });
      this.nickModalEl.querySelector('#auth-logout-btn')!.addEventListener('click', () => {
        logoutAccount();
        this.authSession = null;
        this.nickname = 'Pilot';
        this.mpPlayerName = 'Pilot';
        this.syncNickBadge();
        this.nickModalEl.classList.add('hidden');
        if (this.activeTab === 'siralama') this.renderLeaderboardTab();
      });
    };

    const renderLoggedOut = (errText = '', isOk = false): void => {
      const isLogin = authTab === 'login';
      this.nickModalEl.innerHTML = `
        <div class="nick-modal-card">
          <div class="pause-title" style="font-size:26px;">${isLogin ? 'GİRİŞ YAP' : 'KAYIT OL'}</div>
          <div class="pause-sub" style="margin:0;">Ayarlarını, sıralama derecelerini ve kurulumlarını hesabında sakla</div>
          <div class="auth-tabs">
            <button class="auth-tab-btn ${isLogin ? 'active' : ''}" id="auth-tab-login">Giriş Yap</button>
            <button class="auth-tab-btn ${!isLogin ? 'active' : ''}" id="auth-tab-register">Kayıt Ol</button>
          </div>
          <div>
            <div class="mp-field-label">Kullanıcı Adı (3–18 karakter)</div>
            <input type="text" class="mp-input" id="auth-nick-input" maxlength="18" autocomplete="username" placeholder="Örn: ErenPro" value="${this.nickname !== 'Pilot' ? this.nickname.replace(/"/g, '&quot;') : ''}" />
          </div>
          <div>
            <div class="mp-field-label">Şifre (en az 4 karakter)</div>
            <input type="password" class="mp-input" id="auth-pass-input" maxlength="64" autocomplete="${isLogin ? 'current-password' : 'new-password'}" placeholder="••••" />
          </div>
          <div id="nick-modal-msg" style="font-size:12px;color:${isOk ? '#4ade80' : '#fca5a5'};min-height:16px;">${errText}</div>
          <div class="mp-actions-row">
            <button class="mp-btn primary" id="auth-submit-btn">${isLogin ? 'GİRİŞ YAP' : 'KAYIT OL'}</button>
            <button class="mp-btn" style="flex:0 0 auto;" id="nick-cancel-btn">İPTAL</button>
          </div>
        </div>
      `;

      const nickInput = this.nickModalEl.querySelector<HTMLInputElement>('#auth-nick-input')!;
      const passInput = this.nickModalEl.querySelector<HTMLInputElement>('#auth-pass-input')!;
      const msgEl = this.nickModalEl.querySelector<HTMLElement>('#nick-modal-msg')!;
      const submitBtn = this.nickModalEl.querySelector<HTMLButtonElement>('#auth-submit-btn')!;

      nickInput.focus();

      this.nickModalEl.querySelector('#auth-tab-login')!.addEventListener('click', () => {
        authTab = 'login';
        renderLoggedOut();
      });
      this.nickModalEl.querySelector('#auth-tab-register')!.addEventListener('click', () => {
        authTab = 'register';
        renderLoggedOut();
      });
      this.nickModalEl.querySelector('#nick-cancel-btn')!.addEventListener('click', () => {
        this.nickModalEl.classList.add('hidden');
      });

      const doSubmit = async (): Promise<void> => {
        const nick = nickInput.value.trim();
        const pass = passInput.value;
        if (nick.length < 3 || nick.length > 18) {
          msgEl.style.color = '#fca5a5';
          msgEl.textContent = 'Kullanıcı adı 3–18 karakter olmalıdır.';
          return;
        }
        if (pass.length < 4) {
          msgEl.style.color = '#fca5a5';
          msgEl.textContent = 'Şifre en az 4 karakter olmalıdır.';
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = isLogin ? 'GİRİŞ YAPILIYOR...' : 'KAYIT OLUNUYOR...';
        msgEl.style.color = '#9ca3af';
        msgEl.textContent = 'Sunucuya bağlanılıyor...';

        const res = isLogin
          ? await loginAccount(this.getServerUrl(), nick, pass)
          : await registerAccount(this.getServerUrl(), nick, pass);

        if (!res.ok || !res.session) {
          submitBtn.disabled = false;
          submitBtn.textContent = isLogin ? 'GİRİŞ YAP' : 'KAYIT OL';
          msgEl.style.color = '#fca5a5';
          msgEl.textContent = res.error ?? (isLogin ? 'Giriş yapılamadı.' : 'Kayıt olunamadı.');
          return;
        }

        this.applyAuthSession(res.session);
        this.nickModalEl.classList.add('hidden');
        if (this.activeTab === 'siralama') this.renderLeaderboardTab();
      };

      submitBtn.addEventListener('click', () => void doSubmit());
      [nickInput, passInput].forEach((el) => {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void doSubmit();
          } else if (e.key === 'Escape') {
            this.nickModalEl.classList.add('hidden');
          }
        });
      });
    };

    if (this.authSession) {
      renderLoggedIn();
    } else {
      renderLoggedOut();
    }
    this.nickModalEl.classList.remove('hidden');
  }

  private openFeedbackModal(): void {
    const modal = this.menuRoot.querySelector<HTMLElement>('#feedback-modal')!;
    let category: 'oneri' | 'bug' | 'sikayet' | 'genel' = 'oneri';
    let busy = false;
    const circuitName = this.getSelectedCircuit()?.nameTr ?? this.selectedCircuitId;
    const className = this.getVehicleClassMeta(this.selectedVehicleClass).nameTr;

    const toHttpBase = (wsUrl: string): string =>
      wsUrl
        .replace(/^wss:\/\//i, 'https://')
        .replace(/^ws:\/\//i, 'http://')
        .replace(/\/+$/, '');

    const defaultNick = getSavedNickname() ?? this.nickname;
    const render = (statusText = '', isOk = false): void => {
      modal.innerHTML = `
        <div class="nick-modal-card" style="width:min(460px,94vw);">
          <div class="pause-title" style="font-size:26px;">GERİ BİLDİRİM</div>
          <div class="pause-sub" style="margin:0;">Pist: <b>${circuitName}</b> · Araç: <b>${className}</b></div>
          <div>
            <div class="mp-field-label">Kategori</div>
            <div class="fb-cat-grid">
              <button class="fb-cat-btn ${category === 'oneri' ? 'active' : ''}" data-fbcat="oneri">Öneri</button>
              <button class="fb-cat-btn ${category === 'bug' ? 'active' : ''}" data-fbcat="bug">Hata / Bug</button>
              <button class="fb-cat-btn ${category === 'sikayet' ? 'active' : ''}" data-fbcat="sikayet">Şikayet</button>
              <button class="fb-cat-btn ${category === 'genel' ? 'active' : ''}" data-fbcat="genel">Genel</button>
            </div>
          </div>
          <div>
            <div class="mp-field-label">Pilot Adı</div>
            <input type="text" class="mp-input" id="fb-nick" maxlength="18" value="${defaultNick.replace(/"/g, '&quot;')}" />
          </div>
          <div>
            <div class="mp-field-label" style="display:flex;justify-content:space-between;">
              <span>Mesajın</span>
              <span id="fb-count">0 / 1500</span>
            </div>
            <textarea class="fb-textarea" id="fb-msg" maxlength="1500" placeholder="Fikrini, karşılaştığın hatayı veya geliştirme önerini yaz..."></textarea>
          </div>
          <div id="fb-status" style="font-size:12px;min-height:16px;color:${isOk ? '#4ade80' : '#fca5a5'};">${statusText}</div>
          <div class="mp-actions-row">
            <button class="mp-btn primary" id="fb-send-btn" ${busy ? 'disabled' : ''}>${busy ? 'GÖNDERİLİYOR...' : 'GÖNDER'}</button>
            <button class="mp-btn" style="flex:0 0 auto;" id="fb-close-btn">KAPAT</button>
          </div>
        </div>
      `;

      const msgEl = modal.querySelector<HTMLTextAreaElement>('#fb-msg')!;
      const nickEl = modal.querySelector<HTMLInputElement>('#fb-nick')!;
      const countEl = modal.querySelector('#fb-count')!;
      const statusEl = modal.querySelector<HTMLElement>('#fb-status')!;
      const sendBtn = modal.querySelector<HTMLButtonElement>('#fb-send-btn')!;

      msgEl.addEventListener('input', () => {
        countEl.textContent = `${msgEl.value.length} / 1500`;
      });

      modal.querySelectorAll<HTMLButtonElement>('[data-fbcat]').forEach((b) => {
        b.addEventListener('click', () => {
          category = b.dataset.fbcat as typeof category;
          const prevMsg = msgEl.value;
          const prevNick = nickEl.value;
          render(statusText, isOk);
          modal.querySelector<HTMLTextAreaElement>('#fb-msg')!.value = prevMsg;
          modal.querySelector<HTMLInputElement>('#fb-nick')!.value = prevNick;
          modal.querySelector('#fb-count')!.textContent = `${prevMsg.length} / 1500`;
        });
      });

      modal.querySelector('#fb-close-btn')!.addEventListener('click', () => {
        modal.classList.add('hidden');
      });

      sendBtn.addEventListener('click', async () => {
        const message = msgEl.value.trim();
        const nickname = nickEl.value.trim() || this.nickname || 'Pilot';
        if (message.length < 5) {
          statusEl.style.color = '#fca5a5';
          statusEl.textContent = 'Lütfen en az 5 karakter yazın.';
          return;
        }
        busy = true;
        sendBtn.disabled = true;
        sendBtn.textContent = 'GÖNDERİLİYOR...';
        statusEl.style.color = '#9ca3af';
        statusEl.textContent = 'Sunucuya iletiliyor...';

        try {
          const url = `${toHttpBase(this.getServerUrl())}/api/feedback`;
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              category,
              nickname,
              message,
              circuit: circuitName,
              vehicleClass: className,
            }),
          });
          const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
          if (!resp.ok || !data.ok) {
            statusEl.style.color = '#fca5a5';
            statusEl.textContent =
              resp.status === 429
                ? data.error ?? 'Çok sık gönderim yaptın. Lütfen birkaç dakika bekle.'
                : data.error ?? 'Mesaj gönderilemedi. Lütfen tekrar dene.';
          } else {
            statusEl.style.color = '#4ade80';
            statusEl.textContent = 'Mesajın iletildi, teşekkürler!';
            msgEl.value = '';
            countEl.textContent = '0 / 1500';
          }
        } catch {
          statusEl.style.color = '#fca5a5';
          statusEl.textContent = 'Sunucuya ulaşılamadı. Lütfen biraz sonra tekrar dene.';
        } finally {
          busy = false;
          sendBtn.disabled = false;
          sendBtn.textContent = 'GÖNDER';
        }
      });
    };

    render();
    modal.classList.remove('hidden');
  }

  private async refreshLeaderboard(): Promise<void> {
    this.lbLoading = true;
    this.renderLeaderboardTab();
    try {
      const res = await fetchLeaderboard(this.getServerUrl(), this.lbCircuitId, this.lbVehicleClass);
      this.lbEntries = res.entries;
      this.lbSource = res.source;
    } catch {
      this.lbEntries = [];
      this.lbSource = 'local';
    } finally {
      this.lbLoading = false;
      if (this.activeTab === 'sampiyona') {
      this.footerEl.classList.add('hidden');
      this.renderChampionshipTab();
      return;
    }

    if (this.activeTab === 'siralama') {
        this.renderLeaderboardTab();
      }
    }
  }

  private renderChampionshipTab(): void {
    const st = this.champManager.getState();

    if (!st) {
      this.stageEl.innerHTML = `
        <div class="champ-layout menu-interactive" style="grid-template-columns:minmax(420px, 600px);">
          <div class="champ-panel">
            <div class="ms-drawer-head">
              <div class="ms-drawer-title">Şampiyona / Kariyer Modu</div>
              <div class="ms-drawer-badge">8 Yarışlık Sezon</div>
            </div>
            <div class="mp-body">
              <div style="font-size:13px;color:#e5e7eb;line-height:1.5;">
                8 ikonik pistten oluşan FIA puanlı (25–18–15–12–10–8–6–4) sezonda <b>Pilotlar</b> ve <b>Takımlar</b> şampiyonluğu için yarış!
              </div>
              <div class="ms-device-note">
                Takım: <b>${this.selectedTeam.name}</b> · Sınıf: <b>${this.getVehicleClassMeta(this.selectedVehicleClass).nameTr}</b> · Zorluk: <b>${AI_DIFFICULTY_LABELS_TR[this.selectedDifficulty]}</b>
              </div>
              <button class="mp-btn primary" id="champ-start-btn">YENİ SEZON BAŞLAT</button>
            </div>
          </div>
        </div>
      `;
      this.stageEl.querySelector('#champ-start-btn')!.addEventListener('click', () => {
        this.champManager.startNewSeason(
          this.selectedTeam.id,
          this.nickname,
          this.selectedVehicleClass,
          this.selectedDifficulty,
        );
        this.renderChampionshipTab();
      });
      return;
    }

    const curRound = this.champManager.getCurrentRound();
    const roundRows = st.rounds
      .map(
        (r, idx) => `
      <div class="champ-round-row ${idx === st.currentRoundIndex ? 'current' : r.completed ? 'done' : ''}">
        <span><b>${r.round}.</b> ${r.nameTr} <span style="color:#9ca3af;font-size:10px;">(${r.countryTr})</span></span>
        <span style="font-size:11px;font-weight:700;color:${r.completed ? '#4ade80' : idx === st.currentRoundIndex ? '#f5b700' : '#9ca3af'};">
          ${r.completed ? `P${r.playerPosition ?? '-'} ✓` : idx === st.currentRoundIndex ? 'SIRADAKİ' : `${r.laps} TUR`}
        </span>
      </div>`,
      )
      .join('');

    const driverRows = st.drivers
      .map(
        (d, i) => `
      <tr class="${d.isPlayer ? 'is-me' : ''}">
        <td>${i + 1}</td>
        <td><span style="display:inline-block;width:4px;height:11px;background:${d.teamColor};transform:skewX(-12deg);margin-right:6px;"></span>${d.name}</td>
        <td>${d.wins}</td>
        <td style="text-align:right;"><b>${d.points}</b></td>
      </tr>`,
      )
      .join('');

    const teamRows = st.teams
      .map(
        (tm, i) => `
      <tr>
        <td>${i + 1}</td>
        <td><span style="display:inline-block;width:4px;height:11px;background:${tm.teamColor};transform:skewX(-12deg);margin-right:6px;"></span>${tm.teamName}</td>
        <td style="text-align:right;"><b>${tm.points}</b></td>
      </tr>`,
      )
      .join('');

    this.stageEl.innerHTML = `
      <div class="champ-layout menu-interactive">
        <div class="champ-panel">
          <div class="ms-drawer-head">
            <div class="ms-drawer-title">Sezon ${st.seasonNumber} Takvimi</div>
            <button class="pause-mini-btn" id="champ-reset-btn">Yeni Sezon</button>
          </div>
          <div class="ms-scroll">${roundRows}</div>
          <div style="padding:12px 14px;border-top:1px solid rgba(255,255,255,0.1);display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;gap:12px;flex-wrap:wrap;font-size:11px;justify-content:center;">
              <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                <input type="checkbox" id="ch-col-chk" ${this.collisionsEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Çarpışmalar
              </label>
              <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                <input type="checkbox" id="ch-dmg-chk" ${this.damageEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Hasar
              </label>
              <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                <input type="checkbox" id="ch-pen-chk" ${this.penaltiesEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Cezalar
              </label>
              <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                <input type="checkbox" id="ch-wear-chk" ${this.tireWearEnabled ? 'checked' : ''} style="accent-color:#e10600;" /> Lastik Aş.
              </label>
            </div>
            ${
              curRound
                ? `<button class="mp-btn primary" id="champ-next-btn" style="width:100%;">SIRADAKİ YARIŞA ÇIK (${curRound.round}/8 • ${curRound.nameTr})</button>`
                : `<div style="text-align:center;font-weight:800;color:#4ade80;padding:6px;">SEZON TAMAMLANDI! ŞAMPİYON: ${st.drivers[0]?.name ?? '-'}</div>`
            }
          </div>
        </div>

        <div class="champ-panel">
          <div class="ms-drawer-head">
            <div class="ms-drawer-title">Pilotlar &amp; Takımlar Şampiyonası</div>
          </div>
          <div class="lb-table-scroll">
            <div class="ms-setting-label" style="margin-top:8px;">Pilotlar Şampiyonası</div>
            <table class="lb-table">
              <thead><tr><th>#</th><th>Pilot</th><th>Gal.</th><th style="text-align:right;">Puan</th></tr></thead>
              <tbody>${driverRows}</tbody>
            </table>
            <div class="ms-setting-label" style="margin-top:14px;">Takımlar Şampiyonası</div>
            <table class="lb-table">
              <thead><tr><th>#</th><th>Takım</th><th style="text-align:right;">Puan</th></tr></thead>
              <tbody>${teamRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    this.stageEl.querySelector('#champ-reset-btn')?.addEventListener('click', () => {
      this.champManager.startNewSeason(
        this.selectedTeam.id,
        this.nickname,
        this.selectedVehicleClass,
        this.selectedDifficulty,
      );
      this.renderChampionshipTab();
    });

    this.stageEl.querySelector<HTMLInputElement>('#ch-col-chk')?.addEventListener('change', (e) => {
      this.collisionsEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ collisionsEnabled: this.collisionsEnabled });
    });
    this.stageEl.querySelector<HTMLInputElement>('#ch-dmg-chk')?.addEventListener('change', (e) => {
      this.damageEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ damageEnabled: this.damageEnabled });
    });
    this.stageEl.querySelector<HTMLInputElement>('#ch-pen-chk')?.addEventListener('change', (e) => {
      this.penaltiesEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ penaltiesEnabled: this.penaltiesEnabled });
    });
    this.stageEl.querySelector<HTMLInputElement>('#ch-wear-chk')?.addEventListener('change', (e) => {
      this.tireWearEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ tireWearEnabled: this.tireWearEnabled });
    });

    this.stageEl.querySelector('#champ-next-btn')?.addEventListener('click', () => {
      if (!curRound) return;
      const feature = this.getCircuitFeatureById(curRound.circuitId) ?? this.getDefaultFeature();
      if (!feature) return;
      const team = FICTIONAL_TEAMS.find((t) => t.id === st.playerTeamId) ?? this.selectedTeam;
      this.selectedCircuitId = curRound.circuitId;
      this.selectedWeather = curRound.weather;
      this.callbacks.onStartRace({
        feature,
        circuitId: curRound.circuitId,
        vehicleClass: st.vehicleClass,
        team,
        tireCompound: curRound.weather === 'rain' ? 'wet' : this.selectedTireCompound,
        weather: curRound.weather,
        sessionMode: 'race',
        lapCount: curRound.laps,
        aiDifficulty: st.difficulty,
        collisionsEnabled: this.collisionsEnabled,
        damageEnabled: this.damageEnabled,
        penaltiesEnabled: this.penaltiesEnabled,
        tireWearEnabled: this.tireWearEnabled,
        quality: this.selectedQuality,
        masterVolume: this.masterVolume,
        isChampionship: true,
        setup: this.getSetupForCircuit(curRound.circuitId),
      });
    });
  }

  private renderLeaderboardTab(): void {
    const circuitOpts = this.circuits
      .map((c) => `<option value="${c.id}" ${c.id === this.lbCircuitId ? 'selected' : ''}>${c.nameTr} (${c.countryTr})</option>`)
      .join('');
    const classOpts = VEHICLE_CLASSES.map(
      (vc) => `<option value="${vc.id}" ${vc.id === this.lbVehicleClass ? 'selected' : ''}>${vc.nameTr}</option>`,
    ).join('');

    const rows = this.lbEntries
      .map((e) => {
        const team = FICTIONAL_TEAMS.find((t) => t.id === e.teamId);
        const isMe = e.nickname.toLocaleLowerCase('tr') === this.nickname.toLocaleLowerCase('tr');
        const gapStr = e.rank === 1 ? 'LİDER' : `+${(e.gapMs / 1000).toFixed(3)}s`;
        return `
        <tr class="${isMe ? 'is-me' : ''}">
          <td><span class="lb-rank-num">${e.rank}</span></td>
          <td>${e.nickname}${e.isBenchmark ? ' <span style="color:#6b7280;font-size:10px;">(AI)</span>' : ''}</td>
          <td><span style="display:inline-block;width:4px;height:11px;background:${team?.primaryColor ?? '#64748b'};transform:skewX(-12deg);margin-right:6px;vertical-align:middle;"></span>${team?.code ?? 'APX'}</td>
          <td>${formatLapTime(e.lapTimeMs / 1000)}</td>
          <td style="color:${e.penaltiesSec > 0 ? '#ef4444' : '#6b7280'};">${e.penaltiesSec > 0 ? `+${e.penaltiesSec}s` : '—'}</td>
          <td><b>${formatLapTime(e.totalTimeMs / 1000)}</b></td>
          <td style="text-align:right;color:#9ca3af;">${gapStr}</td>
        </tr>`;
      })
      .join('');

    this.stageEl.innerHTML = `
      <div class="lb-layout menu-interactive">
        <div class="ms-drawer-head">
          <div class="ms-drawer-title">Küresel Sıralama</div>
          <span class="lb-source-badge ${this.lbSource === 'local' ? 'local' : ''}">${this.lbSource === 'server' ? 'CANLI SUNUCU' : 'YEREL / BENCHMARK'}</span>
        </div>
        <div class="lb-toolbar">
          <div class="lb-filters">
            <select class="mp-select" style="width:240px;" id="lb-circuit-sel">${circuitOpts}</select>
            <select class="mp-select" style="width:200px;" id="lb-class-sel">${classOpts}</select>
          </div>
          <button class="pause-mini-btn" id="lb-refresh-btn">${this.lbLoading ? 'Yükleniyor...' : 'YENİLE'}</button>
        </div>
        <div class="lb-table-scroll">
          <table class="lb-table">
            <thead>
              <tr><th>Sıra</th><th>Pilot</th><th>Takım</th><th>Tur</th><th>Ceza</th><th>Toplam</th><th style="text-align:right;">Fark</th></tr>
            </thead>
            <tbody>${rows || `<tr><td colspan="7" style="text-align:center;color:#9ca3af;padding:24px;">${this.lbLoading ? 'Sıralama yükleniyor...' : 'Bu pist ve sınıf için henüz kayıt yok.'}</td></tr>`}</tbody>
          </table>
        </div>
      </div>
    `;

    this.stageEl.querySelector<HTMLSelectElement>('#lb-circuit-sel')?.addEventListener('change', (e) => {
      this.lbCircuitId = (e.target as HTMLSelectElement).value;
      void this.refreshLeaderboard();
    });
    this.stageEl.querySelector<HTMLSelectElement>('#lb-class-sel')?.addEventListener('change', (e) => {
      this.lbVehicleClass = (e.target as HTMLSelectElement).value as VehicleClassId;
      void this.refreshLeaderboard();
    });
    this.stageEl.querySelector('#lb-refresh-btn')?.addEventListener('click', () => {
      void this.refreshLeaderboard();
    });
  }

  private renderMultiplayerTab(): void {
    const snap = this.mpSnapshot;

    if (!snap) {
      this.stageEl.innerHTML = `
        <div class="mp-layout menu-interactive">
          <div class="mp-panel">
            <div class="ms-drawer-head">
              <div class="ms-drawer-title">Oda Kur (Host Co-op)</div>
              <div class="ms-drawer-badge">3 Adım</div>
            </div>
            <div class="mp-body">
              <div style="font-size:13px;color:#e5e7eb;line-height:1.5;">
                <b>1. Pist Seçimi</b> › <b>2. Araç &amp; Takım</b> › <b>3. Oda Kuralları</b> adımlarıyla arkadaşlarınla 20 kişilik özel lobi oluştur!
              </div>
              <button class="mp-btn primary" id="mp-host-wizard-btn">ODA KUR (HOST)</button>
              <div class="ms-device-note">
                Varsayılan sunucu: <b>${DEFAULT_SERVER_URL}</b>${DEFAULT_SERVER_URL.includes('localhost') ? ' (yerel: <b>npm run dev:server</b>)' : ' (ilk istekte uyanması 20–40 sn sürebilir)'}.
              </div>
              ${this.mpStatusText ? `<div class="mp-status-note ${this.mpStatusOk ? 'ok' : ''}">${this.mpStatusText}</div>` : ''}
            </div>
          </div>

          <div class="mp-panel">
            <div class="ms-drawer-head">
              <div class="ms-drawer-title">Kodla Katıl</div>
              <div class="ms-drawer-badge">6 Haneli Kod</div>
            </div>
            <div class="mp-body">
              <div>
                <div class="mp-field-label">Pilot Adı</div>
                <input type="text" class="mp-input" id="mp-name-input" maxlength="18" value="${this.mpPlayerName.replace(/"/g, '&quot;')}" />
              </div>
              <div>
                <div class="mp-field-label">Sunucu Adresi (WebSocket)</div>
                <input type="text" class="mp-input" id="mp-server-input" value="${this.mpServerUrl.replace(/"/g, '&quot;')}" />
              </div>
              <div>
                <div class="mp-field-label">Arkadaşının Oda Kodu</div>
                <input type="text" class="mp-input code-input" id="mp-code-input" maxlength="6" placeholder="AF7K2P" value="${this.mpJoinCode.replace(/"/g, '&quot;')}" />
              </div>
              <button class="mp-btn" id="mp-join-btn" ${this.mpBusy ? 'disabled' : ''}>KODLA KATIL</button>
            </div>
          </div>
        </div>
      `;

      const nameEl = this.stageEl.querySelector<HTMLInputElement>('#mp-name-input')!;
      const urlEl = this.stageEl.querySelector<HTMLInputElement>('#mp-server-input')!;
      const codeEl = this.stageEl.querySelector<HTMLInputElement>('#mp-code-input')!;

      nameEl.addEventListener('input', () => {
        this.mpPlayerName = nameEl.value;
      });
      urlEl.addEventListener('input', () => {
        this.mpServerUrl = urlEl.value;
        const trimmed = urlEl.value.trim();
        saveUserPrefs({ customServerUrl: !trimmed || trimmed === DEFAULT_SERVER_URL ? '' : trimmed });
      });
      codeEl.addEventListener('input', () => {
        codeEl.value = codeEl.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        this.mpJoinCode = codeEl.value;
      });

      this.stageEl.querySelector('#mp-host-wizard-btn')!.addEventListener('click', () => {
        this.mpStatusText = '';
        this.wizardMode = 'coop_host';
        this.wizardStep = 1;
        this.renderView();
      });

      this.stageEl.querySelector('#mp-join-btn')!.addEventListener('click', async () => {
        const code = this.mpJoinCode.trim().toUpperCase();
        if (code.length < 4) {
          this.mpStatusText = 'Lütfen geçerli bir 6 haneli oda kodu girin.';
          this.mpStatusOk = false;
          this.renderMultiplayerTab();
          return;
        }
        this.mpBusy = true;
        this.mpStatusText = `${code} odasına katılınıyor...`;
        this.mpStatusOk = true;
        this.renderMultiplayerTab();
        try {
          await this.mpClient.joinRoomByCode(this.mpServerUrl.trim(), code, {
            name: this.mpPlayerName.trim() || 'Pilot',
            teamId: this.selectedTeam.id,
            vehicleClass: this.selectedVehicleClass,
          });
          this.mpStatusText = `${code} odasına katıldın!`;
          this.mpStatusOk = true;
          this.mpSnapshot = this.mpClient.getSnapshot();
        } catch (err) {
          this.mpStatusText = `Odaya katılınamadı: ${err instanceof Error ? err.message : String(err)}`;
          this.mpStatusOk = false;
        } finally {
          this.mpBusy = false;
          this.renderMultiplayerTab();
        }
      });
      return;
    }

    // Connected Lobby View
    const isHost = this.mpClient.isHost;
    const circuitOpts = this.circuits
      .map((c) => `<option value="${c.id}" ${c.id === snap.circuitId ? 'selected' : ''}>${c.nameTr} (${c.countryTr})</option>`)
      .join('');
    const myClassOpts = VEHICLE_CLASSES.map(
      (vc) => `<option value="${vc.id}" ${vc.id === snap.vehicleClass ? 'selected' : ''}>${vc.nameTr}</option>`,
    ).join('');
    const myTeamOpts = FICTIONAL_TEAMS.map(
      (t) => `<option value="${t.id}" ${t.id === this.selectedTeam.id ? 'selected' : ''}>${t.code} — ${t.name}</option>`,
    ).join('');

    const shortClassTag = (vcId: string): string => {
      if (vcId === 'classic_v8') return 'V8';
      if (vcId === 'classic_v10') return 'V10';
      if (vcId === 'classic_v12') return 'V12';
      if (vcId === 'electric_fe') return 'GEN3';
      if (vcId === 'safety_gt') return 'GT GÜVENLİK';
      return 'V6 27';
    };

    const playerRows = snap.players
      .map((p) => {
        const tm = FICTIONAL_TEAMS.find((t) => t.id === p.teamId);
        const clsLbl = shortClassTag(p.vehicleClass);
        return `
      <div class="mp-player-row ${p.sessionId === snap.hostSessionId ? 'is-host' : ''}">
        <span style="display:flex;align-items:center;gap:6px;min-width:0;">
          <span style="display:inline-block;width:4px;height:14px;background:${tm?.primaryColor ?? '#64748b'};transform:skewX(-12deg);flex:0 0 auto;"></span>
          <span><b>${p.name}</b>${p.sessionId === snap.hostSessionId ? ' (HOST)' : ''} <span style="color:#9ca3af;font-size:10px;font-weight:700;">• ${clsLbl} • ${tm?.code ?? 'APX'}</span></span>
        </span>
        <span style="color:${p.ready ? '#4ade80' : '#9ca3af'};font-size:11px;font-weight:700;flex:0 0 auto;">${p.sessionId === snap.hostSessionId ? 'HOST' : p.ready ? 'HAZIR' : 'BEKLİYOR'}</span>
      </div>`;
      })
      .join('');

    const chatRows = snap.chat
      .slice(-30)
      .map((m) => `<div class="mp-chat-msg"><b>${m.sender}:</b> ${m.text}</div>`)
      .join('');

    this.stageEl.innerHTML = `
      <div class="mp-layout menu-interactive">
        <div class="mp-panel">
          <div class="ms-drawer-head">
            <div class="ms-drawer-title">Co-op Lobi</div>
            <div class="ms-drawer-badge">${snap.players.length} / 20 Pilot</div>
          </div>
          <div class="mp-body">
            <div class="mp-room-code-box">
              <div>
                <div class="mp-field-label" style="margin:0;">Oda Kodu</div>
                <div class="mp-room-code-val">${snap.roomCode}</div>
              </div>
              <button class="mp-btn" style="flex:0 0 auto;padding:8px 14px;" id="mp-copy-btn">KOPYALA</button>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px 10px;background:rgba(225,6,0,0.08);border:1px solid rgba(225,6,0,0.28);border-radius:2px;">
              <div>
                <div class="mp-field-label" style="color:#fecaca;">Oda Klasmanı (Aynı Sınıf)</div>
                <select class="mp-select" id="mp-my-class-sel" ${isHost ? '' : 'disabled'}>${myClassOpts}</select>
              </div>
              <div>
                <div class="mp-field-label" style="color:#fecaca;">Senin Takımın</div>
                <select class="mp-select" id="mp-my-team-sel">${myTeamOpts}</select>
              </div>
            </div>

            <div>
              <div class="mp-field-label">Pist</div>
              <select class="mp-select" id="mp-circuit-sel" ${isHost ? '' : 'disabled'}>${circuitOpts}</select>
            </div>
            <div style="display:grid;grid-template-columns:1fr 88px;gap:8px;">
              <div>
                <div class="mp-field-label">Hava</div>
                <select class="mp-select" id="mp-weather-sel" ${isHost ? '' : 'disabled'}>
                  <option value="day" ${snap.weather === 'day' ? 'selected' : ''}>Gündüz</option>
                  <option value="sunset" ${snap.weather === 'sunset' ? 'selected' : ''}>Gün Batımı</option>
                  <option value="night" ${snap.weather === 'night' ? 'selected' : ''}>Gece</option>
                  <option value="rain" ${snap.weather === 'rain' ? 'selected' : ''}>Yağmur</option>
                </select>
              </div>
              <div>
                <div class="mp-field-label">Tur</div>
                <select class="mp-select" id="mp-laps-sel" ${isHost ? '' : 'disabled'}>
                  ${[1, 3, 5, 10, 15, 25, 50]
                    .map((l) => `<option value="${l}" ${snap.totalLaps === l ? 'selected' : ''}>${l}</option>`)
                    .join('')}
                </select>
              </div>
            </div>

            ${
              snap.aiCount > 0 ? '' : ''
            }<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.09);border-radius:2px;font-size:12px;">
              <label style="display:inline-flex;align-items:center;gap:6px;font-weight:600;cursor:${isHost ? 'pointer' : 'default'};">
                <input type="checkbox" id="mp-ai-toggle" ${snap.aiCount > 0 ? 'checked' : ''} ${isHost ? '' : 'disabled'} style="accent-color:#e10600;" />
                AI Rakipler: <b style="color:${snap.aiCount > 0 ? '#4ade80' : '#fca5a5'};">${snap.aiCount > 0 ? 'AÇIK' : 'KAPALI'}</b>
              </label>
              <span style="font-size:11px;color:#9ca3af;font-weight:600;">${
                snap.aiCount > 0
                  ? `${snap.aiCount} AI (${AI_DIFFICULTY_LABELS_TR[snap.aiDifficulty as AiDifficulty] ?? 'Normal'})`
                  : 'AI: KAPALI'
              }</span>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;opacity:${snap.aiCount > 0 ? '1' : '0.45'};">
              <div>
                <div class="mp-field-label">AI Rakip Sayısı</div>
                <select class="mp-select" id="mp-aicount-sel" ${isHost && snap.aiCount > 0 ? '' : 'disabled'}>
                  ${[1, 2, 3, 4, 5, 6, 7]
                    .map((n) => `<option value="${n}" ${(snap.aiCount > 0 ? snap.aiCount : this.mpLastAiCount) === n ? 'selected' : ''}>${n} AI</option>`)
                    .join('')}
                </select>
              </div>
              <div>
                <div class="mp-field-label">AI Zorluğu</div>
                <select class="mp-select" id="mp-aidiff-sel" ${isHost && snap.aiCount > 0 ? '' : 'disabled'}>
                  <option value="easy" ${snap.aiDifficulty === 'easy' ? 'selected' : ''}>Kolay</option>
                  <option value="normal" ${snap.aiDifficulty === 'normal' ? 'selected' : ''}>Normal</option>
                  <option value="hard" ${snap.aiDifficulty === 'hard' ? 'selected' : ''}>Zor</option>
                </select>
              </div>
            </div>

            <div style="display:flex;gap:12px;flex-wrap:wrap;font-size:12px;padding:6px 10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.09);border-radius:2px;">
              <label style="display:inline-flex;align-items:center;gap:5px;cursor:${isHost ? 'pointer' : 'default'};">
                <input type="checkbox" id="mp-col-chk" ${snap.collisionsEnabled ? 'checked' : ''} ${isHost ? '' : 'disabled'} style="accent-color:#e10600;" /> Çarpışmalar
              </label>
              <label style="display:inline-flex;align-items:center;gap:5px;cursor:${isHost ? 'pointer' : 'default'};">
                <input type="checkbox" id="mp-dmg-chk" ${snap.damageEnabled ? 'checked' : ''} ${isHost ? '' : 'disabled'} style="accent-color:#e10600;" /> Hasar
              </label>
              <label style="display:inline-flex;align-items:center;gap:5px;cursor:${isHost ? 'pointer' : 'default'};">
                <input type="checkbox" id="mp-pen-chk" ${snap.penaltiesEnabled ? 'checked' : ''} ${isHost ? '' : 'disabled'} style="accent-color:#e10600;" /> Cezalar
              </label>
              <label style="display:inline-flex;align-items:center;gap:5px;cursor:${isHost ? 'pointer' : 'default'};">
                <input type="checkbox" id="mp-wear-chk" ${snap.tireWearEnabled ? 'checked' : ''} ${isHost ? '' : 'disabled'} style="accent-color:#e10600;" /> Lastik Aşınması
              </label>
            </div>

            <div>
              <div class="mp-field-label">Bağlı Pilotlar</div>
              <div class="mp-player-list">${playerRows}</div>
            </div>

            <div class="mp-actions-row">
              ${
                isHost
                  ? `<button class="mp-btn primary" id="mp-start-btn">YARIŞI BAŞLAT</button>`
                  : `<button class="mp-btn ${this.mpReady ? 'primary' : ''}" id="mp-ready-btn">${this.mpReady ? 'HAZIR ✓' : 'HAZIR OL'}</button>`
              }
              <button class="mp-btn" style="flex:0 0 auto;" id="mp-leave-btn">AYRIL</button>
            </div>
          </div>
        </div>

        <div class="mp-panel">
          <div class="ms-drawer-head">
            <div class="ms-drawer-title">Lobi Sohbeti</div>
          </div>
          <div class="mp-body">
            <div class="mp-chat-log" id="mp-chat-log">${chatRows || '<div style="color:#6b7280;">Henüz mesaj yok.</div>'}</div>
            <div class="mp-actions-row">
              <input type="text" class="mp-input" id="mp-chat-input" placeholder="Mesaj yazıp Enter'a basın..." />
              <button class="mp-btn" style="flex:0 0 auto;" id="mp-chat-send">GÖNDER</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const chatLog = this.stageEl.querySelector('#mp-chat-log');
    if (chatLog) chatLog.scrollTop = chatLog.scrollHeight;

    this.stageEl.querySelector('#mp-copy-btn')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(snap.roomCode).catch(() => {});
      const btn = this.stageEl.querySelector('#mp-copy-btn');
      if (btn) btn.textContent = 'KOPYALANDI';
    });

    // Host sets shared room vehicle class; every player picks their own team/livery
    this.stageEl.querySelector<HTMLSelectElement>('#mp-my-class-sel')?.addEventListener('change', (e) => {
      if (!isHost) return;
      const cls = (e.target as HTMLSelectElement).value as VehicleClassId;
      this.selectedVehicleClass = cls;
      saveUserPrefs({ vehicleClass: cls });
      this.callbacks.onSelectVehicleClass(cls);
      this.mpClient.updateSettings({ vehicleClass: cls });
    });
    this.stageEl.querySelector<HTMLSelectElement>('#mp-my-team-sel')?.addEventListener('change', (e) => {
      const team = FICTIONAL_TEAMS.find((t) => t.id === (e.target as HTMLSelectElement).value);
      if (team) {
        this.selectedTeam = team;
        saveUserPrefs({ teamId: team.id });
        this.callbacks.onSelectTeam(team);
        this.mpClient.setPlayerCar(snap.vehicleClass, team.id);
      }
    });

    if (isHost) {
      this.stageEl.querySelector<HTMLSelectElement>('#mp-circuit-sel')?.addEventListener('change', (e) => {
        this.mpClient.updateSettings({ circuitId: (e.target as HTMLSelectElement).value });
      });
      this.stageEl.querySelector<HTMLSelectElement>('#mp-weather-sel')?.addEventListener('change', (e) => {
        this.mpClient.updateSettings({ weather: (e.target as HTMLSelectElement).value });
      });
      this.stageEl.querySelector<HTMLSelectElement>('#mp-laps-sel')?.addEventListener('change', (e) => {
        this.mpClient.updateSettings({ totalLaps: parseInt((e.target as HTMLSelectElement).value, 10) });
      });
      this.stageEl.querySelector<HTMLInputElement>('#mp-ai-toggle')?.addEventListener('change', (e) => {
        const enabled = (e.target as HTMLInputElement).checked;
        this.mpClient.updateSettings({ aiCount: enabled ? Math.max(1, this.mpLastAiCount) : 0 });
      });
      this.stageEl.querySelector<HTMLSelectElement>('#mp-aicount-sel')?.addEventListener('change', (e) => {
        const n = parseInt((e.target as HTMLSelectElement).value, 10);
        if (n >= 1) this.mpLastAiCount = n;
        this.mpClient.updateSettings({ aiCount: n });
      });
      this.stageEl.querySelector<HTMLSelectElement>('#mp-aidiff-sel')?.addEventListener('change', (e) => {
        this.mpClient.updateSettings({
          aiDifficulty: (e.target as HTMLSelectElement).value as AiDifficulty,
        });
      });
      this.stageEl.querySelector<HTMLInputElement>('#mp-col-chk')?.addEventListener('change', (e) => {
        this.mpClient.updateSettings({ collisionsEnabled: (e.target as HTMLInputElement).checked });
      });
      this.stageEl.querySelector<HTMLInputElement>('#mp-dmg-chk')?.addEventListener('change', (e) => {
        this.mpClient.updateSettings({ damageEnabled: (e.target as HTMLInputElement).checked });
      });
      this.stageEl.querySelector<HTMLInputElement>('#mp-pen-chk')?.addEventListener('change', (e) => {
        this.mpClient.updateSettings({ penaltiesEnabled: (e.target as HTMLInputElement).checked });
      });
      this.stageEl.querySelector<HTMLInputElement>('#mp-wear-chk')?.addEventListener('change', (e) => {
        this.mpClient.updateSettings({ tireWearEnabled: (e.target as HTMLInputElement).checked });
      });
      this.stageEl.querySelector('#mp-start-btn')?.addEventListener('click', () => {
        this.mpClient.startRace();
      });
    } else {
      this.stageEl.querySelector('#mp-ready-btn')?.addEventListener('click', () => {
        this.mpReady = !this.mpReady;
        this.mpClient.setReady(this.mpReady);
        this.renderMultiplayerTab();
      });
    }

    this.stageEl.querySelector('#mp-leave-btn')?.addEventListener('click', async () => {
      await this.mpClient.leave();
      this.mpSnapshot = null;
      this.mpReady = false;
      this.renderMultiplayerTab();
    });

    const chatInput = this.stageEl.querySelector<HTMLInputElement>('#mp-chat-input')!;
    const sendChat = (): void => {
      const msg = chatInput.value.trim();
      if (!msg) return;
      this.mpClient.sendChat(msg);
      chatInput.value = '';
    };
    this.stageEl.querySelector('#mp-chat-send')?.addEventListener('click', sendChat);
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendChat();
      }
    });
  }

  private renderSettingsAndKeybinds(): void {
    const assists = this.inputManager.getAssists();
    const wheelCfg = this.inputManager.getWheelConfig();
    const padName = this.inputManager.getConnectedGamepadName();
    const bindings = this.inputManager.getKeyBindings();

    const keyRows = BINDABLE_ACTIONS.map(
      (action) => `
      <div class="keybind-row">
        <span class="keybind-action">${ACTION_LABELS_TR[action]}</span>
        <button class="keybind-btn ${this.listeningAction === action ? 'listening' : ''}" data-bind-action="${action}">
          ${this.listeningAction === action ? 'Tuşa bas...' : formatKeyCode(bindings[action])}
        </button>
      </div>`,
    ).join('');

    this.stageEl.innerHTML = `
      <div class="settings-grid-layout">
        <div class="ms-drawer-left menu-interactive">
          <div class="ms-drawer-head">
            <div class="ms-drawer-title">Sistem &amp; Sürüş</div>
            <div class="ms-drawer-badge">Genel</div>
          </div>
          <div class="settings-body">
            <div>
              <div class="ms-setting-label">Grafik Kalitesi</div>
              <div class="inline-seg-group" style="width:100%;display:grid;grid-template-columns:repeat(3,1fr);">
                <button class="seg-btn ${this.selectedQuality === 'low' ? 'active' : ''}" data-quality="low">Düşük</button>
                <button class="seg-btn ${this.selectedQuality === 'medium' ? 'active' : ''}" data-quality="medium">Orta</button>
                <button class="seg-btn ${this.selectedQuality === 'high' ? 'active' : ''}" data-quality="high">Yüksek</button>
              </div>
            </div>

            <div class="ms-setting-row">
              <span>Ana Ses (<b id="ms-vol-label">%${Math.round(this.masterVolume * 100)}</b>)</span>
              <input type="range" id="ms-vol-slider" min="0" max="1" step="0.05" value="${this.masterVolume}" />
            </div>
            <div class="ms-setting-row">
              <span>ABS (Kilitlenme Önleyici)</span>
              <input type="checkbox" id="ms-abs" ${assists.absEnabled ? 'checked' : ''} />
            </div>
            <div class="ms-setting-row">
              <span>TC (Çekiş Kontrolü)</span>
              <input type="checkbox" id="ms-tc" ${assists.tcEnabled ? 'checked' : ''} />
            </div>
            <div class="ms-setting-row">
              <span>Otomatik Vites</span>
              <input type="checkbox" id="ms-autoshift" ${assists.autoShift ? 'checked' : ''} />
            </div>
            <div class="ms-setting-row">
              <span>Direksiyon Seti Modu</span>
              <input type="checkbox" id="ms-wheel-mode" ${wheelCfg.enabled ? 'checked' : ''} />
            </div>
            ${
              wheelCfg.enabled
                ? `
            <div class="ms-setting-row">
              <span>Direksiyon Menzili (<b id="ms-wheel-range-lbl">%${Math.round(wheelCfg.steeringRange * 100)}</b>)</span>
              <input type="range" id="ms-wheel-range" min="0.3" max="1" step="0.05" value="${wheelCfg.steeringRange}" />
            </div>
            <div class="ms-setting-row">
              <span>Ölü Bölge (<b id="ms-wheel-dz-lbl">%${Math.round(wheelCfg.deadzone * 100)}</b>)</span>
              <input type="range" id="ms-wheel-dz" min="0" max="0.2" step="0.01" value="${wheelCfg.deadzone}" />
            </div>
            <div class="ms-setting-row">
              <span>Gaz Eksenini Ters Çevir</span>
              <input type="checkbox" id="ms-inv-throttle" ${wheelCfg.invertThrottle ? 'checked' : ''} />
            </div>
            <div class="ms-setting-row">
              <span>Fren Eksenini Ters Çevir</span>
              <input type="checkbox" id="ms-inv-brake" ${wheelCfg.invertBrake ? 'checked' : ''} />
            </div>`
                : ''
            }
            <div class="ms-setting-row">
              <span>Yarış Mühendisi Telsizi</span>
              <input type="checkbox" id="ms-radio-toggle" ${this.radioEnabled ? 'checked' : ''} />
            </div>
            <div class="ms-setting-row">
              <span>Dokunmatik Kontroller (Mobil/Tablet)</span>
              <input type="checkbox" id="ms-touch-toggle" ${this.touchEnabled ? 'checked' : ''} />
            </div>

            <div class="ms-device-note" id="ms-pad-status">
              ${padName ? `Bağlı kontrolcü: ${padName}` : 'Klavye hazır • Gamepad veya direksiyon bağlı değil.'}
            </div>
          </div>
        </div>

        <div class="ms-drawer-left menu-interactive" style="width:100%;">
          <div class="ms-drawer-head">
            <div class="ms-drawer-title">Tuş Atamaları</div>
            <button class="pause-mini-btn" id="ms-reset-keys-btn">Varsayılana Sıfırla</button>
          </div>
          <div class="keybind-table-wrap">${keyRows}</div>
        </div>
      </div>
    `;

    this.stageEl.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedQuality = btn.dataset.quality as GraphicsQuality;
        saveUserPrefs({ graphicsQuality: this.selectedQuality });
        this.callbacks.onSelectQuality(this.selectedQuality);
        this.renderSettingsAndKeybinds();
      });
    });

    const volSlider = this.stageEl.querySelector<HTMLInputElement>('#ms-vol-slider')!;
    const volLabel = this.stageEl.querySelector('#ms-vol-label')!;
    volSlider.addEventListener('input', () => {
      this.masterVolume = parseFloat(volSlider.value);
      volLabel.textContent = `%${Math.round(this.masterVolume * 100)}`;
      saveUserPrefs({ masterVolume: this.masterVolume });
      this.callbacks.onChangeVolume(this.masterVolume);
    });

    this.stageEl.querySelector<HTMLInputElement>('#ms-abs')!.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.inputManager.setAssists({ absEnabled: checked });
      saveUserPrefs({ absEnabled: checked });
    });
    this.stageEl.querySelector<HTMLInputElement>('#ms-tc')!.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.inputManager.setAssists({ tcEnabled: checked });
      saveUserPrefs({ tcEnabled: checked });
    });
    this.stageEl.querySelector<HTMLInputElement>('#ms-autoshift')!.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.inputManager.setAssists({ autoShift: checked });
      saveUserPrefs({ autoShift: checked });
    });
    this.stageEl.querySelector<HTMLInputElement>('#ms-wheel-mode')!.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.inputManager.setWheelMode(checked);
      saveUserPrefs({ wheelMode: checked });
      this.renderSettingsAndKeybinds();
    });
    const wrSlider = this.stageEl.querySelector<HTMLInputElement>('#ms-wheel-range');
    wrSlider?.addEventListener('input', () => {
      const v = parseFloat(wrSlider.value);
      this.inputManager.setWheelConfig({ steeringRange: v });
      saveUserPrefs({ wheelRange: v });
      const lbl = this.stageEl.querySelector('#ms-wheel-range-lbl');
      if (lbl) lbl.textContent = `%${Math.round(v * 100)}`;
    });
    const dzSlider = this.stageEl.querySelector<HTMLInputElement>('#ms-wheel-dz');
    dzSlider?.addEventListener('input', () => {
      const v = parseFloat(dzSlider.value);
      this.inputManager.setWheelConfig({ deadzone: v });
      saveUserPrefs({ wheelDeadzone: v });
      const lbl = this.stageEl.querySelector('#ms-wheel-dz-lbl');
      if (lbl) lbl.textContent = `%${Math.round(v * 100)}`;
    });
    this.stageEl.querySelector<HTMLInputElement>('#ms-inv-throttle')?.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.inputManager.setWheelConfig({ invertThrottle: checked });
      saveUserPrefs({ invertThrottle: checked });
    });
    this.stageEl.querySelector<HTMLInputElement>('#ms-inv-brake')?.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.inputManager.setWheelConfig({ invertBrake: checked });
      saveUserPrefs({ invertBrake: checked });
    });
    this.stageEl.querySelector<HTMLInputElement>('#ms-radio-toggle')!.addEventListener('change', (e) => {
      this.radioEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ radioEnabled: this.radioEnabled });
      this.callbacks.onToggleRadio(this.radioEnabled);
    });
    this.stageEl.querySelector<HTMLInputElement>('#ms-touch-toggle')!.addEventListener('change', (e) => {
      this.touchEnabled = (e.target as HTMLInputElement).checked;
      saveUserPrefs({ touchEnabled: this.touchEnabled });
      this.callbacks.onToggleTouch(this.touchEnabled);
    });

    this.stageEl.querySelector('#ms-reset-keys-btn')?.addEventListener('click', () => {
      this.cancelKeyCapture();
      this.inputManager.resetKeyBindings();
      this.renderSettingsAndKeybinds();
    });

    this.stageEl.querySelectorAll<HTMLButtonElement>('[data-bind-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.bindAction as BindableAction;
        this.cancelKeyCapture();
        this.listeningAction = action;
        this.inputManager.setRebindingActive(true);
        this.renderSettingsAndKeybinds();

        this.keyCaptureHandler = (ev: KeyboardEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.code === 'Escape') {
            this.cancelKeyCapture();
            this.renderSettingsAndKeybinds();
            return;
          }
          this.inputManager.setKeyBinding(action, ev.code);
          this.cancelKeyCapture();
          this.renderSettingsAndKeybinds();
        };
        window.addEventListener('keydown', this.keyCaptureHandler, true);
      });
    });
  }
}
