import {
  CAR_SPEC_2026,
  clamp,
  moveTowards,
  type AeroMode,
  type AssistConfig,
  type CarInput,
  type CarTelemetry,
  type ErsMode,
} from '@apex/shared';
import {
  BINDABLE_ACTIONS,
  DEFAULT_KEY_BINDINGS,
  KEY_BINDINGS_STORAGE_KEY,
  type BindableAction,
  type KeyBindingConfig,
} from './keyBindings.js';

export type InputDeviceKind = 'keyboard' | 'gamepad' | 'wheel';

export interface TouchInputState {
  throttle: number;
  brake: number;
  steer: number;
  overtake: boolean;
}

export interface WheelConfig {
  enabled: boolean;
  /** Effective steering rotation angle ratio (0.3 .. 1.0 of axis range) */
  steeringRange: number;
  deadzone: number;
  invertThrottle: boolean;
  invertBrake: boolean;
  steerAxisIndex: number;
  throttleAxisIndex: number;
  brakeAxisIndex: number;
}

export interface BoostToastEvent {
  kind: 'hp' | 'limiter';
  extraPowerKw: number;
  extraHp: number;
  speedLimiterOff: boolean;
  reset?: boolean;
}

export interface InputManagerCallbacks {
  onCycleCamera: () => void;
  onResetCar: () => void;
  onTogglePause?: () => void;
  onPitRequest?: () => void;
  onCycleNextTire?: () => void;
  onBoostToast?: (ev: BoostToastEvent) => void;
  onStateChanged?: () => void;
}

interface TelemetryKerbHint {
  onKerb?: boolean;
  kerbIntensity?: number;
  wheels: ReadonlyArray<{
    grounded: boolean;
    slipRatio: number;
    slipAngleRad: number;
    absActive: boolean;
    surface?: string;
    onKerb?: boolean;
  }>;
}

const ERS_CYCLE: readonly ErsMode[] = ['off', 'balanced', 'attack', 'overtake'];

function loadSavedKeyBindings(): KeyBindingConfig {
  const merged: KeyBindingConfig = { ...DEFAULT_KEY_BINDINGS };
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return merged;
    }
    const raw = window.localStorage.getItem(KEY_BINDINGS_STORAGE_KEY);
    if (!raw) return merged;
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
    if (!parsed || typeof parsed !== 'object') return merged;

    for (const action of BINDABLE_ACTIONS) {
      const value = parsed[action];
      if (typeof value === 'string' && value.length > 0 && value.length <= 32) {
        merged[action] = value;
      }
    }
  } catch {
    // Ignore storage access / corrupt JSON errors
  }
  return merged;
}

function saveKeyBindings(config: KeyBindingConfig): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(KEY_BINDINGS_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore quota / privacy mode errors
  }
}

function isWheelDeviceId(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    lower.includes('wheel') ||
    lower.includes('g29') ||
    lower.includes('g920') ||
    lower.includes('g923') ||
    lower.includes('g27') ||
    lower.includes('g25') ||
    lower.includes('t300') ||
    lower.includes('t248') ||
    lower.includes('t150') ||
    lower.includes('t500') ||
    lower.includes('tx racing') ||
    lower.includes('ts-pc') ||
    lower.includes('fanatec') ||
    lower.includes('moza') ||
    lower.includes('simucube') ||
    lower.includes('thrustmaster') ||
    lower.includes('hori') ||
    lower.includes('camus') ||
    lower.includes('asetek')
  );
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Unified Keyboard + Gamepad (Xbox / DualSense / standard) + Steering Wheel
 * input manager with persistent custom key rebinding, safe Chrome dual-rumble
 * haptics, and pause support.
 */
export class InputManager {
  private readonly keysDown = new Set<string>();
  private keyBindings: KeyBindingConfig = loadSavedKeyBindings();
  private rebindingActive = false;

