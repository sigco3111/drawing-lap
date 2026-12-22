// The first screen. A sheet of paper that takes ink at once, reads the line as it is drawn, and hands a circuit to the race.
import './sheet.css';
import type { BuildNote, SheetMap, Track, Vec2 } from '../../contracts';
import { animate, calm, easeInOut, easeOut, h, km, lapText, media, s, wait } from './dom';
import { createLiveAnalyser, type LiveStats } from '../../track/live';
import { align, bounds, closingCurve, lengthOf, loopThrough, resample, trimOvershoot } from './geometry';
import { createDemo } from './demo';
import { Marks, type View } from './marks';
import { markSvg } from '../mark';
import { paintPaper } from './paper';
import { GRAPHITE, InkStroke, Pencil, drawPencilLine, type InkPoint } from './pencil';
import { createRail } from './rail';
import { createSettings, readSettings, summary, type RaceSettings } from './settings';
import { trackApi, type TrackApi } from './trackApi';

/** ready settles once track.lines holds the practised racing lines. Wait for it (briefly) before creating drivers. */
export interface RaceRequest { track: Track; settings: RaceSettings; challenge: Challenge | null; ready: Promise<boolean> }
export interface Challenge { track: Track; lapMs: number; ready?: Promise<boolean> }
export interface SheetCallbacks {
  /** The red button, or Enter. The sheet stays up until you call leave(). */
  onRace(r: RaceRequest): void;
  /** A circuit is ready, or null when it is gone. Use it to build the world early. */
  onTrack?(track: Track | null, ready: Promise<boolean>): void;
  /** First press on the paper: the earliest moment audio may start and the 3D bundle may load. */
  onFirstInk?(): void;
  /** Every frame while the pencil is down, once with false when it lifts. Speed in CSS px per ms. */
  onPencil?(speed: number, down: boolean): void;
  onCue?(cue: 'corner' | 'close' | 'race'): void;
  onMute?(muted: boolean): void;
  onSettings?(s: RaceSettings): void;
}
export interface Handover {
  /** Paper, grid and the final pencil line, exactly as on screen. No text, no marks. Device pixels. */
  canvas: HTMLCanvasElement;
  /** Where that canvas sits in the viewport, CSS px. */
  rect: { x: number; y: number; width: number; height: number };
  dpr: number;
  /** world = (sheet - c) * mPerUnit */
  sheet: SheetMap;
  /** css = o + sheet * scale */
  scale: number; ox: number; oy: number;
  /** World metres covered by the canvas: an orthographic camera looking down with these edges matches it pixel for pixel. */
  world: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** CSS px per metre. */
  pxPerMetre: number;
  track: Track;
}
export interface Sheet {
  readonly el: HTMLElement; readonly track: Track | null; readonly settings: RaceSettings; readonly state: State;
  enter(o?: { state?: 'keep' | 'empty' | 'circuits'; instant?: boolean }): Promise<void>;
  /** Text and marks go (200 ms). The paper stays until hide(), so the 3D canvas can take over underneath. */
  leave(): Promise<Handover | null>;
  hide(): void;
  getHandover(): Handover | null;
  /** Lays a finished circuit on the paper. */
  load(track: Track, o?: { instant?: boolean; ready?: Promise<boolean> }): void;
  showChallenge(c: Challenge, o?: { instant?: boolean }): void;
  openCircuits(): void; closeCircuits(): void;
  setMuted(m: boolean): void;
  dispose(): void;
}
export type State = 'empty' | 'drawing' | 'open' | 'building' | 'closed';

const cleanName = (t: string) => t.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
const M_PER_UNIT = 1.75, STORE = 'paperprix.sheet.1';
const HINT = '종이 위를 눌러 닫힌 고리 하나를 그려 보세요.';
interface Snap { pts: number[][]; line: number[][] | null; raw: number[][] | null; track: Track | null; notes: BuildNote[]; name: string; frame: Frame; challenge: Challenge | null; state: State }
interface Frame { x: number; y: number; w: number; h: number; fit: boolean }  // sheet units to show; fit = keep clear of the text

