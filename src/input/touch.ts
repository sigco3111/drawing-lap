import { clamp, dragOrigin, LOCK_PX, pedal } from './shape';
import type { InputAction } from './index';

const ICON: Record<'pause' | 'camera' | 'reset', [string, string]> = {
  pause: ['일시 정지', '<path d="M8 5v14M16 5v14"/>'],
  camera: ['Change camera', '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.4"/>'],
  reset: ['Return to the track', '<path d="M5 12a7 7 0 1 0 2.2-5.1"/><path d="M7.6 2.6v4.6h4.6"/>'],
};

/** Left half steers by horizontal drag; the right side is throttle above brake, analogue by travel. */
export class TouchControls {
  steer = 0; throttle = 0; brake = 0;
  readonly el: HTMLElement;
  private wheel: HTMLElement; private knob: HTMLElement; private gas: HTMLElement; private stop: HTMLElement; private hint: HTMLElement;
  private sid = -1; private pid = -1; private ox = 0; private seam = 0; private up = 1; private down = 1; private out = { throttle: 0, brake: 0 };
  constructor(parent: HTMLElement, emit: (a: InputAction) => void, private touched: () => void) {
    const el = this.el = document.createElement('div'); el.className = 'pp-touch over-3d'; el.hidden = true;
    el.innerHTML = `<div class="pp-t-left"><p class="pp-t-hint">끌어서 조향</p><div class="pp-t-wheel"><i></i></div></div>
      <div class="pp-t-right"><div class="pp-t-pad pp-t-gas"><i></i><span>Throttle</span></div><div class="pp-t-pad pp-t-stop"><i></i><span>Brake</span></div></div><div class="pp-t-keys"></div>`;
    const q = (s: string) => el.querySelector<HTMLElement>(s)!;
    this.wheel = q('.pp-t-wheel'); this.knob = q('.pp-t-wheel i'); this.gas = q('.pp-t-gas i'); this.stop = q('.pp-t-stop i'); this.hint = q('.pp-t-hint');
    const keys = q('.pp-t-keys');
    for (const a of ['reset', 'pause', 'camera'] as const) {
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', ICON[a][0]);
      b.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${ICON[a][1]}</svg>`;
      b.addEventListener('pointerdown', () => this.touched()); b.addEventListener('click', () => emit(a)); keys.append(b);
    }
    const left = q('.pp-t-left'), right = q('.pp-t-right');
    left.addEventListener('pointerdown', e => {
      if (this.sid !== -1) return; this.sid = e.pointerId; left.setPointerCapture(e.pointerId); this.touched(); this.hint.hidden = true;
      this.ox = e.clientX; const r = left.getBoundingClientRect();
      this.wheel.style.transform = `translate(${clamp(e.clientX - r.left, LOCK_PX + 12, r.width - LOCK_PX) - LOCK_PX}px, ${clamp(e.clientY - r.top, 30, r.height - 40) - 22}px)`;
      this.wheel.classList.add('is-on'); this.knob.style.transform = '';
    });
    left.addEventListener('pointermove', e => {
      if (e.pointerId !== this.sid) return; this.ox = dragOrigin(this.ox, e.clientX);
      this.steer = -clamp((e.clientX - this.ox) / LOCK_PX, -1, 1); this.knob.style.transform = `translateX(${-this.steer * LOCK_PX}px)`;
    });
    const lup = (e: PointerEvent) => { if (e.pointerId === this.sid) { this.sid = -1; this.steer = 0; this.wheel.classList.remove('is-on'); } };
    left.addEventListener('pointerup', lup); left.addEventListener('pointercancel', lup);
    const set = (y: number) => {
      pedal(y, this.seam, this.up, this.down, this.out); this.throttle = this.out.throttle; this.brake = this.out.brake; this.paint();
    };
    right.addEventListener('pointerdown', e => {
      if (this.pid !== -1) return; this.pid = e.pointerId; right.setPointerCapture(e.pointerId); this.touched();
      const a = this.gas.parentElement!.getBoundingClientRect(), b = this.stop.parentElement!.getBoundingClientRect();
      this.seam = (a.bottom + b.top) / 2; this.up = a.height; this.down = b.height; set(e.clientY);
    });
    right.addEventListener('pointermove', e => { if (e.pointerId === this.pid) set(e.clientY); });
    const rup = (e: PointerEvent) => { if (e.pointerId === this.pid) { this.pid = -1; this.throttle = this.brake = 0; this.paint(); } };
    right.addEventListener('pointerup', rup); right.addEventListener('pointercancel', rup);
    // A drag that starts at the edge of the glass would otherwise turn the page back on an iPhone; a quick double tap would zoom.
    for (const zone of [left, right]) zone.addEventListener('touchstart', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    el.addEventListener('contextmenu', e => e.preventDefault());
    parent.append(el);
  }
  private paint() { this.gas.style.transform = `scaleY(${this.throttle})`; this.stop.style.transform = `scaleY(${this.brake})`; }
  release() { this.sid = this.pid = -1; this.steer = this.throttle = this.brake = 0; this.wheel.classList.remove('is-on'); this.paint(); }
  show(on: boolean) { if (this.el.hidden === on) { this.el.hidden = !on; if (!on) this.release(); } }
}
