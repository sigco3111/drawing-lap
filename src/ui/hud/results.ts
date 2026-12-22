import type { CarRace, PathSample, Track } from '../../contracts';
import { button, CueIcon, h, loadFonts, reducedMotion } from './dom';
import { pointAt, RED, RedLine, worldFit } from './drawing';
import { fmtGap, fmtKm, fmtLap, fmtSec, plural, safeColour } from './format';
import type { Challenge } from './hud';
import { SheetLayer } from './layer';
import { canNativeShare, copyLink, nativeShare } from './link';
import { renderShareCard, type CardFormat, type ShareFrame } from './share';

export interface ResultsData {
  track: Track; playerId: number; state: readonly CarRace[]; laps: number;
  bestPath: readonly PathSample[];                    // race.bestLapPath(player); empty when no lap counted
  shareUrl: string;                                   // buildShareUrl(...)
  captureFrame?: (format: CardFormat) => Promise<ShareFrame | null>;  // one real race frame; see SHARE_FRAME for sizes
  drawn?: boolean;                                    // false for a printed circuit or a friend's link; default true
  challenge?: Challenge | null;                       // the lap that came with the link
}
export interface ResultsCallbacks { onAgain(): void; onNew(): void; onShared?(how: 'link' | 'native' | 'image'): void }
export interface Results {
  readonly isOpen: boolean;
  open(d: ResultsData, o?: { instant?: boolean }): void;
  update(state: readonly CarRace[]): void;            // rivals still finishing; cheap, call a few times a second
  close(o?: { instant?: boolean }): void;
  back(): boolean;                                    // Esc / B: true if it closed the share panel
  dispose(): void;
}
const TRACE = 2.4;
const total = (c: CarRace) => c.finishTime + c.penalty;      // race.ts keeps the two apart and orders by the sum