export function createSheet(root: HTMLElement, cb: SheetCallbacks, api: TrackApi = trackApi): Sheet {
  // ---------------------------------------------------------------- state
  let state: State = 'empty', pts: number[][] = [], line: number[][] | null = null, raw: number[][] | null = null, track: Track | null = null;
  let notes: BuildNote[] = [], name = '', challenge: Challenge | null = null, muted = false, active = true, railOpen = false, first = true, job = 0;
  let history: Snap[] = [], frame: Frame = sheetFrame();
  const saved = load(), stops = new Set<() => void>();
  const run = (ms: number, f: (t: number) => void, done?: () => void) => { const stop = animate(ms, f, () => { stops.delete(stop); done?.(); }); stops.add(stop); };
  const halt = () => { for (const c of stops) c(); stops.clear(); };

  // ---------------------------------------------------------------- elements
  const C = (cls: string) => h('canvas', { class: `sh-layer ${cls}` });
  const cPaper = C('paper'), cGhost = C('ghost'), cInk = C('ink'), cLive = C('live'), cDemo = C('demo');
  const marks = new Marks(), dMarks = new Marks(), demo = createDemo(cDemo, dMarks);
  const cross = s('svg', { class: 'sh-cross', 'aria-hidden': 'true' }, s('path', { d: 'M-22 0H-7M7 0H22M0-22V-7M0 7V22' }));
  const hit = h('div', { class: 'sh-hit', role: 'application', tabindex: 0, 'aria-label': '트랙 도화지', 'aria-describedby': 'sh-help' });
  const help = h('p', { id: 'sh-help', class: 'sr-only' }, '누른 채 움직여 닫힌 고리를 그리세요. 키보드는 방향키로 십자선을 옮기고, Shift로 크게 이동하며, Space로 점을 찍고 Enter로 닫아요.');
  const startGrip = h('div', { class: 'sh-grip', role: 'slider', tabindex: 0, 'aria-label': '출발선 위치', 'aria-valuemin': 0, 'aria-valuemax': 100, hidden: true });
  const loupe = h('canvas', { class: 'sh-loupe', width: 192, height: 192, hidden: true, 'aria-hidden': 'true' });
  const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });

  const button = (cls: string, text: string, fn: () => void, extra = {}) => h('button', { class: cls, type: 'button', onclick: fn, ...extra }, text);
  const bCircuits = button('btn-text sh-far', '서킷 목록', () => openRail(), { 'data-in': 'empty building closed' });
  const bSound = button('btn-text', '소리 켜짐', () => mute(!muted), { 'data-in': 'empty building closed' });
  const bUndo = button('btn-text sh-edit', '실행 취소', () => undo(), { 'data-in': 'drawing open closed building' });
  const bClear = button('btn-text sh-edit', '지우기', () => clear(), { 'data-in': 'drawing open closed building' });
  const hero = h('h1', { class: 'sh-hero t-hero', 'data-in': 'empty' }, '서킷을 ', h('br'), '그리세요.');
  const intro = h('div', { class: 'sh-intro', 'data-in': 'empty' }, h('p', { class: 't-title' }, '이제 직접 달릴 차례예요.'), h('p', { class: 't-label' }, HINT));

  const elLen = h('span', { class: 't-figure' }), elStraight = h('p', { class: 't-timing t-2 sh-straight' });
  const meter = h('div', { class: 'sh-meter', 'data-in': 'drawing open' }, h('p', {}, elLen, h('span', { class: 't-title sh-unit' }, 'km')), elStraight);
  const elNote = h('p', { class: 't-label' }), bClose = button('btn-text', '고리 닫기', () => void close());
  const guide = h('div', { class: 'sh-guide', 'data-in': 'drawing open' }, elNote, bClose);

  const input = h('input', { class: 'sh-name t-result', type: 'text', maxlength: 24, 'aria-label': '서킷 이름', spellcheck: false, autocomplete: 'off', enterkeyhint: 'done' });
  const nameBox = h('div', { class: 'sh-namebox' }, input);
  const beat = h('h1', { class: 't-result sh-beat', hidden: true }), facts = h('p', { class: 't-timing sh-facts' }), remark = h('p', { class: 't-label sh-remark' });
  const plate = h('div', { class: 'sh-plate', 'data-in': 'closed' }, beat, nameBox, facts, remark);
  const form = createSettings(saved.settings, v => { cb.onSettings?.(v); persist(); setBtnLabel(); });
  const strip = h('div', { class: 'sh-strip', hidden: true }, form.el);
  const bFlip = button('btn-text', '방향 뒤집기', () => void rebuild({ reverse: true })), bSettings = button('btn-text', '설정', () => toggleSettings(), { 'aria-expanded': 'false', 'aria-controls': 'sh-settings' });
  const bOwn = button('btn-text', '직접 그리기', () => clear(), { hidden: true });
  const bRace = button('btn', '이 서킷에서 달리기', () => race());
  const acts = h('div', { class: 'sh-acts', 'data-in': 'closed' }, strip, h('div', { class: 'sh-row' }, bOwn, bFlip, bSettings, bRace));

  const rail = createRail(api, { onPick: m => { closeRail(); snapshot(); reset(); setTrack(m, []); traceIn(700); }, onClose: () => closeRail(), last: () => saved.last });
  // The mark is printed once, when the page opens. Nothing waits for it, and coming back from a race does not repeat it.
  const mark = h('p', { class: 'sh-mark is-new', role: 'img', 'aria-label': '드로잉 랩', onanimationend: () => mark.classList.remove('is-new') }); mark.innerHTML = markSvg();
  const ui = h('div', { class: 'sh-ui' },
    mark,
    h('nav', { class: 'sh-nav', 'aria-label': '도화지' }, bUndo, bClear, bCircuits, bSound), hero, meter, plate, intro, guide, acts);
  const el = h('section', { class: 'sh', 'data-state': 'empty', 'aria-label': '드로잉 랩' }, cPaper, cGhost, cInk, cLive, cDemo, dMarks.svg, marks.svg, cross, hit, startGrip, ui, loupe, rail.el, help, live);
  root.append(el);
  input.style.setProperty('--n', '1');

  // ---------------------------------------------------------------- view
  let view: View = { w: 0, h: 0, dpr: 1, scale: 1, ox: 0, oy: 0 };
  function sheetFrame(): Frame { const tall = innerHeight > innerWidth; return { x: 0, y: 0, w: tall ? 1000 : 1600, h: tall ? 1600 : 1000, fit: false }; }
  const X = (x: number) => view.ox + x * view.scale, Y = (y: number) => view.oy + y * view.scale;
  const unit = (px: number, py: number): Vec2 => [(px - view.ox) / view.scale, (py - view.oy) / view.scale];
  const inkP = (p: ArrayLike<number>): InkPoint => ({ x: X(p[0]), y: Y(p[1]), d: p[2] ?? .74 });
  const half = () => Math.max(2, 3 * Math.min(1.25, view.scale / .9));
  const pen = (c: HTMLCanvasElement, o: { stamps?: number; alpha?: number } = {}) => new Pencil(c.getContext('2d')!, { dpr: view.dpr, half: half(), colour: GRAPHITE, ...o });
  const wipe = (c: HTMLCanvasElement) => { const x = c.getContext('2d')!; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); };

  function layout() {
    const w = el.clientWidth, hh = el.clientHeight; if (!w || !hh) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (state === 'empty') frame = sheetFrame();
    // A drawn sheet fills the window. A circuit from elsewhere is centred in the space the text leaves free.
    const phone = Math.min(w, hh) < 480, tall = hh > w;
    const pad = !frame.fit ? { l: 0, r: 0, t: 0, b: 0 } : phone ? tall ? { l: 36, r: 36, t: 96, b: plate.offsetHeight + 200 } : { l: 72, r: 72, t: 60, b: plate.offsetHeight + 44 } : { l: 110, r: 110, t: 108, b: plate.offsetHeight + (tall ? 220 : 100) };
    const scale = Math.min((w - pad.l - pad.r) / frame.w, (hh - pad.t - pad.b) / frame.h, frame.fit ? 1.3 : 9);
    view = { w, h: hh, dpr, scale, ox: pad.l + (w - pad.l - pad.r - frame.w * scale) / 2 - frame.x * scale, oy: pad.t + (hh - pad.t - pad.b - frame.h * scale) / 2 - frame.y * scale };
    for (const c of [cPaper, cGhost, cInk, cLive, cDemo]) { const W = Math.round(w * dpr), H = Math.round(hh * dpr); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } }
    paintPaper(cPaper.getContext('2d')!, w, hh, { ...view, grid: !media('(prefers-contrast: more)') });
    marks.layout(view); dMarks.layout(view);
    if (state === 'empty') demo.layout(view);
    redraw(); placeCross(); if (state === 'closed' && track) official(true);
  }
  let resizeId = 0;
  const onResize = () => { cancelAnimationFrame(resizeId); resizeId = requestAnimationFrame(() => { const w = el.clientWidth, hh = el.clientHeight; if (active && (w !== view.w || hh !== view.h || Math.min(devicePixelRatio, 2) !== view.dpr)) { endStroke(true); halt(); morphing = false; layout(); } }); };
  const ro = new ResizeObserver(onResize); ro.observe(el);

  // ---------------------------------------------------------------- ink
  let stroke: InkStroke | null = null, morphing = false;
  function redraw() {
    wipe(cInk); wipe(cGhost); wipe(cLive); stroke = null;
    if (line) { drawPencilLine(cInk.getContext('2d')!, line.map(inkP), { dpr: view.dpr, half: half(), closed: true }); ghost(); }
    else if (pts.length) { stroke = new InkStroke(pen(cInk)); for (const p of pts) stroke.add(inkP(p)); stroke.end(); }
  }
  /** What was drawn, left faintly under what will be built, but only where a person could see the difference. */
  function ghost() {
    wipe(cGhost); if (!raw || !line) return;
    const a = resample(raw, 400, true, 3), b = align(a, resample(line, 400, true, 3)); let worst = 0;
    a.forEach((p, i) => { worst = Math.max(worst, Math.hypot(p[0] - b[i][0], p[1] - b[i][1])); });
    if (worst * view.scale > 5) drawPencilLine(cGhost.getContext('2d')!, a.map(inkP), { dpr: view.dpr, half: half() * .8, closed: true, stamps: 9 });
  }
  /** The hand-drawn line eases into the line the road will follow. */
  function morph(from: number[][], to: number[][], done: () => void) {
    if (calm()) { redraw(); done(); return; }
    const N = Math.min(900, Math.max(240, Math.round((lengthOf(to) * view.scale) / 6))), a = resample(from, N, true, 3), b = align(a, resample(to, N, true, 3)), k = cInk.getContext('2d')!;
    morphing = true;
    run(340, t => {
      const e = easeInOut(t); wipe(cInk);
      drawPencilLine(k, a.map((p, i) => ({ x: X(p[0] + (b[i][0] - p[0]) * e), y: Y(p[1] + (b[i][1] - p[1]) * e), d: p[2] + ((b[i][2] ?? .74) - p[2]) * e })), { dpr: view.dpr, half: half(), closed: true, stamps: view.dpr > 1.25 ? 4 : 6 });
    }, () => { morphing = false; redraw(); done(); });
  }
  /** Draws a finished line on, tip leading. Used for circuits that arrive rather than being drawn here. */
  function traceIn(ms: number) {
    if (!line || calm() || ms <= 0) { redraw(); official(ms <= 0); return; }
    wipe(cInk); wipe(cGhost); marks.clear(); startGrip.hidden = true; morphing = true;
    const p = line, ink = new InkStroke(pen(cInk)); let i = 0;
    run(ms, t => { const want = Math.floor(easeInOut(t) * p.length); while (i < want) ink.add(inkP(p[i++])); }, () => { morphing = false; redraw(); official(); });
  }

  // ---------------------------------------------------------------- drawing
  let ptr = -1, kind = 'mouse', sx = 0, sy = 0, lastX = 0, lastY = 0, lastT = 0, speed = 0, D = .8, frameId = 0, lastRead = 0, pending = false;
  let endRing: SVGElement | null = null, startRing: SVGElement | null = null, ready = false, seen = 0, crossed: Vec2[] = [];
  const analyser = createLiveAnalyser({ mPerUnit: M_PER_UNIT }), readLine = (): LiveStats => analyser.update(pts as unknown as Vec2[], true);

  const canClose = (px = lastX, py = lastY) => pts.length > 7 && lengthOf(pts) * view.scale > 300 && Math.hypot(X(pts[0][0]) - px, Y(pts[0][1]) - py) < 90;
  function down(e: PointerEvent) {
    if (ptr !== -1 || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0) || !active || state === 'building' || morphing) return;
    e.preventDefault(); hit.focus({ preventScroll: true }); (document.activeElement === input) && input.blur();
    ptr = e.pointerId; kind = e.pointerType; try { hit.setPointerCapture(ptr); } catch { /* synthetic pointer */ }
    const r = el.getBoundingClientRect(); sx = lastX = e.clientX - r.left; sy = lastY = e.clientY - r.top; lastT = e.timeStamp; speed = 0;
    D = e.pointerType === 'pen' ? .45 + .45 * e.pressure : .82;
    hideCross(); el.removeAttribute('data-keys');
    if (first) { first = false; cb.onFirstInk?.(); }
    // A finished circuit must survive a stray tap: ink starts only once the pointer has really moved.
    pending = state === 'closed'; if (!pending) begin();
  }
  function begin() {
    pending = false;
    const end = pts[pts.length - 1], resume = state === 'open' && !!end && Math.hypot(X(end[0]) - sx, Y(end[1]) - sy) < 48;
    snapshot();
    if (!resume) { reset(); setStart(sx, sy); }
    else { marks.remove(endRing); endRing = null; if (!stroke) redraw(); }
    set('drawing'); note(''); tick();
  }
  function setStart(px: number, py: number) {
    const p = [...unit(px, py), D]; pts = [p]; stroke = new InkStroke(pen(cInk)); stroke.add(inkP(p)); stroke.dot(inkP(p));
    startRing = marks.ring(p, 9, 'start-ring'); ready = false; elLen.textContent = km(0); elStraight.textContent = '';
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== ptr) return;
    const r = el.getBoundingClientRect(), ev = e.getCoalescedEvents?.() ?? [], all = ev.length ? ev : [e];
    if (pending) { if (Math.hypot(e.clientX - r.left - sx, e.clientY - r.top - sy) < 12) return; begin(); }
    const into = pts;
    for (const q of all) {
      const x = q.clientX - r.left, y = q.clientY - r.top, dt = Math.max(.5, q.timeStamp - lastT), v = Math.hypot(x - lastX, y - lastY) / dt;
      speed += (v - speed) * (1 - Math.exp(-dt / 80)); lastX = x; lastY = y; lastT = q.timeStamp;
      D = q.pointerType === 'pen' ? .45 + .45 * q.pressure : Math.max(.55, Math.min(.86, .86 - speed * .12));
      const l = into[into.length - 1], [ux, uy] = unit(x, y), nx = l[0] + (ux - l[0]) * .55, ny = l[1] + (uy - l[1]) * .55;
      if (Math.hypot(nx - l[0], ny - l[1]) * view.scale < 1) continue;
      const p = [nx, ny, D]; into.push(p); stroke?.add(inkP(p));
    }
  }
  /** One frame while the pencil is down: live tail, sound, near-start ring, loupe. */
  function tick() {
    cancelAnimationFrame(frameId);
    const loop = (now: number) => {
      if (ptr === -1) return; frameId = requestAnimationFrame(loop);
      if (now - lastT > 60) speed *= .8;
      cb.onPencil?.(speed, true);
      wipe(cLive);
      const tip = stroke?.tip, last = pts[pts.length - 1];
      if (tip && last) { const p = pen(cLive, { stamps: 9 }); p.reset(stroke!.pencil.length); const l = inkP(last); p.segment(tip.x, tip.y, tip.d, l.x, l.y, l.d); p.segment(l.x, l.y, l.d, lastX, lastY, D); }
      if (now - lastRead > 80) { lastRead = now; feedback(); }
      const near = canClose(); if (near !== ready) { ready = near; startRing?.classList.toggle('full', near); note(near ? 'Let go to close the loop.' : ''); }
      magnify();
    };
    frameId = requestAnimationFrame(loop);
  }
  function feedback() {
    const r = readLine(); elLen.textContent = km(r.length);
    elStraight.textContent = r.straight ? `최장 직선 ${Math.round(r.straight.length / 10) * 10} m` : '';
    marks.setLine(pts);
    for (const c of r.corners.slice(seen)) { seen++; marks.disc(c.at, c.out[0], c.out[1], c.num); if (ptr !== -1) { cb.onCue?.('corner'); say(`Corner ${c.num}.`); } }
    for (const c of r.crossings) if (!crossed.some(q => Math.hypot(q[0] - c.at[0], q[1] - c.at[1]) < 30)) {
      crossed.push(c.at); marks.ring(c.at, 14, 'cross-ring');
      if (!ready) note(c.bridge ? '트랙이 여기서 교차해 다리가 생겨요.' : '트랙이 여기서 교차해 겹친 구간을 풀어 정리해요.');
    }
  }
  function up(e: PointerEvent) { if (e.pointerId === ptr) endStroke(e.type === 'pointercancel'); }
  function endStroke(cancelled = false) {
    if (ptr === -1) return; const id = ptr; ptr = -1; cancelAnimationFrame(frameId); cb.onPencil?.(0, false); loupe.hidden = true;
    try { hit.releasePointerCapture(id); } catch { /* already gone */ }
    if (pending) { pending = false; return; }
    stroke?.end(); wipe(cLive);
    const inkPx = lengthOf(pts) * view.scale;
    if (pts.length < 8 || inkPx < 150) { undo(true); note('고리를 조금 더 크게 그리세요.'); if ((state as State) === 'empty') note2('고리를 조금 더 크게 그리세요.'); else say('고리를 조금 더 크게 그리세요.'); return; }
    if (!cancelled && (canClose() || trimOvershoot(pts).length < pts.length)) { void close(); return; }
    feedback(); set('open'); endRing = marks.ring(pts[pts.length - 1], 5, 'end-ring'); note('표시된 끝점부터 계속 그리거나 다시 시작하세요.');
    say(`Pencil lifted. ${km(lengthOf(pts) * M_PER_UNIT)} kilometres so far.`);
  }

  // ---------------------------------------------------------------- closing and building
  async function close() {
    if (state !== 'drawing' && state !== 'open') return;
    state = 'open'; snapshot();                                          // Undo gives the open line back
    set('building'); marks.remove(endRing); endRing = null; note('');
    const cut = trimOvershoot(pts), gap = cut === pts ? closingCurve(pts).map(p => [...p, pts[pts.length - 1][2] ?? .74]) : [];
    if (cut !== pts) { pts = cut; redraw(); }
    startRing?.classList.add('full'); cb.onCue?.('close'); try { navigator.vibrate?.(10); } catch { /* not allowed */ }
    if (gap.length) {
      if (!stroke) redraw(); const st = stroke!; let i = 0;
      const drawn = new Promise<void>(res => run(calm() ? 0 : 180, t => { const want = Math.ceil(easeOut(t) * gap.length); while (i < want) st.add(inkP(gap[i++])); }, () => { st.add(inkP(pts[0])); st.end(); res(); }));
      pts = [...pts, ...gap]; await drawn;
    }
    raw = pts.map(p => p.slice()); await build(raw);
  }
  /** Sends a line to the track module and eases the ink into the answer. */
  async function build(points: number[][]) {
    const id = ++job, was = line ?? points;
    try {
      const r = await api.build(points.map(p => [p[0], p[1]] as Vec2), view.scale);
      if (id !== job) return;
      const from = was; raw ??= points; setTrack(r, r.notes, false);
      const a = resample(from, 300, true, 3), L = line!, b = align(resample(L, 300, true, 3).map(p => p), a);
      // The new line keeps the pressure of the hand that drew it.
      line = L.map((p, i) => [p[0], p[1], b[Math.floor((i / L.length) * 300) % 300][2] ?? .74]);
      marks.clear(); startRing = null;
      morph(from, line, () => { set('closed'); official(); sayTrack(); });
    } catch (err) {
      if (id !== job) return; console.warn('[sheet] build failed', err);
      set('open'); marks.remove(startRing); startRing = null; note('이 선으로는 서킷을 만들 수 없어요. 실행을 취소하거나 새로 그리세요.'); say('이 선으로는 서킷을 만들 수 없어요.');
    }
  }
  async function rebuild(o: { reverse?: boolean; startAt?: number }) {
    if (!track || !line || morphing) return; const id = ++job;
    try {
      const t = o.reverse ? await api.reverse(track) : await api.startAt(track, o.startAt!);
      if (id !== job) return; snapshot();
      setTrack(t, notes.filter(n => n.corner == null), false); redraw(); official(); say(o.reverse ? '주행 방향을 뒤집었어요.' : '출발선을 옮겼어요.');
    } catch (err) { console.warn('[sheet] rebuild failed', err); official(true); remark.textContent = '그곳에는 출발선을 놓을 수 없어요.'; }
  }
  function setTrack(m: { track: Track; ready?: Promise<boolean> }, n: BuildNote[], reframe = true) {
    const t = m.track; track = t; notes = n; prep.set(t, m.ready ?? prep.get(t) ?? Promise.resolve(true));
    line = t.sheetLine.map(p => [p[0], p[1], .76]);
    if (reframe && !pts.length) { const b = bounds(line); frame = { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0, fit: true }; }
    if (!name) name = cleanName(t.name) || '새 서킷';
    t.name = name; input.value = name; sizeName();
    describe(); if (reframe) { set('closed'); layout(); }
    persist(); tell();
  }
  const prep = new WeakMap<Track, Promise<boolean>>(), readyOf = (t: Track | null) => (t && prep.get(t)) || Promise.resolve(false);
  let told = false; const tell = () => { told = !!track; cb.onTrack?.(track, readyOf(track)); };
  /** The worker drops a circuit's practice laps when a newer one arrives. If that circuit comes back through Undo, practise again. */
  function practise() {
    const t = track; if (!t) return;
    void readyOf(t).then(async ok => { if (ok || track !== t) return; try { const m = await api.decode(t.code, name); if (track !== t) return; track = m.track; track.name = name; prep.set(track, m.ready); tell(); } catch { /* the centreline defaults still race */ } });
  }
  function describe() {
    if (!track) return; const c = track.corners.length;
    facts.replaceChildren(h('span', {}, `${km(track.length)} km`), h('span', {}, `코너 ${c}개`), h('span', {}, `${Math.round(longest(track).len / 10) * 10} m 직선`));
    if (challenge) {
      beat.textContent = challenge.lapMs > 0 ? `Beat ${lapText(challenge.lapMs)}.` : `Race ${name}.`;
      facts.prepend(h('span', {}, name)); remark.textContent = challenge.lapMs > 0 ? '누군가 그린 서킷에서 이 기록을 세웠어요. 이제 당신 차례예요.' : '누군가 직접 그린 서킷을 보냈어요.'; return;
    }
    const eased = notes.filter(n => n.kind === 'eased'), one = eased[0];
    remark.textContent = notes.some(n => n.kind === 'untangled') ? '실제 도로로 만들기 어려운 교차점 한 곳을 풀어 정리했어요.'
      : track.bridges.length ? `The track crosses itself, so there ${track.bridges.length === 1 ? 'is a bridge' : 'are two bridges'}.`
      : one ? eased.length === 1 && one.corner ? `${one.corner}번 커브가 너무 급해서 조금 넓혔어요.` : '차가 돌기 어려운 급커브 일부를 조금 넓혔어요.'
      : track.sheet.mPerUnit > M_PER_UNIT * 1.05 ? '차에 비해 고리가 작아서 서킷을 키웠어요.' : track.sheet.mPerUnit < M_PER_UNIT * .9 ? '한 바퀴가 너무 길어서 서킷을 줄였어요.' : '';
  }

  // ---------------------------------------------------------------- official marks
  function longest(t: Track) {
    const c = t.corners, n = t.n; if (!c.length) return { from: 0, len: t.length };
    let len = 0, from = 0; for (let i = 0; i < c.length; i++) { const e = c[i].exit, g = (((c[(i + 1) % c.length].entry - e) % n) + n) % n || (c.length === 1 ? n - 1 : 0); if (g * t.ds > len) { len = g * t.ds; from = e; } }
    return { from, len };
  }
  const sheetAt = (t: Track, i: number): Vec2 => { const j = ((Math.round(i) % t.n) + t.n) % t.n; return [t.x[j] / t.sheet.mPerUnit + t.sheet.cx, t.z[j] / t.sheet.mPerUnit + t.sheet.cy]; };
  function official(instant = false) {
    if (!track || !line) return; const t = track; marks.clear(); marks.setLine(line);
    const dir = (i: number): Vec2 => { const j = ((Math.round(i) % t.n) + t.n) % t.n; return [t.tx[j], t.tz[j]]; };
    marks.svg.classList.toggle('instant', instant || calm()); let q = 0; const step = instant ? 0 : 40;
    // The arrow goes on whichever side of the start line has more empty paper.
    const [ax, ay] = sheetAt(t, 0), [tx, ty] = dir(0), room = (sd: number) => { const px = ax + (tx * 18 - ty * sd * 26) / view.scale, py = ay + (ty * 18 + tx * sd * 26) / view.scale; return Math.min(...line!.map(p => Math.hypot(p[0] - px, p[1] - py))); };
    marks.start([ax, ay], tx, ty, room(1) >= room(-1) ? 1 : -1, step * q++);
    for (const c of t.corners) { const [cx, cy] = dir(c.apex); marks.disc(sheetAt(t, c.apex), cy * c.dir, -cx * c.dir, c.num, step * q++); }
    const label = (i: number, text: string) => { const [dx, dy] = dir(i), at = sheetAt(t, i); marks.tick(at, dx, dy, step * q); marks.tag(at, -dy, dx, text, step * q++); };
    label(t.sectors[0] / t.ds, 'S1'); label(t.sectors[1] / t.ds, 'S2');
    const l = longest(t); if (l.len > 200) label(l.from + (l.len * .82) / t.ds, 'T');
    for (const b of t.bridges) { const [dx, dy] = dir(b.over); marks.tag(sheetAt(t, b.over), -dy, dx, '다리', step * q++); }
    startGrip.hidden = !!challenge; placeGrip(0);
  }
  function placeGrip(i: number) {
    if (!line) return; const n = line.length, p = line[((i % n) + n) % n], q = line[(((i + 2) % n) + n) % n];
    startGrip.style.transform = `translate(${X(p[0])}px,${Y(p[1])}px) rotate(${Math.atan2(q[1] - p[1], q[0] - p[0])}rad)`; startGrip.setAttribute('aria-valuenow', String(Math.round((i / n) * 100))); startGrip.setAttribute('aria-valuetext', `${km((i / n) * (track?.length ?? 0))} kilometres from the current start`);
  }
  let grip = -1, gripAt = 0;
  startGrip.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); e.stopPropagation(); grip = e.pointerId; gripAt = 0; startGrip.setPointerCapture(grip); startGrip.classList.add('held'); marks.svg.classList.add('moving'); });
  startGrip.addEventListener('pointermove', e => {
    if (e.pointerId !== grip || !line) return; const r = el.getBoundingClientRect(), [ux, uy] = unit(e.clientX - r.left, e.clientY - r.top); let b = gripAt, bd = 1e18;
    // Nearest point, with a small charge for jumping to another part of the lap where two pieces of road run close.
    for (let i = 0; i < line.length; i++) { const jump = Math.min(Math.abs(i - gripAt), line.length - Math.abs(i - gripAt)) / line.length, d = Math.hypot(line[i][0] - ux, line[i][1] - uy) + jump * 60; if (d < bd) { bd = d; b = i; } }
    gripAt = b; placeGrip(b);
  });
  const dropGrip = (e: PointerEvent) => { if (e.pointerId !== grip) return; grip = -1; startGrip.classList.remove('held'); marks.svg.classList.remove('moving'); if (e.type === 'pointerup' && gripAt && line) void rebuild({ startAt: gripAt * track!.ds }); else placeGrip(0); };
  startGrip.addEventListener('pointerup', dropGrip); startGrip.addEventListener('pointercancel', dropGrip);
  let gripTimer = 0;
  startGrip.addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!d || !line || !track) return; e.preventDefault(); e.stopPropagation();
    const st = Math.max(1, Math.round((e.shiftKey ? 100 : 20) / (track.length / line.length))); gripAt = (gripAt + d * st + line.length) % line.length; placeGrip(gripAt); startGrip.classList.add('held'); marks.svg.classList.add('moving');
    clearTimeout(gripTimer); gripTimer = window.setTimeout(() => { startGrip.classList.remove('held'); marks.svg.classList.remove('moving'); const i = gripAt; gripAt = 0; if (i && line) void rebuild({ startAt: i * track!.ds }); }, 600);
  });

  // ---------------------------------------------------------------- edits
  function snapshot() { history.push({ pts: pts.slice(), line, raw, track, notes, name, frame, challenge, state }); if (history.length > 40) history.shift(); }
  function reset() {
    job++; halt(); morphing = false; pts = []; line = null; raw = null; track = null; notes = []; name = ''; seen = 0; crossed = []; analyser.reset(); startRing = endRing = null; ready = false; if (challenge) setChallenge(null);
    demo.stop(); dMarks.clear(); marks.clear(); marks.svg.classList.remove('moving', 'instant'); startGrip.hidden = true; stroke = null; wipe(cInk); wipe(cGhost); wipe(cLive);
    if (frame.fit) { frame = sheetFrame(); layout(); }
  }
  function undo(quiet = false) {
    if (ptr !== -1 && !quiet) return; const p = history.pop(); if (!p) { if (state !== 'empty') toEmpty(); return; }
    reset(); if (p.state === 'empty') { toEmpty(); return; }
    pts = p.pts; line = p.line; raw = p.raw; track = p.track; notes = p.notes; name = p.name; frame = p.frame; if (p.challenge) setChallenge(p.challenge);
    if (track && line) { track.name = name; input.value = name; sizeName(); set('closed'); layout(); official(true); describe(); tell(); practise(); }
    else if (pts.length) { set('open'); layout(); remark.textContent = '';  startRing = marks.ring(pts[0], 9, 'start-ring'); endRing = marks.ring(pts[pts.length - 1], 5, 'end-ring'); feedback(); note('표시된 끝점부터 계속 그리거나 다시 시작하세요.'); tell(); }
    else { set('open'); note(''); }
    if (!quiet) say('Undone.');
  }
  function clear() { if (state !== 'empty') snapshot(); const h2 = history; reset(); history = h2; toEmpty(); say('도화지를 비웠어요. 실행 취소로 되돌릴 수 있어요.'); }
  function toEmpty() { const had = told; job++; frame = sheetFrame(); set('empty'); toggleSettings(false); layout(); note(''); demo.start(); if (had) tell(); }
  function setChallenge(c: Challenge | null) { challenge = c; const on = !!c; el.toggleAttribute('data-challenge', on); beat.hidden = bOwn.hidden = !on; nameBox.hidden = bFlip.hidden = bSettings.hidden = on; if (on) toggleSettings(false); }

  // ---------------------------------------------------------------- interface
  const slots = [...ui.querySelectorAll<HTMLElement>('[data-in]')];
  function set(v: State) {
    state = v; el.dataset.state = v;
    for (const e of slots) { const on = e.dataset.in!.split(' ').includes(v); e.classList.toggle('in', on); e.inert = !on; }
    bClose.hidden = v !== 'open' || pts.length < 8;
    bUndo.disabled = !history.length && v !== 'closed'; if (v !== 'empty') { demo.stop(); cDemo.classList.remove('in'); dMarks.svg.classList.remove('in'); } else { cDemo.classList.add('in'); dMarks.svg.classList.add('in'); }
  }
  const note = (t: string) => { if (elNote.textContent !== t) elNote.textContent = t; };
  /** A message on the empty sheet, in place of the instruction. */
  function note2(t: string) { const p = intro.querySelector('.t-label')!; p.textContent = t; say(t); setTimeout(() => { p.textContent = HINT; }, 5000); }
  let sayAt = 0, sayId = 0;
  function say(t: string) { clearTimeout(sayId); const w = Math.max(0, sayAt + 3000 - performance.now()); sayId = window.setTimeout(() => { sayAt = performance.now(); live.textContent = t; }, w); }
  function sayTrack() { if (track) say(`고리를 닫았어요. ${name}, ${km(track.length)} km, 코너 ${track.corners.length}개. Enter를 눌러 달리세요.`); }
  function sizeName() { input.style.setProperty('--n', String(Math.max(3, input.value.length))); measure.textContent = input.value || '이름'; const w = plate.clientWidth, m = measure.offsetWidth; nameBox.style.width = w ? `${Math.min(w, Math.max(m, 80) + 8)}px` : ''; input.style.fontSize = w && m > w ? `${Math.floor((parseFloat(getComputedStyle(measure).fontSize) * w) / m)}px` : ''; }
  const measure = h('span', { class: 't-result sh-measure', 'aria-hidden': 'true' }); nameBox.append(measure);
  input.addEventListener('input', sizeName);
  input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = name; sizeName(); input.blur(); } });
  input.addEventListener('blur', () => { const v = cleanName(input.value); if (v) name = v; input.value = name; if (track) track.name = name; sizeName(); persist(); });
  function toggleSettings(on: boolean = !!strip.hidden) { strip.hidden = !on; bSettings.setAttribute('aria-expanded', String(on)); el.toggleAttribute('data-settings', on); }
  function setBtnLabel() { bRace.setAttribute('aria-label', `이 서킷에서 달리기. ${summary(form.value)}.`); }
  function mute(m: boolean, tell = true) { muted = m; bSound.textContent = m ? '소리 꺼짐' : '소리 켜짐'; persist(); if (tell) cb.onMute?.(m); }
  function race() { if (!track || state !== 'closed' || morphing || !active) return; track.name = name; cb.onCue?.('race'); cb.onRace({ track, settings: form.value, challenge, ready: readyOf(track) }); }

  function openRail() { if (railOpen) return; endStroke(true); railOpen = true; demo.stop(); el.setAttribute('data-rail', ''); ui.inert = hit.inert = true; startGrip.inert = true; rail.open(); }
  function closeRail() { if (!railOpen) return; railOpen = false; el.removeAttribute('data-rail'); ui.inert = hit.inert = false; startGrip.inert = false; rail.close(); if (state === 'empty') demo.start(); bCircuits.focus({ preventScroll: true }); }

  // ---------------------------------------------------------------- keyboard
  let kx = 0, ky = 0, kOn = false, kPts: number[][] = [];
  function placeCross() { cross.classList.toggle('on', kOn); if (kOn) cross.setAttribute('style', `transform:translate(${X(kx)}px,${Y(ky)}px)`); }
  function hideCross() { if (!kOn && !kPts.length) return; kOn = false; kPts = []; wipe(cLive); placeCross(); }
  function keyInk() { wipe(cLive); if (!kPts.length) return; const p = pen(cLive, { stamps: 9 }), q = [...kPts, [kx, ky, .5]]; for (let i = 0; i < q.length; i++) { const a = inkP(q[i]); if (i < kPts.length) p.segment(a.x - 4, a.y - 4, .9, a.x + 4, a.y + 4, .9); if (i + 1 < q.length) { const b = inkP(q[i + 1]); p.segment(a.x, a.y, .55, b.x, b.y, .55); } } }
  function keys(e: KeyboardEvent) {
    if (!active || e.defaultPrevented) return; if (!e.metaKey && !e.ctrlKey) el.setAttribute('data-keys', ''); const t = e.target as HTMLElement, typing = t instanceof HTMLInputElement, mod = e.metaKey || e.ctrlKey;
    if (railOpen) { if (e.key === 'Escape') { e.preventDefault(); closeRail(); } return; }
    if (typing && t.getAttribute('type') === 'text') return;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); if (kPts.length) { kPts.pop(); keyInk(); } else undo(); return; }
    if (mod || e.altKey) return;
    if (e.key.toLowerCase() === 'm') { mute(!muted); return; }
    if (e.key === 'Escape') { if (!strip.hidden) { toggleSettings(false); bSettings.focus(); } else hideCross(); return; }
    if (typing) return;                                                  // radios keep their arrows
    const onSheet = t === hit || t === document.body;
    if (e.key === 'Enter' && onSheet) {
      e.preventDefault();
      if (kPts.length >= 3) { const loop = loopThrough(kPts).map(p => [...p, .78]); hideCross(); snapshot(); reset(); pts = loop; set('drawing'); redraw(); void close(); }
      else if (state === 'closed') race(); else if (state === 'open' && pts.length > 7) void close();
      return;
    }
    if (!onSheet || state === 'building') return;
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
    if (d) {
      e.preventDefault(); const st = e.shiftKey ? 80 : 16;
      if (!kOn) { kOn = true; [kx, ky] = unit(view.w / 2, view.h / 2); kx = Math.round(kx / 16) * 16; ky = Math.round(ky / 16) * 16; }
      const [x0, y0] = unit(12, 12), [x1, y1] = unit(view.w - 12, view.h - 12); kx = Math.max(x0, Math.min(x1, kx + d[0] * st)); ky = Math.max(y0, Math.min(y1, ky + d[1] * st)); placeCross(); keyInk();
    } else if (e.key === ' ' && kOn) {
      e.preventDefault(); if (first) { first = false; cb.onFirstInk?.(); } if (!kPts.length && state !== 'empty') { snapshot(); reset(); } if (state !== 'drawing') { if (state === 'empty') snapshot(); set('drawing'); elLen.textContent = km(0); elStraight.textContent = ''; }
      kPts.push([kx, ky, .74]); keyInk(); elLen.textContent = km(lengthOf(kPts) * M_PER_UNIT); note(kPts.length < 3 ? 'Space로 점을 찍으세요.' : 'Enter로 고리를 닫으세요.'); say(`점 ${kPts.length}개.`);
    } else if (e.key === 'Backspace' && kPts.length) { kPts.pop(); keyInk(); }
  }

  // ---------------------------------------------------------------- loupe
  function magnify() {
    const show = kind === 'touch' && pts.length > 20 && lengthOf(pts) * view.scale > 300 && Math.hypot(X(pts[0][0]) - lastX, Y(pts[0][1]) - lastY) < 130;
    loupe.hidden = !show; if (!show) return;
    const c = loupe.getContext('2d')!, z = 1.5, S = 192, src = (96 / z) * view.dpr, x = lastX * view.dpr - src / 2, y = lastY * view.dpr - src / 2;
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#F1F2EE'; c.fillRect(0, 0, S, S); for (const q of [cPaper, cInk, cLive]) c.drawImage(q, x, y, src, src, 0, 0, S, S);
    const q = (S / 96) * z, a = (X(pts[0][0]) - lastX) * q + S / 2, b = (Y(pts[0][1]) - lastY) * q + S / 2; c.lineWidth = 5; c.strokeStyle = c.fillStyle = '#D7141A'; c.beginPath(); c.arc(a, b, 9 * q, 0, 7); ready ? c.fill() : c.stroke();
    const lx = Math.max(56, Math.min(view.w - 56, lastX)), ly = lastY - 92 < 56 ? lastY + 100 : lastY - 92; loupe.style.transform = `translate(${lx - 48}px,${ly - 48}px)`;
  }

  // ---------------------------------------------------------------- storage
  function load(): { settings: RaceSettings; last: { code: string; name: string } | null; muted: boolean } { let j: any = null; try { j = JSON.parse(localStorage.getItem(STORE) ?? 'null'); } catch { /* private mode */ } return { settings: readSettings(j?.settings), last: typeof j?.last?.code === 'string' ? { code: j.last.code, name: cleanName(String(j.last.name ?? '')) || 'Last drawing' } : null, muted: j?.muted === true }; }
  function persist() { if (track && pts.length) saved.last = { code: track.code, name }; saved.settings = form.value; saved.muted = muted; try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* private mode */ } }

  // ---------------------------------------------------------------- handover
  function getHandover(): Handover | null {
    if (!track || !line) return null;
    const c = document.createElement('canvas'); c.width = cPaper.width; c.height = cPaper.height; const x = c.getContext('2d')!; x.drawImage(cPaper, 0, 0);
    if (morphing) { halt(); morphing = false; redraw(); } x.drawImage(cInk, 0, 0);
    const r = el.getBoundingClientRect(), m = track.sheet, wx = (px: number) => ((px - view.ox) / view.scale - m.cx) * m.mPerUnit, wz = (py: number) => ((py - view.oy) / view.scale - m.cy) * m.mPerUnit;
    return { canvas: c, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, dpr: view.dpr, sheet: m, scale: view.scale, ox: view.ox, oy: view.oy, world: { minX: wx(0), maxX: wx(view.w), minZ: wz(0), maxZ: wz(view.h) }, pxPerMetre: view.scale / m.mPerUnit, track };
  }

  // ---------------------------------------------------------------- wiring
  hit.addEventListener('pointerdown', down); hit.addEventListener('pointermove', move); hit.addEventListener('pointerup', up); hit.addEventListener('pointercancel', up);
  hit.addEventListener('contextmenu', e => { if (kind !== 'mouse' || ptr !== -1) e.preventDefault(); });
  hit.addEventListener('blur', () => { if (!kPts.length) hideCross(); });
 
  window.addEventListener('keydown', keys);
  const lost = () => endStroke(true); window.addEventListener('blur', lost);
  set('empty'); mute(saved.muted, false); setBtnLabel(); layout(); demo.start();
  document.fonts?.ready.then(() => sizeName());

  return {
    el, get track() { return track; }, get settings() { return form.value; }, get state() { return state; },
    async enter(o = {}) {
      active = true; el.hidden = false; const quick = o.instant || calm(); el.classList.toggle('quick', !!quick);
      if (o.state === 'empty' && state !== 'empty') { history = []; reset(); toEmpty(); }
      layout(); if (state === 'empty') { demo.stop(); demo.start(); } void el.offsetWidth; el.classList.remove('gone', 'bare'); ui.inert = hit.inert = false; if (o.state === 'circuits') openRail(); await wait(quick ? 0 : 320);
    },
    async leave() { active = false; endStroke(true); toggleSettings(false); if (railOpen) closeRail(); ui.inert = hit.inert = true; el.classList.add('bare'); await wait(240); return getHandover(); },
    hide() { active = false; demo.stop(); el.classList.add('gone'); el.hidden = true; },
    getHandover,
    load(t, o = {}) { history = []; reset(); name = cleanName(t.name); setTrack({ track: t, ready: o.ready }, []); traceIn(o.instant ? 0 : 700); },
    showChallenge(c, o = {}) { history = []; reset(); name = cleanName(c.track.name); setChallenge(c); setTrack(c, []); traceIn(o.instant ? 0 : 1200); say(`${name} 서킷을 받았어요.${c.lapMs > 0 ? ` 도전 기록 ${lapText(c.lapMs)}.` : ''} Enter를 눌러 달리세요.`); },
    openCircuits: openRail, closeCircuits: closeRail, setMuted: m => mute(m, false),
    dispose() { active = false; endStroke(true); halt(); demo.stop(); rail.dispose(); ro.disconnect(); window.removeEventListener('keydown', keys); window.removeEventListener('blur', lost); el.remove(); },
  };
}
