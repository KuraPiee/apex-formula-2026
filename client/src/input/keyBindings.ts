export interface KeyBindingEntry {
  action: string;
  keys: string;
  descriptionTr: string;
}

export type BindableAction =
  | 'throttle'
  | 'brake'
  | 'steerLeft'
  | 'steerRight'
  | 'shiftUp'
  | 'shiftDown'
  | 'activeAero'
  | 'overtake'
  | 'ersMode'
  | 'brakeBiasDown'
  | 'brakeBiasUp'
  | 'toggleTc'
  | 'toggleAbs'
  | 'toggleAutoShift'
  | 'cycleCamera'
  | 'resetCar'
  | 'pause'
  | 'pitRequest'
  | 'cycleNextTire';

export type KeyBindingConfig = Record<BindableAction, string>;

export const KEY_BINDINGS_STORAGE_KEY = 'apex26_keybindings_v1';

export const BINDABLE_ACTIONS: readonly BindableAction[] = [
  'throttle',
  'brake',
  'steerLeft',
  'steerRight',
  'shiftUp',
  'shiftDown',
  'activeAero',
  'overtake',
  'ersMode',
  'brakeBiasDown',
  'brakeBiasUp',
  'toggleTc',
  'toggleAbs',
  'toggleAutoShift',
  'cycleCamera',
  'resetCar',
  'pause',
  'pitRequest',
  'cycleNextTire',
];

export const DEFAULT_KEY_BINDINGS: KeyBindingConfig = {
  throttle: 'KeyW',
  brake: 'KeyS',
  steerLeft: 'KeyA',
  steerRight: 'KeyD',
  shiftUp: 'KeyE',
  shiftDown: 'KeyQ',
  activeAero: 'KeyF',
  overtake: 'KeyG',
  ersMode: 'KeyH',
  brakeBiasDown: 'BracketLeft',
  brakeBiasUp: 'BracketRight',
  toggleTc: 'KeyT',
  toggleAbs: 'KeyY',
  toggleAutoShift: 'KeyM',
  cycleCamera: 'KeyC',
  resetCar: 'KeyR',
  pause: 'Escape',
  pitRequest: 'KeyP',
  cycleNextTire: 'KeyK',
};

export const ACTION_LABELS_TR: Record<BindableAction, string> = {
  throttle: 'Gaz',
  brake: 'Fren / Geri',
  steerLeft: 'Sola Dön',
  steerRight: 'Sağa Dön',
  shiftUp: 'Vites Yükselt',
  shiftDown: 'Vites Düşür',
  activeAero: 'Aktif Aero (Z / X)',
  overtake: 'Geçiş Modu (Overtake)',
  ersMode: 'ERS Modu',
  brakeBiasDown: 'Fren Dengesi (-)',
  brakeBiasUp: 'Fren Dengesi (+)',
  toggleTc: 'Çekiş Kontrolü (TC)',
  toggleAbs: 'ABS',
  toggleAutoShift: 'Otomatik / Manuel Vites',
  cycleCamera: 'Kamera Değiştir',
  resetCar: 'Piste Geri Koy (Onarmaz)',
  pause: 'Duraklat / Menü',
  pitRequest: 'Pite Gir / Pit Limiti',
  cycleNextTire: 'Sonraki Lastik Hamuru',
};

const SPECIAL_KEY_LABELS: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Space: 'BOŞLUK',
  Escape: 'ESC',
  Enter: 'ENTER',
  NumpadEnter: 'NUM ENTER',
  Tab: 'TAB',
  Backspace: 'BACKSPACE',
  Delete: 'DEL',
  Insert: 'INS',
  Home: 'HOME',
  End: 'END',
  PageUp: 'PGUP',
  PageDown: 'PGDN',
  ShiftLeft: 'L-SHIFT',
  ShiftRight: 'R-SHIFT',
  ControlLeft: 'L-CTRL',
  ControlRight: 'R-CTRL',
  AltLeft: 'L-ALT',
  AltRight: 'R-ALT',
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  NumpadAdd: 'NUM +',
  NumpadSubtract: 'NUM -',
  NumpadMultiply: 'NUM *',
  NumpadDivide: 'NUM /',
  NumpadDecimal: 'NUM .',
};