export function createResults(parent: HTMLElement, cb: ResultsCallbacks): Results {
  let data: ResultsData | null = null, raf = 0, traced = false;
  const layer = new SheetLayer(parent, 'pps-results', 'Results', () => data?.track ?? null, () => { cancelAnimationFrame(raf); trace(true); });
  const name = h('h2', 't-title'), facts = h('p', 't-timing'), head = h('header', 'pps-head', name, facts);
  const pos = h('span', ''), lap = h('span', ''), title = h('h1', 't-result pps-title', pos, lap), line = h('p', 't-timing pps-line');
  const versus = h('p', 't-timing pps-versus'), vIcon = new CueIcon(16), vText = h('span', ''); versus.append(vIcon.el, vText);
  const table = h('div', 'pps-table'); table.setAttribute('role', 'table'); table.setAttribute('aria-label', '최종 순위');
  const again = button('btn', '다시 달리기', () => cb.onAgain()), dare = button('btn-text', '친구에게 도전', challenge), share = button('btn-text', '공유', openShare), fresh = button('btn-text', '새 서킷 그리기', () => cb.onNew());
  const note = h('p', 't-label pps-note'); note.setAttribute('role', 'status');
  const you = h('i', 'pps-dot is-you'), them = h('i', 'pps-dot'), themTag = h('span', 't-timing', ''); them.append(themTag);
  layer.el.append(you, them, head, table, h('footer', 'pps-foot', h('div', 'pps-left', versus, title, line), h('div', 'pps-right', note, h('div', 'pps-acts', fresh, share, dare, again))));

  // ---- share panel, a second sheet lying on this one
  const img = h('img', 'pps-card'), shut = button('btn-text', '결과로 돌아가기', closeShare); img.alt = '';
  const copy = button('btn', '링크 복사', () => doCopy(sNote)), save = button('btn-text', '이미지 저장', saveImage), send = button('btn-text', '보내기', sendNative);
  const fWide = button('btn-text', '가로형', () => setFormat('wide')), fTall = button('btn-text', '세로형', () => setFormat('tall')), fmt = h('div', 'pps-fmt', fWide, fTall); fmt.setAttribute('role', 'group'); fmt.setAttribute('aria-label', '이미지 비율');
  const sNote = h('p', 't-label pps-note'); sNote.setAttribute('role', 'status');
  const stage = h('div', 'pps-stage', img), panel = h('div', 'pps-share slip', stage, h('div', 'pps-sharebar', fmt, sNote, h('div', 'pps-acts', shut, save, send, copy)));
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '공유'); panel.tabIndex = -1; const scrim = h('div', 'pps-scrim', panel); scrim.hidden = true; layer.el.append(scrim);
  scrim.addEventListener('click', e => { if (e.target === scrim) closeShare(); });

  let format: CardFormat = 'wide', gen = 0; const cards = new Map<CardFormat, { blob: Blob; url: string }>();
  const me = () => data!.state.find(c => c.id === data!.playerId)!;
  const shareText = () => { const b = me().bestLap; return b > 0 ? `${data!.track.name}에서 ${fmtLap(b)}의 랩 기록을 세웠어요. 이제 당신 차례예요.` : `제가 그린 ${data!.track.name}에서 달려 보세요.`; };
  function dropCards() { gen++; for (const c of cards.values()) URL.revokeObjectURL(c.url); cards.clear(); img.removeAttribute('src'); }
  async function setFormat(f: CardFormat) {
    format = f; fWide.setAttribute('aria-pressed', String(f === 'wide')); fTall.setAttribute('aria-pressed', String(f === 'tall')); stage.dataset.format = f; const d = data!, id = gen;
    const have = cards.get(f); if (have) { img.src = have.url; img.alt = alt(); save.disabled = false; return; }
    save.disabled = true; stage.classList.add('is-busy'); img.removeAttribute('src');
    try {
      let frame: ShareFrame | null = null; try { frame = await d.captureFrame?.(f) ?? null; } catch (e) { console.warn('Paper Prix: no race frame for the card', e); }
      const m = me(), blob = await renderShareCard({ track: d.track, path: d.bestPath, bestLap: m.bestLap, pos: m.pos, cars: d.state.length, frame, format: f });
      if (id !== gen) return; const c = { blob, url: URL.createObjectURL(blob) }; cards.set(f, c);
      if (format === f) { img.src = c.url; img.alt = alt(); save.disabled = false; }
    } catch (e) { console.warn('Paper Prix: card failed', e); if (id === gen) say(sNote, '이미지를 만들지 못했어요. 링크는 사용할 수 있어요.'); }
    finally { if (id === gen && format === f) stage.classList.remove('is-busy'); }
  }
  const alt = () => `${data!.track.name}, ${fmtKm(data!.track.length)}, 최고 랩 ${fmtLap(me().bestLap)}. 연필 스케치와 레이스 장면.`;
  function openShare() { if (!data) return; sNote.textContent = ''; scrim.hidden = false; void scrim.offsetHeight; scrim.classList.add('is-in'); send.hidden = !canNativeShare(); (matchMedia('(pointer: coarse)').matches ? panel : copy).focus({ preventScroll: true }); void setFormat(innerHeight > innerWidth ? 'tall' : 'wide'); }
  function closeShare() { if (scrim.hidden) return; scrim.classList.remove('is-in'); scrim.hidden = true; share.focus({ preventScroll: true }); }
  let noteT = 0; function say(el: HTMLElement, s: string) { el.textContent = s; clearTimeout(noteT); noteT = window.setTimeout(() => { el.textContent = ''; }, 6000); }
  async function doCopy(el: HTMLElement) { const ok = await copyLink(data!.shareUrl); say(el, ok ? '링크를 복사했어요. 링크를 받은 사람은 같은 서킷에서 달릴 수 있어요.' : '브라우저가 복사를 막았어요. 주소창에서 직접 복사하세요.'); if (ok) cb.onShared?.('link'); }
  async function challenge() {
    if (!data) return;
    if (canNativeShare()) { const r = await nativeShare({ url: data.shareUrl, text: shareText(), title: data.track.name }); if (r === 'shared') cb.onShared?.('native'); if (r !== 'no') return; }
    void doCopy(note);
  }
  async function sendNative() { const r = await nativeShare({ url: data!.shareUrl, text: shareText(), title: data!.track.name, image: cards.get(format)?.blob }); if (r === 'shared') cb.onShared?.('native'); else if (r === 'no') void doCopy(sNote); }
  function saveImage() {
    const c = cards.get(format); if (!c) return; const a = h('a'); a.href = c.url; a.download = `${data!.track.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'circuit'}-paper-prix.png`; a.click();
    say(sNote, 'Image saved.'); cb.onShared?.('image');
  }

  // ---- best lap in red, at the pace it was driven
  const pt = { x: 0, y: 0 };
  function place(el: HTMLElement, path: readonly PathSample[], t: number) { if (pointAt(path, t, worldFit(data!.track.sheet, layer.fit), pt)) el.style.transform = `translate(${pt.x / layer.dpr}px, ${pt.y / layer.dpr}px)`; }
  function trace(now: boolean) {
    you.hidden = them.hidden = true; themTag.textContent = ''; const d = data; if (!d || d.bestPath.length < 2) return;
    const path = d.bestPath, t0 = path[0].t, T = path[path.length - 1].t - t0, red = new RedLine(layer.g, path, d.track.sheet, layer.fit, layer.half * RED);
    const foe = d.challenge?.path && d.challenge.path.length > 1 ? d.challenge.path as readonly PathSample[] : null, f0 = foe ? foe[0].t : 0, F = foe ? foe[foe.length - 1].t - f0 : 0;
    const end = () => {
      you.hidden = true;                              // the line is the record of you; their marker stays where they were
      if (foe && F > T) { them.hidden = false; place(them, foe, f0 + T); themTag.textContent = `${fmtSec(F - T)} 뒤`; them.classList.toggle('is-below', layer.arrowAbove); } else them.hidden = true;
    };
    if (now || reducedMotion()) { red.all(); end(); traced = true; return; }
    you.hidden = false; them.hidden = !foe; let start = 0; const delay = 260;
    const tick = (ms: number) => {
      if (!start) start = ms + delay; const lt = Math.max(0, (ms - start) / 1000 / TRACE * T);
      red.until(t0 + lt); place(you, path, t0 + Math.min(lt, T)); if (foe) place(them, foe, f0 + Math.min(lt, F));
      if (lt < T) raf = requestAnimationFrame(tick); else { red.all(); end(); traced = true; }
    };
    raf = requestAnimationFrame(tick);
  }

  // ---- classification
  interface R { el: HTMLElement; pos: HTMLElement; gap: HTMLElement; best: HTMLElement; icon: CueIcon }
  const rows = new Map<number, R>(); const labels = h('div', 'pps-row is-head', h('span', '', ''), h('i', ''), h('span', '', ''), h('span', 't-small', '기록'), h('span', 't-small', '최고 랩')); labels.setAttribute('role', 'row');
  function fill(state: readonly CarRace[]) {
    const st = [...state].sort((a, b) => a.pos - b.pos), win = st[0]; let fast = Infinity; for (const c of st) if (c.bestLap > 0 && c.bestLap < fast) fast = c.bestLap;
    if (rows.size !== st.length) { rows.clear(); table.replaceChildren(labels); for (const c of st) {
      const bar = h('i', 'pph-bar'); bar.style.background = c.isPlayer ? 'var(--race-red)' : safeColour(c.colour); const icon = new CueIcon(12), best = h('span', ''), r: R = { pos: h('b', 'pph-pos'), gap: h('span', 'pps-gap'), best, icon, el: null! };
      r.el = h('div', 'pps-row' + (c.isPlayer ? ' is-you' : ''), r.pos, bar, h('span', 'pph-code', c.code), r.gap, h('span', 'pps-best', icon.el, best)); r.el.setAttribute('role', 'row'); for (const k of r.el.children) k.setAttribute('role', 'cell'); rows.set(c.id, r);
    } }
    st.forEach((c, i) => {
      const r = rows.get(c.id)!; if (table.children[i + 1] !== r.el) table.insertBefore(r.el, table.children[i + 1] ?? null);
      r.pos.textContent = String(i + 1); r.gap.textContent = !c.finished ? `${c.lap}랩` : i === 0 || !win.finished ? fmtLap(total(c)) : fmtGap(total(c) - total(win));
      const f = c.bestLap > 0 && c.bestLap === fast; r.icon.set(f ? 'best' : ''); r.best.textContent = c.bestLap > 0 ? fmtLap(c.bestLap) : ''; r.best.parentElement!.classList.toggle('is-fast', f);
    });
    return { st, win };
  }
  function words() {
    const d = data!, m = me(), { win } = fill(d.state), alone = d.state.length === 1; pos.textContent = `P${m.pos}`; lap.textContent = fmtLap(m.bestLap);
    const pen = m.penalty > 0 ? ` ${m.penalty} seconds of penalties included.` : '';
    line.textContent = (alone ? '최고 랩 기록입니다.' : m.pos === 1 ? (d.drawn === false ? `${d.track.name}에서 우승했어요.` : '직접 그린 서킷에서 이겼어요.') : win.finished && m.finished ? `선두와 ${fmtSec(total(m) - total(win))} 차이예요.` : '다른 차량들이 아직 달리고 있어요.') + (m.bestLap > 0 ? '' : ' 모든 랩에서 트랙을 벗어나 기록에 포함되지 않았어요.') + pen;
    const ch = d.challenge; versus.hidden = !ch || !(m.bestLap > 0);
    if (ch && m.bestLap > 0) { const dt = Math.round(m.bestLap * 1000 - ch.ms) / 1000, won = dt < 0; vIcon.set(won ? 'personal' : 'slower'); versus.dataset.cue = won ? 'personal' : 'slower';
      vText.textContent = dt === 0 ? `${fmtLap(ch.ms / 1000)} 기록과 1/1000초까지 같아요.` : won ? `${fmtLap(ch.ms / 1000)}보다 ${fmtSec(-dt)} 빠릅니다.` : `${fmtLap(ch.ms / 1000)}보다 ${fmtSec(dt)} 느립니다.`;
      dare.textContent = won ? '내 기록 되보내기' : '친구에게 도전'; } else dare.textContent = '친구에게 도전';
  }

  return {
    get isOpen() { return layer.open; },
    open(d, o = {}) {
      data = d; traced = false; cancelAnimationFrame(raf); dropCards(); rows.clear(); note.textContent = ''; scrim.hidden = true; scrim.classList.remove('is-in');
      name.textContent = d.track.name; facts.textContent = `${fmtKm(d.track.length)}, 코너 ${d.track.corners.length}개 · ${d.laps}랩`; words();
      void loadFonts(); layer.show(!!o.instant, again); trace(false);
    },
    update(state) { if (!data) return; data.state = state; words(); },
    close(o = {}) { cancelAnimationFrame(raf); layer.hide(!!o.instant); dropCards(); },
    back() { if (scrim.hidden) return false; closeShare(); return true; },
    dispose() { cancelAnimationFrame(raf); clearTimeout(noteT); dropCards(); layer.dispose(); },
  };
}
