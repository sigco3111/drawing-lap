import { describe, expect, it } from 'vitest';
import { align, closingCurve, lengthOf, loopThrough, resample, trimOvershoot } from '../src/ui/sheet/geometry';
import { readSettings, summary } from '../src/ui/sheet/settings';
import { easeInOut as cubic, lapText } from '../src/ui/sheet/dom';

const circle = (n: number, a0 = 0, a1 = Math.PI * 2, r = 300) => Array.from({ length: n }, (_, i) => { const a = a0 + ((a1 - a0) * i) / (n - 1); return [800 + r * Math.cos(a), 500 + r * Math.sin(a), .7]; });

describe('sheet geometry', () => {
  it('resamples to equal steps and keeps pressure', () => {
    const q = resample(circle(50), 100, false, 3), d = q.slice(1).map((p, i) => Math.hypot(p[0] - q[i][0], p[1] - q[i][1]));
    expect(q).toHaveLength(101); expect(Math.max(...d) - Math.min(...d)).toBeLessThan(.1); expect(q[40][2]).toBeCloseTo(.7);
    expect(resample(circle(50), 100, true)).toHaveLength(100);
  });
  it('cuts both tails when the pen sails past the start', () => {
    const p = circle(120, 0, Math.PI * 2.12).map((q, i) => { const k = i > 105 ? 1.03 - (i - 105) * .003 : 1 + i * .0003; return [800 + (q[0] - 800) * k, 500 + (q[1] - 500) * k]; });
    const t = trimOvershoot(p); expect(t.length).toBeLessThan(p.length); expect(lengthOf(t)).toBeGreaterThan(1700);
  });
  it('leaves an open arc alone', () => { const p = circle(80, 0, 5); expect(trimOvershoot(p)).toBe(p); });
  it('closes a gap along the direction of travel', () => {
    const p = circle(100, 0, Math.PI * 2 - .2), c = closingCurve(p); expect(c.length).toBeGreaterThan(2);
    for (const q of c) expect(Math.abs(Math.hypot(q[0] - 800, q[1] - 500) - 300)).toBeLessThan(6);
  });
  it('lines up two loops with different starts', () => {
    const a = resample(circle(200), 240, true), b = a.map((_, i) => a[(i + 77) % 240]), c = align(a, b);
    c.forEach((p, i) => expect(Math.hypot(p[0] - a[i][0], p[1] - a[i][1])).toBeLessThan(.01));
  });
  it('runs a keyboard loop through every placed point', () => { const k = [[0, 0], [100, 0], [100, 100], [0, 100]], q = loopThrough(k, 10); k.forEach((p, i) => expect(q[i * 10]).toEqual(p)); });
});
describe('sheet settings and text', () => {
  it('ignores stored values that are not on the form', () => { expect(readSettings({ laps: 99, rivals: 5, pace: 'x', tod: 'noon' })).toEqual({ laps: 3, rivals: 5, pace: 'club', brakes: 'on', tod: 'noon' }); expect(readSettings(null).laps).toBe(3); expect(summary(readSettings(null))).toBe('3랩, 상대 7대, 입문, 해 질 무렵'); });
  it('formats laps', () => { expect(lapText(83214)).toBe('1:23.214'); expect(lapText(59999.7)).toBe('1:00.000'); });
  it('eases from 0 to 1', () => { expect(cubic(0)).toBe(0); expect(cubic(1)).toBe(1); for (let i = 1; i <= 50; i++) expect(cubic(i / 50)).toBeGreaterThanOrEqual(cubic((i - 1) / 50)); });
});
