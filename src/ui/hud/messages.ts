/** One line at a time, 2.2 s each, with a standing hint underneath the queue. Pure, so it can be tested. */
export type Tone = 'plain' | 'best' | 'flag' | 'loss';
export interface Msg { text: string; tone: Tone }
export const SHOW = 2.2, GAP = .14, MAX = 3;
export class MessageQueue {
  private q: Msg[] = []; private left = 0; private gap = 0; private cur: Msg | null = null; private hintMsg: Msg | null = null;
  push(text: string, tone: Tone = 'plain'): void {
    if (this.cur?.text === text) { this.left = SHOW; return; }
    if (this.q.some(m => m.text === text)) return;
    if (this.q.length >= MAX) this.q.shift();
    this.q.push({ text, tone });
  }
  hint(text: string, tone: Tone = 'plain'): void {
    if (!text) this.hintMsg = null; else if (this.hintMsg?.text !== text) this.hintMsg = { text, tone };
  }
  clear(): void { this.q.length = 0; this.cur = null; this.left = this.gap = 0; this.hintMsg = null; }
  /** Returns what should be on screen now. */
  step(dt: number): Msg | null {
    if (this.cur) { this.left -= dt; if (this.left <= 0) { this.cur = null; this.gap = GAP; } }
    else if (this.gap > 0) this.gap -= dt;
    if (!this.cur && this.gap <= 0 && this.q.length) { this.cur = this.q.shift()!; this.left = SHOW; }
    return this.cur ?? (this.gap > 0 ? null : this.hintMsg);
  }
}

export type Device = 'keys' | 'pad' | 'touch';
export const WORDS: Record<'go' | 'move' | 'steer' | 'reset', Record<Device, string>> = {
  go: { keys: '신호등이 꺼지면 위쪽 방향키를 길게 누르세요.', pad: '신호등이 꺼지면 오른쪽 트리거를 길게 누르세요.', touch: '신호등이 꺼지면 가속 페달을 누르세요.' },
  move: { keys: '위쪽 방향키를 길게 눌러 출발하세요.', pad: '오른쪽 트리거를 길게 눌러 출발하세요.', touch: '가속 페달을 눌러 출발하세요.' },
  steer: { keys: '왼쪽과 오른쪽 방향키로 조향하세요.', pad: '왼쪽 스틱으로 조향하세요.', touch: '화면 왼쪽을 끌어서 조향하세요.' },
  reset: { keys: 'R을 눌러 트랙으로 돌아가세요.', pad: 'X를 눌러 트랙으로 돌아가세요.', touch: '원형 화살표를 눌러 트랙으로 돌아가세요.' },
};
/** Says one thing, only while it is needed, and stops as soon as the player does it. Pure, so it can be tested. */
export class Coach {
  private lost = 0; private still = 0; private wrong = 0; private turned = 0; private away = false;
  constructor(public steered = false) {}
  reset(): void { this.lost = this.still = this.wrong = 0; }
  /** time = seconds since lights out. */
  step(dt: number, phase: string, time: number, v: { speed: number; steer: number }, me: { offTrack: boolean; wrongWay: boolean; finished: boolean }, by: Device): string {
    if (phase === 'grid' || phase === 'lights') return WORDS.go[by];
    if (phase !== 'racing' || me.finished) { this.reset(); return ''; }
    if (!this.steered && Math.abs(v.steer) > .02 && v.speed > 8) { if ((this.turned += dt) > .4) this.steered = true; }
    if (v.speed > 5) this.away = true;
    this.still = v.speed < 2 ? this.still + dt : 0; this.wrong = me.wrongWay ? this.wrong + dt : 0;
    this.lost = me.offTrack && v.speed < 14 ? this.lost + dt : 0;                // in the gravel and slow: the car can still drive out, but this is quicker
    if (this.wrong > 1) return this.wrong > 3.5 ? WORDS.reset[by] : '역주행';
    if (!this.away) return this.still > 1.2 ? WORDS.move[by] : '';
    if (this.still > 2.5 || this.lost > 1.5) return WORDS.reset[by];
    return !this.steered && time > 1.5 && v.speed > 8 ? WORDS.steer[by] : '';
  }
}
