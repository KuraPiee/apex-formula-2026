import {
  type BuiltCircuit,
  type CarTelemetry,
  type DamageState,
  type ErsMode,
  type TeamSpec,
  VEHICLE_SPECS,
  isInAeroZone,
} from '@apex/shared';
import type { InputManager } from '../input/inputManager.js';
import type { AiStandingSnapshot } from '../race/aiDriver.js';
import { TIRE_COMPOUND_META, type PitSnapshot } from '../race/pitManager.js';
import {
  SESSION_MODE_LABELS_TR,
  type RaceSnapshot,
  formatLapTime,
  formatSectorTime,
} from '../race/raceManager.js';
import type { SafetyCarSnapshot } from '../race/safetyCarManager.js';
import type { GraphicsQuality } from '../render/sceneManager.js';
import type { PitBoxInfo } from '../render/trackRenderer.js';

export interface DrivingHudCallbacks {
  onSelectTeam: (team: TeamSpec) => void;
  onSelectQuality: (quality: GraphicsQuality) => void;
  onCycleCamera: () => void;
  onResetCar: () => void;
  onTogglePause: () => void;
  onPitRequest: () => void;
  onCycleNextTire: () => void;
  onToggleMute: () => boolean;
  onChangeVolume: (volume: number) => void;
}

const ERS_LABELS_TR: Record<ErsMode, string> = {
  off: 'KAPALI',
  balanced: 'DENGELİ',
  attack: 'ATAK',
  overtake: 'GEÇİŞ',
};

function damageColor(health: number, detached: boolean): string {
  if (detached || health <= 0.05) return '#1f242d';
  if (health >= 0.72) return '#22c55e';
  if (health >= 0.38) return '#f5b700';
  return '#e10600';
}

function damageStroke(health: number, detached: boolean): string {
  if (detached || health <= 0.05) return '#e10600';
  if (health >= 0.72) return '#4ade80';
  if (health >= 0.38) return '#fde047';
  return '#ff6b66';
}

