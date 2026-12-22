// Shared atlas (panel gaps, vents, decals), the tyre sidewall strip, per-car number plates, the contact shadow and the wheel display.
// Every name here is invented for the game.
import { CanvasTexture, ClampToEdgeWrapping, Color, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace } from 'three';
import type { CarView } from '../contracts.ts';

/** Atlas size in metres. Rows: left side 0-1, right side 1-2, top 2-3.5, wings 3.5-4. x is metres from xf = -1.25. */
export const ATLAS = { w: 5.4, h: 4.0 };
const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
type Ctx = CanvasRenderingContext2D;
const canvas = (w: number, h: number): [HTMLCanvasElement, Ctx] => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!]; };
const RED = '#f00', GREEN = '#0f0', BLUE = '#00f';

function text(x: Ctx, s: string, cx: number, cy: number, h: number, o: { w?: number; track?: number; weight?: number; align?: CanvasTextAlign; skew?: number; col?: string } = {}) {
  x.save(); x.translate(cx, cy); if (o.skew) x.transform(1, 0, -o.skew, 1, 0, 0); const k = h / 70; x.scale(k, k); // cap height of the face is about 0.7 em, so 100 px type is 70 units tall
  x.font = `${o.weight ?? 800} 100px ${FONT}`; x.textAlign = 'left'; x.textBaseline = 'alphabetic'; x.fillStyle = o.col ?? GREEN; x.globalCompositeOperation = 'lighter';
  const tr = (o.track ?? 0) * 100; let w = -tr; for (const ch of s) w += x.measureText(ch).width + tr;
  const sx = o.w ? o.w / (w * k) : 1; x.scale(sx, 1); let px = o.align === 'left' ? 0 : o.align === 'right' ? -w : -w / 2;
  for (const ch of s) { x.fillText(ch, px, 35); px += x.measureText(ch).width + tr; }
  x.restore();
}

/** Invented partner marks, drawn as shapes. Each takes a centre and a cap height in metres. */
const marks = {
  kerf(x: Ctx, cx: number, cy: number, h: number) { // two blades and a word
    x.save(); x.globalCompositeOperation = 'lighter'; x.fillStyle = GREEN; x.translate(cx - h * 1.75, cy);
    for (const d of [0, .42]) { x.beginPath(); x.moveTo(-h * .5 + d * h, h * .5); x.lineTo(-h * .15 + d * h, -h * .5); x.lineTo(h * .12 + d * h, -h * .5); x.lineTo(-h * .23 + d * h, h * .5); x.fill(); } x.restore();
    text(x, 'KERF', cx + h * .45, cy, h, { track: .06 });
  },
  vellum(x: Ctx, cx: number, cy: number, h: number) { // folded sheet
    x.save(); x.globalCompositeOperation = 'lighter'; x.fillStyle = GREEN; x.translate(cx - h * 2.15, cy);
    x.beginPath(); x.moveTo(-h * .4, -h * .5); x.lineTo(h * .1, -h * .5); x.lineTo(h * .4, -h * .2); x.lineTo(h * .4, h * .5); x.lineTo(-h * .4, h * .5); x.fill(); x.globalCompositeOperation = 'source-over'; x.fillStyle = '#000'; x.beginPath(); x.moveTo(h * .08, -h * .5); x.lineTo(h * .08, -h * .16); x.lineTo(h * .4, -h * .16); x.lineTo(h * .4, -h * .22); x.lineTo(h * .14, -h * .22); x.lineTo(h * .14, -h * .5); x.fill(); x.restore();
    text(x, 'VELLUM', cx + h * .45, cy, h, { track: .04, weight: 700 });
  },
  isoline(x: Ctx, cx: number, cy: number, h: number) { // contour rings
    x.save(); x.globalCompositeOperation = 'lighter'; x.strokeStyle = GREEN; x.lineWidth = h * .11; x.translate(cx - h * 2.1, cy);
    for (const r of [.5, .29]) { x.beginPath(); x.ellipse(0, 0, h * r * 1.15, h * r * .92, -.4, 0, 7); x.stroke(); } x.restore();
    text(x, 'ISOLINE', cx + h * .45, cy, h, { track: .05, weight: 700 });
  },
  grafit(x: Ctx, cx: number, cy: number, h: number) {
    x.save(); x.globalCompositeOperation = 'lighter'; x.fillStyle = GREEN; x.translate(cx - h * 1.95, cy);
    x.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; x.lineTo(Math.cos(a) * h * .52, Math.sin(a) * h * .52); } x.fill(); x.globalCompositeOperation = 'source-over'; x.fillStyle = '#000'; x.beginPath(); x.arc(0, 0, h * .2, 0, 7); x.fill(); x.restore();
    text(x, 'GRAFIT', cx + h * .4, cy, h, { track: .05 });
  },
};

