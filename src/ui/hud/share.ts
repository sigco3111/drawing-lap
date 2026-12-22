// The share card: paper on one side, a real race frame on the other, one red line across both.
import type { PathSample, Track, Vec2 } from '../../contracts';
import { FONTS, loadFonts } from './dom';
import { drawGraphite, drawMarks, fitLine, roadHalf, worldFit, type Box } from './drawing';
import { fmtKm, fmtLap, plural } from './format';
import { drawMark } from '../mark';
import { grain, INK, paintPaper, Pencil } from './pencil';

export type CardFormat = 'wide' | 'tall';
/** Size of the race frame to capture for each card, in px. */
export const SHARE_FRAME: Record<CardFormat, { w: number; h: number }> = { wide: { w: 928, h: 900 }, tall: { w: 1080, h: 630 } };
export const CARD_SIZE: Record<CardFormat, { w: number; h: number }> = { wide: { w: 1600, h: 900 }, tall: { w: 1080, h: 1350 } };
/** A point of the driven line in the frame: 0..1 across and down, and how many frame heights one metre covers there. */
export interface RoadPoint { x: number; y: number; m: number }
/** road runs from the edge of the frame to the car. Leave it out and the red line stops at the paper's edge. */
export interface ShareFrame { image: Blob | CanvasImageSource; road?: RoadPoint[] }
export interface CardOptions { track: Track; path: readonly PathSample[]; bestLap: number; pos: number; cars: number; frame: ShareFrame | null; format: CardFormat; site?: string }

/** Index of the hardest cornering moment on a lap: the frame worth keeping. */
export function pickShareMoment(path: readonly PathSample[]): number {
  const n = path.length; if (!n) return 0; let best = -1, bi = n >> 1; const t0 = path[0].t, t1 = path[n - 1].t, edge = Math.min(3, (t1 - t0) * .1);
  let a = 0, b = 0, sum = 0;
  for (let i = 0; i < n; i++) {                                              // mean over +/-0.25 s, so a kerb strike does not win
    while (b < n && path[b].t <= path[i].t + .25) sum += Math.abs(path[b++].latG); while (path[a].t < path[i].t - .25) sum -= Math.abs(path[a++].latG);
    if (path[i].t < t0 + edge || path[i].t > t1 - edge) continue; const g = sum / (b - a); if (g > best) { best = g; bi = i; }
  }
  return bi;
}
export interface CameraPose { pos: [number, number, number]; target: [number, number, number]; fov: number }
/** A camera low on the car's right, behind it, so the line it has driven leaves the frame on the paper's side. */
export function shareCamera(s: PathSample, format: CardFormat): CameraPose {
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = -fz, rz = fx;        // forward and right
  const [b, r, up, ahead, side, tu, fov] = format === 'wide' ? [6, 5.7, 1.8, -1, .1, .35, 48] : [8.6, 2.2, 2.5, .6, .1, .2, 38];
  return { pos: [s.x - fx * b + rx * r, s.y + up, s.z - fz * b + rz * r], target: [s.x + fx * ahead + rx * side, s.y + tu, s.z + fz * ahead + rz * side], fov };
}
/** Projects the line behind the car into a frame. `camera` is a three.js PerspectiveCamera with updated matrices. */
export function projectRoad(camera: { matrixWorldInverse: { elements: ArrayLike<number> }; projectionMatrix: { elements: ArrayLike<number> } }, path: readonly PathSample[], index: number, o: { skip?: number; maxBack?: number; yOffset?: number } = {}): RoadPoint[] {
  const v = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements, out: RoadPoint[] = [], skip = o.skip ?? 2.1, maxBack = o.maxBack ?? 160, yo = (o.yOffset ?? 0) + .02;
  const proj = (x: number, y: number, z: number): RoadPoint | null => {
    const vz = v[2] * x + v[6] * y + v[10] * z + v[14]; if (vz > -.3) return null; const vx = v[0] * x + v[4] * y + v[8] * z + v[12], vy = v[1] * x + v[5] * y + v[9] * z + v[13];
    return { x: .5 + .5 * (p[0] * vx + p[8] * vz) / -vz, y: .5 - .5 * (p[5] * vy + p[9] * vz) / -vz, m: .5 * p[5] / -vz };
  };
  let dist = 0, last: RoadPoint | null = null;
  for (let i = index; i > 0 && dist < maxBack; i--) {
    const a = path[i], b = path[i - 1], L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L / .2)); if (L > 60) break;
    for (let j = 0; j < n; j++) {
      const u = j / n; dist += L / n; if (dist < skip) continue; const q = proj(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u + yo, a.z + (b.z - a.z) * u);
      if (!q) return out.reverse(); out.push(q); if (last && (q.x < -.02 || q.x > 1.02 || q.y > 1.02 || q.y < 0)) return out.reverse(); last = q;
    }
  }
  return out.reverse();
}