  private shiftUpQueued = false;
  private shiftDownQueued = false;
  private requestedAeroMode: AeroMode = 'corner';
  private ersMode: ErsMode = 'balanced';
  private ersBoostOverride = false;
  private extraHpStacks = 0;
  private speedLimiterOverride = false;
  private brakeBias = CAR_SPEC_2026.brakes.defaultBias;
  private assists: AssistConfig = {
    absEnabled: true,
    tcEnabled: true,
    autoShift: true,
  };
  private smoothedSteer = 0;
  private activeDevice: InputDeviceKind = 'keyboard';
  private connectedGamepadName: string | null = null;
  private prevGamepadButtons: boolean[] = [];
  private rumbleEnabled = true;
  private inputBlocked = false;
  private touchState: TouchInputState | null = null;
  private lastRumbleMs = 0;
  private lastKerbRumbleMs = 0;
  private lastSlipRumbleMs = 0;
  private lastCrashRumbleMs = 0;

  public wheelConfig: WheelConfig = {
    enabled: false,
    steeringRange: 0.75,
    deadzone: 0.04,
    invertThrottle: true,
    invertBrake: true,
    steerAxisIndex: 0,
    throttleAxisIndex: 1,
    brakeAxisIndex: 2,
  };

  private readonly callbacks: InputManagerCallbacks;

  constructor(callbacks: InputManagerCallbacks) {
    this.callbacks = callbacks;
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
  }

  // === Custom Key Rebinding API ===

  public getKeyBindings(): KeyBindingConfig {
    return { ...this.keyBindings };
  }

  /**
   * Binds `action` to `code` (`KeyboardEvent.code`), auto-swapping if another
   * action already uses that key, and persists to `localStorage`.
   */
  public setKeyBinding(action: BindableAction, code: string): void {
    if (!code) return;
    const prevCode = this.keyBindings[action];
    if (prevCode === code) return;

    // Auto-swap with any conflicting action so no two actions collide
    for (const other of BINDABLE_ACTIONS) {
      if (other !== action && this.keyBindings[other] === code) {
        this.keyBindings[other] = prevCode;
      }
    }
    this.keyBindings[action] = code;
    this.keysDown.clear();
    saveKeyBindings(this.keyBindings);
    this.callbacks.onStateChanged?.();
  }

  public resetKeyBindings(): void {
    this.keyBindings = { ...DEFAULT_KEY_BINDINGS };
    this.keysDown.clear();
    saveKeyBindings(this.keyBindings);
    this.callbacks.onStateChanged?.();
  }

  /** Pause normal key handling while the UI captures a new key binding. */
  public setRebindingActive(active: boolean): void {
    this.rebindingActive = active;
    if (active) {
      this.keysDown.clear();
      this.shiftUpQueued = false;
      this.shiftDownQueued = false;
    }
  }

  public isRebindingActive(): boolean {
    return this.rebindingActive;
  }

  private isCodeBoundToAny(code: string): boolean {
    for (const action of BINDABLE_ACTIONS) {
      if (this.keyBindings[action] === code) return true;
    }
    return false;
  }

  private isActionHeld(action: BindableAction): boolean {
    const primary = this.keyBindings[action];
    if (this.keysDown.has(primary)) return true;

    // Keep secondary Arrow keys working alongside WASD when defaults are active
    // and the Arrow key isn't explicitly reassigned to another action.
    if (action === 'throttle' && primary === 'KeyW' && !this.isCodeBoundToAny('ArrowUp')) {
      return this.keysDown.has('ArrowUp');
    }
    if (action === 'brake' && primary === 'KeyS' && !this.isCodeBoundToAny('ArrowDown')) {
      return this.keysDown.has('ArrowDown');
    }
    if (action === 'steerLeft' && primary === 'KeyA' && !this.isCodeBoundToAny('ArrowLeft')) {
      return this.keysDown.has('ArrowLeft');
    }
    if (action === 'steerRight' && primary === 'KeyD' && !this.isCodeBoundToAny('ArrowRight')) {
      return this.keysDown.has('ArrowRight');
    }
    return false;
  }