export function createAtlas(width: number): CanvasTexture {
  const S = width / ATLAS.w, [c, x] = canvas(width, Math.round(ATLAS.h * S)); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  const lw = Math.max(0.0026, 1.35 / S);
  const add = (fn: () => void) => { x.save(); x.globalCompositeOperation = 'lighter'; fn(); x.restore(); };
  const lines = (paths: (() => void)[], w = lw, col = RED) => add(() => { x.strokeStyle = col; x.lineWidth = w; x.lineJoin = 'round'; for (const p of paths) { x.beginPath(); p(); x.stroke(); } });
  const bolts = (pts: [number, number][]) => add(() => { for (const [a, b] of pts) { x.fillStyle = '#500'; x.beginPath(); x.arc(a, b, .0052, 0, 7); x.fill(); x.strokeStyle = '#c00'; x.lineWidth = Math.max(.0013, .7 / S); x.beginPath(); x.arc(a, b, .0052, 0, 7); x.stroke(); x.fillStyle = '#a00'; x.beginPath(); x.arc(a, b, .0016, 0, 7); x.fill(); } });
  const rr = (a: number, b: number, w: number, h: number, r: number) => x.roundRect(a, b, w, h, r);

  // ---------------------------------------------------------------- sides. local frame: X = xf, Y = -z
  for (const side of [0, 1]) {
    // metre frame of the panel lines: mirrored on the right so that both flanks match
    x.setTransform(side ? -S : S, 0, 0, S, side ? 4.15 * S : 1.25 * S, (side + 1) * S);
    lines([
      () => { x.moveTo(-.615, -.10); x.lineTo(-.575, -.24); x.lineTo(-.60, -.46); },                              // nose joint
      () => { x.moveTo(-.58, -.245); x.bezierCurveTo(-.1, -.31, .5, -.36, 1.08, -.40); },                          // vanity panel, runs back to the pod
      () => { x.moveTo(1.345, -.12); x.lineTo(1.375, -.64); },                                                   // pod front section
      () => { x.moveTo(2.36, -.548); x.bezierCurveTo(2.6, -.51, 2.9, -.465, 3.30, -.42); },                        // engine cover split
      () => { x.moveTo(2.10, -.98); x.bezierCurveTo(2.13, -.8, 2.13, -.7, 2.06, -.585); },                        // airbox joint
      () => { x.moveTo(3.215, -.10); x.lineTo(3.17, -.66); },                                                    // tail section
      () => rr(.64, -.50, .27, .115, .022),                                                                      // chassis access hatch
      () => rr(1.62, -.26, .22, .075, .02),
    ]);
    bolts([[-.595, -.18], [-.585, -.37], [-.35, -.262], [.0, -.302], [.35, -.332], [.66, -.485], [.89, -.485], [.66, -.40], [.89, -.40], [1.335, -.22], [1.352, -.50], [2.40, -.555], [2.72, -.505], [3.05, -.468], [2.145, -.86], [2.145, -.74], [3.19, -.30], [3.17, -.52], [1.64, -.2225], [1.82, -.2225]]);
    // cooling gills on the shoulder of the engine cover
    add(() => { x.fillStyle = BLUE; for (let i = 0; i < 7; i++) { const a = 2.60 + i * .052, b = -.455 + i * .0085; x.beginPath(); x.moveTo(a, b); x.lineTo(a + .012, b); x.lineTo(a + .034, b + .072); x.lineTo(a + .022, b + .072); x.fill(); } });
    // text reads forwards on both flanks
    x.setTransform(S, 0, 0, S, 0, (side + 1) * S); const X = (xf: number) => side ? 4.15 - xf : xf + 1.25;
    text(x, 'DRAWING LAP', X(1.70), -.435, .092, { track: .02, skew: side ? .22 : -.22 });
    marks.isoline(x, X(.17), -.412, .042); marks.kerf(x, X(-.32), -.292, .036);
    text(x, 'TESTED ON PAPER', X(2.02), -.300, .020, { track: .10, weight: 700 });
    // service marks by the roll hoop and the tow point
    add(() => { x.strokeStyle = GREEN; x.lineWidth = .0045; const q = X(1.98); x.beginPath(); x.arc(q, -.655, .018, 0, 7); x.stroke(); }); text(x, 'E', X(1.98), -.655, .018);
    x.save(); add(() => { x.fillStyle = GREEN; const q = X(2.21), d = side ? -1 : 1; x.beginPath(); x.moveTo(q - .016 * d, -.875); x.lineTo(q + .016 * d, -.86); x.lineTo(q - .016 * d, -.845); x.fill(); }); x.restore();
  }
  // ---------------------------------------------------------------- top. X = xf, Y = y (left)
  x.setTransform(S, 0, 0, S, 1.25 * S, 2.75 * S);
  for (const m of [1, -1]) {
    lines([
      () => { x.moveTo(-.60, 0); x.quadraticCurveTo(-.615, m * .08, -.585, m * .16); },
      () => { x.moveTo(1.375, m * .24); x.lineTo(1.375, m * .72); },
      () => { x.moveTo(.47, 0); x.lineTo(.47, m * .115); x.lineTo(.96, m * .165); x.lineTo(.96, 0); },
    ]);
    bolts([[-.595, m * .055], [.50, m * .095], [.72, m * .118], [.93, m * .140], [.93, m * .05], [1.36, m * .33], [1.36, m * .47], [1.36, m * .61]]);
    // louvres on the pod tops
    add(() => { x.fillStyle = BLUE; for (let i = 0; i < 9; i++) { const a = 1.96 + i * .050, o = .575 - i * .0145, w = .150 - i * .006; x.beginPath(); x.moveTo(a, m * o); x.lineTo(a + .011, m * o); x.lineTo(a + .033, m * (o - w)); x.lineTo(a + .022, m * (o - w)); x.fill(); } });
  }
  // words along the pods, read from behind the car
  for (const m of [1, -1]) { x.setTransform(0, -S, S, 0, (1.25 + 1.62) * S, (2.75 + m * .485) * S); marks.vellum(x, 0, 0, .036); }
  x.setTransform(0, S, -S, 0, (1.25 - .16) * S, 2.75 * S); marks.kerf(x, 0, 0, .026);      // nose, read from the front
  // ---------------------------------------------------------------- wings
  x.setTransform(S, 0, 0, S, 0, 3.5 * S);
  text(x, 'DRAWING LAP', .573, .066, .080, { w: .70, track: .05 });
  marks.isoline(x, .30, .30, .062); marks.vellum(x, .84, .30, .062);
  for (const [a, d] of [[1.20, 1], [1.85, -1]] as const) { // rear endplates
    x.save(); x.beginPath(); x.rect(a, 0, .58, .5); x.clip();
    add(() => { x.fillStyle = GREEN; x.beginPath(); const q = (u: number) => d > 0 ? a + u : a + .58 - u; x.moveTo(q(.40), .0); x.lineTo(q(.58), .0); x.lineTo(q(.58), .5); x.lineTo(q(.34), .5); x.fill(); }); // rear third in graphite
    text(x, 'GRAFIT', d > 0 ? a + .205 : a + .375, .105, .050, { track: .04 }); text(x, 'DRAWN BY HAND  DRIVEN FLAT OUT', d > 0 ? a + .205 : a + .375, .158, .0085, { track: .08, weight: 700 }); x.restore();
  }
  for (const [a, d] of [[2.50, 1], [3.10, -1]] as const) { marks.kerf(x, a + (d > 0 ? .33 : .21), .078, .040); }
  const t = new CanvasTexture(c); t.colorSpace = NoColorSpace; t.anisotropy = 8; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.wrapS = t.wrapT = ClampToEdgeWrapping; return t;
}