export interface ShareCamera { position: { x: number; y: number; z: number; set(x: number, y: number, z: number): unknown }; quaternion: { x: number; y: number; z: number; w: number; set(x: number, y: number, z: number, w: number): unknown }; fov: number; aspect: number; near: number;
  lookAt(x: number, y: number, z: number): void; updateProjectionMatrix(): void; updateMatrixWorld(force?: boolean): void; matrixWorldInverse: { elements: ArrayLike<number> }; projectionMatrix: { elements: ArrayLike<number> } }
/**
 * Takes the picture for a card: poses the car at its hardest corner, points the camera, captures, projects the line behind the car, and puts the camera back.
 * `pose` must move everything the frame needs to that sample (player view, car model, shadow target). Call while the race is frozen behind the results sheet.
 */
export async function takeShareFrame(o: { camera: ShareCamera; capture(w: number, h: number): Promise<Blob>; path: readonly PathSample[]; format: CardFormat; pose(s: PathSample, index: number): void; restore?(): void }): Promise<ShareFrame | null> {
  const { camera: c, path, format } = o; if (path.length < 30) return null;
  const i = pickShareMoment(path), s = path[i], v = shareCamera(s, format), f = SHARE_FRAME[format], p = c.position, q = c.quaternion, was = [p.x, p.y, p.z, q.x, q.y, q.z, q.w, c.fov, c.aspect, c.near];
  try {
    o.pose(s, i); p.set(...v.pos); c.lookAt(...v.target); c.fov = v.fov; c.near = .3; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
    const shot = o.capture(f.w, f.h);                                          // the pipeline draws synchronously and only encodes later
    c.aspect = f.w / f.h; c.updateProjectionMatrix(); const road = projectRoad(c, path, i);
    p.set(was[0], was[1], was[2]); q.set(was[3], was[4], was[5], was[6]); c.fov = was[7]; c.aspect = was[8]; c.near = was[9]; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
    return { image: await shot, road };
  } finally { o.restore?.(); }
}

const bmp = async (i: Blob | CanvasImageSource): Promise<CanvasImageSource> => i instanceof Blob ? createImageBitmap(i) : i;
const size = (i: any): [number, number] => [i.naturalWidth || i.videoWidth || i.width, i.naturalHeight || i.videoHeight || i.height];

/** Where the driven line leaves the drawing: far towards the photograph and already heading that way. */
function departure(p: Vec2[], dir: Vec2, target: Vec2): number {
  let best = -Infinity, bi = 0, lo = Infinity, hi = -Infinity; const n = p.length; for (const q of p) { const a = q[0] * dir[0] + q[1] * dir[1]; lo = Math.min(lo, a); hi = Math.max(hi, a); }
  for (let i = 0; i < n; i++) {
    const a = p[(i - 2 + n) % n], b = p[(i + 2) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l;
    const ex = target[0] - p[i][0], ey = target[1] - p[i][1], el = Math.hypot(ex, ey) || 1;
    const s = 1.5 * ((p[i][0] * dir[0] + p[i][1] * dir[1]) - lo) / (hi - lo || 1) + .9 * (tx * ex + ty * ey) / el; if (s > best) { best = s; bi = i; }
  }
  return bi;
}
function hermite(a: Vec2, ta: Vec2, b: Vec2, tb: Vec2, n = 80): Vec2[] {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) * .95, o: Vec2[] = [];
  for (let i = 0; i <= n; i++) { const t = i / n, t2 = t * t, t3 = t2 * t, h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = 1 - h0, h3 = t3 - t2; o.push([h0 * a[0] + h1 * ta[0] * L + h2 * b[0] + h3 * tb[0] * L, h0 * a[1] + h1 * ta[1] * L + h2 * b[1] + h3 * tb[1] * L]); }
  return o;
}
/** Half-width of the red line where it leaves the paper. It swells towards the edge and then thins with distance on the road. */
const EDGE = 8.5;
const unit = (a: Vec2, b: Vec2): Vec2 => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };

export async function renderShareCard(o: CardOptions): Promise<Blob> {
  await loadFonts(); const { w: W, h: H } = CARD_SIZE[o.format], c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d')!;
  const wide = o.format === 'wide', img = o.frame ? await bmp(o.frame.image) : null, t = o.track, E = wide ? 672 : 630;         // E: the paper's edge
  // the photograph, cover-fitted, then the sheet laid over it
  const F: Box = wide ? { x: E, y: 0, w: W - E, h: H } : { x: 0, y: 0, w: W, h: E }; let iw = 1, ih = 1, k = 1, ix = 0, iy = 0;
  if (img) { [iw, ih] = size(img); k = Math.max(F.w / iw, F.h / ih); ix = F.x + (F.w - iw * k) / 2; iy = F.y + (F.h - ih * k) / 2; g.imageSmoothingQuality = 'high'; g.save(); g.beginPath(); g.rect(F.x, F.y, F.w, F.h); g.clip(); g.drawImage(img, ix, iy, iw * k, ih * k); g.restore(); }
  const P: Box = !img ? { x: 0, y: 0, w: W, h: H } : wide ? { x: 0, y: 0, w: E, h: H } : { x: 0, y: E, w: W, h: H - E };
  if (img) { g.save(); g.shadowColor = 'rgb(0 0 0 / .5)'; g.shadowBlur = 34; if (wide) g.shadowOffsetX = 8; else g.shadowOffsetY = -6; g.fillStyle = INK.sheet; g.fillRect(P.x, P.y, P.w, P.h); g.restore(); }
  paintPaper(g, P.x, P.y, P.w, P.h, 1.25);

  // ---- drawing
  const box: Box = img ? wide ? { x: 92, y: 240, w: 470, h: 350 } : { x: 90, y: E + 92, w: 900, h: 300 } : wide ? { x: 700, y: 90, w: 820, h: 720 } : { x: 100, y: 110, w: 880, h: 760 };
  const f = fitLine(t.sheetLine, box), half = Math.max(3.4, roadHalf(t.sheet, f, 1.7)); drawGraphite(g, t.sheetLine, f, half, .74);

  const wf = worldFit(t.sheet, f), red = new Pencil(g, INK.red, 5, .6), loop: Vec2[] = o.path.map(s => [s.x * wf.k + wf.ox, s.z * wf.k + wf.oy]), n = loop.length;
  const road = (img && o.frame?.road || []).map(q => ({ x: ix + q.x * iw * k, y: iy + q.y * ih * k, m: q.m * ih * k }));
  if (!img || n < 24) { for (const p of loop) red.to(p[0], p[1], half * .7, .92); if (n) red.to(loop[0][0], loop[0][1], half * .7, .92); }
  else {
    // the road's end of the line: keep only what is inside the photograph
    let r = road; let j = r.length - 1; while (j > 0 && (wide ? r[j - 1].x >= E : r[j - 1].y <= E)) j--; r = r.slice(Math.max(0, j));
    const has = r.length > 6, dir: Vec2 = wide ? [1, 0] : [0, -1];
    const land: Vec2 = has ? [r[0].x, r[0].y] : wide ? [E + 4, H * .74] : [W * .5, E - 4];
    const edge: Vec2 = wide ? [E, Math.min(H - 60, Math.max(120, land[1]))] : [Math.min(W - 60, Math.max(60, land[0])), E];
    const d = departure(loop, dir, edge), a = loop[d], ta = unit(loop[(d - 2 + n) % n], loop[(d + 2) % n]), tb = has ? unit([r[0].x, r[0].y], [r[Math.min(6, r.length - 1)].x, r[Math.min(6, r.length - 1)].y]) : dir;
    // two thirds of a lap leading up to the departure, pressing harder as it goes, then off the drawing
    const lead = Math.round(n * .68), body: Vec2[] = []; for (let i = lead; i >= 0; i--) body.push(loop[(d - i + n) % n]);
    body.forEach((p, i) => { const u = Math.min(1, i / (body.length * .35)); red.to(p[0], p[1], half * (.35 + .35 * u), .45 + .47 * u); });
    const off = hermite(a, ta, land, tb); g.save(); g.beginPath(); g.rect(P.x, P.y, P.w, P.h); g.clip(); off.forEach((p, i) => red.to(p[0], p[1], half * .7 + (EDGE - half * .7) * (i / off.length) ** 2, .94)); g.restore();
    if (has) ribbon(g, [...off.filter(p => wide ? p[0] > E - 2 : p[1] < E + 2).map(p => ({ x: p[0], y: p[1], m: r[0].m })), ...r], EDGE, F);
  }
  drawMarks(g, t, f, 1.35, FONTS, { corners: true, sectors: false });
  // a cut edge: a hairline of light on the sheet
  if (img) { g.fillStyle = 'rgb(255 255 255 / .8)'; if (wide) g.fillRect(E - 1, 0, 1, H); else g.fillRect(0, E, W, 1); }

  // ---- print
  g.fillStyle = INK.graphite; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; const m = 56, text = (s: string, x: number, y: number, font: string, ls = '0px') => { g.font = font; (g as any).letterSpacing = ls; g.fillText(s, x, y); (g as any).letterSpacing = '0px'; };
  const fitted = (s: string, max: number, px: number, wgt: number) => { let q = px; do { g.font = `${wgt} ${q}px ${FONTS.print}`; q -= 2; } while (g.measureText(s).width > max && q > 30); return `${wgt} ${q + 2}px ${FONTS.print}`; };
  const info = `${fmtKm(t.length)}, 코너 ${t.corners.length}개`, has = o.bestLap > 0, lapInfo = o.cars > 1 ? `최고 랩 · ${o.cars}대 중 ${o.pos}위` : '최고 랩';
  if (wide) {
    text(t.name, m, 122, fitted(t.name, img ? 560 : 580, 88, 800), '-1px'); text(info, m, 166, `650 32px ${FONTS.print}`);
    if (has) { text(lapInfo, m, 676, `650 32px ${FONTS.print}`); text(fmtLap(o.bestLap), m - 3, 778, `800 120px ${FONTS.print}`, '-1px'); }
    const mw = drawMark(g, m, 856, 36); if (o.site) { g.fillStyle = INK.graphite2; text(o.site, m + mw + 20, 856, `400 22px ${FONTS.draft}`); }
  } else {
    const y = H - 172; text(t.name, m, y, fitted(t.name, has ? 540 : 960, 88, 800), '-1px'); text(info, m, y + 46, `650 34px ${FONTS.print}`);
    if (has) { g.textAlign = 'right'; text(fmtLap(o.bestLap), W - m, y, `800 120px ${FONTS.print}`, '-1px'); text(lapInfo, W - m, y + 46, `650 34px ${FONTS.print}`); g.textAlign = 'left'; }
    drawMark(g, m, H - 48, 44); if (o.site) { g.fillStyle = INK.graphite2; g.textAlign = 'right'; text(o.site, W - m, H - 48, `650 32px ${FONTS.print}`); }
  }
  if (img && 'close' in (img as any) && o.frame!.image instanceof Blob) (img as ImageBitmap).close();
  return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('toBlob failed')), 'image/png'));
}

