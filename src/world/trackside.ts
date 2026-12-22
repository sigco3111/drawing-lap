// Start gantry, pit complex, grandstands and crowd, boards, marshal posts, camera towers, flags, painted grid.
import { CanvasTexture, Color, DoubleSide, InstancedBufferAttribute, InstancedMesh, CircleGeometry, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3, type Material, type WebGLRenderer } from 'three';
import type { Quality } from '../contracts';
import { applyReveal } from '../render/reveal';
import type { BridgeSign } from './barriers';
import { buildDressing } from './dressing';
import type { Field } from './field';
import { at, Chunks, frame, Geo, shift, skin, tint, type Frame, type V3 } from './geo';
import { mend, Pat, patch, type Shared } from './materials';
import type { Block } from './shade';
import { buildPeople, type Person } from './people';
import { fbm, hash2, lerp, mod, rng, ss } from './util';

// ------------------------------------------------------------------ signs: one atlas, one material
const BRANDS = [['Quillmark', '#f2f0ea', '#1d2b3f'], ['Fennick & Rowe', '#20493e', '#ece7d8'], ['Ostermoor', '#e9e4d6', '#a3271f'], ['Palloway', '#16181c', '#e7e4dc']] as const; // invented names
const AW = 1024, AH = 1024; type Rect = [number, number, number, number];
const cellRect = (x: number, y: number, w: number, h: number): Rect => [x / AW, 1 - (y + h) / AH, (x + w) / AW, 1 - y / AH];
export const SIGN = { brand: (k: number): Rect => cellRect(0, k * 128, 1024, 128), dist: (k: number): Rect => cellRect(k * 160, 640, 160, 160), title: cellRect(0, 512, 1024, 128) as Rect, num: (k: number): Rect => cellRect((k % 16) * 64, 800 + (k >> 4) * 64, 64, 64), blank: cellRect(980, 660, 20, 100) as Rect };
export function signTexture(name: string): CanvasTexture {
  const c = document.createElement('canvas'); c.width = AW; c.height = AH; const g = c.getContext('2d')!; g.fillStyle = '#e8e6df'; g.fillRect(0, 0, AW, AH); g.textAlign = 'center'; g.textBaseline = 'middle';
  const face = '"Sofia Sans Extra Condensed","Avenir Next Condensed","Arial Narrow",Arial,KoreanUI,sans-serif', fit = (t: string, w: number, px: number, wt = 700) => { do { g.font = `${wt} ${px}px ${face}`; px -= 2; } while (g.measureText(t).width > w && px > 10); };
  BRANDS.forEach(([t, bg, fg], k) => { g.fillStyle = bg; g.fillRect(0, k * 128, AW, 128); g.fillStyle = fg; fit(t, 880, 92); g.fillText(t, AW / 2, k * 128 + 70); });
  g.fillStyle = '#15171b'; g.fillRect(0, 512, AW, 128); g.fillStyle = '#f1f2ee'; fit(name || '드로잉 랩', 900, 96); g.fillText(name || '드로잉 랩', AW / 2, 582);
  ['150', '100', '50'].forEach((t, k) => { g.fillStyle = '#f1efe8'; g.fillRect(k * 160, 640, 160, 160); g.fillStyle = '#16181c'; fit(t, 140, 118, 800); g.fillText(t, k * 160 + 80, 726); });
  for (let k = 0; k < 32; k++) { const x = (k % 16) * 64, y = 800 + (k >> 4) * 64; g.fillStyle = '#16181c'; g.fillRect(x, y, 64, 64); g.fillStyle = '#f1efe8'; fit(String(k), 54, 54, 800); g.fillText(String(k), x + 32, y + 36); }
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 8; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; return t;
}
export function signMaterial(u: Shared, map: CanvasTexture) { return patch(new MeshStandardMaterial({ map, roughness: .55, side: DoubleSide }), 'sign', u, { fPars: 'vec4 nz(vec2 p){ return texture2D(tNoise,p); }', surface: 'vec4 dt = nz(vec2(vWP.x+vWP.z,vWP.y)*.23); diffuseColor.rgb *= .8+.3*dt.r; wsRough = .5+.2*dt.g;' }); }
/** Upright panel from a to b (left to right as read), h tall. */
const panel = (G: Geo, a: V3, b: V3, h: number, r: Rect) => G.quad(a, b, [b[0], b[1] + h, b[2]], [a[0], a[1] + h, a[2]], skin('#ffffff', .55), r[0], r[1], r[2], r[3]);

/** Debris fence: woven wire that thins to an even tint with distance instead of shimmering. */
export function fenceMaterial(u: Shared) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!; g.clearRect(0, 0, 256, 256); g.strokeStyle = '#b9bdbd'; g.lineWidth = 4; for (let q = -256; q <= 512; q += 64) { g.beginPath(); g.moveTo(q, 0); g.lineTo(q + 256, 256); g.moveTo(q, 256); g.lineTo(q + 256, 0); g.stroke(); }
  const t = new CanvasTexture(c); t.wrapS = t.wrapT = 1000; t.anisotropy = 8; t.colorSpace = SRGBColorSpace;
  const m = patch(new MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, side: DoubleSide, roughness: .5, metalness: .6 }), 'fence', u, { surface: 'diffuseColor.rgb = vec3(.24,.25,.25); wsMetal=.5; wsRough=.55; diffuseColor.a *= mix(.8,.42,smoothstep(8.,60.,wsDist));' }); return { m, t };
}