// SVG Arc geometry helpers for authentic curved motorsport tachometer
function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number, sweep = 1): string {
  const [x1, y1] = polar(cx, cy, r, startDeg);
  const [x2, y2] = polar(cx, cy, r, endDeg);
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

const TACHO_R = 78;
const TACHO_START_DEG = 148;
const TACHO_END_DEG = 392; // 244 deg sweep
const TACHO_ARC_LEN = (2 * Math.PI * TACHO_R * (TACHO_END_DEG - TACHO_START_DEG)) / 360;

const PEDAL_R = 95;
const THROTTLE_START_DEG = 148;
const THROTTLE_END_DEG = 252; // 104 deg left rim
const THROTTLE_ARC_LEN = (2 * Math.PI * PEDAL_R * (THROTTLE_END_DEG - THROTTLE_START_DEG)) / 360;

const BRAKE_START_DEG = 392;
const BRAKE_END_DEG = 288; // 104 deg right rim (counter-clockwise)
const BRAKE_ARC_LEN = (2 * Math.PI * PEDAL_R * Math.abs(BRAKE_START_DEG - BRAKE_END_DEG)) / 360;

export class DrivingHud {
  private readonly root: HTMLElement;
  private readonly inputManager: InputManager;
  private readonly callbacks: DrivingHudCallbacks;

  private circuit: BuiltCircuit | null = null;
  private pitBoxInfo: PitBoxInfo | null = null;
  private minimapCanvas!: HTMLCanvasElement;
  private impactFlashEl!: HTMLElement;
  private impactFlashTimer: number | null = null;
  private minimapCtx!: CanvasRenderingContext2D;

  private fpsEl!: HTMLElement;

  // Start gantry & broadcast alerts
  private gantryEl!: HTMLElement;
  private gantryPods: HTMLElement[] = [];
  private gantryLabelEl!: HTMLElement;
  private alertStackEl!: HTMLElement;

  // Broadcast Timing Tower
  private posEl!: HTMLElement;
  private posTotalEl!: HTMLElement;
  private penaltyBadgeEl!: HTMLElement;
  private modeEl!: HTMLElement;
  private lapEl!: HTMLElement;
  private curLapEl!: HTMLElement;
  private bestLapEl!: HTMLElement;
  private sectorItems: HTMLElement[] = [];
  private standingsEl!: HTMLElement;

  // Minimal Damage Silhouette & Assists
  private damageWrapEl!: HTMLElement;
  private damageAlertEl!: HTMLElement;
  private dmgFwEl!: SVGElement;
  private dmgRwEl!: SVGElement;
  private dmgChassisEl!: SVGElement;
  private dmgWheels: SVGElement[] = [];
  private tcBtnEl!: HTMLButtonElement;
  private absBtnEl!: HTMLButtonElement;
  private shiftBtnEl!: HTMLButtonElement;
  private biasPillEl!: HTMLElement;

  // Tire Wear / Temp / Fuel / Pit Strategy
  private tireRingEl!: HTMLElement;
  private tireNameEl!: HTMLElement;
  private tireStatsEl!: HTMLElement;
  private tireWearFillEl!: HTMLElement;
  private tireCellEls: HTMLElement[] = [];
  private nextTireBtnEl!: HTMLButtonElement;
  private pitBtnEl!: HTMLButtonElement;
  private pitOverlayEl!: HTMLElement;
  private pitTitleEl!: HTMLElement;
  private pitTimerEl!: HTMLElement;
  private pitSubEl!: HTMLElement;

  // Live Telemetry Graph & Race Radio Toast
  private telGraphPanelEl!: HTMLElement;
  private telGraphCanvas!: HTMLCanvasElement;
  private telGraphCtx!: CanvasRenderingContext2D;
  private telGraphVisible = false;
  private readonly telHistory: Array<{ speed: number; throttle: number; brake: number }> = [];
  private radioToastEl!: HTMLElement;
  private radioToastTextEl!: HTMLElement;
  private radioHideTimer: number | null = null;
  private boostToastEl!: HTMLElement;
  private boostToastTimer: number | null = null;

  // Authentic SVG Tachometer Dial
  private rpmArcEl!: SVGPathElement;
  private throttleArcEl!: SVGPathElement;
  private brakeArcEl!: SVGPathElement;
  private gearEl!: HTMLElement;
  private speedEl!: HTMLElement;
  private rpmMicroEl!: HTMLElement;

  // Slim ERS / Battery & Mode Tags
  private aeroZoneBannerEl!: HTMLElement;
  private ersBlockEl!: HTMLElement;
  private ersLabelEl!: HTMLElement;
  private ersPowerEl!: HTMLElement;
  private ersFillEl!: HTMLElement;
  private naInfoEl!: HTMLElement;
  private leftModeTagEl!: HTMLElement;
  private rightModeTagEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    inputManager: InputManager,
    callbacks: DrivingHudCallbacks,
    _initialTeam: TeamSpec,
    _initialQuality: GraphicsQuality,
    _initialVolume = 0.7,
  ) {
    this.root = root;
    this.inputManager = inputManager;
    this.callbacks = callbacks;
    this.buildDom();
  }

  public show(): void {
    this.root.classList.remove('hidden');
  }

  public hide(): void {
    this.root.classList.add('hidden');
  }

  public setCircuit(circuit: BuiltCircuit): void {
    this.circuit = circuit;
  }

  public setPitBoxInfo(info: PitBoxInfo | null): void {
    this.pitBoxInfo = info;
  }

  public triggerImpactFlash(): void {
    this.impactFlashEl.classList.add('active');
    if (this.impactFlashTimer !== null) window.clearTimeout(this.impactFlashTimer);
    this.impactFlashTimer = window.setTimeout(() => {
      this.impactFlashEl.classList.remove('active');
      this.impactFlashTimer = null;
    }, 180);
  }

  public syncTeam(_team: TeamSpec): void {
    // Timing tower & minimap reflect active team color directly from RaceSnapshot
  }

  public syncVolume(_volume: number, _muted: boolean): void {
    // Volume controls live cleanly in ESC Pause Menu & Main Menu Settings
  }

  public toggleTelemetryGraph(): boolean {
    this.telGraphVisible = !this.telGraphVisible;
    this.telGraphPanelEl.classList.toggle('hidden', !this.telGraphVisible);
    return this.telGraphVisible;
  }

  public showRadioCaption(textTr: string): void {
    this.radioToastTextEl.textContent = `"${textTr}"`;
    this.radioToastEl.classList.remove('hidden');
    if (this.radioHideTimer !== null) window.clearTimeout(this.radioHideTimer);
    this.radioHideTimer = window.setTimeout(() => {
      this.radioToastEl.classList.add('hidden');
      this.radioHideTimer = null;
    }, 4500);
  }

  public showBoostToast(text: string, accent: 'cyan' | 'amber' | 'green' = 'cyan'): void {
    this.boostToastEl.textContent = text;
    this.boostToastEl.className = `boost-toast ${accent}`;
    if (this.boostToastTimer !== null) window.clearTimeout(this.boostToastTimer);
    this.boostToastTimer = window.setTimeout(() => {
      this.boostToastEl.classList.add('hidden');
      this.boostToastTimer = null;
    }, 2200);
  }

  private buildDom(): void {
    const podsMarkup = Array.from(
      { length: 5 },
      () => `<div class="gantry-pod"><div class="gantry-bulb"></div><div class="gantry-bulb"></div></div>`,
    ).join('');

    const tachoTrackPath = describeArc(120, 108, TACHO_R, TACHO_START_DEG, TACHO_END_DEG, 1);
    const throttleTrackPath = describeArc(120, 108, PEDAL_R, THROTTLE_START_DEG, THROTTLE_END_DEG, 1);
    const brakeTrackPath = describeArc(120, 108, PEDAL_R, BRAKE_START_DEG, BRAKE_END_DEG, 0);

    // Subtle radial tick marks around the tachometer rim
    const ticks: string[] = [];
    for (let i = 0; i <= 12; i++) {
      const deg = TACHO_START_DEG + (i / 12) * (TACHO_END_DEG - TACHO_START_DEG);
      const [x1, y1] = polar(120, 108, TACHO_R - 11, deg);
      const [x2, y2] = polar(120, 108, TACHO_R - 5, deg);
      const stroke = i >= 10 ? '#e10600' : 'rgba(255,255,255,0.42)';
      ticks.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="${i % 3 === 0 ? 2 : 1.1}" />`);
    }

    this.root.innerHTML = `
      <!-- Impact Red Vignette Flash -->
      <div class="impact-flash" id="hud-impact-flash"></div>

      <!-- Discreet Top-Right Micro Corner -->
      <div class="hud-micro-corner">
        <span class="hud-fps-micro" id="hud-fps">60 FPS</span>
        <button class="hud-esc-btn" id="hud-esc-btn" title="Duraklat (ESC)">ESC</button>
      </div>

      <!-- Top-Right Floating Borderless Vector Mini-Map -->
      <div class="minimap-float">
        <canvas class="minimap-canvas" id="hud-minimap-canvas" width="336" height="280"></canvas>
      </div>

      <!-- Top-Center 5-Red-Light Start Gantry -->
      <div class="start-gantry hidden" id="hud-start-gantry">
        <div class="gantry-lights">${podsMarkup}</div>
        <div class="gantry-label" id="hud-gantry-label">IŞIKLARI BEKLE</div>
      </div>

      <!-- Top-Center Broadcast Alert Banners -->
      <div class="hud-alert-stack" id="hud-alert-stack"></div>

      <!-- Brief subtle toast popup (auto-fades in 2.2s) -->
      <div class="boost-toast hidden" id="hud-boost-toast"></div>

      <!-- Broadcast Live Pit Stop Overlay -->
      <div class="pit-stop-overlay hidden" id="hud-pit-overlay">
        <div class="pit-stop-title" id="hud-pit-title">PİT STOP</div>
        <div class="pit-stop-timer" id="hud-pit-timer">0.0 sn</div>
        <div class="pit-stop-sub" id="hud-pit-sub">LASTİK DEĞİŞİMİ</div>
      </div>

      <!-- Race Engineer Radio Broadcast Caption -->
      <div class="radio-toast hidden" id="hud-radio-toast">
        <div class="radio-toast-head">📡 MÜHENDİS</div>
        <div class="radio-toast-text" id="hud-radio-text"></div>
      </div>

      <!-- Toggleable Live Telemetry Scrolling Graph (L) -->
      <div class="telemetry-graph-panel hidden" id="hud-tel-graph-panel">
        <div class="tel-graph-head">
          <span>Canlı Telemetri [L]</span>
          <span><span style="color:#fff;">HIZ</span> · <span style="color:#22c55e;">GAZ</span> · <span style="color:#e10600;">FREN</span></span>
        </div>
        <canvas class="tel-graph-canvas" id="hud-tel-graph-canvas" width="284" height="62"></canvas>
      </div>

      <!-- Top-Left Broadcast Timing Tower -->
      <aside class="timing-tower">
        <div class="tower-head">
          <div class="tower-pos-wrap">
            <span class="tower-pos" id="hud-pos">P1</span>
            <span class="tower-pos-total" id="hud-pos-total">/8</span>
            <span class="tower-penalty-badge hidden" id="hud-penalty-badge">+0s</span>
          </div>
          <div class="tower-lap-wrap">
            <div class="tower-mode" id="hud-mode">YARIŞ</div>
            <div class="tower-lap" id="hud-lap">TUR 1/3</div>
          </div>
        </div>
        <div class="tower-times">
          <div class="tower-time-row">
            <span class="tower-time-lbl">Tur</span>
            <span class="tower-time-val" id="hud-cur-lap">0:00.000</span>
          </div>
          <div class="tower-time-row">
            <span class="tower-time-lbl">En İyi</span>
            <span class="tower-time-val best" id="hud-best-lap">--:--.---</span>
          </div>
        </div>
        <div class="tower-sectors">
          <div class="sec-bar-item active" id="hud-sec-1">
            <div class="sec-bar-line"></div>
            <div class="sec-bar-meta"><span>S1</span><span id="hud-sec-1-t">--</span></div>
          </div>
          <div class="sec-bar-item" id="hud-sec-2">
            <div class="sec-bar-line"></div>
            <div class="sec-bar-meta"><span>S2</span><span id="hud-sec-2-t">--</span></div>
          </div>
          <div class="sec-bar-item" id="hud-sec-3">
            <div class="sec-bar-line"></div>
            <div class="sec-bar-meta"><span>S3</span><span id="hud-sec-3-t">--</span></div>
          </div>
        </div>
        <div class="tower-standings" id="hud-standings"></div>
      </aside>

      <!-- Bottom-Left Minimal Damage Silhouette, Tire/Fuel Strategy & Assist Strip -->
      <div class="hud-bottom-left-min">
        <div class="damage-mini-wrap" id="hud-damage-wrap">
          <svg class="damage-svg" viewBox="0 0 100 135">
            <rect id="dmg-fw" class="damage-part" x="14" y="6" width="72" height="10" rx="2" fill="#22c55e" stroke="#4ade80" stroke-width="1.5" />
            <rect id="dmg-w-0" class="damage-part" x="8" y="25" width="16" height="26" rx="3" fill="#22c55e" stroke="#4ade80" stroke-width="1.5" />
            <rect id="dmg-w-1" class="damage-part" x="76" y="25" width="16" height="26" rx="3" fill="#22c55e" stroke="#4ade80" stroke-width="1.5" />
            <path id="dmg-chassis" class="damage-part" d="M44,17 L56,17 L59,46 L67,56 L66,86 L57,114 L43,114 L34,86 L33,56 L41,46 Z" fill="#22c55e" stroke="#4ade80" stroke-width="1.5" />
            <ellipse cx="50" cy="64" rx="5.5" ry="10.5" fill="#0b0c0e" />
            <rect id="dmg-w-2" class="damage-part" x="7" y="84" width="18" height="29" rx="3" fill="#22c55e" stroke="#4ade80" stroke-width="1.5" />
            <rect id="dmg-w-3" class="damage-part" x="75" y="84" width="18" height="29" rx="3" fill="#22c55e" stroke="#4ade80" stroke-width="1.5" />
            <rect id="dmg-rw" class="damage-part" x="20" y="118" width="60" height="11" rx="2" fill="#22c55e" stroke="#4ade80" stroke-width="1.5" />
          </svg>
          <div class="damage-repair-alert hidden" id="hud-damage-alert">PİTE GİR [P]</div>
        </div>

        <div class="tire-pit-panel">
          <div class="tire-top-row">
            <span class="tire-compound-badge">
              <span class="tire-ring" id="hud-tire-ring">S</span>
              <span id="hud-tire-name">YUMUŞAK</span>
            </span>
            <span class="tire-stats-text" id="hud-tire-stats">%100 · 88°C · 35 kg</span>
          </div>
          <div class="tire-wear-track"><div class="tire-wear-fill" id="hud-tire-wear-fill"></div></div>
          <div class="tire-matrix">
            <div class="tire-cell opt" id="hud-tc-0"><span class="tc-pos">FL</span><span class="tc-temp">88°</span><span class="tc-wear">%100</span></div>
            <div class="tire-cell opt" id="hud-tc-1"><span class="tc-pos">FR</span><span class="tc-temp">88°</span><span class="tc-wear">%100</span></div>
            <div class="tire-cell opt" id="hud-tc-2"><span class="tc-pos">RL</span><span class="tc-temp">88°</span><span class="tc-wear">%100</span></div>
            <div class="tire-cell opt" id="hud-tc-3"><span class="tc-pos">RR</span><span class="tc-temp">88°</span><span class="tc-wear">%100</span></div>
          </div>
          <div class="pit-btn-row">
            <button class="pit-mini-btn" id="hud-next-tire-btn">[K] SONRAKİ: S</button>
            <button class="pit-mini-btn" id="hud-pit-btn">[P] PİT</button>
          </div>
        </div>

        <div class="assist-micro-strip">
          <button class="assist-pill active" id="hud-tc-pill"><span>TC</span></button>
          <button class="assist-pill active" id="hud-abs-pill"><span>ABS</span></button>
          <button class="assist-pill active" id="hud-shift-pill"><span>OTO</span></button>
          <button class="assist-pill" id="hud-tel-pill" title="Telemetri Grafiği (L)"><span>[L] GRAF</span></button>
          <div class="assist-pill static" id="hud-bias-pill"><span>BB %57</span></div>
        </div>
      </div>

      <!-- Bottom-Right Authentic SVG Motorsport Tachometer Dial -->
      <div class="tacho-cluster">
        <div class="aero-zone-banner hidden" id="hud-aero-zone-banner"><span>AERO / DRS BÖLGESİ — [F] AÇ</span></div>
        <div class="tacho-dial-wrap">
          <svg class="tacho-svg" viewBox="0 0 240 200">
            <defs>
              <linearGradient id="tachoGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#22c55e" />
                <stop offset="58%" stop-color="#f5b700" />
                <stop offset="86%" stop-color="#e10600" />
                <stop offset="100%" stop-color="#ff4d4d" />
              </linearGradient>
            </defs>
            <!-- Subtle dark radial backing disc -->
            <circle cx="120" cy="108" r="88" fill="rgba(11,12,14,0.72)" />
            <!-- Outer Throttle track (left green) -->
            <path d="${throttleTrackPath}" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="5" stroke-linecap="butt" />
            <path id="hud-throttle-arc" d="${throttleTrackPath}" fill="none" stroke="#22c55e" stroke-width="5" stroke-linecap="butt"
              stroke-dasharray="${THROTTLE_ARC_LEN.toFixed(2)}" stroke-dashoffset="${THROTTLE_ARC_LEN.toFixed(2)}" />
            <!-- Outer Brake track (right red) -->
            <path d="${brakeTrackPath}" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="5" stroke-linecap="butt" />
            <path id="hud-brake-arc" d="${brakeTrackPath}" fill="none" stroke="#e10600" stroke-width="5" stroke-linecap="butt"
              stroke-dasharray="${BRAKE_ARC_LEN.toFixed(2)}" stroke-dashoffset="${BRAKE_ARC_LEN.toFixed(2)}" />
            <!-- Main RPM Curved Track -->
            <path d="${tachoTrackPath}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="11" stroke-linecap="butt" />
            <path id="hud-rpm-arc" d="${tachoTrackPath}" fill="none" stroke="url(#tachoGrad)" stroke-width="11" stroke-linecap="butt"
              stroke-dasharray="${TACHO_ARC_LEN.toFixed(2)}" stroke-dashoffset="${TACHO_ARC_LEN.toFixed(2)}" />
            <!-- Radial Tick Marks -->
            ${ticks.join('')}
          </svg>

          <div class="tacho-center-readout">
            <div class="tacho-gear" id="hud-gear">1</div>
            <div class="tacho-speed" id="hud-speed">0</div>
            <div class="tacho-unit">KM/S</div>
            <div class="tacho-rpm-micro" id="hud-rpm-micro">4200 RPM</div>
          </div>
        </div>

        <div class="tacho-sub-strip">
          <div id="hud-ers-block">
            <div class="ers-head">
              <span id="hud-ers-label">ERS • %100</span>
              <span id="hud-ers-power">0 kW</span>
            </div>
            <div class="ers-track"><div class="ers-fill" id="hud-ers-fill"></div></div>
          </div>
          <div class="na-info-line hidden" id="hud-na-info">V10 ATMOSFERİK</div>
          <div class="mode-tags-row">
            <div class="mode-tag aero-corner" id="hud-mode-left"><span>VİRAJ Z</span></div>
            <div class="mode-tag" id="hud-mode-right"><span>GEÇİŞ</span></div>
          </div>
        </div>
      </div>
    `;

    // Bind refs
    this.minimapCanvas = this.root.querySelector('#hud-minimap-canvas')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.impactFlashEl = this.root.querySelector('#hud-impact-flash')!;
    this.fpsEl = this.root.querySelector('#hud-fps')!;

    this.gantryEl = this.root.querySelector('#hud-start-gantry')!;
    this.gantryPods = Array.from(this.root.querySelectorAll('.gantry-pod'));
    this.gantryLabelEl = this.root.querySelector('#hud-gantry-label')!;
    this.alertStackEl = this.root.querySelector('#hud-alert-stack')!;

    this.posEl = this.root.querySelector('#hud-pos')!;
    this.posTotalEl = this.root.querySelector('#hud-pos-total')!;
    this.penaltyBadgeEl = this.root.querySelector('#hud-penalty-badge')!;
    this.modeEl = this.root.querySelector('#hud-mode')!;
    this.lapEl = this.root.querySelector('#hud-lap')!;
    this.curLapEl = this.root.querySelector('#hud-cur-lap')!;
    this.bestLapEl = this.root.querySelector('#hud-best-lap')!;
    this.sectorItems = [
      this.root.querySelector('#hud-sec-1')!,
      this.root.querySelector('#hud-sec-2')!,
      this.root.querySelector('#hud-sec-3')!,
    ];
    this.standingsEl = this.root.querySelector('#hud-standings')!;

    this.damageWrapEl = this.root.querySelector('#hud-damage-wrap')!;
    this.damageAlertEl = this.root.querySelector('#hud-damage-alert')!;
    this.dmgFwEl = this.root.querySelector('#dmg-fw')!;
    this.dmgRwEl = this.root.querySelector('#dmg-rw')!;
    this.dmgChassisEl = this.root.querySelector('#dmg-chassis')!;
    this.dmgWheels = [
      this.root.querySelector('#dmg-w-0')!,
      this.root.querySelector('#dmg-w-1')!,
      this.root.querySelector('#dmg-w-2')!,
      this.root.querySelector('#dmg-w-3')!,
    ];

    this.tcBtnEl = this.root.querySelector('#hud-tc-pill')!;
    this.absBtnEl = this.root.querySelector('#hud-abs-pill')!;
    this.shiftBtnEl = this.root.querySelector('#hud-shift-pill')!;
    this.biasPillEl = this.root.querySelector('#hud-bias-pill')!;

    this.tireRingEl = this.root.querySelector('#hud-tire-ring')!;
    this.tireNameEl = this.root.querySelector('#hud-tire-name')!;
    this.tireStatsEl = this.root.querySelector('#hud-tire-stats')!;
    this.tireWearFillEl = this.root.querySelector('#hud-tire-wear-fill')!;
    this.tireCellEls = [
      this.root.querySelector('#hud-tc-0')!,
      this.root.querySelector('#hud-tc-1')!,
      this.root.querySelector('#hud-tc-2')!,
      this.root.querySelector('#hud-tc-3')!,
    ];
    this.nextTireBtnEl = this.root.querySelector('#hud-next-tire-btn')!;
    this.pitBtnEl = this.root.querySelector('#hud-pit-btn')!;
    this.pitOverlayEl = this.root.querySelector('#hud-pit-overlay')!;
    this.pitTitleEl = this.root.querySelector('#hud-pit-title')!;
    this.pitTimerEl = this.root.querySelector('#hud-pit-timer')!;
    this.pitSubEl = this.root.querySelector('#hud-pit-sub')!;
    this.telGraphPanelEl = this.root.querySelector('#hud-tel-graph-panel')!;
    this.telGraphCanvas = this.root.querySelector('#hud-tel-graph-canvas')!;
    this.telGraphCtx = this.telGraphCanvas.getContext('2d')!;
    this.radioToastEl = this.root.querySelector('#hud-radio-toast')!;
    this.radioToastTextEl = this.root.querySelector('#hud-radio-text')!;
    this.boostToastEl = this.root.querySelector('#hud-boost-toast')!;

    this.rpmArcEl = this.root.querySelector('#hud-rpm-arc')!;
    this.throttleArcEl = this.root.querySelector('#hud-throttle-arc')!;
    this.brakeArcEl = this.root.querySelector('#hud-brake-arc')!;
    this.gearEl = this.root.querySelector('#hud-gear')!;
    this.speedEl = this.root.querySelector('#hud-speed')!;
    this.rpmMicroEl = this.root.querySelector('#hud-rpm-micro')!;

    this.aeroZoneBannerEl = this.root.querySelector('#hud-aero-zone-banner')!;
    this.ersBlockEl = this.root.querySelector('#hud-ers-block')!;
    this.ersLabelEl = this.root.querySelector('#hud-ers-label')!;
    this.ersPowerEl = this.root.querySelector('#hud-ers-power')!;
    this.ersFillEl = this.root.querySelector('#hud-ers-fill')!;
    this.naInfoEl = this.root.querySelector('#hud-na-info')!;
    this.leftModeTagEl = this.root.querySelector('#hud-mode-left')!;
    this.rightModeTagEl = this.root.querySelector('#hud-mode-right')!;

    // Wire actions
    this.root.querySelector('#hud-esc-btn')!.addEventListener('click', () => this.callbacks.onTogglePause());
    this.tcBtnEl.addEventListener('click', () => this.inputManager.toggleTc());
    this.absBtnEl.addEventListener('click', () => this.inputManager.toggleAbs());
    this.shiftBtnEl.addEventListener('click', () => this.inputManager.toggleAutoShift());
    this.nextTireBtnEl.addEventListener('click', () => this.callbacks.onCycleNextTire());
    this.pitBtnEl.addEventListener('click', () => this.callbacks.onPitRequest());
    this.root.querySelector('#hud-tel-pill')?.addEventListener('click', () => {
      const on = this.toggleTelemetryGraph();
      this.root.querySelector('#hud-tel-pill')?.classList.toggle('active', on);
    });
  }

  public update(
    t: CarTelemetry,
    fps: number,
    _cameraLabelTr: string,
    race?: RaceSnapshot | null,
    aiCars?: readonly AiStandingSnapshot[],
    pit?: PitSnapshot | null,
    safetyCar?: SafetyCarSnapshot | null,
  ): void {
    this.fpsEl.textContent = `${Math.round(fps)} FPS`;

    // Tachometer Gear / Speed / RPM Arc
    const g = t.powertrain.gear;
    this.gearEl.textContent = g === -1 ? 'R' : g === 0 ? 'N' : String(g);
    this.speedEl.textContent = Math.round(t.speedKmh).toString();
    this.rpmMicroEl.textContent =
      t.engineKind === 'electric'
        ? `${Math.round(t.powertrain.rpm)} RPM · EV`
        : `${Math.round(t.powertrain.rpm)} RPM`;

    const rpmFloor = t.engineKind === 'electric' ? 800 : Math.max(2800, t.powertrain.maxRpm * 0.3);
    const rpmFrac = Math.max(0, Math.min(1, (t.powertrain.rpm - rpmFloor) / Math.max(1, t.powertrain.maxRpm - rpmFloor)));
    this.rpmArcEl.setAttribute('stroke-dashoffset', (TACHO_ARC_LEN * (1 - rpmFrac)).toFixed(2));
    this.gearEl.classList.toggle('shift-flash', rpmFrac > 0.92 && t.engineKind !== 'electric');

    // Outer Throttle & Brake Arcs
    const thrFrac = Math.max(0, Math.min(1, t.throttle));
    const brkFrac = Math.max(0, Math.min(1, t.brake));
    this.throttleArcEl.setAttribute('stroke-dashoffset', (THROTTLE_ARC_LEN * (1 - thrFrac)).toFixed(2));
    this.brakeArcEl.setAttribute('stroke-dashoffset', (BRAKE_ARC_LEN * (1 - brkFrac)).toFixed(2));

    // Class-specific ERS / Battery & Mode Tags
    const vSpec = VEHICLE_SPECS[t.vehicleClass ?? 'af26'];
    if (t.engineKind === 'v8_biturbo') {
      this.leftModeTagEl.className = 'mode-tag classic-na';
      this.leftModeTagEl.innerHTML = `<span>V8 BİTURBO • GÜVENLİK ARACI</span>`;
      this.rightModeTagEl.className =
        t.aero.mode === 'straight' ? 'mode-tag aero-straight' : 'mode-tag';
      this.rightModeTagEl.innerHTML = `<span>[F] ÇAKAR IŞIK</span>`;
      this.ersBlockEl.classList.add('hidden');
      this.naInfoEl.classList.remove('hidden');
      this.naInfoEl.textContent = `4.0L V8 BİTURBO · ${Math.round(t.powertrain.maxRpm)} RPM`;
    } else if (t.engineKind === 'v8_na' || t.engineKind === 'v10_na' || t.engineKind === 'v12_na') {
      const lbl =
        t.engineKind === 'v8_na'
          ? 'V8 ATMOSFERİK'
          : t.engineKind === 'v10_na'
            ? 'V10 ATMOSFERİK'
            : 'V12 ATMOSFERİK';
      this.leftModeTagEl.className = 'mode-tag classic-na';
      this.leftModeTagEl.innerHTML = `<span>${lbl}</span>`;
      this.rightModeTagEl.className = 'mode-tag';
      this.rightModeTagEl.innerHTML = `<span>${vSpec.forwardGearCount} VİTES</span>`;
      this.ersBlockEl.classList.add('hidden');
      this.naInfoEl.classList.remove('hidden');
      this.naInfoEl.textContent = `${lbl} · ${Math.round(t.powertrain.maxRpm)} RPM`;
    } else if (t.engineKind === 'electric') {
      this.leftModeTagEl.className = 'mode-tag electric-awd';
      this.leftModeTagEl.innerHTML = `<span>ELEKTRİKLİ AWD</span>`;
      if (t.powertrain.overtakeEngaged) {
        this.rightModeTagEl.className = 'mode-tag electric-attack-on';
        this.rightModeTagEl.innerHTML = `<span>ATAK 400 kW</span>`;
      } else {
        this.rightModeTagEl.className = 'mode-tag';
        this.rightModeTagEl.innerHTML = `<span>ATAK (G)</span>`;
      }
      this.ersBlockEl.classList.remove('hidden');
      this.naInfoEl.classList.add('hidden');
      const pct = Math.round(t.powertrain.ersBatteryPct);
      const kw = Math.round(t.powertrain.mgukPowerKw);
      this.ersLabelEl.textContent = `BATARYA • %${pct}`;
      this.ersPowerEl.textContent = kw < 0 ? `REGEN ${kw} kW` : `${kw} kW`;
      this.ersFillEl.style.width = `${pct}%`;
      this.ersFillEl.className = kw < -10 ? 'ers-fill regen' : 'ers-fill electric';
    } else {
      if (t.aero.mode === 'straight') {
        this.leftModeTagEl.className = 'mode-tag aero-straight';
        this.leftModeTagEl.innerHTML = `<span>DÜZLÜK X</span>`;
      } else {
        this.leftModeTagEl.className = 'mode-tag aero-corner';
        this.leftModeTagEl.innerHTML = `<span>${t.aero.autoClosedBySafety ? 'VİRAJ KİLİT' : 'VİRAJ Z'}</span>`;
      }

      if (t.powertrain.overtakeEngaged) {
        this.rightModeTagEl.className = 'mode-tag overtake-on';
        this.rightModeTagEl.innerHTML = `<span>GEÇİŞ 350 kW</span>`;
      } else {
        this.rightModeTagEl.className = 'mode-tag';
        this.rightModeTagEl.innerHTML = `<span>GEÇİŞ (G)</span>`;
      }

      this.ersBlockEl.classList.remove('hidden');
      this.naInfoEl.classList.add('hidden');
      const pct = Math.round(t.powertrain.ersBatteryPct);
      const kw = Math.round(t.powertrain.mgukPowerKw);
      this.ersLabelEl.textContent = `ERS ${ERS_LABELS_TR[t.powertrain.ersMode]} • %${pct}`;
      this.ersPowerEl.textContent = kw < 0 ? `ŞARJ ${kw} kW` : `${kw} kW`;
      this.ersFillEl.style.width = `${pct}%`;
      this.ersFillEl.className = kw < -10 ? 'ers-fill regen' : 'ers-fill';
    }

    // Aero / DRS Zone Active Pill above tachometer
    const showDrsBanner =
      Boolean(this.circuit && race && t.engineKind === 'v6_hybrid' && isInAeroZone(this.circuit, race.playerS));
    this.aeroZoneBannerEl.classList.toggle('hidden', !showDrsBanner);
    if (showDrsBanner) {
      this.aeroZoneBannerEl.innerHTML =
        t.aero.mode === 'straight'
          ? '<span>AERO / DRS AÇIK</span>'
          : '<span>AERO / DRS BÖLGESİ — [F] AÇ</span>';
    }

    // Minimal assist pills
    this.tcBtnEl.className = t.assists.tcEnabled ? 'assist-pill active' : 'assist-pill';
    this.absBtnEl.className = t.assists.absEnabled ? 'assist-pill active' : 'assist-pill';
    this.shiftBtnEl.className = t.assists.autoShift ? 'assist-pill active' : 'assist-pill';
    this.shiftBtnEl.innerHTML = `<span>${t.assists.autoShift ? 'OTO' : 'MAN'}</span>`;
    this.biasPillEl.innerHTML = `<span>BB %${Math.round(t.brakeBias * 100)}</span>`;

    // Tire Wear / Temp / Fuel / Pit Strategy Widget
    if (t.tireState) {
      const curMeta = TIRE_COMPOUND_META[t.tireState.compound];
      const wearPct = Math.round(t.tireState.avgWear * 100);
      const tempC = Math.round(t.tireState.avgTempC);
      const fuelKg = Math.max(0, t.fuelKg ?? 0).toFixed(1);
      this.tireRingEl.textContent = curMeta.code;
      this.tireRingEl.style.borderColor = curMeta.color;
      this.tireNameEl.textContent = curMeta.labelTr;
      this.tireStatsEl.textContent = `%${wearPct} · ${tempC}°C · ${fuelKg} kg`;
      this.tireWearFillEl.style.width = `${wearPct}%`;
      this.tireWearFillEl.style.backgroundColor =
        wearPct >= 65 ? '#22c55e' : wearPct >= 38 ? '#f5b700' : '#e10600';

      // Per-wheel individual thermal & wear matrix (FL, FR, RL, RR)
      const codes = ['FL', 'FR', 'RL', 'RR'];
      for (let i = 0; i < 4; i++) {
        const el = this.tireCellEls[i];
        if (!el) continue;
        const temp = Math.round(t.tireState.tempC[i] ?? t.tireState.avgTempC);
        const wPct = Math.round((t.tireState.wear[i] ?? t.tireState.avgWear) * 100);
        const band = temp < 70 ? 'cold' : temp < 108 ? 'opt' : temp < 120 ? 'warm' : 'hot';
        el.className = `tire-cell ${band}`;
        el.innerHTML = `<span class="tc-pos">${codes[i]}</span><span class="tc-temp">${temp}°</span><span class="tc-wear">%${wPct}</span>`;
      }
    }

    if (pit) {
      const nextMeta = TIRE_COMPOUND_META[pit.nextCompound];
      this.nextTireBtnEl.textContent = `[K] SONRAKİ: ${nextMeta.code}`;
      this.nextTireBtnEl.style.borderBottomColor = nextMeta.color;
      this.pitBtnEl.className = pit.pitLimiterActive || pit.pitRequested ? 'pit-mini-btn active' : 'pit-mini-btn';
      this.pitBtnEl.textContent = pit.phase === 'servicing' ? 'SERVİSTE' : pit.pitLimiterActive ? 'LİMİT 80' : '[P] PİT';

      const showOverlay =
        pit.phase === 'servicing' || pit.phase === 'in_pit_lane' || pit.phase === 'exiting' || pit.pitRequested;
      this.pitOverlayEl.classList.toggle('hidden', !showOverlay);
      if (showOverlay) {
        this.pitOverlayEl.classList.toggle('green', pit.phase === 'exiting');
        if (pit.phase === 'servicing') {
          this.pitTitleEl.textContent = pit.repairingDamage ? 'LASTİK + KANAT ONARIMI' : 'LASTİK DEĞİŞİMİ';
          this.pitTimerEl.textContent = `${pit.serviceElapsedSec.toFixed(1)} sn`;
          this.pitSubEl.textContent = `YENİ LASTİK: ${nextMeta.labelTr} (${nextMeta.code})`;
        } else if (pit.phase === 'exiting') {
          this.pitTitleEl.textContent = 'YEŞİL IŞIK — ÇIK!';
          this.pitTimerEl.textContent = `${pit.serviceTotalSec.toFixed(1)} sn`;
          this.pitSubEl.textContent = 'PİT ÇIKIŞI • LİMİT 80 KM/S';
        } else {
          this.pitTitleEl.textContent = 'PİT LİMİTİ 80 KM/S';
          this.pitTimerEl.textContent = `${Math.round(t.speedKmh)} KM/S`;
          this.pitSubEl.textContent = `HAZIR: ${nextMeta.labelTr} (${nextMeta.code})`;
        }
      }
    }

    // Damage silhouette (translucent when healthy, lights up on impact)
    if (t.damage) {
      this.updateDamage(t.damage);
    }

    // Timing Tower, Start Lights & Floating Vector Mini-Map
    if (race) {
      this.updateRaceTower(race, safetyCar, t.damage);
    }
    this.drawTelemetryGraph(t);
    this.drawMiniMap(t, race?.playerTeamColor ?? '#e10600', aiCars ?? []);
  }

  private drawTelemetryGraph(t: CarTelemetry): void {
    this.telHistory.push({
      speed: Math.min(1, t.speedKmh / 350),
      throttle: Math.max(0, Math.min(1, t.throttle)),
      brake: Math.max(0, Math.min(1, t.brake)),
    });
    if (this.telHistory.length > 142) this.telHistory.shift();
    if (!this.telGraphVisible) return;

    const ctx = this.telGraphCtx;
    const w = this.telGraphCanvas.width;
    const h = this.telGraphCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.stroke();

    const drawCurve = (key: 'speed' | 'throttle' | 'brake', color: string): void => {
      if (this.telHistory.length < 2) return;
      ctx.beginPath();
      for (let i = 0; i < this.telHistory.length; i++) {
        const x = (i / 141) * w;
        const y = h - 4 - this.telHistory[i][key] * (h - 8);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = key === 'speed' ? 1.8 : 1.5;
      ctx.stroke();
    };

    drawCurve('throttle', '#22c55e');
    drawCurve('brake', '#e10600');
    drawCurve('speed', '#ffffff');
  }

  private updateDamage(d: DamageState): void {
    this.dmgFwEl.setAttribute('fill', damageColor(d.frontWing, d.frontWingDetached));
    this.dmgFwEl.setAttribute('stroke', damageStroke(d.frontWing, d.frontWingDetached));
    this.dmgFwEl.setAttribute('opacity', d.frontWingDetached ? '0.4' : '1');

    this.dmgRwEl.setAttribute('fill', damageColor(d.rearWing, d.rearWingDetached));
    this.dmgRwEl.setAttribute('stroke', damageStroke(d.rearWing, d.rearWingDetached));
    this.dmgRwEl.setAttribute('opacity', d.rearWingDetached ? '0.4' : '1');

    this.dmgChassisEl.setAttribute('fill', damageColor(d.chassisHealth, false));
    this.dmgChassisEl.setAttribute('stroke', damageStroke(d.chassisHealth, false));

    for (let i = 0; i < 4; i++) {
      this.dmgWheels[i].setAttribute('fill', damageColor(d.wheels[i], d.wheelDetached[i]));
      this.dmgWheels[i].setAttribute('stroke', damageStroke(d.wheels[i], d.wheelDetached[i]));
      this.dmgWheels[i].setAttribute('opacity', d.wheelDetached[i] ? '0.35' : '1');
    }

    const anyDetached = d.frontWingDetached || d.rearWingDetached || d.wheelDetached.some(Boolean);
    const anyDamaged =
      anyDetached ||
      d.frontWing < 0.96 ||
      d.rearWing < 0.96 ||
      d.chassisHealth < 0.96 ||
      d.wheels.some((h) => h < 0.96);

    this.damageWrapEl.classList.toggle('has-damage', anyDamaged);
    this.damageAlertEl.classList.toggle('hidden', !anyDamaged);
    if (anyDetached) {
      this.damageAlertEl.textContent = 'HASAR • PİTE GİR [P]';
    } else if (anyDamaged) {
      this.damageAlertEl.textContent = 'PİTE GİR [P]';
    }
  }

  private updateRaceTower(
    race: RaceSnapshot,
    safetyCar?: SafetyCarSnapshot | null,
    damage?: DamageState,
  ): void {
    // 5-red-light start gantry
    const showGantry = race.phase === 'countdown' || race.greenLightOn;
    this.gantryEl.classList.toggle('hidden', !showGantry);
    if (showGantry) {
      for (let i = 0; i < 5; i++) {
        const pod = this.gantryPods[i];
        pod.classList.remove('lit-red', 'lit-green');
        if (race.greenLightOn) pod.classList.add('lit-green');
        else if (i < race.litRedLights) pod.classList.add('lit-red');
      }
      this.gantryLabelEl.textContent = race.greenLightOn
        ? 'BAŞLA'
        : race.litRedLights === 5
          ? 'HAZIR OL'
          : `${race.litRedLights} / 5`;
      this.gantryLabelEl.style.color = race.greenLightOn ? '#4ade80' : '#f8fafc';
    }

    // Broadcast alerts & FIA Stewards banner & Safety Car & DNF
    const alerts: string[] = [];
    if (race.playerDnf) {
      alerts.push(
        `<div class="alert-banner dnf-banner"><span>YARIŞ DIŞI (DNF) — ${race.playerDnfReason || 'AĞIR HASAR'}</span></div>`,
      );
    } else if (damage && (damage.frontWingDetached || damage.frontWing < 0.4)) {
      alerts.push(
        `<div class="alert-banner steward-warning"><span>ÖN KANAT HASARLI — ÖNDEN KAYMA • PİTE GİR [P]</span></div>`,
      );
    }
    if (safetyCar?.bannerText) {
      alerts.push(`<div class="safety-car-banner"><span>${safetyCar.bannerText}</span></div>`);
    }
    if (race.jumpStartWarning && race.phase === 'countdown') {
      alerts.push(`<div class="alert-banner steward-warning"><span>ERKEN GAZ — STARTI BEKLE!</span></div>`);
    }
    if (race.stewardNotice) {
      const cls = race.stewardNotice.isBlackWhiteFlag
        ? 'bw-flag'
        : race.stewardNotice.isPenalty
          ? 'steward-penalty'
          : 'steward-warning';
      alerts.push(`<div class="alert-banner ${cls}"><span>${race.stewardNotice.text}</span></div>`);
    } else if (race.wrongWay) {
      alerts.push(`<div class="alert-banner wrong-way"><span>TERS YÖN</span></div>`);
    } else if (race.offTrack) {
      alerts.push(`<div class="alert-banner off-track"><span>PİST DIŞI</span></div>`);
    }
    if (race.lastCompletedSector) {
      const s = race.lastCompletedSector;
      const cls = s.isBest ? 'sector-best' : 'sector-normal';
      alerts.push(`<div class="alert-banner ${cls}"><span>S${s.index} ${formatSectorTime(s.timeSec)}</span></div>`);
    }
    this.alertStackEl.innerHTML = showGantry && !race.jumpStartWarning ? '' : alerts.join('');

    // Tower numbers + cumulative penalty badge
    this.posEl.textContent = `P${race.playerPosition}`;
    this.posTotalEl.textContent = `/${race.totalCars}`;
    if (race.totalPenaltySec > 0) {
      this.penaltyBadgeEl.textContent = `+${race.totalPenaltySec}s`;
      this.penaltyBadgeEl.classList.remove('hidden');
    } else {
      this.penaltyBadgeEl.classList.add('hidden');
    }
    this.modeEl.textContent = SESSION_MODE_LABELS_TR[race.mode];
    this.lapEl.textContent =
      race.mode === 'race' ? `TUR ${race.currentLap}/${race.totalLaps}` : `TUR ${race.currentLap}`;
    this.curLapEl.textContent = race.lapInvalid ? `${formatLapTime(race.currentLapTimeSec)} (GEÇERSİZ)` : formatLapTime(race.currentLapTimeSec);
    this.curLapEl.className = race.lapInvalid ? 'tower-time-val invalid' : 'tower-time-val';
    this.bestLapEl.textContent = formatLapTime(race.bestLapTimeSec);

    // 3 Horizontal Sector Bars
    const keys = ['s1', 's2', 's3'] as const;
    for (let i = 0; i < 3; i++) {
      const el = this.sectorItems[i];
      const val = race.sectors[keys[i]];
      const best = race.bestSectors[keys[i]];
      const isCurrent = race.currentSector === i + 1;
      el.className = 'sec-bar-item';
      if (val !== null) {
        if (best !== null && Math.abs(val - best) < 0.002) el.classList.add('best');
        else el.classList.add('done');
      } else if (isCurrent) {
        el.classList.add('active');
      }
      const timeSpan = el.querySelector(`#hud-sec-${i + 1}-t`);
      if (timeSpan) timeSpan.textContent = val !== null ? formatSectorTime(val) : '--';
    }

    // Mini Standings Tower rows
    if (race.mode === 'race' && race.standings.length > 1) {
      const playerIdx = race.standings.findIndex((s) => s.isPlayer);
      const start = Math.max(0, Math.min(race.standings.length - 4, playerIdx - 1));
      const slice = race.standings.slice(start, start + 4);
      this.standingsEl.innerHTML = slice
        .map(
          (s) => `
        <div class="tower-standing-row ${s.isPlayer ? 'is-player' : ''}">
          <span class="ts-left">
            <span class="ts-pos">${s.position}</span>
            <span class="ts-team-bar" style="background:${s.teamColor};"></span>
            <span>${s.code}</span>
          </span>
          <span class="ts-gap ${s.dnf ? 'ts-dnf' : ''}">${s.dnf ? 'DNF' : s.gapText}</span>
        </div>`,
        )
        .join('');
    } else {
      this.standingsEl.innerHTML = '';
    }
  }

  private drawMiniMap(
    telemetry: CarTelemetry,
    playerColor: string,
    aiCars: readonly AiStandingSnapshot[],
  ): void {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!this.circuit) return;
    const b = this.circuit.bounds;
    const spanX = Math.max(b.maxX - b.minX, 1);
    const spanZ = Math.max(b.maxZ - b.minZ, 1);
    const pad = 26;
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
    const offX = (w - spanX * scale) * 0.5;
    const offY = (h - spanZ * scale) * 0.5;

    const toCanvas = (x: number, z: number): [number, number] => [
      offX + (x - b.minX) * scale,
      offY + (z - b.minZ) * scale,
    ];

    const samples = this.circuit.samples;
    const step = Math.max(1, Math.floor(samples.length / 160));
    ctx.beginPath();
    for (let i = 0; i < samples.length; i += step) {
      const [cx, cy] = toCanvas(samples[i].pos.x, samples[i].pos.z);
      if (i === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.lineWidth = 10;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Draw Aero / DRS zones in bright emerald green
    if (this.circuit.aeroZones && this.circuit.aeroZones.length > 0) {
      const n = samples.length;
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      for (const z of this.circuit.aeroZones) {
        ctx.beginPath();
        let idx = z.startIndex % n;
        const end = z.endIndex % n;
        let safety = 0;
        let first = true;
        while (safety++ < n) {
          const [zx, zy] = toCanvas(samples[idx].pos.x, samples[idx].pos.z);
          if (first) {
            ctx.moveTo(zx, zy);
            first = false;
          } else {
            ctx.lineTo(zx, zy);
          }
          if (idx === end) break;
          idx = (idx + 1) % n;
        }
        ctx.stroke();
      }
      ctx.lineCap = 'butt';
    }

    // Draw dedicated parallel Pit Lane + yellow Pit Box marker
    if (this.pitBoxInfo && this.pitBoxInfo.pitLanePath && this.pitBoxInfo.pitLanePath.length > 1) {
      ctx.beginPath();
      this.pitBoxInfo.pitLanePath.forEach((pt, idx) => {
        const [px, py] = toCanvas(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.85)';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      const [bx, by] = toCanvas(this.pitBoxInfo.boxPos.x, this.pitBoxInfo.boxPos.z);
      ctx.fillStyle = '#f5b700';
      ctx.beginPath();
      ctx.arc(bx, by, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Start/finish line marker
    const [sx, sy] = toCanvas(samples[0].pos.x, samples[0].pos.z);
    ctx.fillStyle = '#e10600';
    ctx.beginPath();
    ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // AI rivals (skip dim/cross styling if DNF)
    for (let i = 0; i < aiCars.length; i++) {
      const ai = aiCars[i];
      const [ax, ay] = toCanvas(ai.position.x, ai.position.z);
      ctx.fillStyle = ai.dnf ? '#6b7280' : ai.teamColor;
      ctx.beginPath();
      ctx.arc(ax, ay, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = ai.dnf ? '#e10600' : '#0b0c0e';
      ctx.lineWidth = ai.dnf ? 2.0 : 1.6;
      ctx.stroke();
    }

    // Player chevron
    const [px, py] = toCanvas(telemetry.position.x, telemetry.position.z);
    const q = telemetry.rotation;
    const fx = -(2 * (q.x * q.z + q.w * q.y));
    const fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
    const angle = Math.atan2(fz, fx);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.fillStyle = playerColor;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(-7, -7);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-7, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
