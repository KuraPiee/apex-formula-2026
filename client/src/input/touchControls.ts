import type { InputManager } from './inputManager.js';

export interface TouchControlActions {
  onToggleAero?: () => void;
  onPitRequest?: () => void;
  onCycleCamera?: () => void;
}

type HeldControlId = 'left' | 'right' | 'throttle' | 'brake' | 'overtake';

const TOUCH_STYLE_ID = 'apex-touch-controls-style';

function injectTouchStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(TOUCH_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = TOUCH_STYLE_ID;
  style.textContent = `
    .apex-touch-root {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 42;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      display: none;
    }
    .apex-touch-root.visible {
      display: block;
    }
    .apex-touch-cluster {
      position: absolute;
      bottom: max(18px, env(safe-area-inset-bottom));
      display: flex;
      gap: 12px;
      pointer-events: none;
    }
    .apex-touch-left {
      left: max(18px, env(safe-area-inset-left));
      align-items: flex-end;
    }
    .apex-touch-right {
      right: max(18px, env(safe-area-inset-right));
      align-items: flex-end;
    }
    .apex-touch-actions {
      position: absolute;
      right: max(18px, env(safe-area-inset-right));
      bottom: calc(max(18px, env(safe-area-inset-bottom)) + 126px);
      display: flex;
      gap: 8px;
      pointer-events: none;
    }
    .apex-touch-btn {
      pointer-events: auto;
      touch-action: none;
      border: 1px solid rgba(255, 255, 255, 0.24);
      background: rgba(11, 12, 14, 0.56);
      backdrop-filter: blur(6px);
      color: #ffffff;
      font-family: 'Barlow Condensed', 'Inter', system-ui, sans-serif;
      font-weight: 700;
      font-style: italic;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      border-radius: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.08s ease, transform 0.08s ease, border-color 0.08s ease;
    }
    .apex-touch-btn.active,
    .apex-touch-btn:active {
      transform: scale(0.95);
      border-color: rgba(255, 255, 255, 0.65);
      background: rgba(255, 255, 255, 0.2);
    }
    .apex-touch-steer {
      width: 78px;
      height: 78px;
      font-size: 28px;
    }
    .apex-touch-brake {
      width: 78px;
      height: 92px;
      font-size: 16px;
      border-color: rgba(225, 6, 0, 0.65);
    }
    .apex-touch-brake.active,
    .apex-touch-brake:active {
      background: rgba(225, 6, 0, 0.42);
      border-color: #ff453a;
    }
    .apex-touch-throttle {
      width: 82px;
      height: 112px;
      font-size: 17px;
      border-color: rgba(16, 185, 129, 0.65);
    }
    .apex-touch-throttle.active,
    .apex-touch-throttle:active {
      background: rgba(16, 185, 129, 0.42);
      border-color: #34d399;
    }
    .apex-touch-pill {
      height: 36px;
      padding: 0 12px;
      font-size: 13px;
    }
    .apex-touch-overtake.active {
      background: rgba(245, 158, 11, 0.45);
      border-color: #fbbf24;
    }
  `;
  document.head.appendChild(style);
}

/**
 * Sleek translucent multi-touch motorsport controls for phones and tablets.
 * Auto-enables on coarse-pointer devices (`(pointer: coarse)`) or via `setEnabled(true)`.
 */
export class TouchControls {
  private readonly root: HTMLElement;
  private readonly inputManager: InputManager;
  private readonly actions: TouchControlActions;
  private readonly activePointers = new Map<number, HeldControlId>();
  private readonly btnEls = new Map<HeldControlId, HTMLButtonElement>();
  private enabled = false;
  private visible = true;

