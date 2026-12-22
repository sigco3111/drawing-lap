import type { Pace, TimeOfDay } from '../../contracts';
import { h, s } from './dom';

export interface RaceSettings { laps: number; rivals: number; pace: Pace; brakes: 'on' | 'off'; tod: TimeOfDay }
export const DEFAULTS: RaceSettings = { laps: 3, rivals: 7, pace: 'club', brakes: 'on', tod: 'golden' };
const GROUPS: { key: keyof RaceSettings; label: string; options: [string | number, string][] }[] = [
  { key: 'laps', label: '바퀴 수', options: [[3, '3'], [5, '5'], [10, '10']] },
  { key: 'rivals', label: '상대 수', options: [[3, '3'], [5, '5'], [7, '7']] },
  { key: 'pace', label: '상대 수준', options: [['club', '입문'], ['pro', '숙련'], ['ace', '최상']] },
  { key: 'brakes', label: '제동 보조', options: [['on', '켜기'], ['off', '끄기']] },
  { key: 'tod', label: '시간대', options: [['noon', '한낮'], ['golden', '해 질 무렵'], ['overcast', '흐림']] },
];
export function readSettings(raw: any): RaceSettings {
  const r: any = { ...DEFAULTS };
  for (const g of GROUPS) if (g.options.some(o => o[0] === raw?.[g.key])) r[g.key] = raw[g.key];
  return r;
}
export function summary(v: RaceSettings) { const f = (k: keyof RaceSettings) => GROUPS.find(g => g.key === k)!.options.find(o => o[0] === v[k])![1]; return `${v.laps}랩, 상대 ${v.rivals}대, ${f('pace')}, ${f('tod').toLowerCase()}`; }

/** A printed form. The player's choice is circled in pencil. */
export function createSettings(value: RaceSettings, change: (v: RaceSettings) => void) {
  const el = h('div', { class: 'sh-set', id: 'sh-settings' });
  GROUPS.forEach((g, gi) => {
    const row = h('div', { class: 'sh-opts' });
    g.options.forEach(([v, text], i) => {
      const input = h('input', { type: 'radio', name: `sh-${g.key}`, value: v, class: 'sh-radio', checked: value[g.key] === v, onchange: () => { value = { ...value, [g.key]: v } as RaceSettings; change(value); } });
      // Two slightly different loops, so a row of choices does not look stamped.
      const loop = (i + gi) % 2 ? 'M9 24C4 10 34 3 58 5C86 7 98 16 94 27C89 40 34 42 14 33C3 28 8 14 40 7' : 'M88 9C66 1 20 4 8 17C-1 30 26 38 55 37C86 36 101 24 93 14C86 5 60 2 34 5';
      row.append(h('label', { class: 'sh-opt' }, input, h('span', {}, text), s('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, s('path', { d: loop }))));
    });
    el.append(h('fieldset', {}, h('legend', { class: 't-small t-2' }, g.label), row));
  });
  return { el, get value() { return value; } };
}