  private matchesActionCode(action: BindableAction, code: string): boolean {
    if (this.keyBindings[action] === code) return true;
    // Keep Shift/Ctrl secondary shift keys active when default E/Q are bound
    if (
      action === 'shiftUp' &&
      this.keyBindings.shiftUp === 'KeyE' &&
      (code === 'ShiftLeft' || code === 'ShiftRight') &&
      !this.isCodeBoundToAny(code)
    ) {
      return true;
    }
    if (
      action === 'shiftDown' &&
      this.keyBindings.shiftDown === 'KeyQ' &&
      (code === 'ControlLeft' || code === 'ControlRight') &&
      !this.isCodeBoundToAny(code)
    ) {
      return true;
    }
    return false;
  }

  public getActiveDevice(): InputDeviceKind {
    return this.activeDevice;
  }

  public getConnectedGamepadName(): string | null {
    return this.connectedGamepadName;
  }

  public isWheelMode(): boolean {
    return this.wheelConfig.enabled;
  }

  public setWheelMode(enabled: boolean): void {
    this.wheelConfig.enabled = enabled;
    this.callbacks.onStateChanged?.();
  }

  public getWheelConfig(): WheelConfig {
    return { ...this.wheelConfig };
  }

  public setWheelConfig(partial: Partial<WheelConfig>): void {
    this.wheelConfig = { ...this.wheelConfig, ...partial };
    this.callbacks.onStateChanged?.();
  }

  public isRumbleEnabled(): boolean {
    return this.rumbleEnabled;
  }

  public setRumbleEnabled(enabled: boolean): void {
    this.rumbleEnabled = enabled;
    this.callbacks.onStateChanged?.();
  }

  public setTouchState(state: TouchInputState | null): void {
    if (!state) {
      this.touchState = null;
      return;
    }
    this.touchState = {
      throttle: clamp(state.throttle, 0, 1),
      brake: clamp(state.brake, 0, 1),
      steer: clamp(state.steer, -1, 1),
      overtake: Boolean(state.overtake),
    };
  }

  /** Block driving inputs (e.g. while main menu or pause overlay is open) while keeping pause key/Start active. */
  public setInputBlocked(blocked: boolean): void {
    this.inputBlocked = blocked;
    if (blocked) {
      this.keysDown.clear();
      this.shiftUpQueued = false;
      this.shiftDownQueued = false;
    }
  }

  public getAeroMode(): AeroMode {
    return this.requestedAeroMode;
  }

  public getErsMode(): ErsMode {
    return this.ersMode;
  }

  public getBrakeBias(): number {
    return this.brakeBias;
  }

  public getAssists(): AssistConfig {
    return { ...this.assists };
  }

  public setAssists(partial: Partial<AssistConfig>): void {
    this.assists = { ...this.assists, ...partial };
    this.callbacks.onStateChanged?.();
  }

  public toggleAeroMode(): void {
    this.requestedAeroMode = this.requestedAeroMode === 'corner' ? 'straight' : 'corner';
    this.callbacks.onStateChanged?.();
  }

  public cycleErsMode(): void {
    const idx = ERS_CYCLE.indexOf(this.ersMode);
    this.ersMode = ERS_CYCLE[(idx + 1) % ERS_CYCLE.length];
    this.callbacks.onStateChanged?.();
  }

  public adjustBrakeBias(delta: number): void {
    this.brakeBias = clamp(
      Math.round((this.brakeBias + delta) * 200) / 200,
      CAR_SPEC_2026.brakes.minBias,
      CAR_SPEC_2026.brakes.maxBias,
    );
    this.callbacks.onStateChanged?.();
  }

  public toggleAbs(): void {
    this.assists.absEnabled = !this.assists.absEnabled;
    this.callbacks.onStateChanged?.();
  }

  public toggleTc(): void {
    this.assists.tcEnabled = !this.assists.tcEnabled;
    this.callbacks.onStateChanged?.();
  }

  public toggleAutoShift(): void {
    this.assists.autoShift = !this.assists.autoShift;
    this.callbacks.onStateChanged?.();
  }