export interface Lamps { mesh: InstancedMesh; set(n: number): void }
export interface Stand { sd: 0 | 1; i: number; len: number; rows: number; off: number; roof: boolean; from: number; to: number }
/** Where the grandstands go: facing the start, then outside the biggest stops. */
export function planStands(f: Field, quality: Quality): Stand[] {
  const { N, track } = f, ds = track.ds, S = f.ground.surface, out: Stand[] = [], want = quality === 'low' ? 2 : 4;
  const seat = (sd: 0 | 1, ctr: number, lens: number[]): boolean => {
    for (const len of lens) for (const rows of [15, 9]) { // straight building beside a possibly curved road
      const h = Math.round(len / 2 / ds), i = mod(ctr, N), sg = sd ? 1 : -1, depth = rows * .82 + 3, rx = -track.tz[i] * sg, rz = track.tx[i] * sg; let off = f.wall[sd][i] + 4, bad = false;
      for (let q = -h; q <= h && !bad; q += 2) { const k = mod(i + q, N); if (f.deck[k] || S.parapet[k]) bad = true; const n = f.wall[sd][k] + 3.4, x = f.px(k, n * sg) - track.x[i], z = f.pz(k, n * sg) - track.z[i]; off = Math.max(off, x * rx + z * rz); }
      if (bad || off > f.wall[sd][i] + 11) continue;
      for (const a of [-h, -h / 2, 0, h / 2, h]) for (const d of [0, depth]) { const x = track.x[i] + rx * (off + d) + track.tx[i] * a * ds, z = track.z[i] + rz * (off + d) + track.tz[i] * a * ds; if (f.outside(x, z) < 2.8 || f.height(x, z) < f.sea + 1) bad = true; }
      const p = f.pit; if (p && sd === (p.side > 0 ? 1 : 0)) { const c = i > N / 2 ? i - N : i; if (c + h > p.from - 6 && c - h < p.to + 6) bad = true; }
      if (bad || out.some(o => Math.hypot(track.x[o.i] - track.x[i], track.z[o.i] - track.z[i]) < (o.len + len) / 2 + 14 && o.sd === sd)) continue;
      out.push({ sd, i, len, rows, off, roof: rows > 10, from: i - h, to: i + h }); return true;
    } return false;
  };
  const opp: 0 | 1 = f.pit ? (f.pit.side > 0 ? 0 : 1) : 1; seat(opp, Math.round(-16 / ds), [96, 64, 44]) || seat(opp ? 0 : 1, Math.round(-16 / ds), [64, 44]);
  const drop = track.corners.map(c => { const v = S.speed[mod(c.entry - Math.round(130 / ds), N)] - Math.min(S.speed[c.apex], S.speed[c.entry], S.speed[c.exit]); return { c, v }; }).sort((a, b) => b.v - a.v);
  for (const { c } of drop) { if (out.length >= want) break; const sd: 0 | 1 = c.dir > 0 ? 0 : 1, len = mod(c.exit - c.entry, N); seat(sd, c.entry - Math.round(22 / ds), [64, 44]) || seat(sd, c.exit + Math.round(30 / ds), [44]) || seat(sd, c.entry + (len >> 1), [44]) || seat(sd ? 0 : 1, c.exit + Math.round(40 / ds), [44]); }
  return out;
}

/** Is this place in a stand in the sun? Same roof, back and end walls as the ones built below. a = along, d = depth, h = height above the floor. */
function standSun(st: Stand, F: Frame, sun: Vector3, a: number, d: number, h: number): boolean {
  const sa = sun.x * F.f[0] + sun.z * F.f[2], sd = sun.x * F.r[0] + sun.z * F.r[2], sy = sun.y, dep = st.rows * .82, top = 1.5 + st.rows * .44;
  if (st.roof) { const t = (top + 3.2 - h) / sy, x = a + sa * t, z = d + sd * t; if (Math.abs(x) < st.len / 2 && z > 1 && z < dep + .6) return false; }
  if (sd > 0) { const t = (dep - d) / sd; if (h + sy * t < top + 1 && Math.abs(a + sa * t) < st.len / 2) return false; }
  const t = (Math.sign(sa) * st.len / 2 - a) / sa, z = d + sd * t; return !(z > 0 && z < dep && h + sy * t < 2.4 + z / .82 * .44);
}

