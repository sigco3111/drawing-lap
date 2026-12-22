type Kid = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (cls) e.className = cls;
  for (const k of kids) if (k) e.append(k);
  return e;
}
export function button(cls: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick); return b;
}
export type Cue = 'best' | 'personal' | 'slower';
const PATHS: Record<Cue, string> = {
  best: 'M6 .7l1.6 3.4 3.8.5-2.8 2.6.7 3.7L6 9.1 2.7 10.9l.7-3.7L.6 4.6l3.8-.5z',
  personal: 'M6 1.6l5 8.6H1z',
  slower: 'M1.4 4.9h9.2v2.4H1.4z',
};
/** Sector cues carry a shape as well as a colour. */
export class CueIcon {
  readonly el: SVGSVGElement; private p: SVGPathElement; private c: Cue | '' = '';
  constructor(size = 12) {
    const NS = 'http://www.w3.org/2000/svg';
    this.el = document.createElementNS(NS, 'svg'); this.el.setAttribute('viewBox', '0 0 12 12');
    this.el.setAttribute('width', String(size)); this.el.setAttribute('height', String(size)); this.el.setAttribute('aria-hidden', 'true');
    this.el.classList.add('pph-cue'); this.p = document.createElementNS(NS, 'path'); this.p.setAttribute('fill', 'currentColor'); this.el.append(this.p);
  }
  set(c: Cue | ''): void { if (c === this.c) return; this.c = c; this.p.setAttribute('d', c ? PATHS[c] : ''); }
}
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Canvas needs family names spelled out, and the files loaded before the first fillText. */
export const FONTS = { print: '"Sofia Sans Extra Condensed", "Arial Narrow", KoreanUI, sans-serif', draft: '"PP Drafting", ui-rounded, KoreanUI, sans-serif' };
export async function loadFonts(): Promise<void> {
  try { await Promise.all([document.fonts.load('800 40px "Sofia Sans Extra Condensed"'), document.fonts.load('650 20px "Sofia Sans Extra Condensed"'), document.fonts.load('16px "PP Drafting"'), document.fonts.load('700 20px KoreanUI', '한')]); } catch { /* fallbacks are fine */ }
}