/** Red pencil on the road: perspective width, broken up by the same paper tooth so it reads as one line. */
function ribbon(g: CanvasRenderingContext2D, r: { x: number; y: number; m: number }[], paperHalf: number, F: Box): void {
  const W = Math.ceil(F.w), H = Math.ceil(F.h), c = document.createElement('canvas'); c.width = W; c.height = H; const q = c.getContext('2d')!, L: Vec2[] = [], R: Vec2[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[Math.max(0, i - 1)], b = r[Math.min(r.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
    const w = Math.max(2, paperHalf * Math.min(1.15, r[i].m / r[0].m));
    L.push([r[i].x - F.x + nx * w, r[i].y - F.y + ny * w]); R.push([r[i].x - F.x - nx * w, r[i].y - F.y - ny * w]);
  }
  q.fillStyle = INK.red; q.beginPath(); L.forEach((p, i) => i ? q.lineTo(p[0], p[1]) : q.moveTo(p[0], p[1])); for (let i = R.length - 1; i >= 0; i--) q.lineTo(R[i][0], R[i][1]); q.closePath(); q.fill();
  const d = q.getImageData(0, 0, W, H), gr = grain(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4 + 3; if (d.data[i]) d.data[i] *= Math.min(.95, 1.5 - gr[(y & 511) * 512 + (x & 511)] * 1.15); }
  q.putImageData(d, 0, 0);
  const z = r[r.length - 1], y0 = r[Math.max(0, r.length - 6)], fade = q.createLinearGradient(y0.x - F.x, y0.y - F.y, z.x - F.x, z.y - F.y); fade.addColorStop(0, 'rgb(0 0 0 / 0)'); fade.addColorStop(1, 'rgb(0 0 0 / .55)');
  q.globalCompositeOperation = 'destination-out'; q.fillStyle = fade; q.fillRect(0, 0, W, H); g.drawImage(c, F.x, F.y);
}