  public resetInputs(): void {
    this.requestedAeroMode = 'corner';
    this.smoothedSteer = 0;
    this.shiftUpQueued = false;
    this.shiftDownQueued = false;
    this.callbacks.onStateChanged?.();
  }

  private getPrimaryGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected) return p;
    }
    return null;
  }

  /**
   * Safely triggers Gamepad dual-rumble haptic feedback (Chrome/Edge/supported browsers).
   * Guarded against unsupported browsers, missing actuators, and IPC spam.
   */
  public triggerRumble(strongMagnitude: number, weakMagnitude: number, durationMs: number): void {
    if (!this.rumbleEnabled) return;
    const pad = this.getPrimaryGamepad();
    if (!pad) return;

    const strong = clamp(strongMagnitude, 0, 1);
    const weak = clamp(weakMagnitude, 0, 1);
    const duration = clamp(Math.round(durationMs), 20, 1500);
    if (strong <= 0.01 && weak <= 0.01) return;

    const actuator = (pad as Gamepad & {
      vibrationActuation?: {
        playEffect?: (
          type: string,
          params: {
            startDelay: number;
            duration: number;
            strongMagnitude: number;
            weakMagnitude: number;
          },
        ) => Promise<string> | void;
      };
    }).vibrationActuation;

    if (!actuator || typeof actuator.playEffect !== 'function') return;

    const nowMs = performance.now();
    const isHeavy = strong >= 0.6;
    if (!isHeavy && nowMs - this.lastRumbleMs < 55) return;
    this.lastRumbleMs = nowMs;

    try {
      const result = actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration,
        strongMagnitude: strong,
        weakMagnitude: weak,
      });
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // Ignore browser focus/policy rejections
        });
      }
    } catch {
      // Safe no-op if actuator throws on non-standard drivers
    }
  }

  /**
   * Drives gamepad haptics automatically from live telemetry:
   * - kerb contact rumble (low-frequency heavy motor)
   * - high Pacejka tire slip / ABS chatter (high-frequency weak motor)
   * - crash impact spike (full dual-rumble punch)
   */
  public updateHaptics(
    telemetry: CarTelemetry,
    kerbIntensityOverride = 0,
    crashImpactG = 0,
  ): void {
    if (!this.rumbleEnabled || this.inputBlocked || this.rebindingActive) return;
    const pad = this.getPrimaryGamepad();
    if (!pad) return;

    const nowMs = performance.now();

    const impactG = Math.max(crashImpactG, telemetry.damage?.lastImpactG ?? 0);
    if (impactG > 1.2 && nowMs - this.lastCrashRumbleMs > 120) {
      this.lastCrashRumbleMs = nowMs;
      const severity = clamp((impactG - 1.0) / 22, 0.25, 1.0);
      this.triggerRumble(severity, clamp(severity * 0.9, 0.2, 1.0), 160 + severity * 260);
      return;
    }

    const ext = telemetry as unknown as TelemetryKerbHint;
    let maxSlip = 0;
    let absActive = false;
    let wheelKerb = false;

    for (let i = 0; i < 4; i++) {
      const w = ext.wheels[i];
      if (!w || !w.grounded) continue;
      const slipMetric = Math.abs(w.slipRatio) * 0.95 + Math.abs(w.slipAngleRad) * 1.75;
      if (slipMetric > maxSlip) maxSlip = slipMetric;
      if (w.absActive) absActive = true;
      if (w.onKerb || w.surface === 'kerb') wheelKerb = true;
    }

    const kerbLevel = Math.max(
      kerbIntensityOverride,
      typeof ext.kerbIntensity === 'number' ? ext.kerbIntensity : 0,
      ext.onKerb || wheelKerb ? 0.75 : 0,
    );

    const speedGate = clamp(telemetry.speedKmh / 25, 0, 1);

    if (kerbLevel > 0.12 && speedGate > 0.15 && nowMs - this.lastKerbRumbleMs > 75) {
      this.lastKerbRumbleMs = nowMs;
      const strong = clamp(kerbLevel * 0.55 * speedGate, 0.12, 0.65);
      const weak = clamp(kerbLevel * 0.28 * speedGate, 0.05, 0.35);
      this.triggerRumble(strong, weak, 90);
      return;
    }

    if ((maxSlip > 0.28 || absActive) && speedGate > 0.2 && nowMs - this.lastSlipRumbleMs > 85) {
      this.lastSlipRumbleMs = nowMs;
      const slipNorm = clamp((maxSlip - 0.24) * 1.8, 0, 1);
      const weak = clamp(slipNorm * 0.45 + (absActive ? 0.25 : 0), 0.1, 0.72);
      const strong = clamp(absActive ? 0.18 : slipNorm * 0.16, 0, 0.3);
      this.triggerRumble(strong, weak, 85);
    }
  }

  private readonly handleWindowBlur = (): void => {
    this.keysDown.clear();
  };

  private readonly handleGamepadConnected = (ev: GamepadEvent): void => {
    this.connectedGamepadName = ev.gamepad.id;
    if (isWheelDeviceId(ev.gamepad.id)) {
      this.wheelConfig.enabled = true;
    }
    this.callbacks.onStateChanged?.();
  };

  private readonly handleGamepadDisconnected = (): void => {
    const remaining = this.getPrimaryGamepad();
    this.connectedGamepadName = remaining ? remaining.id : null;
    if (!remaining) {
      this.activeDevice = 'keyboard';
      this.prevGamepadButtons = [];
    }
    this.callbacks.onStateChanged?.();
  };

  private readonly handleKeyDown = (ev: KeyboardEvent): void => {
    if (this.rebindingActive) return;

    const code = ev.code;
    const editingText = isEditableElement(ev.target);

    if (ev.ctrlKey && !ev.altKey && code === 'KeyY') {
      ev.preventDefault();
      if (!ev.repeat && !editingText) {
        this.ersBoostOverride = !this.ersBoostOverride;
      }
      return;
    }

    if ((ev.ctrlKey || ev.altKey) && (code === 'Digit1' || code === 'Numpad1')) {
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.repeat && !editingText) {
        if (ev.shiftKey) {
          this.extraHpStacks = 0;
          this.callbacks.onBoostToast?.({
            kind: 'hp',
            extraPowerKw: 0,
            extraHp: 0,
            speedLimiterOff: this.speedLimiterOverride,
            reset: true,
          });
        } else {
          this.extraHpStacks = Math.min(25, this.extraHpStacks + 1);
          this.callbacks.onBoostToast?.({
            kind: 'hp',
            extraPowerKw: this.extraHpStacks * 74.57,
            extraHp: this.extraHpStacks * 100,
            speedLimiterOff: this.speedLimiterOverride,
          });
        }
      }
      return;
    }

    if ((ev.ctrlKey || ev.altKey) && !ev.shiftKey && (code === 'Digit2' || code === 'Numpad2')) {
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.repeat && !editingText) {
        this.speedLimiterOverride = !this.speedLimiterOverride;
        this.callbacks.onBoostToast?.({
          kind: 'limiter',
          extraPowerKw: this.extraHpStacks * 74.57,
          extraHp: this.extraHpStacks * 100,
          speedLimiterOff: this.speedLimiterOverride,
        });
      }
      return;
    }

    // Pause toggle works regardless of driving input block (unless typing in a text input)
    if (this.matchesActionCode('pause', code) && !ev.repeat) {
      if (!editingText) {
        ev.preventDefault();
        this.callbacks.onTogglePause?.();
      }
      return;
    }

    if (editingText || this.inputBlocked) {
      return;
    }

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      ev.preventDefault();
    }

    if (ev.repeat) {
      this.keysDown.add(code);
      return;
    }

    this.keysDown.add(code);

    if (this.matchesActionCode('shiftUp', code)) {
      this.shiftUpQueued = true;
    } else if (this.matchesActionCode('shiftDown', code)) {
      this.shiftDownQueued = true;
    } else if (this.matchesActionCode('activeAero', code)) {
      this.toggleAeroMode();
    } else if (this.matchesActionCode('ersMode', code)) {
      this.cycleErsMode();
    } else if (this.matchesActionCode('brakeBiasDown', code)) {
      this.adjustBrakeBias(-0.01);
    } else if (this.matchesActionCode('brakeBiasUp', code)) {
      this.adjustBrakeBias(0.01);
    } else if (this.matchesActionCode('toggleTc', code)) {
      this.toggleTc();
    } else if (this.matchesActionCode('toggleAbs', code)) {
      this.toggleAbs();
    } else if (this.matchesActionCode('toggleAutoShift', code)) {
      this.toggleAutoShift();
    } else if (this.matchesActionCode('cycleCamera', code)) {
      this.callbacks.onCycleCamera();
    } else if (this.matchesActionCode('resetCar', code)) {
      this.callbacks.onResetCar();
    } else if (this.matchesActionCode('pitRequest', code)) {
      this.callbacks.onPitRequest?.();
    } else if (this.matchesActionCode('cycleNextTire', code)) {
      this.callbacks.onCycleNextTire?.();
    }
  };

  private readonly handleKeyUp = (ev: KeyboardEvent): void => {
    this.keysDown.delete(ev.code);
  };

  private applyDeadzone(val: number, dz: number): number {
    if (Math.abs(val) <= dz) return 0;
    return Math.sign(val) * ((Math.abs(val) - dz) / (1 - dz));
  }

  private normalizePedalAxis(raw: number, invert: boolean): number {
    const mapped = invert ? (1 - raw) * 0.5 : (raw + 1) * 0.5;
    return clamp(mapped, 0, 1);
  }

  public sample(dt: number, vehicleSpeedKmh: number): CarInput {
    const pad = this.getPrimaryGamepad();
    let btnPressed: (idx: number) => boolean = () => false;
    let justPressed: (idx: number) => boolean = () => false;

    if (pad) {
      this.connectedGamepadName = pad.id;
      btnPressed = (idx: number): boolean => Boolean(pad.buttons[idx]?.pressed);
      justPressed = (idx: number): boolean => btnPressed(idx) && !this.prevGamepadButtons[idx];

      if (!this.rebindingActive && justPressed(9)) {
        this.callbacks.onTogglePause?.();
      }
    } else if (this.connectedGamepadName !== null) {
      this.connectedGamepadName = null;
      this.prevGamepadButtons = [];
    }

    if (this.inputBlocked || this.rebindingActive) {
      if (pad) {
        this.prevGamepadButtons = pad.buttons.map((b) => Boolean(b?.pressed));
      }
      this.smoothedSteer = moveTowards(this.smoothedSteer, 0, dt * 10);
      return {
        throttle: 0,
        brake: 0,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        requestedAeroMode: this.requestedAeroMode,
        ersMode: this.ersMode,
        overtakeActive: false,
        brakeBias: this.brakeBias,
        assists: { ...this.assists },
        ersBoostOverride: this.ersBoostOverride,
        extraPowerKw: this.extraHpStacks * 74.57,
        speedLimiterOverride: this.speedLimiterOverride,
      };
    }

    // Dynamic custom-bound keyboard inputs
    const kbThrottle = this.isActionHeld('throttle') ? 1 : 0;
    const kbBrake = this.isActionHeld('brake') ? 1 : 0;
    const kbLeft = this.isActionHeld('steerLeft') ? 1 : 0;
    const kbRight = this.isActionHeld('steerRight') ? 1 : 0;
    const kbSteerTarget = kbRight - kbLeft;
    const kbOvertake = this.isActionHeld('overtake');

    let throttle = kbThrottle;
    let brake = kbBrake;
    let steerTarget = kbSteerTarget;
    let overtakeActive = kbOvertake;
    let usingAnalog = false;

    if (this.touchState) {
      throttle = Math.max(throttle, this.touchState.throttle);
      brake = Math.max(brake, this.touchState.brake);
      overtakeActive = overtakeActive || this.touchState.overtake;
      if (Math.abs(this.touchState.steer) > 0.01) {
        steerTarget = this.touchState.steer;
      }
    }

    if (pad) {
      if (this.wheelConfig.enabled) {
        const rawSteer = pad.axes[this.wheelConfig.steerAxisIndex] ?? 0;
        const rawThrottle = pad.axes[this.wheelConfig.throttleAxisIndex] ?? 1;
        const rawBrake = pad.axes[this.wheelConfig.brakeAxisIndex] ?? 1;
        const wSteer = clamp(
          this.applyDeadzone(rawSteer, this.wheelConfig.deadzone) /
            Math.max(0.1, this.wheelConfig.steeringRange),
          -1,
          1,
        );
        const wThrottle = this.normalizePedalAxis(rawThrottle, this.wheelConfig.invertThrottle);
        const wBrake = this.normalizePedalAxis(rawBrake, this.wheelConfig.invertBrake);

        if (Math.abs(wSteer) > 0.015 || wThrottle > 0.03 || wBrake > 0.03) {
          this.activeDevice = 'wheel';
          usingAnalog = true;
          steerTarget = wSteer;
          throttle = Math.max(throttle, wThrottle);
          brake = Math.max(brake, wBrake);
        }
      } else {
        const gpSteer = this.applyDeadzone(pad.axes[0] ?? 0, 0.1);
        const gpThrottle = pad.buttons[7]?.value ?? 0;
        const gpBrake = pad.buttons[6]?.value ?? 0;

        if (Math.abs(gpSteer) > 0.015 || gpThrottle > 0.03 || gpBrake > 0.03) {
          this.activeDevice = 'gamepad';
          usingAnalog = true;
          steerTarget = gpSteer;
          throttle = Math.max(throttle, gpThrottle);
          brake = Math.max(brake, gpBrake);
        }
      }

      if (justPressed(5)) this.shiftUpQueued = true;
      if (justPressed(4)) this.shiftDownQueued = true;
      if (justPressed(0)) this.toggleAeroMode();
      if (btnPressed(1)) overtakeActive = true;
      if (justPressed(2)) this.cycleErsMode();
      if (justPressed(3)) this.callbacks.onCycleCamera();
      if (justPressed(8)) this.callbacks.onResetCar();
      if (justPressed(12)) this.adjustBrakeBias(0.01);
      if (justPressed(13)) this.adjustBrakeBias(-0.01);

      this.prevGamepadButtons = pad.buttons.map((b) => Boolean(b?.pressed));
    }

    if (!usingAnalog && (kbThrottle > 0 || kbBrake > 0 || kbSteerTarget !== 0)) {
      this.activeDevice = 'keyboard';
    }

    if (usingAnalog) {
      this.smoothedSteer = this.wheelConfig.enabled
        ? steerTarget
        : moveTowards(this.smoothedSteer, steerTarget, dt * 11.0);
    } else {
      const isReversing =
        steerTarget !== 0 &&
        Math.sign(steerTarget) !== Math.sign(this.smoothedSteer) &&
        Math.abs(this.smoothedSteer) > 0.02;
      const rate =
        steerTarget === 0
          ? 11.5
          : isReversing
            ? 16.0
            : clamp(9.2 - vehicleSpeedKmh / 150, 6.2, 9.2);
      this.smoothedSteer = moveTowards(this.smoothedSteer, steerTarget, dt * rate);
    }

    const shiftUp = this.shiftUpQueued;
    const shiftDown = this.shiftDownQueued;
    this.shiftUpQueued = false;
    this.shiftDownQueued = false;

    return {
      throttle,
      brake,
      steer: this.smoothedSteer,
      shiftUp,
      shiftDown,
      requestedAeroMode: this.requestedAeroMode,
      ersMode: this.ersMode,
      overtakeActive,
      brakeBias: this.brakeBias,
      assists: { ...this.assists },
      ersBoostOverride: this.ersBoostOverride,
      extraPowerKw: this.extraHpStacks * 74.57,
      speedLimiterOverride: this.speedLimiterOverride,
    };
  }
}