/**
 * Formats a `KeyboardEvent.code` into a crisp uppercase keycap label.
 * e.g. `'KeyW' -> 'W'`, `'ArrowUp' -> '↑'`, `'ShiftLeft' -> 'L-SHIFT'`, `'Space' -> 'BOŞLUK'`.
 */
export function formatKeyCode(code: string): string {
  if (!code) return '—';
  const special = SPECIAL_KEY_LABELS[code];
  if (special) return special;
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad') && code.length === 7) {
    return `NUM ${code.slice(6)}`;
  }
  return code.toUpperCase();
}

export const KEY_BINDINGS: readonly KeyBindingEntry[] = [
  { action: 'Gaz', keys: 'W / ↑', descriptionTr: 'Gaz pedalı' },
  { action: 'Fren / Geri', keys: 'S / ↓', descriptionTr: 'Fren pedalı' },
  { action: 'Direksiyon', keys: 'A / D veya ← / →', descriptionTr: 'Sola / Sağa dön' },
  { action: 'Vites Yükselt', keys: 'E / Shift', descriptionTr: 'Manuel modda bir üst vites' },
  { action: 'Vites Düşür', keys: 'Q / Ctrl', descriptionTr: 'Manuel modda bir alt vites' },
  { action: 'Aktif Aero', keys: 'F', descriptionTr: 'Viraj (Z) / Düzlük (X) modu geçişi' },
  { action: 'Geçiş Modu (Overtake)', keys: 'G (basılı tut)', descriptionTr: '337 km/s’e kadar 350 kW MGU-K' },
  { action: 'ERS Modu', keys: 'H', descriptionTr: 'Kapalı / Dengeli / Atak / Geçiş' },
  { action: 'Fren Dengesi', keys: '[ / ]', descriptionTr: 'Ön fren dengesini %50–%65 ayarla' },
  { action: 'Çekiş Kontrolü (TC)', keys: 'T', descriptionTr: 'TC aç / kapat' },
  { action: 'ABS', keys: 'Y', descriptionTr: 'ABS aç / kapat' },
  { action: 'Şanzıman Modu', keys: 'M', descriptionTr: 'Otomatik / Manuel vites' },
  { action: 'Kamera', keys: 'C', descriptionTr: 'Kokpit / T-Cam / Takip / Showroom' },
  { action: 'Piste Geri Koy (Onarmaz)', keys: 'R', descriptionTr: 'Piste dön (hasar onarmaz, pit gerekir)' },
  { action: 'Pite Gir / Pit Limiti', keys: 'P', descriptionTr: 'Pit giriş / 80 km/s limit' },
  { action: 'Sonraki Lastik Hamuru', keys: 'K', descriptionTr: 'Pit için lastik hamuru seç' },
  { action: 'Duraklat / Menü', keys: 'Esc', descriptionTr: 'Duraklatma menüsünü aç / kapat' },
];

export const GAMEPAD_BINDINGS: readonly KeyBindingEntry[] = [
  { action: 'Gaz / Fren', keys: 'RT (R2) / LT (L2)', descriptionTr: 'Analog gaz ve fren pedalı' },
  { action: 'Direksiyon', keys: 'Sol Analog', descriptionTr: 'Orantılı direksiyon kontrolü' },
  { action: 'Vites Değiştir', keys: 'RB / LB (R1 / L1)', descriptionTr: 'Vites yükselt / düşür' },
  { action: 'Aktif Aero', keys: 'A / ×', descriptionTr: 'Viraj (Z) / Düzlük (X) geçişi' },
  { action: 'Geçiş Modu', keys: 'B / ○ (basılı tut)', descriptionTr: '350 kW MGU-K Overtake' },
  { action: 'ERS Modu', keys: 'X / □', descriptionTr: 'ERS modunu değiştir' },
  { action: 'Kamera', keys: 'Y / △', descriptionTr: 'Kamera açısını değiştir' },
  { action: 'Fren Dengesi', keys: 'D-Pad ↑ / ↓', descriptionTr: 'Ön fren dengesi ±%1' },
  { action: 'Aracı Sıfırla', keys: 'Back / Share', descriptionTr: 'Piste dön' },
  { action: 'Duraklat / Menü', keys: 'Start / Options', descriptionTr: 'Duraklatma menüsünü aç / kapat' },
];
