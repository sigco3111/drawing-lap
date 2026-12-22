// Five hand-designed circuits. Vertices are [x, y, corner radius in metres], laid out as straights and arcs, then scaled about the middle of the sheet to reach the intended length.
import type { Track, Vec2 } from '../contracts';
import { buildFromStroke, type BuildOptions, M_PER_UNIT } from './build';
import type { TrackStyle } from './codec';
import { filleted } from './math';

export interface Preset {
  id: 'saltmarsh' | 'col-de-verre' | 'old-harbour' | 'pinewood' | 'little-oval';
  name: string; note: string;
  km: number;                       // lap length, rounded for display
  corners: number;
  points: Vec2[];                   // closed pencil line in sheet units, in driving order, for thumbnails and the drawing demo
  options: BuildOptions;            // pass with `points` to buildFromStroke
}
type V = readonly [number, number, number];
const make = (id: Preset['id'], name: string, note: string, km: number, corners: number, size: number, v: V[], seed: number, style: TrackStyle, start?: Vec2): Preset => {
  const at = (x: number, y: number): Vec2 => [800 + (x - 800) * size, 500 + (y - 500) * size], pts = filleted(v.map(([x, y, r]) => [...at(x, y), r / M_PER_UNIT] as const));
  return { id, name, note, km, corners, points: pts, options: { name, seed, style, clean: true, ...(start && { start: at(...start) }) } };
};

export const PRESETS: readonly Preset[] = [
  make('saltmarsh', 'Saltmarsh', '평탄한 고속 코스, 바닷바람', 5.1, 12, 0.945, [
    [1310, 780, 190], [900, 815, 1500], [430, 750, 85], [390, 560, 210], [260, 420, 110], [400, 250, 150], [610, 345, 170], [800, 225, 185], [990, 345, 165], [1180, 230, 190], [1400, 300, 90], [1235, 455, 34], [1440, 580, 120],
  ], 4, { relief: 0, walls: 3, bank: 1 }),
  make('col-de-verre', 'Col de Verre', '산악 헤어핀', 4.3, 14, 0.592, [
    [1240, 835, 50], [380, 845, 45], [270, 700, 24], [800, 650, 23], [330, 530, 24], [820, 430, 23], [440, 300, 55], [560, 150, 80], [860, 175, 200], [1050, 340, 110], [1320, 270, 60], [1400, 480, 90], [1170, 590, 32], [1330, 730, 55],
  ], 120, { relief: 7, walls: 1, bank: 2 }),
  make('old-harbour', 'Old Harbour', '좁은 시가지', 3.3, 11, 0.772, [
    [1130, 745, 40], [560, 775, 30], [540, 605, 26], [420, 585, 30], [400, 395, 36], [645, 365, 28], [660, 245, 24], [850, 225, 160], [1040, 235, 20], [910, 395, 26], [1080, 425, 90], [1230, 560, 190],
  ], 9, { relief: 1, walls: 0, bank: 0 }),
  make('pinewood', 'Pinewood', '숲을 통과하는 긴 직선', 5.8, 12, 0.782, [
    [1340, 825, 70], [330, 815, 48], [235, 690, 60], [1120, 205, 40], [1010, 105, 50], [780, 165, 140], [610, 100, 140], [420, 140, 70], [390, 270, 55], [960, 540, 150], [1240, 560, 170], [1420, 700, 90],
  ], 33, { relief: 4, walls: 2, bank: 1 }, [770, 820]),
  make('little-oval', 'Little Oval', '코너 두 곳, 변명은 금물', 2.0, 2, 0.957, [
    [1040, 612, 210], [545, 580, 150], [545, 420, 150], [1040, 388, 210],
  ], 5, { relief: 0, walls: 1, bank: 3 }),
];
const cache = new Map<string, Track>();
/** The finished circuit for a preset; built once, then shared. Treat it as read-only except for `lines`. */
export function buildPreset(id: Preset['id']): Track {
  let t = cache.get(id); if (t) return t;
  const p = PRESETS.find(q => q.id === id); if (!p) throw new Error(`Unknown circuit ${id}`);
  t = buildFromStroke(p.points, p.options).track; cache.set(id, t); return t;
}
