import type { PathSample, Track } from '../../contracts';
import { button, h } from './dom';
import { RED, RedLine } from './drawing';
import { SheetLayer } from './layer';

export interface PauseData {
  track: Track; lap: number; laps: number; pos: number; cars: number;
  driven: readonly PathSample[];                      // race.recording(player): the whole race; only the current lap is drawn when lapTime is given
  lapTime?: number;                                   // state[player].lapTime
  source?: 'keys' | 'pad' | 'touch';                  // which controls to list first
}
export interface PauseCallbacks { onResume(): void; onRestart(): void; onLeave(): void }
export interface Pause {
  readonly isOpen: boolean;
  open(d: PauseData, o?: { instant?: boolean }): void; // instant for keyboard and pad, slide for touch and mouse
  close(o?: { instant?: boolean }): void;
  back(): void;                                       // Esc / B: closes an open question first, otherwise resumes
  dispose(): void;
}

const CONTROLS: Record<'keys' | 'pad' | 'touch', [string, string][]> = {
  keys: [['주행', '방향키 또는 W A S D'], ['변속', 'Q / E'], ['카메라', 'C'], ['트랙 복귀', 'R'], ['레이스 표시', 'H'], ['소리', 'M'], ['일시 정지', 'Esc 또는 P']],
  pad: [['조향', '왼쪽 스틱'], ['가속 / 제동', '오른쪽 / 왼쪽 트리거'], ['변속', '범퍼 버튼'], ['카메라', 'Y'], ['트랙 복귀', 'X'], ['레이스 표시', 'Back'], ['일시 정지', 'Start']],
  touch: [['조향', '화면 왼쪽으로 드래그'], ['가속 / 제동', '오른손 엄지로 위 / 아래'], ['트랙 복귀', '원형 화살표'], ['카메라', '카메라 버튼'], ['일시 정지', '일시 정지 버튼']],
};

export function createPause(parent: HTMLElement, cb: PauseCallbacks): Pause {
  let data: PauseData | null = null, line: RedLine | null = null;
  const red = () => {
    if (!data) return; let path = data.driven; const lt = data.lapTime; if (lt !== undefined && path.length) { const from = path[path.length - 1].t - lt; path = path.filter(p => p.t >= from); }
    line = new RedLine(layer.g, path, data.track.sheet, layer.fit, layer.half * RED); line.all();
  };
  const layer = new SheetLayer(parent, 'pps-pause', '일시 정지', () => data?.track ?? null, red);
  const status = h('p', 't-timing'), name = h('h2', 't-title');
  const head = h('header', 'pps-head', name, status), title = h('h1', 't-result pps-title', '일시 정지');
  const resume = button('btn', '계속하기', () => cb.onResume()), restart = button('btn-text', '레이스 재시작', () => cb.onRestart());
  const ctl = button('btn-text', '조작법', () => showControls(!!list.hidden)), leave = button('btn-text', '레이스 나가기', () => ask(true));
  const acts = h('div', 'pps-acts', leave, ctl, restart, resume);
  const askEl = h('div', 'pps-acts pps-ask', h('p', 't-label', '레이스에서 나갈까요? 그린 서킷은 저장돼요.'), button('btn-text', '나가기', () => cb.onLeave()), button('btn-text', '계속하기', () => ask(false))); askEl.hidden = true;
  const list = h('dl', 'pps-controls slip'); list.hidden = true; ctl.setAttribute('aria-expanded', 'false');
  layer.el.append(head, h('footer', 'pps-foot', title, h('div', 'pps-right', list, acts, askEl)));

  function ask(on: boolean) { askEl.hidden = !on; acts.hidden = on; if (on) { showControls(false); askEl.querySelectorAll('button')[1].focus(); } else if (layer.open) leave.focus(); }
  function showControls(on: boolean) { list.hidden = !on; ctl.setAttribute('aria-expanded', String(on)); }
  return {
    get isOpen() { return layer.open; },
    open(d, o = {}) {
      data = d; name.textContent = d.track.name; status.textContent = `${Math.max(1, Math.min(d.laps, d.lap))}/${d.laps}랩 · ${d.cars}대 중 ${d.pos}위`;
      list.replaceChildren(...CONTROLS[d.source ?? 'keys'].map(([k, v]) => h('div', '', h('dt', '', k), h('dd', '', v))));
      ask(false); showControls(false); layer.show(!!o.instant, resume); red();
    },
    close(o = {}) { layer.hide(!!o.instant); },
    back() { if (!askEl.hidden) ask(false); else if (!list.hidden) showControls(false); else cb.onResume(); },
    dispose() { layer.dispose(); },
  };
}