  constructor(
    container: HTMLElement,
    inputManager: InputManager,
    actions: TouchControlActions = {},
  ) {
    this.inputManager = inputManager;
    this.actions = actions;
    injectTouchStyles();

    const root = document.createElement('div');
    root.className = 'apex-touch-root';
    root.innerHTML = `
      <div class="apex-touch-cluster apex-touch-left">
        <button type="button" class="apex-touch-btn apex-touch-steer" data-hold="left" aria-label="Sola Dön">◄</button>
        <button type="button" class="apex-touch-btn apex-touch-steer" data-hold="right" aria-label="Sağa Dön">►</button>
      </div>
      <div class="apex-touch-actions">
        <button type="button" class="apex-touch-btn apex-touch-pill" data-tap="aero">AERO</button>
        <button type="button" class="apex-touch-btn apex-touch-pill apex-touch-overtake" data-hold="overtake">GEÇİŞ</button>
        <button type="button" class="apex-touch-btn apex-touch-pill" data-tap="pit">PİT</button>
        <button type="button" class="apex-touch-btn apex-touch-pill" data-tap="cam">KAMERA</button>
      </div>
      <div class="apex-touch-cluster apex-touch-right">
        <button type="button" class="apex-touch-btn apex-touch-brake" data-hold="brake">FREN</button>
        <button type="button" class="apex-touch-btn apex-touch-throttle" data-hold="throttle">GAZ</button>
      </div>
    `;
    container.appendChild(root);
    this.root = root;

    // Bind hold buttons (multi-touch safe via pointerId tracking)
    const holdBtns = root.querySelectorAll<HTMLButtonElement>('[data-hold]');
    for (const btn of holdBtns) {
      const id = btn.dataset.hold as HeldControlId;
      this.btnEls.set(id, btn);
      btn.addEventListener('pointerdown', (ev) => this.onHoldDown(ev, id, btn));
      btn.addEventListener('pointerup', (ev) => this.onHoldUp(ev));
      btn.addEventListener('pointercancel', (ev) => this.onHoldUp(ev));
      btn.addEventListener('pointerleave', (ev) => {
        if (ev.pointerType !== 'touch') {
          this.onHoldUp(ev);
        }
      });
    }

    // Bind tap action buttons
    root.querySelector<HTMLButtonElement>('[data-tap="aero"]')?.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      if (this.actions.onToggleAero) {
        this.actions.onToggleAero();
      } else {
        this.inputManager.toggleAeroMode();
      }
    });
    root.querySelector<HTMLButtonElement>('[data-tap="pit"]')?.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.actions.onPitRequest?.();
    });
    root.querySelector<HTMLButtonElement>('[data-tap="cam"]')?.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.actions.onCycleCamera?.();
    });

    // Auto-enable on coarse-pointer touch screens
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        this.enabled = window.matchMedia('(pointer: coarse)').matches;
      } catch {
        this.enabled = false;
      }
    }
    this.syncVisibility();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearHolds();
    }
    this.syncVisibility();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /** Hide overlay cleanly while in Main Menu / Pause without disabling user preference. */
  public setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      this.clearHolds();
    }
    this.syncVisibility();
  }

  private syncVisibility(): void {
    if (this.enabled && this.visible) {
      this.root.classList.add('visible');
    } else {
      this.root.classList.remove('visible');
    }
  }

  private onHoldDown(ev: PointerEvent, id: HeldControlId, btn: HTMLButtonElement): void {
    ev.preventDefault();
    try {
      btn.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic events without capture
    }
    this.activePointers.set(ev.pointerId, id);
    this.pushTouchState();
  }

  private onHoldUp(ev: PointerEvent): void {
    if (this.activePointers.delete(ev.pointerId)) {
      this.pushTouchState();
    }
  }

  private clearHolds(): void {
    if (this.activePointers.size > 0) {
      this.activePointers.clear();
    }
    for (const btn of this.btnEls.values()) {
      btn.classList.remove('active');
    }
    this.inputManager.setTouchState(null);
  }

  private pushTouchState(): void {
    let left = false;
    let right = false;
    let throttle = 0;
    let brake = 0;
    let overtake = false;

    for (const id of this.activePointers.values()) {
      if (id === 'left') left = true;
      else if (id === 'right') right = true;
      else if (id === 'throttle') throttle = 1;
      else if (id === 'brake') brake = 1;
      else if (id === 'overtake') overtake = true;
    }

    this.btnEls.get('left')?.classList.toggle('active', left);
    this.btnEls.get('right')?.classList.toggle('active', right);
    this.btnEls.get('throttle')?.classList.toggle('active', throttle > 0);
    this.btnEls.get('brake')?.classList.toggle('active', brake > 0);
    this.btnEls.get('overtake')?.classList.toggle('active', overtake);

    if (left || right || throttle > 0 || brake > 0 || overtake) {
      this.inputManager.setTouchState({
        throttle,
        brake,
        steer: (right ? 1 : 0) - (left ? 1 : 0),
        overtake,
      });
    } else {
      this.inputManager.setTouchState(null);
    }
  }

  public dispose(): void {
    this.clearHolds();
    this.root.remove();
  }
}