/** One strip per sidewall: upper half sharp lettering, lower half its average around the tyre, for a spinning wheel. */
export function createTyreTexture(width: number): CanvasTexture {
  const H = 256, [c, x] = canvas(width, H * 2), k = width / 2048; x.fillStyle = '#000'; x.fillRect(0, 0, width, H * 2);
  x.fillStyle = '#fff'; const Y = (v: number) => H * (1 - v);
  const word = (s: string, u: number, v: number, h: number, weight = 800, track = 0) => { x.save(); x.translate(u * width, Y(v)); x.scale(k, 1); const g = h * H / 70; x.scale(g * 1.18 * (0.88 * 2048 / 1884) / (H / 121.5) * 1, g); x.font = `${weight} 100px ${FONT}`; x.textBaseline = 'alphabetic'; let w = -track; for (const ch of s) w += x.measureText(ch).width + track; let p = -w / 2; for (const ch of s) { x.fillText(ch, p, 35); p += x.measureText(ch).width + track; } x.restore(); };
  for (const u of [.25, .75]) word('GRAFIT', u, .52, .30, 800, 12);
  for (const u of [0, .5, 1]) word('SOFT 6B', u, .52, .17, 700, 9);
  x.globalAlpha = .55; for (const u of [.125, .375, .625, .875]) word('305/720-18  SLICK  ROTATION', u, .30, .05, 600, 6); x.globalAlpha = 1;
  for (const [a, b] of [[.0, .115], [.385, .5], [.5, .615], [.885, 1]]) { x.fillRect(a * width, Y(.735), (b - a) * width, H * .030); } // broken compound band
  x.fillRect(.14 * width, Y(.735), .22 * width, H * .030); x.fillRect(.64 * width, Y(.735), .22 * width, H * .030);
  x.globalAlpha = .28; for (let i = 0; i < 180; i++) x.fillRect((i + .3) / 180 * width, Y(.13), 2 * k, H * .05); x.globalAlpha = 1; // moulded ribs by the bead
  const d = x.getImageData(0, 0, width, H).data; for (let y = 0; y < H; y++) { let s = 0; for (let i = 0; i < width; i++) s += d[(y * width + i) * 4]; const g = Math.round(s / width); x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect(0, H + y, width, 1); }
  const t = new CanvasTexture(c); t.colorSpace = NoColorSpace; t.wrapS = RepeatWrapping; t.anisotropy = 8; return t;
}