export interface Trackside { signs: Chunks; lamps: Lamps; crowd: InstancedMesh | null; flags: InstancedMesh | null; blocks: Block[]; keepOut: { x: number; z: number; r: number }[]; towers: { pos: Vector3; s: number }[]; dispose(): void }
export function buildTrackside(f: Field, renderer: WebGLRenderer, u: Shared, props: Chunks, stands: Stand[], bridges: BridgeSign[], quality: Quality): Trackside {
  const { track, N } = f, ds = track.ds, S = f.ground.surface, low = quality === 'low', R = rng(track.seed * 17 + 3), P = { x: 0, y: 0, z: 0, yaw: 0 };
  const signs = new Chunks(track.length, 384), blocks: Block[] = [], keepOut: Trackside['keepOut'] = [], towers: Trackside['towers'] = [], poles: { p: V3; h: number; s: number; k: number }[] = [];
  const STEEL = skin('#8d9294', .5, .8, Pat.Steel), DARK = skin('#23262a', .6, .3), CONC = skin('#b3afa5', .92, 0, Pat.Concrete), WHITE = skin('#dedcd4', .7, 0, Pat.Render), ACC = skin(f.mood.accent, .65, 0, Pat.Render), GLASS = skin('#2a3a44', .08, .0, Pat.Glass), WOOD = skin('#9a8468', .85, 0, Pat.Wood);
  /** Frame at (s, offset beyond the barrier) on side sg, facing: f = along the lap, r = right. */
  const spot = (s: number, n: number): Frame => { f.ground.place(s, n, P); const y = f.height(P.x, P.z); return frame(P.x, Math.abs(n) < S.wallAt(s, n > 0 ? 1 : -1) ? P.y : y, P.z, Math.sin(P.yaw), Math.cos(P.yaw)); };

  // ---------------------------------------------------------------- start gantry with lamps
  const lampPos: Vector3[] = [], gs = 11; let face = 0;
  { const s = gs, G = props.at(s), c = spot(s, 0), wl = S.wallAt(s, -1) + .7, wr = S.wallAt(s, 1) + .7, H = 6.4, a = spot(s, -wl), b = spot(s, wr); face = P.yaw;
    const top = Math.max(a.o[1], b.o[1], c.o[1]) + H, C: Frame = { ...c, o: [c.o[0], top, c.o[2]] };
    for (const [e, sg] of [[a, -1], [b, 1]] as const) { for (const [p, q] of [[0, -.55], [0, .55], [.9 * sg, -.55], [.9 * sg, .55]]) G.bar(at(e, p, -.4, q), [at(e, p, 0, q)[0], top + 1.3, at(e, p, 0, q)[2]], .07, .07, STEEL, 6); const hh = top - e.o[1]; for (let k = 0; k < 5; k++) { const y0 = hh * k / 5, y1 = hh * (k + 1) / 5; G.bar(at(e, 0, y0, k % 2 ? -.55 : .55), at(e, 0, y1, k % 2 ? .55 : -.55), .03, .03, STEEL, 4); G.bar(at(e, 0, y0, k % 2 ? -.55 : .55), at(e, .9 * sg, y1, k % 2 ? -.55 : .55), .03, .03, STEEL, 4); } G.box(shift(e, .45 * sg, -.3, 0), 1.6, .55, 1.8, CONC); }
    for (const y of [0, 1.3]) for (const z of [-.55, .55]) G.bar(at(C, -wl, y, z), at(C, wr, y, z), .06, .06, STEEL, 6);
    const n = Math.round((wl + wr) / 1.4); for (let k = 0; k < n; k++) { const x0 = lerp(-wl, wr, k / n), x1 = lerp(-wl, wr, (k + 1) / n), up = k % 2; for (const z of [-.55, .55]) G.bar(at(C, x0, up ? 1.3 : 0, z), at(C, x1, up ? 0 : 1.3, z), .028, .028, STEEL, 4); G.bar(at(C, x0, 1.3, -.55), at(C, x0, 1.3, .55), .025, .025, STEEL, 4); }
    G.box(shift(C, 0, .1, 0), 9.24, 1.1, 1.42, DARK); panel(signs.at(s), at(C, -4.6, .12, -.72), at(C, 4.6, .12, -.72), 1.06, SIGN.title); panel(signs.at(s), at(C, 4.6, .12, .72), at(C, -4.6, .12, .72), 1.06, SIGN.title); // read from behind the grid, and from ahead
    // five housings, two lamps each, hung under the truss and facing the grid
    for (let k = 0; k < 5; k++) { const x = (2 - k) * .92, h = shift(C, -x, -1.34, -.45); G.box(h, .66, 1.24, .34, DARK); G.bar(at(h, 0, 1.2, 0), at(h, 0, 1.4, 0), .04, .04, STEEL, 5); for (const y of [.32, .9]) { const q = at(h, 0, y, -.19); lampPos.push(new Vector3(...q)); const vis = 7; for (let e = 0; e < vis; e++) { const t0 = Math.PI * e / vis, t1 = Math.PI * (e + 1) / vis, r = .25, V = (t: number, z: number): V3 => at(h, Math.cos(t) * r, y + Math.sin(t) * r, z); G.quad(V(t0, -.17), V(t1, -.17), V(t1, -.42), V(t0, -.42), DARK); } } }
    keepOut.push({ x: a.o[0], z: a.o[2], r: 5 }, { x: b.o[0], z: b.o[2], r: 5 }); }
  const lampGeo = new CircleGeometry(.215, 20); lampGeo.setAttribute('aS', new InstancedBufferAttribute(new Float32Array(10).fill(gs), 1));
  const lampMat = mend(applyReveal(new MeshBasicMaterial({ toneMapped: false, fog: false }))), lampMesh = new InstancedMesh(lampGeo, lampMat, 10), rot = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), face + Math.PI), M = new Matrix4(), one = new Vector3(1, 1, 1);
  lampPos.forEach((p, k) => lampMesh.setMatrixAt(k, M.compose(p, rot, one))); lampMesh.frustumCulled = false; lampMesh.matrixAutoUpdate = false; lampMesh.name = 'lamps';
  const on = new Color(26, 1.1, .5), off = new Color(.05, .006, .005), lamps: Lamps = { mesh: lampMesh, set(n) { for (let k = 0; k < 10; k++) lampMesh.setColorAt(k, (k >> 1) < n ? on : off); lampMesh.instanceColor!.needsUpdate = true; } }; lamps.set(0);

  // ---------------------------------------------------------------- painted start line and grid boxes
  { const paint = skin('#dad8d0', .55, 0, Pat.Render), mark = (s0: number, s1: number, n0: number, n1: number) => { const G = props.at((s0 + s1) / 2), c = Math.max(1, Math.round((n1 - n0) / 2)); for (let k = 0; k < c; k++) { const a = lerp(n0, n1, k / c), b = lerp(n0, n1, (k + 1) / c), q = (s: number, n: number): V3 => { f.ground.place(s, n, P); return [P.x, P.y + .007, P.z]; }; G.quad(q(s0, a), q(s0, b), q(s1, b), q(s1, a), paint, 0, 0, 1, 1); } };
    const hw = S.halfW(0); mark(-.25, .25, -hw + .1, hw - .1);
    for (const g of track.grid) { const s = g.s > track.length / 2 ? g.s - track.length : g.s, F = s + 3.15; mark(F, F + .16, g.n - 1.35, g.n + 1.35); mark(F - 1.1, F, g.n - 1.35, g.n - 1.19); mark(F - 1.1, F, g.n + 1.19, g.n + 1.35); } }

  // ---------------------------------------------------------------- pit complex
  if (f.pit) {
    const p = f.pit, sg = p.side, sd = sg > 0 ? 1 : 0, bay = 6, n0 = Math.max(...Array.from({ length: p.to - p.from }, (_, q) => f.wall[sd][mod(p.from + q, N)])) + p.apron, bays = Math.max(6, Math.min(26, Math.floor(((p.to - p.from - 10) * ds) / bay))), s0 = Math.max((p.from + 5) * ds, Math.min(34, (p.to - 5) * ds) - bays * bay), tower = bays - 3;
    // the floor follows the lap in one continuous line, bay edge to bay edge
    const floor = Array.from({ length: bays + 1 }, (_, k) => { f.ground.place(s0 + k * bay, n0 * sg, P); return f.height(P.x, P.z) + .03; });
    for (let k = 0; k < bays; k++) {
      const s = s0 + (k + .5) * bay, G = props.at(s), F0 = spot(s, n0 * sg), F: Frame = { o: [F0.o[0], (floor[k] + floor[k + 1]) / 2, F0.o[2]], f: [F0.f[0], (floor[k + 1] - floor[k]) / bay, F0.f[2]], u: [0, 1, 0], r: [F0.r[0] * sg, 0, F0.r[2] * sg] }, D = p.depth, W = bay + .12; keepOut.push({ x: at(F, -p.apron / 2, 0, 0)[0], z: at(F, -p.apron / 2, 0, 0)[2], r: p.apron / 2 + 3 });
      const q = (z: number, yy: number, x: number): V3 => at(F, x, yy, z), wallQ = (x: number, z0: number, z1: number, y0: number, y1: number, K = WHITE, u1 = 1, v1 = 1, a = .8) => G.quad(q(z1, y0, x), q(z0, y0, x), q(z0, y1, x), q(z1, y1, x), K, 0, 0, u1, v1, a, 1);
      // ground floor: open garage with a lit back wall, piers, numbered fascia
      wallQ(0, -W / 2, -W / 2 + .55, -.6, 3.3, WHITE); wallQ(0, W / 2 - .55, W / 2, -.6, 3.3, WHITE); wallQ(4.6, -W / 2, W / 2, -.1, 3.1, skin('#c9c7bf', .8), 1, 1, .55); for (const z of [-W / 2 + .55, W / 2 - .55]) G.quad(q(z, -.1, 0), q(z, -.1, 4.6), q(z, 3.1, 4.6), q(z, 3.1, 0), tint(WHITE, .55)); G.quad(q(-W / 2, .01, 0), q(W / 2, .01, 0), q(W / 2, .01, 4.6), q(-W / 2, .01, 4.6), skin('#6f716f', .45)); G.quad(q(-W / 2, 3.1, 0), q(W / 2, 3.1, 0), q(W / 2, 3.1, 4.6), q(-W / 2, 3.1, 4.6), tint(WHITE, .5));
      if (hash2(k, 3, track.seed) > .45) { const cab = shift(F, 3.9, 0, -1.4); G.box(cab, .7, 1.5, 1.6, skin(['#8c1d22', '#23262a', '#2c4a63'][k % 3], .5)); G.box(shift(F, 3.8, 0, 1.2), .8, 1, 1.2, DARK); } // tool cabinets
      wallQ(-.04, -W / 2, W / 2, 3.1, 3.95, ACC); panel(signs.at(s), q(.3 * sg, 3.1, -.52), q(-.3 * sg, 3.1, -.52), .52, SIGN.num((k % 30) + 1));
      // first floor: glazing behind a balcony
      wallQ(1.5, -W / 2, W / 2, 3.95, 7, GLASS, 4, 2, 1); G.quad(q(-W / 2, 3.95, -.5), q(W / 2, 3.95, -.5), q(W / 2, 3.95, 1.5), q(-W / 2, 3.95, 1.5), CONC); wallQ(-.5, -W / 2, W / 2, 3.62, 3.97, CONC); G.quad(q(-W / 2, 3.62, 0), q(W / 2, 3.62, 0), q(W / 2, 3.62, -.5), q(-W / 2, 3.62, -.5), tint(CONC, .5));
      for (const h of [4.5, 5.02]) G.bar(q(-W / 2, h, -.42), q(W / 2, h, -.42), .025, .025, STEEL, 4); for (const z of [-W / 2, -W / 6, W / 6]) G.bar(q(z, 3.9, -.42), q(z, 5.02, -.42), .02, .02, STEEL, 4);
      // roof slab with a deep eave, back and ends
      G.box(shift(F, D / 2 - .7, 7, 0), D + 1.8, .42, W, CONC, 1 + 2 + 16 + 32); wallQ(-1.63, -W / 2, W / 2, 7, 7.42, WHITE); G.quad(q(-W / 2, -1, D), q(W / 2, -1, D), q(W / 2, 7, D), q(-W / 2, 7, D), WHITE, 0, 0, 3, 2, .7);
      if (k === 0 || k === bays - 1) { const z = k ? W / 2 : -W / 2; G.quad(q(z, -1, 0), q(z, -1, D), q(z, 7, D), q(z, 7, 0), WHITE, 0, 0, D, 8, .7); }
      if (k === tower) { const T = shift(F, 4.2, 7.4, 0); G.box(T, 7, 3.6, 7.4, WHITE, 31); const T2 = shift(T, 0, 1.1, 0); G.box(T2, 7.1, 1.75, 7.5, GLASS, 15); G.box(shift(T, 0, 3.6, 0), 8.4, .35, 8.8, CONC); G.bar(at(T, 1, 3.9, 0), at(T, 1, 9.5, 0), .07, .03, STEEL, 5); }
      if (!low && k % 3 === 1) { const w0 = S.wallAt(s, sg) + 1.5, F1 = spot(s, w0 * sg), Q: Frame = { ...F1, r: F.r }; G.box(shift(Q, 0, .0, 0), 1.3, .5, 4, CONC); for (const z of [-1.7, 1.7]) G.bar(at(Q, .5, .4, z), at(Q, .5, 2.5, z), .035, .035, STEEL, 5); G.box(shift(Q, .1, 2.5, 0), 1.7, .1, 4.2, ACC); G.box(shift(Q, -.35, .5, 0), .35, .85, 3.4, DARK); }
      blocks.push({ x: q(0, 0, D / 2)[0], z: q(0, 0, D / 2)[2], yaw: Math.atan2(-F.f[2], F.f[0]) + 0, w: W, d: D, h: k === tower ? 11 : 7.4 }); keepOut.push({ x: q(0, 0, D / 2)[0], z: q(0, 0, D / 2)[2], r: D * .5 + 6 });
      if (k === 1 || k === bays - 2) for (let e = 0; e < 3; e++) { const h = q((e - 1) * 2, 7.4, D * .35); poles.push({ p: h, h: 5.5, s, k: e }); G.bar(h, [h[0], h[1] + 5.5, h[2]], .05, .03, WHITE, 6); }
    }
  }

  // ---------------------------------------------------------------- grandstands
  const seats: Person[] = [], sun = u.uSunW.value as Vector3, fans = [new Color(f.mood.accent), new Color('#8c2a24'), new Color('#1f2f4a'), new Color('#d0cec8')];
  for (const st of stands) {
    const sg = st.sd ? 1 : -1, i = st.i, s = i * ds, G = props.at(s), tx = track.tx[i], tz = track.tz[i], rx = -tz * sg, rz = tx * sg, x = track.x[i] + rx * st.off, z = track.z[i] + rz * st.off, dep = st.rows * .82; let y = -1e9, lowY = 1e9;
    for (const a of [-.5, -.25, 0, .25, .5]) for (const d of [0, dep]) { const h = f.height(x + tx * a * st.len + rx * d, z + tz * a * st.len + rz * d); y = Math.max(y, h); lowY = Math.min(lowY, h); } y = Math.min(y, lowY + 2.5);
    const F: Frame = { o: [x, y, z], f: [tx, 0, tz], u: [0, 1, 0], r: [rx, 0, rz] }, L = st.len, rise = .44, tr = .82, b0 = 1.5, q = (a: number, h: number, d: number): V3 => at(F, d, h, a), top = b0 + st.rows * rise, seatK = [skin('#7f8688', .6), ACC, skin('#6d7476', .6)];
    G.quad(q(L / 2, lowY - y - 1, 0), q(-L / 2, lowY - y - 1, 0), q(-L / 2, b0, 0), q(L / 2, b0, 0), CONC, 0, 0, L, 2, .7);
    for (let r = 0; r < st.rows; r++) { const h = b0 + r * rise, d = r * tr; G.quad(q(L / 2, h, d), q(-L / 2, h, d), q(-L / 2, h, d + tr), q(L / 2, h, d + tr), CONC, 0, 0, L, 1); G.quad(q(L / 2, h, d + tr), q(-L / 2, h, d + tr), q(-L / 2, h + rise, d + tr), q(L / 2, h + rise, d + tr), tint(CONC, .8), 0, 0, L, 1);
      const blk = Math.round(L / 11), bw = L / blk; for (let k = 0; k < blk; k++) { const a0 = -L / 2 + k * bw + .6, a1 = -L / 2 + (k + 1) * bw - .6, K = seatK[(k + (st.i & 1)) % 3 === 1 ? 1 : 0], sy = h + .4, sb = h + .78, d0 = d + .32, d1 = d + .72; G.quad(q(a1, sy, d0), q(a0, sy, d0), q(a0, sy, d1), q(a1, sy, d1), K); G.quad(q(a1, sy, d1), q(a0, sy, d1), q(a0, sb, d1 + .06), q(a1, sb, d1 + .06), K, 0, 0, 1, 1, .8, 1);
        const step = .54; for (let a = a0 + .27; a < a1 - .2; a += step) { const c = hash2(Math.round(a * 4), r, st.i); const full = .97 - .32 * ss(.52, .74, fbm(a / 5 + st.i, r / 3, 2, 9)) - .25 * ss(.55, 1, Math.abs(a) / (L / 2)) * hash2(k, st.i, 6); // people sit in groups, a few gaps, thinner at the ends
          if (c < full) { const w = Math.round(a * 4), o = a + (hash2(w, r, 8) - .5) * .1, club = hash2(k, st.i, 31) < .55 && hash2(w, r, 12) < .32 ? fans[Math.floor(hash2(k, st.i, 32) * 4)] : undefined, z = d + .44 + .1 * (hash2(w, r, 7) - .5); seats.push({ p: q(o, h, z), yaw: Math.atan2(-rx, -rz) + (hash2(w, r, 5) - .5) * .7, s, top: club, sun: standSun(st, F, sun, o, z, h + 1.1) ? 1 : 0 }); } } } }
    G.quad(q(-L / 2, lowY - y - 1, dep + .1), q(L / 2, lowY - y - 1, dep + .1), q(L / 2, top + 1, dep + .1), q(-L / 2, top + 1, dep + .1), skin('#a7aaa8', .6, .3, Pat.Sheet), 0, 0, L, top, .7);
    for (const e of [-1, 1]) { const a = e * L / 2; for (let r = 0; r < st.rows; r++) G.quad(q(a, lowY - y - 1, r * tr), q(a, lowY - y - 1, (r + 1) * tr), q(a, b0 + (r + 1) * rise + .9, (r + 1) * tr), q(a, b0 + r * rise + .9, r * tr), skin('#8f9698', .6, .3, Pat.Sheet), r * tr, 0, (r + 1) * tr, 3, .62, 1);
      G.bar(q(a, b0 + .92, 0), q(a, b0 + st.rows * rise + .92, dep), .07, .07, ACC, 4); const o = a + e * .06, w = Math.min(8, dep * .72), lo = dep * .97 - w, [l, rt] = e * sg > 0 ? [lo + w, lo] : [lo, lo + w]; panel(signs.at(s), q(o, 1.15, l), q(o, 1.15, rt), w / 8, SIGN.brand((st.i + (e > 0 ? 1 : 2)) % 4)); }
    { const n = Math.floor((L - 2) / 9.4), w = 8.8; for (let k = 0; k < n; k++) { const m = (k - (n - 1) / 2) * 9.4; panel(signs.at(s), q(m + sg * w / 2, .32, -.03), q(m - sg * w / 2, .32, -.03), 1.05, SIGN.brand((st.i + (k >> 1)) % 4)); } }
    G.bar(q(-L / 2, b0 + .95, .05), q(L / 2, b0 + .95, .05), .03, .03, STEEL, 5); G.bar(q(-L / 2, b0 + .5, .05), q(L / 2, b0 + .5, .05), .02, .02, STEEL, 5);
    if (st.roof) { const ry = top + 3.6, n = Math.round(L / 8); G.quad(q(L / 2, ry - .75, 1), q(-L / 2, ry - .75, 1), q(-L / 2, ry, dep + .6), q(L / 2, ry, dep + .6), skin('#d5d6d1', .5, .2, Pat.Sheet), 0, 0, L, dep); G.quad(q(-L / 2, ry - .93, 1.05), q(L / 2, ry - .93, 1.05), q(L / 2, ry - .16, dep + .6), q(-L / 2, ry - .16, dep + .6), skin('#8d908e', .7), 0, 0, L, dep); G.quad(q(L / 2, ry - .98, 1), q(-L / 2, ry - .98, 1), q(-L / 2, ry - .7, 1), q(L / 2, ry - .7, 1), ACC);
      for (let k = 0; k <= n; k++) { const a = lerp(-L / 2 + .3, L / 2 - .3, k / n); G.bar(q(a, top, dep), q(a, ry + .7, dep + .4), .13, .11, STEEL, 6); G.bar(q(a, ry + .7, dep + .4), q(a, ry - .8, 1.6), .1, .05, STEEL, 5); G.bar(q(a, lowY - y - .5, dep + 1.7), q(a, ry + .7, dep + .4), .1, .08, STEEL, 5); }
      for (const e of [-1, 1]) { const h = q(e * (L / 2 - 1), ry + .7, dep + .4); poles.push({ p: h, h: 3.2, s, k: e > 0 ? 1 : 0 }); G.bar(h, [h[0], h[1] + 3.2, h[2]], .04, .025, WHITE, 5); } }
    const mid = q(0, 0, dep / 2); blocks.push({ x: mid[0], z: mid[2], yaw: Math.atan2(-tz, tx), w: L, d: dep, h: st.roof ? top + 3.5 : top, inside: { L, D: dep, lit: (a, d) => { const e = sg > 0 ? d : dep - d; return standSun(st, F, sun, a, e, 2.1 + e / .82 * .44); } } }); for (let k = -2; k <= 2; k++) { const c = q(k * L / 4.6, 0, dep / 2); keepOut.push({ x: c[0], z: c[2], r: Math.max(dep * .7, L / 7) + 3 }); }
  }

  // ---------------------------------------------------------------- boards, corner numbers, marshal posts
  const clear = (sd: number, i: number, need = 2) => !f.deck[i] && !S.parapet[i] && f.room[sd][i] > f.wall[sd][i] + need, inStand = (sd: number, i: number) => stands.some(q => q.sd === sd && mod(i - q.from + 8, N) < q.to - q.from + 16) || (f.pit && sd === (f.pit.side > 0 ? 1 : 0) && mod(i - f.pit.from + 4, N) < f.pit.to - f.pit.from + 8);
  for (const c of track.corners) {
    const sd = c.dir > 0 ? 0 : 1, sg = sd ? 1 : -1, vin = S.speed[mod(c.entry - Math.round(140 / ds), N)], drop = vin - Math.min(S.speed[c.apex], S.speed[c.entry]); // distance to the turn-in point
    if (drop > 17) [150, 100, 50].forEach((d, k) => { const s = c.entry * ds - d, i = mod(Math.round(s / ds), N); if (!clear(sd, i, .8)) return; const b = spot(s, (S.wallAt(s, sg as 1) + .55) * sg), G = props.at(s); G.bar(b.o, at(b, 0, 2.1, 0), .05, .05, STEEL, 6); panel(signs.at(s), at(b, -.62, 1.32, -.07), at(b, .62, 1.32, -.07), 1.24, SIGN.dist(k)); G.box(shift(b, 0, 1.3, 0), 1.28, 1.28, .08, DARK); });
    const s = c.entry * ds + 6, i = mod(Math.round(s / ds), N); if (clear(sd, i, 1) && c.num < 32) { const b = spot(s, (S.wallAt(s, sg as 1) + .6) * sg), G = props.at(s); G.bar(b.o, at(b, 0, 1.9, 0), .04, .04, STEEL, 5); G.box(shift(b, 0, 1.4, 0), .86, .86, .06, DARK); panel(signs.at(s), at(b, -.4, 1.43, -.05), at(b, .4, 1.43, -.05), .8, SIGN.num(c.num)); }
  }
  // a footbridge with the circuit's boards on it, on the longest open stretches away from the start
  { let done: number[] = []; const straight = (i: number) => { let m = 0; for (let q = -36; q <= 36; q += 3) m = Math.max(m, Math.abs(track.k[mod(i + q, N)])); return m; }, order = Array.from({ length: Math.floor(track.length / 40) }, (_, q) => Math.round(q * 40 / ds)).filter(i => i * ds > 260 && i * ds < track.length - 640).sort((a, b) => straight(a) - straight(b) || a - b);
    for (const i of order) { if (done.length >= (low ? 1 : 2) || straight(i) > 1 / 260) break; if (!clear(0, i, 7) || !clear(1, i, 7) || f.occ[i] || inStand(0, i) || inStand(1, i) || done.some(d => Math.min(mod(d - i, N), mod(i - d, N)) * ds < 900) || track.bridges.some(b => [b.over, b.under].some(d => Math.min(mod(d - i, N), mod(i - d, N)) * ds < 260))) continue; done.push(i);
      const s = i * ds, G = props.at(s), c = spot(s, 0), wl = S.wallAt(s, -1) + 2.2, wr = S.wallAt(s, 1) + 2.2, a = spot(s, -wl), b = spot(s, wr), y = Math.max(a.o[1], b.o[1], c.o[1]) + 5.7, C: Frame = { ...c, o: [c.o[0], y, c.o[2]] }, br = i % 4, mid = (wr - wl) / 2, W = wl + wr;
      G.box(shift(C, mid, -.28, 0), W + 3, .3, 2.5, CONC); for (const z of [-1.2, 1.2]) { G.bar(at(C, -wl - 1.4, 1.35, z), at(C, wr + 1.4, 1.35, z), .045, .045, STEEL, 5); const n = Math.round(W / 2.6); for (let q = 0; q <= n; q++) G.bar(at(C, lerp(-wl - 1.4, wr + 1.4, q / n), 0, z), at(C, lerp(-wl - 1.4, wr + 1.4, q / n), 1.35, z), .035, .035, STEEL, 4); }
      const bw = 9.6; for (const [z, d] of [[-1.3, 1], [1.3, -1]]) for (let q = -1; q <= 1; q++) { const m0 = mid + q * (bw + .15); panel(signs.at(s), at(C, m0 - d * bw / 2, -.2, z), at(C, m0 + d * bw / 2, -.2, z), 1.2, SIGN.brand(q ? br : (br + 1) % 4)); }
      for (const [e, sg] of [[a, -1], [b, 1]] as const) { const hh = y - e.o[1]; for (const z of [-1, 1]) for (const x of [-.8, .8]) G.bar(at(e, x, -.6, z), at(e, x, hh, z), .1, .1, STEEL, 6); for (let q = 0; q < 3; q++) { const y0 = hh * q / 3, y1 = hh * (q + 1) / 3; for (const z of [-1, 1]) G.bar(at(e, q % 2 ? .8 : -.8, y0, z), at(e, q % 2 ? -.8 : .8, y1, z), .04, .04, STEEL, 4); }
        const n = 15; for (let q = 0; q < n; q++) { const h = hh * (1 - (q + 1) / n), z = 1.5 + q * .34; G.box(shift(e, sg * 1.5, h - .05, z), 1.3, .06, .36, CONC, 63); } for (const x of [.85, 2.15]) { G.bar(at(e, sg * x, hh, 1.3), at(e, sg * x, 0, 1.5 + n * .34), .06, .06, STEEL, 4); G.bar(at(e, sg * x, hh + 1.1, 1.3), at(e, sg * x, 1.1, 1.5 + n * .34), .035, .035, STEEL, 4); }
        blocks.push({ x: e.o[0], z: e.o[2], yaw: Math.atan2(-c.f[2], c.f[0]), w: 3, d: 2.6, h: hh }); for (const z of [0, 5]) { const p = at(e, sg, 0, z); keepOut.push({ x: p[0], z: p[2], r: 5.5 }); } } } }
  let lastB = -999, k = 0; const free = new Set<number>(); for (let i = 0; i < N; i += Math.round(20 / ds)) { // a few boards on straights, three of a kind
    const s = i * ds; if (s - lastB < 170 || Math.abs(track.k[i]) > 1 / 420) continue; const sd = (hash2(i, 9, track.seed) > .5 ? 1 : 0), sg = sd ? 1 : -1; let ok = true; for (let q = 0; q <= 30 / ds; q++) if (!clear(sd, mod(i + q, N), 1.6) || inStand(sd, mod(i + q, N))) ok = false; if (!ok || s < 60 || s > track.length - 60) continue; lastB = s; const br = k++ % 4; if (k > 20) break;
    for (let q = 0; q < 3; q++) { const a0 = s + q * 9.4, a = spot(a0, (S.wallAt(a0, sg as 1) + 1.25) * sg), b = spot(a0 + 8.8, (S.wallAt(a0 + 8.8, sg as 1) + 1.25) * sg), G = props.at(a0), lift = 1.05, [l, r] = sg > 0 ? [b, a] : [a, b]; panel(signs.at(a0), at(l, 0, lift, 0), at(r, 0, lift, 0), 1.1, SIGN.brand(br)); G.quad(at(r, .06 * sg, lift, 0), at(l, .06 * sg, lift, 0), at(l, .06 * sg, lift + 1.1, 0), at(r, .06 * sg, lift + 1.1, 0), WOOD, 0, 0, 1, 9); for (const e of [a, b]) G.bar(at(e, .1 * sg, -.3, 0), at(e, .1 * sg, lift + 1.1, 0), .05, .05, STEEL, 5); } free.add(i); }
  for (const b of bridges) { const mid: V3 = [(b.a[0] + b.b[0]) / 2, 0, (b.a[2] + b.b[2]) / 2]; void mid; panel(signs.at(b.s), b.b, b.a, b.h, SIGN.title); }
  const every = Math.round(430 / ds), marshals: Person[] = [];
  for (let i = Math.round(every * .4); i < N; i += every) {
    const near2 = track.corners.find(c => mod(c.entry - i + 60, N) < 120), j = near2 ? mod(near2.exit + Math.round(12 / ds), N) : i, sd = near2 ? (near2.dir > 0 ? 0 : 1) : (i & 1), sg = sd ? 1 : -1; if (!clear(sd, j, 5) || inStand(sd, j)) continue;
    const s = j * ds, b0 = spot(s, (S.wallAt(s, sg as 1) + 2.6) * sg), G = props.at(s), b: Frame = { ...b0, r: [b0.r[0] * sg, 0, b0.r[2] * sg] }; // r points away from the road
    for (const [x, z] of [[-.9, -1], [.9, -1], [-.9, 1], [.9, 1]]) G.bar(at(b, x, -.8, z), at(b, x, .75, z), .06, .06, STEEL, 5); G.box(shift(b, 0, .7, 0), 2.2, .12, 2.5, WOOD); G.box(shift(b, .55, .82, 0), 1, 2.05, 2.4, skin('#c8642a', .7, 0, Pat.Sheet)); G.box(shift(b, 0, 2.87, 0), 2.5, .1, 2.8, skin('#c9cac5', .5, .3, Pat.Sheet)); for (const z of [-1.15, 1.15]) G.bar(at(b, -1, .8, z), at(b, -1, 2.9, z), .035, .035, STEEL, 5); G.bar(at(b, -1, 1.75, -1.15), at(b, -1, 1.75, 1.15), .03, .03, STEEL, 5);
    G.box(shift(b, -1.1, 2.95, 0), .12, .75, 1.1, DARK); marshals.push({ p: at(b, -.55, .8, .35), yaw: Math.atan2(-b.r[0], -b.r[2]), s }); keepOut.push({ x: b.o[0], z: b.o[2], r: 5 }); poles.push({ p: at(b, -.7, 2.9, -1.1), h: 1.7, s, k: 3 }); G.bar(at(b, -.7, 2.9, -1.1), at(b, -.7, 4.6, -1.1), .025, .02, WHITE, 5);
  }

  // ---------------------------------------------------------------- camera towers, one about every 320 m, outside of the corner when there is one
  { const cnt = Math.max(5, Math.round(track.length / 320)); for (let q = 0; q < cnt; q++) { const base = Math.round((q + .35) / cnt * N); let done = false;
    for (let t = 0; t < 14 && !done; t++) { const i = mod(base + (t & 1 ? -1 : 1) * ((t + 1) >> 1) * 7, N), sd = Math.abs(track.k[i]) > 1 / 600 ? (track.k[i] > 0 ? 0 : 1) : (hash2(i, 5, track.seed) > .5 ? 1 : 0), sg = sd ? 1 : -1; if (!clear(sd, i, 5) || inStand(sd, i)) continue; done = true;
      const s = i * ds, n = Math.min(S.wallAt(s, sg as 1) + 3.4, f.room[sd][i] - 1.5), b0 = spot(s, n * sg), b: Frame = { ...b0, r: [b0.r[0] * sg, 0, b0.r[2] * sg] }, H = 2.4 + 2.6 * hash2(i, 6, track.seed), G = props.at(s), w = 1.05;
      for (const x of [-w, w]) for (const z of [-w, w]) G.bar(at(b, x, -.8, z), at(b, x, H + 1.1, z), .035, .035, STEEL, 5); for (let y = 0; y < H - .2; y += 1.2) for (const [x0, z0, x1, z1] of [[-w, -w, w, -w], [w, -w, w, w], [w, w, -w, w], [-w, w, -w, -w]]) { G.bar(at(b, x0, y, z0), at(b, x1, Math.min(y + 1.2, H), z1), .02, .02, STEEL, 4); G.bar(at(b, x0, Math.min(y + 1.2, H), z0), at(b, x1, Math.min(y + 1.2, H), z1), .022, .022, STEEL, 4); }
      G.box(shift(b, 0, H, 0), 2.3, .08, 2.3, WOOD); for (const y of [.55, 1.05]) for (const [x0, z0, x1, z1] of [[-w, -w, w, -w], [w, -w, w, w], [w, w, -w, w], [-w, w, -w, -w]]) G.bar(at(b, x0, H + y, z0), at(b, x1, H + y, z1), .02, .02, STEEL, 4);
      G.box(shift(b, .5, H + .05, .3), .9, .85, .02, ACC); towers.push({ pos: new Vector3(...at(b, -w - .35, H + 1.75, 0)), s }); marshals.push({ p: at(b, .45, H + .08, -.35), yaw: Math.atan2(-b.r[0], -b.r[2]), s }); keepOut.push({ x: b.o[0], z: b.o[2], r: 5 }); } } towers.sort((a, b) => a.s - b.s); }

  // ---------------------------------------------------------------- people
  const standing: Person[] = []; buildDressing({ f, props, quality, keepOut, people: standing, poles, clear, inStand });
  const cap = quality === 'high' ? 6000 : quality === 'medium' ? 3000 : 900, keep = Math.min(1, cap / Math.max(1, seats.length)), hiVis = new Color('#d8511a');
  const people: Person[] = [...marshals.map(m => ({ ...m, fig: 11, top: hiVis, still: true })), ...standing, ...(keep < 1 ? seats.filter((_, q) => hash2(q, 1, 5) < keep) : seats)];
  const crowd = people.length ? buildPeople(renderer, people, u, track.length, low) : null;

  // ---------------------------------------------------------------- flags
  let flags: InstancedMesh | null = null;
  if (poles.length) {
    const g = new PlaneGeometry(1.5, .95, 10, 4); g.translate(.75, -.475, 0); const n = poles.length, aS = new Float32Array(n), aP = new Float32Array(n * 4), cs = [new Color(f.mood.accent), new Color('#e6e4dc'), new Color('#b3191e'), new Color('#2f7d46')], wind = Math.atan2(-.6, .8);
    const m = patch(new MeshStandardMaterial({ side: DoubleSide, roughness: .85 }), 'flag', u, { vPars: 'attribute vec4 aP; uniform float uTime; varying vec3 vTi; varying float vWv;', vMain: 'vTi = aP.yzw; float fx = position.x/1.5, ph = uTime*7.5 + aP.x*30. - position.x*5.2 + position.y*1.1; transformed.z += sin(ph)*.16*fx + sin(ph*.47+1.)*.12*fx; transformed.y -= fx*fx*.18; vWv = cos(ph)*fx;', fPars: 'varying vec3 vTi; varying float vWv;', surface: 'diffuseColor.rgb = vTi*(1.+.3*vWv); wsBack=.5; wsNormal = normalize(wsNormal + vWN*vWv*.4);' });
    flags = new InstancedMesh(g, m, n); const qt = new Quaternion(), Y = new Vector3(0, 1, 0), sc = new Vector3(), v = new Vector3(); poles.forEach((p, q) => { const k = p.k === 3 ? .55 : 1.15; flags!.setMatrixAt(q, M.compose(v.set(p.p[0], p.p[1] + p.h, p.p[2]), qt.setFromAxisAngle(Y, wind + (R() - .5) * .3), sc.set(k, k, k))); aS[q] = mod(p.s, track.length); const c = cs[p.k]; aP.set([R(), c.r, c.g, c.b], q * 4); });
    g.setAttribute('aS', new InstancedBufferAttribute(aS, 1)); g.setAttribute('aP', new InstancedBufferAttribute(aP, 4)); flags.frustumCulled = false; flags.matrixAutoUpdate = false; flags.name = 'flags';
  }
  return { signs, lamps, crowd, flags, blocks, keepOut, towers, dispose() { lampGeo.dispose(); lampMat.dispose(); lampMesh.dispose(); for (const m of [crowd, flags]) if (m) { m.geometry.dispose(); (m.material as Material).dispose(); m.dispose(); } } };
}
