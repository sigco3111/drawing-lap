// The page opens as a sheet of paper that takes ink at once. Sound and the 3D race load behind it.
import './styles/tokens.css';
import './styles/base.css';
import './app/app.css';
import type { Quality, Track } from './contracts';
import type { AudioEngine } from './audio';
import type { Game } from './app/game';
import { notice } from './app/notice';
import { NO_3D, probe } from './app/support';
import { createSheet, type RaceRequest } from './ui/sheet';
import { parseShareUrl } from './ui/hud/link';

const root = document.getElementById('app')!, params = new URLSearchParams(location.search), debug = import.meta.env.DEV || params.has('debug');
const q = params.get('q'), quality = q === 'low' || q === 'medium' || q === 'high' ? q as Quality : undefined;

// ---------------------------------------------------------------- sound
let audio: AudioEngine | null = null, muted = false;
try { muted = JSON.parse(localStorage.getItem('paperprix.sheet.1') ?? '{}')?.muted === true; } catch { /* private mode */ }
const loadAudio = () => import('./audio').then(m => { if (!audio) { audio = m.createAudio(); audio.setMuted(muted); } }).catch(e => console.warn('[sound] unavailable', e));
function setMuted(m: boolean) { muted = m; audio?.setMuted(m); sheet.setMuted(m); }

// ---------------------------------------------------------------- the pencil has the right of way: heavy work waits until it is lifted
let down = false, lastTouch = 0;
addEventListener('pointerdown', () => { down = true; }, true); for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { down = false; lastTouch = performance.now(); }, true);
const quiet = (ms: number) => new Promise<void>(ok => { const look = () => { if (!down && performance.now() - lastTouch > ms) ok(); else setTimeout(look, 60); }; look(); });

// ---------------------------------------------------------------- race, loaded in the background
let game: Promise<Game> | null = null, ghost: { code: string; ghost?: string } | null = null;
function loadGame(): Promise<Game> {
  return game ??= (async () => {
    if (!probe().ok) throw new Error('no-3d');
    const m = await import('./app/game'); await quiet(120);
    return m.createGame({ root, sheet, audio: () => audio, muted: () => muted, onMute: setMuted, quality, debug, onLost: () => { void game?.then(g => g.dispose()).catch(() => {}); game = null; if (planned) plan(planned.track, planned.ready, 1500); }, ghostFor: t => ghost && ghost.code === t.code ? ghost.ghost : undefined });
  })().catch(e => { game = null; throw e; });
}
const why = (e: unknown) => (e as Error)?.message === 'no-3d' ? NO_3D : '레이스를 불러오지 못했어요. 연결을 확인하고 다시 시도하세요.';

let request = 0, asked = 0, waiting = false;
/** Builds the circuit on the sheet ahead of time, once the player has stopped changing it. */
function plan(track: Track | null, ready: Promise<boolean>, wait = 450) {
  const id = ++request; if (!track) { void game?.then(g => g.forget()).catch(() => {}); return; }
  void (async () => {
    await quiet(wait); if (id !== request) return;
    const g = await loadGame(); await quiet(wait); if (id === request && !asked && sheet.track === track) await g.prepare(track, sheet.settings.tod, ready);
    if (id === request && navigator.userActivation?.hasBeenActive) void audio?.resume();           // engine voices and crowd take 100 ms of work to set up: not at the button
  })().catch(e => { if ((e as Error)?.message !== 'no-3d') console.warn('[race] background load failed', e); });
}
let planned: { track: Track; ready: Promise<boolean> } | null = null;
async function race(r: RaceRequest) {
  if (waiting) return; waiting = true; asked++; void audio?.resume();
  const slow = setTimeout(() => notice('차량을 불러오는 중이에요.'), 700); let close: (() => void) | null = null;
  try { const g = await loadGame(); clearTimeout(slow); document.querySelector('.app-notice')?.remove(); if (r.track !== sheet.track) return; await g.race(r); }
  catch (e) { clearTimeout(slow); close = notice(why(e), { action: 'Close' }); console.warn('[race]', e); }
  finally { waiting = false; asked--; void close; }
}

const sheet = createSheet(root, {
  onRace: r => void race(r),
  onTrack: (track, ready) => {
    planned = track ? { track, ready } : null; plan(track, ready);
    if (ghost && ghost.code !== track?.code) ghost = null; if (parseShareUrl(location.hash)?.code !== track?.code) clean();
  },
  onSettings: () => { if (planned) plan(planned.track, planned.ready); },
  onFirstInk: () => { void loadAudio(); },
  onPencil: (v, on) => audio?.pencil(v, on), onCue: c => audio?.ui(c), onMute: m => { muted = m; audio?.setMuted(m); },
});

// ---------------------------------------------------------------- links
/** Once somebody draws their own, the address no longer describes what is on the paper. */
function clean() { if (location.hash) try { history.replaceState(null, '', location.pathname + location.search); } catch { /* sandboxed page */ } }
async function openLink(first: boolean) {
  const link = parseShareUrl(location.hash); if (!link) return;
  if (first) sheet.el.classList.add('bare', 'quick');
  try {
    const { trackClient } = await import('./track'), m = await trackClient.decode(link.code, link.name);
    ghost = { code: m.track.code, ghost: link.ghost }; sheet.el.classList.remove('bare', 'quick'); sheet.showChallenge({ track: m.track, lapMs: link.ms ?? 0, ready: m.ready });
  } catch (e) { console.warn('[link]', e); sheet.el.classList.remove('bare', 'quick'); clean(); notice('That link is damaged. Draw a circuit instead.', { ms: 6000 }); }
}
addEventListener('hashchange', () => { void (async () => { const g = await game?.catch(() => null); if (!g || g.phase === 'sheet') await openLink(false); else if (g.phase === 'results' && parseShareUrl(location.hash)) location.reload(); })(); });   // a link pasted over the results starts fresh
void openLink(true);

// ---------------------------------------------------------------- after the first paint
const idle = (f: () => void) => 'requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 1500 }) : setTimeout(f, 400);
requestAnimationFrame(() => idle(() => { void loadAudio(); void import('./track').catch(() => {}); if (!location.hash) void quiet(120).then(loadGame).catch(() => {}); }));
if (debug) void import('./app/debug').then(m => m.installDebug(sheet, loadGame));
