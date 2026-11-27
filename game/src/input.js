// Keyboard and mouse flight controls. Digital keys are eased into analogue
// stick deflections; the mouse becomes an optional virtual stick on drag.

import { clamp, damp } from './math.js';

const KEY_ACTIONS = {
  'KeyC': 'camera',
  'KeyP': 'pause',
  'Escape': 'pause',
  'KeyR': 'restart',
  'KeyM': 'mute',
  'KeyH': 'hud',
  'Enter': 'confirm',
};

export class Input {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.keys = new Set();
    this.actions = [];
    this.controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0 };
    this.mouse = { down: false, x: 0, y: 0, dx: 0, dy: 0, active: false };
    this.enabled = true;
    this.wheelThrottle = 0;
    this.onFirstInput = null;
    this._bind();
  }

  _bind() {
    const key = (e) => e.code;
    window.addEventListener('keydown', (e) => {
      if (e.repeat) { if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault(); return; }
      const code = key(e);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(code)) e.preventDefault();
      this.keys.add(code);
      if (this.onFirstInput) { this.onFirstInput(); this.onFirstInput = null; }
      const action = KEY_ACTIONS[code];
      if (action && this.enabled) this.actions.push(action);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(key(e)));
    window.addEventListener('blur', () => this.keys.clear());

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.settings.mouse || !this.enabled) return;
      if (e.button !== 0) return;
      this.mouse.down = true;
      this.mouse.active = true;
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      this.mouse.dx = 0; this.mouse.dy = 0;
      if (this.onFirstInput) { this.onFirstInput(); this.onFirstInput = null; }
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.mouse.down) return;
      this.mouse.dx = e.clientX - this.mouse.x;
      this.mouse.dy = e.clientY - this.mouse.y;
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
    });
    window.addEventListener('mouseup', () => {
      if (this.mouse.down) { this.mouse.down = false; this.mouse.dx = 0; this.mouse.dy = 0; }
    });
    this.canvas.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.wheelThrottle -= Math.sign(e.deltaY) * 0.05;
    }, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) { this.keys.clear(); this.mouse.down = false; this.controls.pitch = this.controls.roll = this.controls.yaw = 0; }
  }

  consumeActions() {
    const a = this.actions;
    this.actions = [];
    return a;
  }

  /** Advance analogue axes and return this frame's control state. */
  update(dt) {
    const k = this.keys;
    let pitch = 0, roll = 0, yaw = 0;
    if (this.enabled) {
      if (k.has('KeyW') || k.has('ArrowUp')) pitch += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) pitch -= 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) roll -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) roll += 1;
      if (k.has('KeyQ')) yaw -= 1;
      if (k.has('KeyE')) yaw += 1;
    }

    // mouse virtual stick, springing back to centre when released
    if (this.settings.mouse && this.enabled) {
      if (this.mouse.down) {
        const s = 0.0042;
        this.mouse.ax = clamp((this.mouse.ax ?? 0) + this.mouse.dx * s, -1, 1);
        this.mouse.ay = clamp((this.mouse.ay ?? 0) + this.mouse.dy * s, -1, 1);
        this.mouse.dx = 0; this.mouse.dy = 0;
      } else {
        this.mouse.ax = damp(this.mouse.ax ?? 0, 0, 4, dt);
        this.mouse.ay = damp(this.mouse.ay ?? 0, 0, 4, dt);
      }
      roll += (this.mouse.ax ?? 0);
      pitch += (this.settings.invert ? -1 : 1) * (this.mouse.ay ?? 0);
    }
    pitch = clamp(pitch, -1, 1);
    roll = clamp(roll, -1, 1);

    const rate = 5.2;
    this.controls.pitch = damp(this.controls.pitch, pitch, rate, dt);
    this.controls.roll = damp(this.controls.roll, roll, rate * 1.25, dt);
    this.controls.yaw = damp(this.controls.yaw, yaw, 4.5, dt);

    let throttle = 0;
    if (this.enabled && (k.has('ShiftLeft') || k.has('ShiftRight'))) throttle += 1;
    if (this.enabled && (k.has('ControlLeft') || k.has('ControlRight'))) throttle -= 1;
    throttle += this.wheelThrottle;
    this.wheelThrottle = 0;
    this.controls.throttle = throttle;
    this.controls.brake = this.enabled && k.has('Space') ? 1 : 0;
    return this.controls;
  }
}