/** Left half: race number. Right half: driver code above, blank below. */
export function createNumberTexture(num: number, code: string): CanvasTexture {
  const [c, x] = canvas(512, 256); x.fillStyle = '#000'; x.fillRect(0, 0, 512, 256); const s = String(num);
  x.save(); x.beginPath(); x.rect(0, 0, 256, 256); x.clip(); text(x, s, 128, 128, 196, { w: s.length > 1 ? 224 : undefined, col: '#fff', track: .0 }); x.restore();
  text(x, code.slice(0, 3).toUpperCase(), 384, 64, 84, { col: '#fff', track: .06, w: 210 });
  const t = new CanvasTexture(c); t.colorSpace = NoColorSpace; t.anisotropy = 8; return t;
}

/** Soft occlusion that keeps the car planted where the sun shadow cannot: between floor and road. */
export function createContactTexture(): CanvasTexture {
  const [c, x] = canvas(128, 320), P = 58, X = (y: number) => 64 + y * P, Y = (z: number) => 160 - z * P; // metres to pixels, nose up
  const box = (x0: number, x1: number, z0: number, z1: number, a: number, blur: number) => { x.filter = `blur(${blur}px)`; x.fillStyle = `rgba(0,0,0,${a})`; x.fillRect(X(x0), Y(z1), (x1 - x0) * P, (z1 - z0) * P); };
  box(-.62, .62, -1.95, 1.0, .75, 9); box(-.18, .18, .8, 2.7, .30, 8); box(-.85, .85, 2.25, 2.85, .35, 7);
  for (const s of [-1, 1]) { box(s * .80 - .16, s * .80 + .16, 1.53, 1.87, .85, 5); box(s * .762 - .21, s * .762 + .21, -1.88, -1.52, .9, 5); box(s * .80 - .13, s * .80 + .13, 1.62, 1.78, 1, 2.5); box(s * .762 - .18, s * .762 + .18, -1.78, -1.62, 1, 2.5); }
  const t = new CanvasTexture(c); t.colorSpace = NoColorSpace; return t;
}

