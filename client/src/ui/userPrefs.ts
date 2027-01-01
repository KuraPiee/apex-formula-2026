import type { VehicleClassId } from '@apex/shared';
import type { AiDifficulty } from '../race/aiDriver.js';
import type { SessionMode } from '../race/raceManager.js';
import type { CameraMode } from '../render/cameraController.js';
import type { TireCompound } from '../render/proceduralCarMesh.js';
import type { GraphicsQuality, WeatherPreset } from '../render/sceneManager.js';

export const USER_PREFS_STORAGE_KEY = 'apex26_prefs_v1';

export interface UserPrefs {
  circuitId: string;
  vehicleClass: VehicleClassId;
  teamId: string;
  tireCompound: TireCompound;
  weather: WeatherPreset;
  sessionMode: SessionMode;
  raceLaps: number;
  aiDifficulty: AiDifficulty;
  cameraMode: CameraMode;
  graphicsQuality: GraphicsQuality;
  masterVolume: number;
  muted: boolean;
  absEnabled: boolean;
  tcEnabled: boolean;
  autoShift: boolean;
  wheelMode: boolean;
  wheelRange: number;
  wheelDeadzone: number;
  invertThrottle: boolean;
  invertBrake: boolean;
  radioEnabled: boolean;
  touchEnabled: boolean;
  collisionsEnabled: boolean;
  damageEnabled: boolean;
  penaltiesEnabled: boolean;
  tireWearEnabled: boolean;
  customServerUrl?: string;
}

export const DEFAULT_USER_PREFS: UserPrefs = {
  circuitId: 'tr-2005',
  vehicleClass: 'af26',
  teamId: 'kizil-oklar',
  tireCompound: 'soft',
  weather: 'sunset',
  sessionMode: 'race',
  raceLaps: 3,
  aiDifficulty: 'normal',
  cameraMode: 'chase',
  graphicsQuality: 'medium',
  masterVolume: 0.7,
  muted: false,
  absEnabled: true,
  tcEnabled: true,
  autoShift: true,
  wheelMode: false,
  wheelRange: 0.75,
  wheelDeadzone: 0.04,
  invertThrottle: true,
  invertBrake: true,
  radioEnabled: true,
  touchEnabled: false,
  collisionsEnabled: true,
  damageEnabled: true,
  penaltiesEnabled: true,
  tireWearEnabled: true,
};

type PrefsSyncHandler = (prefs: UserPrefs) => void;
let prefsSyncHandler: PrefsSyncHandler | null = null;

export function setUserPrefsSyncHandler(handler: PrefsSyncHandler | null): void {
  prefsSyncHandler = handler;
}

export function sanitizeUserPrefs(parsed: Partial<UserPrefs>): UserPrefs {
  const merged: UserPrefs = {
    ...DEFAULT_USER_PREFS,
    ...parsed,
  };
  if (typeof merged.masterVolume !== 'number' || !Number.isFinite(merged.masterVolume)) {
    merged.masterVolume = DEFAULT_USER_PREFS.masterVolume;
  } else {
    merged.masterVolume = Math.max(0, Math.min(1, merged.masterVolume));
  }
  if (![1, 3, 5, 10, 20].includes(merged.raceLaps)) {
    merged.raceLaps = DEFAULT_USER_PREFS.raceLaps;
  }
  if (!['easy', 'normal', 'hard'].includes(merged.aiDifficulty)) {
    merged.aiDifficulty = DEFAULT_USER_PREFS.aiDifficulty;
  }
  if (!['low', 'medium', 'high'].includes(merged.graphicsQuality)) {
    merged.graphicsQuality = DEFAULT_USER_PREFS.graphicsQuality;
  }
  if (!['day', 'sunset', 'night', 'rain'].includes(merged.weather)) {
    merged.weather = DEFAULT_USER_PREFS.weather;
  }
  if (!['practice', 'qualifying', 'race'].includes(merged.sessionMode)) {
    merged.sessionMode = DEFAULT_USER_PREFS.sessionMode;
  }
  if (!['soft', 'medium', 'hard', 'inter', 'wet'].includes(merged.tireCompound)) {
    merged.tireCompound = DEFAULT_USER_PREFS.tireCompound;
  }
  if (typeof merged.customServerUrl !== 'string' || !merged.customServerUrl.trim()) {
    delete merged.customServerUrl;
  }
  return merged;
}

export function loadUserPrefs(): UserPrefs {
  try {
    const raw = localStorage.getItem(USER_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_USER_PREFS };
    return sanitizeUserPrefs(JSON.parse(raw) as Partial<UserPrefs>);
  } catch {
    return { ...DEFAULT_USER_PREFS };
  }
}

export function applyRemotePrefs(remote: Record<string, unknown> | undefined): UserPrefs {
  if (!remote || typeof remote !== 'object') return loadUserPrefs();
  const next = sanitizeUserPrefs({ ...loadUserPrefs(), ...(remote as Partial<UserPrefs>) });
  try {
    localStorage.setItem(USER_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function saveUserPrefs(partial: Partial<UserPrefs>, skipSync = false): UserPrefs {
  const next = sanitizeUserPrefs({
    ...loadUserPrefs(),
    ...partial,
  });
  if (partial.customServerUrl === '') {
    delete next.customServerUrl;
  }
  try {
    localStorage.setItem(USER_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  if (!skipSync && prefsSyncHandler) {
    prefsSyncHandler(next);
  }
  return next;
}
