import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { fmtGap, fmtLap, fmtSec } from '../src/ui/hud/format';
import { Coach, MessageQueue, SHOW, WORDS } from '../src/ui/hud/messages';
import { buildShareUrl, cleanName, parseShareUrl } from '../src/ui/hud/link';
import { pickShareMoment, projectRoad, shareCamera } from '../src/ui/hud/share';
import { fitLine, pointAt, worldFit } from '../src/ui/hud/drawing';
import { deadzone, dragOrigin, pedal } from '../src/input/shape';
import type { PathSample } from '../src/contracts';

const lap: PathSample[] = Array.from({ length: 600 }, (_, i) => { const a = i / 600 * Math.PI * 2; return { t: i / 10, s: i * 4, x: 380 * Math.sin(a), y: 0, z: -380 * Math.cos(a), yaw: Math.PI / 2 - a, v: 40, brake: 0, latG: i > 295 && i < 310 ? -4 : i === 100 ? 9 : 1 }; });

describe('formatting', () => {
  it('lap times', () => { expect(fmtLap(83.2141)).toBe('1:23.214'); expect(fmtLap(59.9996)).toBe('1:00.000'); expect(fmtLap(9.05)).toBe('0:09.050'); expect(fmtLap(0)).toBe('-:--.---'); expect(fmtLap(NaN)).toBe('-:--.---'); });
  it('gaps', () => { expect(fmtGap(1.25, 1)).toMatch(/^\+1\.[23]$/); expect(fmtGap(-.8, 1)).toBe('\u22120.8'); expect(fmtGap(-.01, 1)).toBe('+0.0'); expect(fmtSec(75.5)).toBe('1:15.500'); });
});
describe('messages', () => {
  it('shows one at a time, then the standing hint', () => {
    const q = new MessageQueue(); q.hint('Wrong way'); q.push('A'); q.push('B'); q.push('B');
    expect(q.step(.01)?.text).toBe('A'); q.step(SHOW); expect(q.step(.01)).toBeNull(); q.step(.2); expect(q.step(.01)?.text).toBe('B'); q.step(SHOW); q.step(.2); expect(q.step(.01)?.text).toBe('Wrong way'); q.hint(''); expect(q.step(.01)).toBeNull();
  });
  it('drops the oldest when flooded', () => { const q = new MessageQueue(); for (const c of 'ABCDE') q.push(c); expect(q.step(0)?.text).toBe('C'); });
});
describe('first minute', () => {
  const ok = { offTrack: false, wrongWay: false, finished: false }, run = (c: Coach, sec: number, time: number, v: { speed: number; steer: number }, me = ok, by: 'keys' | 'pad' | 'touch' = 'keys') => { let t = ''; for (let q = 0; q < sec * 60; q++) t = c.step(1 / 60, 'racing', time + q / 60, v, me, by); return t; };
  it('names the right control for the device before the start', () => { for (const by of ['keys', 'pad', 'touch'] as const) expect(new Coach().step(.1, 'lights', 0, { speed: 0, steer: 0 }, ok, by)).toBe(WORDS.go[by]); });
  it('asks for the throttle if nothing happens, then for steering, then says nothing', () => { const c = new Coach(); expect(run(c, 1.4, 0, { speed: 0, steer: 0 })).toBe(WORDS.move.keys); expect(run(c, 4, 9, { speed: 0, steer: 0 })).toBe(WORDS.move.keys); expect(run(c, 1, 2, { speed: 30, steer: 0 })).toBe(WORDS.steer.keys); expect(run(c, .6, 3, { speed: 30, steer: .1 })).toBe(''); expect(c.steered).toBe(true); expect(run(c, 1, 4, { speed: 30, steer: 0 })).toBe(''); });
  it('offers the way back when stuck, in the gravel or facing the wrong way, and not on the road', () => { const c = new Coach(true); expect(run(c, 2, 20, { speed: 9, steer: 0 }, { ...ok, offTrack: true })).toBe(WORDS.reset.keys); expect(run(c, 1, 23, { speed: 9, steer: 0 })).toBe(''); expect(run(c, 3, 24, { speed: 0, steer: 0 }, ok, 'touch')).toBe(WORDS.reset.touch); c.reset(); expect(run(c, 2, 30, { speed: 9, steer: 0 }, { ...ok, wrongWay: true })).toBe('역주행'); });
});
describe('links are untrusted', () => {
  it('round trips', () => { const u = buildShareUrl('https://a.b/#old', { code: 'abcDEF_-123', ghost: 'zz9', ms: 83214.4, name: 'Col & "Verre"' }); expect(parseShareUrl(u)).toEqual({ code: 'abcDEF_-123', ghost: 'zz9', ms: 83214, name: 'Col & "Verre"' }); });
  it('rejects or drops bad parts', () => {
    expect(parseShareUrl('#t=<script>alert(1)</script>')).toBeNull(); expect(parseShareUrl('')).toBeNull(); expect(parseShareUrl('#t=' + 'a'.repeat(30000))).toBeNull();
    expect(parseShareUrl('#t=abcdefgh&g=%3Cb%3E&ms=-4&n=%00%E2%80%AE%3Cb%3E')).toEqual({ code: 'abcdefgh', name: 'b' }); expect(parseShareUrl('#t=abcdefgh&ms=Infinity')).toEqual({ code: 'abcdefgh' });
    expect(cleanName('x'.repeat(99))).toHaveLength(24);
  });
});
describe('share frame', () => {
  it('picks the sustained corner, not a one-sample spike', () => { const i = pickShareMoment(lap); expect(i).toBeGreaterThan(294); expect(i).toBeLessThan(311); });
  it.each(['wide', 'tall'] as const)('%s: the line behind the car leaves on the paper side', f => {
    const i = 300, v = shareCamera(lap[i], f), c = new PerspectiveCamera(v.fov, f === 'wide' ? 928 / 900 : 1080 / 630, .3, 2000); c.position.set(...v.pos); c.lookAt(...v.target); c.updateMatrixWorld(true); c.updateProjectionMatrix();
    const r = projectRoad(c, lap, i); expect(r.length).toBeGreaterThan(10); const a = r[0], z = r[r.length - 1];
    if (f === 'wide') { expect(a.x).toBeLessThan(.02); expect(a.y).toBeLessThan(1); } else { expect(a.y).toBeGreaterThan(.98); expect(a.x).toBeGreaterThan(0); expect(a.x).toBeLessThan(1); }
    expect(z.x).toBeGreaterThan(.2); expect(z.x).toBeLessThan(.8); expect(a.m).toBeGreaterThan(z.m);           // nearer the camera at the paper
  });
});
describe('drawing', () => {
  it('fits a line in a box and maps world to it', () => { const f = fitLine([[100, 100], [300, 200]], { x: 0, y: 0, w: 100, h: 100 }); expect(f.k).toBe(.5); const w = worldFit({ mPerUnit: 2, cx: 200, cy: 150 }, f), o = { x: 0, y: 0 }; expect(pointAt([{ ...lap[0], t: 0, x: 0, z: 0 }], 0, w, o)).toBe(true); expect(o).toEqual({ x: 50, y: 50 }); expect(pointAt([], 0, w, o)).toBe(false); });
});
describe('input shaping', () => {
  it('dead zone starts at zero and reaches one', () => { expect(deadzone(.08, .08)).toBe(0); expect(deadzone(.09, .08)).toBeLessThan(.02); expect(deadzone(-1, .08)).toBe(-1); });
  it('drag origin follows past full lock, so reversing answers at once', () => { const o = dragOrigin(100, 300); expect(o).toBe(228); expect((299 - o) / 72).toBeLessThan(1); expect(dragOrigin(100, 130)).toBe(100); });
  it('pedals never overlap', () => { const o = { throttle: 0, brake: 0 }; pedal(0, 100, 100, 88, o); expect(o).toEqual({ throttle: 1, brake: 0 }); pedal(180, 100, 100, 88, o); expect(o).toEqual({ throttle: 0, brake: 1 }); pedal(95, 100, 100, 88, o); expect(o.throttle).toBeGreaterThan(.2); expect(o.brake).toBe(0); });
});