/** Live display of the player's steering wheel. */
export class WheelDisplay {
  readonly texture: CanvasTexture; private x: Ctx; private next = -1; private last = '';
  constructor() { const [c, x] = canvas(528, 312); this.x = x; this.texture = new CanvasTexture(c); this.texture.colorSpace = SRGBColorSpace; this.texture.anisotropy = 8; this.texture.generateMipmaps = true; }
  update(v: CarView, time: number): void {
    if (time < this.next && this.next - time < 1) return; this.next = time + 1 / 20;
    const kmh = Math.round(Math.abs(v.speed) * 3.6), rpm = Math.round(v.rpm / 50) * 50, lit = Math.max(0, Math.min(15, Math.round((v.rpm - 8200) / (11900 - 8200) * 15))), flash = v.rpm > 11850 && Math.floor(time * 12) % 2 === 0;
    const gear = v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear), key = `${kmh}|${rpm}|${gear}|${lit}|${flash}|${Math.round(v.throttle * 20)}|${Math.round(v.brake * 20)}`; if (key === this.last) return; this.last = key;
    const x = this.x; x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#050607'; x.fillRect(0, 0, 528, 312);
    for (let i = 0; i < 15; i++) { const on = flash ? false : i < lit; x.fillStyle = on ? (i < 5 ? '#24d366' : i < 10 ? '#ff2b22' : '#3b6bff') : '#1b1e22'; x.beginPath(); x.arc(28 + i * 33.7, 24, 11, 0, 7); x.fill(); }
    x.fillStyle = '#0d1013'; x.fillRect(10, 48, 508, 254); x.textBaseline = 'alphabetic';
    const T = (s: string, px: number, py: number, size: number, col: string, al: CanvasTextAlign = 'center', w = 700) => { x.font = `${w} ${size}px ${FONT}`; x.fillStyle = col; x.textAlign = al; x.fillText(s, px, py); };
    T(gear, 264, 238, 224, '#f4f6f2', 'center', 800);
    T(String(kmh), 96, 158, 98, '#f4f6f2'); T('KM/H', 96, 190, 28, '#8f979e', 'center', 600); T(String(rpm), 432, 158, 78, '#ffc61a'); T('RPM', 432, 190, 28, '#8f979e', 'center', 600);
    const bar = (px: number, k: number, col: string, l: string) => { x.fillStyle = '#23272c'; x.fillRect(px, 214, 150, 22); x.fillStyle = col; x.fillRect(px, 214, 150 * Math.max(0, Math.min(1, k)), 22); T(l, px + 75, 272, 28, '#8f979e', 'center', 600); };
    bar(22, v.brake, '#ff3b30', 'BRAKE'); bar(356, v.throttle, '#24d366', 'POWER');
    if (v.tow > .08) { x.fillStyle = '#ffc61a'; x.fillRect(206, 258, 116, 34); T('TOW', 264, 286, 32, '#0d1013'); }
    this.texture.needsUpdate = true;
  }
  dispose() { this.texture.dispose(); }
}

/** Re-run `draw` once the display face is available, so the first frame never waits for a font. */
export function whenFontReady(redraw: () => void): void {
  const f = (document as Document & { fonts?: FontFaceSet }).fonts; if (!f?.load) return;
  f.load('800 100px "Sofia Sans Extra Condensed"').then(r => { if (r.length) redraw(); }).catch(() => {});
}

// ---------------------------------------------------------------- colour schemes
export interface Scheme { c0: Color; c1: Color; ink0: Color; ink1: Color; pattern: number; tcam: Color }
export function scheme(colour: string, num: number, isPlayer: boolean): Scheme {
  const C = (s: string) => new Color(s), graphite = C('#1c1e22'), white = C('#e6e7e2');
  if (isPlayer) return { c0: C('#e9eae6'), c1: C('#c81218'), ink0: graphite, ink1: C('#f3f3ef'), pattern: 0, tcam: C('#15161a') };
  // paint in full sun reads about a stop brighter than the swatch, so the pigment is laid down darker
  const c0 = C(colour), hsl = { h: 0, s: 0, l: 0 }; c0.getHSL(hsl); const L = 0.2126 * c0.r + 0.7152 * c0.g + 0.0722 * c0.b, light = L > 0.28; c0.multiplyScalar(light ? (hsl.s > .4 ? 0.80 : 0.50) : 0.62);
  // the second colour stays in the family: pale on dark cars, graphite on light ones
  const c1 = light ? C('#23262b') : new Color().setHSL(hsl.h, Math.min(.30, hsl.s * .5), .74);
  return { c0, c1, ink0: light ? graphite : white, ink1: light ? white : graphite, pattern: num % 4, tcam: C(num % 2 ? '#ffc61a' : '#15161a') };
}
