// Circuits: printed sheets lying in a row. The first is whatever was drawn last.
import type { Vec2 } from '../../contracts';
import { animate, calm, easeInOut, h } from './dom';
import { bounds, resample } from './geometry';
import { paintPaper } from './paper';
import { InkStroke, Pencil, RED, drawPencilLine } from './pencil';
import type { Made, TrackApi } from './trackApi';

interface Card { el: HTMLButtonElement; ink: HTMLCanvasElement; red: HTMLCanvasElement; pts: number[][]; map: (p: number[]) => { x: number; y: number; d: number }; stop: () => void; size: string; get: () => Promise<Made> }
export interface RailOpts { onPick(m: Made): void; onClose(): void; last(): { code: string; name: string } | null }

export function createRail(api: TrackApi, o: RailOpts) {
  const list = h('ul', { class: 'sh-prints' }), msg = h('p', { class: 't-label sh-rail-msg', role: 'status' });
  const close = h('button', { class: 'btn-text', type: 'button', onclick: () => o.onClose() }, '도화지로 돌아가기');
  const el = h('div', { class: 'sh-rail', role: 'dialog', 'aria-modal': 'true', 'aria-label': '서킷 목록', hidden: true }, h('header', {}, h('h2', { class: 't-result' }, '서킷 목록'), close), list, msg);
  let cards: Card[] = [], presets: Card[] | null = null, lastCode = '', busy = false, closing = 0;

  function card(name: string, note: string, km: number, points: Vec2[], get: () => Promise<Made>): Card {
    const ink = h('canvas'), red = h('canvas', { class: 'red' });
    const b = h('button', { type: 'button', class: 'sh-print', 'aria-label': `${name}, ${km.toFixed(1)} km. ${note}.` }, h('span', { class: 'sh-print-paper' }, ink, red),
      h('span', { class: 'sh-print-cap' }, h('span', { class: 't-title' }, name), h('span', { class: 't-timing' }, `${km.toFixed(1)} km`)), h('span', { class: 't-label t-2' }, note));
    const c: Card = { el: b, ink, red, pts: resample(points, 260, true), map: () => ({ x: 0, y: 0, d: .7 }), stop: () => {}, size: '', get };
    // Red pencil follows the line once, on hover or focus.
    const trace = () => { if (calm() || !c.size) return; c.stop(); const x = red.getContext('2d')!; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, red.width, red.height); red.style.opacity = '1'; const st = new InkStroke(new Pencil(x, { dpr: dpr(), half: 2, colour: RED })); let i = 0; c.stop = animate(900, t => { const w = Math.floor(easeInOut(t) * c.pts.length); while (i < w) st.add(c.map(c.pts[i++])); if (t === 1) { st.add(c.map(c.pts[0])); st.end(); } }); };
    const rest = () => { if (b.matches(':focus-visible') || b.matches(':hover')) return; c.stop(); red.style.opacity = '0'; };
    b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') trace(); }); b.addEventListener('focus', () => { if (b.matches(':focus-visible')) trace(); }); b.addEventListener('pointerleave', rest); b.addEventListener('blur', rest);
    b.addEventListener('click', async () => { if (busy) return; busy = true; msg.textContent = ''; try { const t = await get(); o.onPick(t); } catch (e) { console.warn('[sheet] circuit failed to load', e); msg.textContent = '서킷을 열지 못했어요. 다른 서킷을 골라 보세요.'; } finally { busy = false; } });
    return c;
  }
  const dpr = () => Math.min(devicePixelRatio || 1, 2);
  function paint(c: Card) {
    const w = c.ink.clientWidth, hh = c.ink.clientHeight, k = dpr(), size = `${w}x${hh}@${k}`; if (!w || size === c.size) return; c.size = size;
    for (const q of [c.ink, c.red]) { q.width = Math.round(w * k); q.height = Math.round(hh * k); }
    const b = bounds(c.pts), sc = Math.min((w - 72) / (b.x1 - b.x0), (hh - 72) / (b.y1 - b.y0), .5 * (w / 420)), ox = w / 2 - ((b.x0 + b.x1) / 2) * sc, oy = hh / 2 - ((b.y0 + b.y1) / 2) * sc;
    c.map = p => ({ x: ox + p[0] * sc, y: oy + p[1] * sc, d: .74 });
    const x = c.ink.getContext('2d')!; paintPaper(x, w, hh, { scale: .25, ox: w / 2, oy: hh / 2, dpr: k, base: [250, 250, 248] });
    drawPencilLine(x, c.pts.map(c.map), { dpr: k, half: 2, closed: true });
  }
  async function fill() {
    presets ??= (await api.presets()).map(p => card(p.name, p.note, p.km, p.points, () => api.preset(p.id)));
    const last = o.last(); let first: Card | null = lastCode && last?.code === lastCode && cards.length > presets.length ? cards[0] : null;
    if (last && last.code !== lastCode) try { const t = await api.peek(last.code, last.name); first = card(last.name, '마지막으로 그린 서킷', t.length / 1000, t.sheetLine, () => api.decode(last.code, last.name)); lastCode = last.code; } catch { first = null; lastCode = ''; }
    cards = first ? [first, ...presets] : presets;
    list.replaceChildren(...cards.map(c => h('li', {}, c.el)));
  }
  async function open() {
    clearTimeout(closing); el.hidden = false; msg.textContent = ''; void el.offsetWidth; el.classList.add('on'); close.focus({ preventScroll: true });
    try { await fill(); } catch (e) { console.warn('[sheet] circuits failed', e); msg.textContent = '서킷을 불러오지 못했어요. 연결을 확인하고 다시 시도하세요.'; return; }
    for (const c of cards) { if (el.hidden) return; paint(c); await new Promise(r => requestAnimationFrame(r)); }
  }
  const onResize = () => { if (!el.hidden) for (const c of cards) paint(c); };
  window.addEventListener('resize', onResize);
  // Tab stays inside while the row is open.
  el.addEventListener('keydown', e => { if (e.key !== 'Tab') { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const i = cards.findIndex(c => c.el === document.activeElement), n = cards[Math.max(0, Math.min(cards.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))]; if (n) { e.preventDefault(); n.el.focus(); } } return; } const f = [close, ...cards.map(c => c.el)], i = f.indexOf(document.activeElement as any); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } });
  return {
    el, open, close() { el.classList.remove('on'); for (const c of cards) c.stop(); closing = window.setTimeout(() => { el.hidden = true; }, 180); },
    dispose() { window.removeEventListener('resize', onResize); clearTimeout(closing); for (const c of cards) c.stop(); },
  };
}
