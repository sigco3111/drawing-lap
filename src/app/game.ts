// Everything behind the paper: renderer, circuit, race, and the state machine from the red button back to the sheet.
//   sheet -> leaving -> reveal -> grid -> race -> flag -> results -> (grid | sheet), with pause over grid and race.
import type { CameraMode, CarView, Env, FrameCtx, PathSample, Quality, RaceEvent, TimeOfDay, Track, WorldHandle } from '../contracts';
import type { AudioEngine } from '../audio';
import type { RaceRequest, Sheet } from '../ui/sheet';
import { createField } from '../ai';
import { createCarModel, warmCarGeometry, type CarModelEx } from '../car';
import { createInput } from '../input';
import { brakeHelp } from '../input/brakeHelp';
import { createRace, RIVALS, sampleAt, type Race } from '../race';
import { buildFieldSlowly, createCameraRig, createEffects, createGovernor, createPipeline, createReveal, phoneOf, revealUniforms, scanWorldAhead, type CameraRig, type Effects, type HeightMap, type Reveal, type TrackField } from '../render';
import { groundOf, type Ground } from '../sim';
import { decodeGhost, encodeGhost } from '../track';
import { buildShareUrl, createHud, createPause, createResults, takeShareFrame, type CardFormat, type Challenge as Dare, type Hud } from '../ui/hud';
import { createEnv, createWorld, type WorldExtras } from '../world';
import { createGhostRun, standAt, type GhostRun } from './ghost';
import { notice } from './notice';
import { mustPlaySafe, phoneSpeed, playSafe, probe, readPrefs, running, tierFor, writePrefs } from './support';

export type Phase = 'sheet' | 'leaving' | 'reveal' | 'grid' | 'race' | 'flag' | 'paused' | 'results';
export interface GameOptions {
  root: HTMLElement; sheet: Sheet; audio: () => AudioEngine | null;
  /** Lap code from the link that opened the page, for the circuit it belongs to. */
  ghostFor: (t: Track) => string | undefined;
  muted: () => boolean; onMute: (m: boolean) => void;
  quality?: Quality; debug?: boolean;
  /** The graphics context went away while the sheet was up: this game is of no more use, make another when needed. */
  onLost?: () => void;
}
interface Place { key: string; track: Track; tod: TimeOfDay; quality: Quality; ground: Ground; env: Env; world: WorldHandle & WorldExtras; rig: CameraRig; fx: Effects; /** Everything the reveal needs, see warmUp(). */ field?: TrackField; heights?: HeightMap; warm?: Promise<void>; warmed?: boolean }
interface Run { race: Race; hud: Hud; req: RaceRequest; laps: number; dare: Dare | null; ghost: GhostRun | null; ghostCar: CarModelEx | null }

const NUMBERS = [7, 4, 9, 22, 31, 16, 27, 8], HAZE: Record<TimeOfDay, number> = { noon: 1, golden: .7, overcast: 0 };
const breathe = () => new Promise<void>(r => setTimeout(r));
const calmMq = matchMedia('(prefers-reduced-motion: reduce)');

export type Game = ReturnType<typeof createGame>;
export function createGame(o: GameOptions) {
  const { root, sheet } = o, prefs = readPrefs(), gpu = probe().gpu, coarse = matchMedia('(pointer: coarse)').matches;
  // Phones and tablets: decided once, here, behind the sheet. Never a change of tier while the race is on screen.
  const safe = coarse && mustPlaySafe(); if (coarse && !safe && !o.quality) { const was = prefs.gpu === gpu ? prefs.speed ?? 0 : 0; prefs.speed = was >= 1350 ? was : Math.max(was, phoneSpeed()); }      // the best ever seen: power saving must not mark a phone down for good
  const phone = coarse && !o.quality ? phoneOf(prefs.speed ?? 0, safe) : undefined, sceneOf = (q: Quality): Quality => phone?.rich && q === 'low' ? 'medium' : q;   // land, trees, crowd and shadows
  let quality: Quality = coarse && !o.quality ? 'low' : o.quality ?? (prefs.gpu === gpu && prefs.quality ? prefs.quality : tierFor(gpu, coarse));

  // ---------------------------------------------------------------- stage
  const stage = document.createElement('div'); stage.className = 'app-stage'; stage.hidden = true;
  const canvas = document.createElement('canvas'); canvas.setAttribute('aria-label', 'Race'); canvas.setAttribute('role', 'img'); stage.append(canvas);
  const title = document.createElement('div'); title.className = 'app-title slip'; title.setAttribute('aria-hidden', 'true'); const tName = document.createElement('b'), tFacts = document.createElement('span'); title.append(tName, tFacts);
  root.prepend(stage); root.append(title);

  const pipe = createPipeline(canvas, quality, phone), gov = createGovernor(pipe, { locked: !!o.quality || coarse, onChange: q => setTier(q, true) });
  const input = createInput(root); let cars: CarModelEx[] = [];
  const makeCars = () => { cars = NUMBERS.map((number, i) => createCarModel({ colour: i ? RIVALS[i - 1].colour : '#D7141A', number, code: i ? RIVALS[i - 1].code : 'YOU', isPlayer: i === 0, quality })); };
  const pause = createPause(root, { onResume: () => resume(), onRestart: () => { pause.close(); again(); }, onLeave: () => void leave('keep') });
  const results = createResults(root, { onAgain: () => again(), onNew: () => void leave('empty') });
  const live = document.createElement('figure'); live.className = 'app-live'; const liveSlot = document.createElement('div'), liveCap = document.createElement('figcaption'); live.append(liveSlot, liveCap); live.setAttribute('aria-hidden', 'true');
  { const el = root.querySelector('.pps-results')!; el.insertBefore(live, el.querySelector('.pps-scrim')); }

  // ---------------------------------------------------------------- state
  let phase: Phase = 'sheet', held: 'grid' | 'race' = 'race', place: Place | null = null, run: Run | null = null, reveal: Reveal | null = null;
  let clock = 0, sinceUi = 0, raf = 0, last = 0, turned = false, resetAt = -9, lampsSeen = false, throttleHeld = false, dead = false, stopDraw = 0, ghostK = 0, mounted = false, wantCam: CameraMode = prefs.camera ?? 'chase', slowTold = false, cockpit = false;
  const views: CarView[] = [], ctx: FrameCtx = { dt: 0, time: 0, camera: pipe.camera, views, player: null as never, quality };
  const save = () => writePrefs({ quality: o.quality ? prefs.quality : quality, gpu, speed: prefs.speed, camera: wantCam, hud: run?.hud.mode ?? prefs.hud });
  function setTier(q: Quality, measured = false) {
    quality = ctx.quality = q; place?.env.setQuality(sceneOf(q)); place?.fx.setQuality(q); for (const c of cars) c.setQuality(q); if (measured) save();
  }
  const at = (p: Phase) => phase === p, go = (p: Phase) => { phase = p; clock = 0; };

  // ---------------------------------------------------------------- circuit: built once per drawing and light, often before the button is pressed
  let building: { key: string; p: Promise<Place> } | null = null, job = 0, wanted = '';
  const keyOf = (t: Track, tod: TimeOfDay) => `${t.code}|${t.name}|${tod}`;
  function drop() { if (!place) return; const p = place; place = null; p.fx.dispose(); p.world.dispose(); p.env.dispose(); for (const c of cars) c.root.removeFromParent(); }
  function ensure(track: Track, tod: TimeOfDay, ready: Promise<boolean>): Promise<Place> {
    const key = keyOf(track, tod); wanted = key;
    if (place?.key === key) return Promise.resolve(place);
    if (building?.key === key) return building.p;
    const id = ++job, stale = () => { if (id !== job || dead) throw new Error('superseded'); }, before = building?.p.catch(() => {});
    const p = (async () => {
      await before; stale();
      await Promise.race([ready, new Promise(r => setTimeout(r, 2500))]); stale();    // the road shows the racing line as rubber, and rivals drive it
      drop(); if (!cars.length) { makeCars(); await breathe(); stale(); }
      const ground = groundOf(track), q = quality, env = createEnv(pipe.renderer, pipe.scene, tod, track); env.setQuality(sceneOf(q));
      let world: Place['world'];
      try { await breathe(); stale(); world = await createWorld(track, env, sceneOf(q)); if (id !== job || dead) { world.dispose(); throw new Error('superseded'); } } catch (e) { env.dispose(); throw e; }
      pipe.scene.add(world.root); pipe.haze = HAZE[tod];
      const rig = createCameraRig({ camera: pipe.camera, track, ground, towers: world.cameraTowers, reducedMotion: calmMq.matches, onCut: () => pipe.cut() });
      const fx = createEffects({ pipeline: pipe, ground, env, quality: q });
      place = { key, track, tod, quality: q, ground, env, world, rig, fx }; if (id !== job) { drop(); throw new Error('superseded'); }
      return place;
    })();
    building = { key, p }; alive(); void p.catch(() => {}).then(() => { if (building?.p === p) building = null; });
    return p;
  }
  /** Builds and compiles while the player is still looking at the sheet, so the button answers at once. */
  async function prepare(track: Track, tod: TimeOfDay, ready: Promise<boolean>) {
    if (phase !== 'sheet') return;
    try { const p = await ensure(track, tod, ready); if (place !== p) return; await breathe(); await warmUp(p); }
    catch (e) { if ((e as Error).message !== 'superseded') console.warn('[race] could not prepare the circuit early', e); }
  }
  /** Shaders, textures, shadow maps, car bodies, the reveal's maps and the rivals' plans: each in its own task, once per place. */
  function warmUp(p: Place): Promise<void> {
    return p.warm ??= (async () => {
      const step = async () => { await breathe(); if (place !== p || dead) throw new Error('superseded'); }, t = p.track, s = sheet.settings;
      p.field = await buildFieldSlowly(t); await step();
      createRace(t, { laps: s.laps, rivals: s.rivals, pace: s.pace, seed: 1 }, createField(t, { pace: s.pace, seed: 1 })); await step();       // fills the caches for this pace
      warmCarGeometry(); await step();
      if (!run) for (let i = 0; i < cars.length; i++) { const v = warmViews[i], q = t.grid[(i + 7) % 8], a = { x: 0, y: 0, z: 0, yaw: 0 }; p.ground.place(q.s, q.n, a); standAt(v, t, p.ground, q.s, a.x, a.z, a.yaw, 0); pipe.scene.add(cars[i].root); cars[i].update(v, { ...ctx, dt: 0, views: warmViews, player: warmViews[0] }); }
      await step(); const you = run ? views : warmViews; let shown = false; pipe.paper.prime(p.field);
      await pipe.warm(() => { if (place !== p) throw new Error('superseded'); shown = pipe.paper.enabled; pipe.paper.enabled = true; pipe.sheetOnly = false; revealUniforms.uReveal.value = 1e6; p.env.setFade(1); p.rig.snap(you[0]); p.world.update({ ...ctx, dt: 0, views: you, player: you[0] }); });
      pipe.paper.enabled = shown; reveal?.redraw(); await step();                                                                              // same task as the hidden frame: it never reaches the screen
      p.heights = await scanWorldAhead(pipe, t, p.world.root); p.warmed = true;
    })().catch(e => { p.warm = undefined; throw e; });
  }
  const warmViews: CarView[] = NUMBERS.map((_, i) => ({ id: i, isPlayer: i === 0, pos: pipe.camera.position.clone(), yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0, steer: 0, wheelAngle: new Float64Array(4), wheelY: new Float64Array(4), wheelUse: new Float64Array(4), wheelSurf: new Uint8Array(4), wheelOmega: new Float64Array(4), wheelLoad: new Float64Array(4).fill(1960), rpm: 4000, gear: 1, throttle: 0, brake: 0, latG: 0, longG: 0, tow: 0, hit: 0 }));
  /** The sheet has nothing to race any more. */
  function forget() { if (phase !== 'sheet') return; wanted = ''; job++; const b = building?.p; if (b) void b.catch(() => {}).then(() => { if (phase === 'sheet' && !wanted) drop(); }); else drop(); }

  // ---------------------------------------------------------------- race
  let seed = 1;
  function newRun(p: Place, req: RaceRequest): Run {
    const s = req.settings, race = createRace(p.track, { laps: s.laps, rivals: s.rivals, pace: s.pace, seed: seed++ }, createField(p.track, { pace: s.pace, seed: seed * 7 + p.track.seed % 1000 }));
    const code = req.challenge ? o.ghostFor(req.challenge.track) : undefined, g = code ? decodeGhost(p.track, code) : null;
    const dare: Dare | null = req.challenge && req.challenge.lapMs > 0 ? { ms: req.challenge.lapMs, path: g?.path } : null;
    const hud = createHud(root, { track: p.track, laps: s.laps, playerId: 0, challenge: dare, device: () => input.source, onPortrait: b => { turned = b; } });
    hud.setMode(prefs.hud ?? 'full');
    const ghost = g ? createGhostRun(g.path, p.track, p.ground) : null, ghostCar = ghost ? createCarModel({ colour: '#dfe9f2', number: 0, code: 'GHO', isPlayer: false, quality, ghost: true }) : null;
    if (ghostCar) { ghostCar.setFade(0); pipe.scene.add(ghostCar.root); }
    views.length = 0; views.push(...race.views); ctx.player = race.views[0];
    cars.forEach((c, i) => { if (i < views.length) pipe.scene.add(c.root); else c.root.removeFromParent(); }); cars[0].setCockpit(cockpit = false);
    p.fx.clear(); p.world.setLamps(0); lampsSeen = false; throttleHeld = false; ghostK = 0;
    return { race, hud, req, laps: s.laps, dare, ghost, ghostCar };
  }
  function endRun() { if (!run) return; run.hud.dispose(); run.ghostCar?.dispose(); run = null; views.length = 0; }

  async function race(req: RaceRequest) {
    if (phase !== 'sheet' || dead) return; go('leaving'); void o.audio()?.resume();
    const track = req.track, tod = req.settings.tod, key = keyOf(track, tod);
    const seat = (p: Place) => { run = newRun(p, req); o.audio()?.setStands(p.world.stands); updateCars(0); if (run.ghostCar) void pipe.compile(); };
    try {
      if (place && place.key !== key) { job++; drop(); }
      const leaving = sheet.leave(); if (place?.warmed) { await breathe(); if (place?.warmed) seat(place); }                                  // while the words fade off the paper
      const h = await leaving; if (!h) throw new Error('no handover');
      pipe.resize(); stage.hidden = false; tName.textContent = track.name; tFacts.textContent = `${(track.length / 1000).toFixed(3)} km, 코너 ${track.corners.length}개`;
      pipe.blur = calmMq.matches ? 0 : 1;
      const rv = reveal = createReveal({
        pipeline: pipe, track, ground: groundOf(track), sheet: h, reducedMotion: calmMq.matches, landing: p => place!.rig.landing(views[0], p), field: place?.field, world: () => place!.world.root,
        env: { setFade: k => place?.env.setFade(k), get sunDir() { return place?.env.sunDir ?? sunGuess; } },
        onBeat: b => { if (b === 'fly') { o.audio()?.setRunning(true); title.classList.add('is-on'); } },
      });
      rv.prepare(); await swapSheet(h.dpr); rv.start(); go('reveal'); start();
      const slow = window.setTimeout(() => notice('Building the circuit.'), 3500), p = await ensure(track, tod, req.ready).finally(() => clearTimeout(slow));
      if (!at('reveal')) return;
      if (!run) { await breathe(); seat(p); } if (!p.warmed) { await warmUp(p); if (!at('reveal')) return; }
      await rv.worldReady({ heights: p.heights, warm: true }); document.querySelector('.app-notice[role=status]')?.remove();
    } catch (e) { console.error('[race] could not start', e); reveal?.dispose(); reveal = null; stop(); endRun(); stage.hidden = true; go('sheet'); await sheet.enter({ state: 'keep', instant: true }); notice(probe().ok ? 'The race could not start. Try again.' : NO_START, { action: 'Close' }); }
  }
  const NO_START = 'This browser cannot show the race.', sunGuess = pipe.camera.position.clone().set(.5, .6, .4);
  /** The 3D view already shows the same picture underneath. At high pixel ratios it is a touch softer, so it fades. */
  async function swapSheet(dpr: number) {
    if (dpr > 1.01 && !calmMq.matches) { const a = sheet.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'linear', fill: 'forwards' }); await a.finished.catch(() => {}); sheet.hide(); a.cancel(); } else sheet.hide();
  }
  function land() {
    reveal = null; toGrid(4.2);
  }
  /** Cars on the grid, lamps still dark. */
  function toGrid(orbit: number) {
    const p = place!; go('grid'); p.rig.snap(views[0]); p.rig.startGrid(orbit); input.setMode('race'); o.audio()?.setRunning(true); setTheme(true);
    const r = run!; window.setTimeout(() => { if (run === r && (phase === 'grid' || phase === 'race')) { title.classList.remove('is-on'); r.hud.setVisible(true); } }, orbit > 3 ? 700 : 150);
  }
  function again() {
    if (!run || !place || (phase !== 'results' && phase !== 'paused')) return;
    unmount(); const req = run.req, p = place; endRun(); run = newRun(p, req); updateCars(0); results.close(); start(); toGrid(2.6);
  }
  async function leave(to: 'keep' | 'empty') {
    if (phase !== 'results' && phase !== 'paused') return;
    go('leaving'); o.audio()?.setRunning(false); input.setMode('menu'); setTheme(false);
    stop(); await sheet.enter({ state: to, instant: true }); const now = pause.isOpen && instant();       // the drawing lies underneath; the printed sheet slides off it
    pause.close({ instant: now }); results.close(); await new Promise(f => setTimeout(f, now ? 0 : 230)); unmount(); endRun(); stage.hidden = true; go('sheet');
    if (to === 'empty' || !sheet.track) forget();
  }

  // ---------------------------------------------------------------- pause
  const instant = () => input.source !== 'touch';
  function doPause() {
    if ((phase !== 'grid' && phase !== 'race') || !run || !place) return; held = phase; phase = 'paused'; const r = run.race, me = r.state[0];
    o.audio()?.setRunning(false); input.setMode('menu'); stopDraw = .5;
    pause.open({ track: place.track, lap: me.lap, laps: run.laps, pos: me.pos, cars: r.cars.length, driven: r.recording(0), lapTime: r.phase === 'racing' ? me.lapTime : undefined, source: input.source }, { instant: instant() });
  }
  function resume() { if (phase !== 'paused') return; phase = held; pause.close({ instant: instant() }); input.setMode('race'); o.audio()?.setRunning(true); throttleHeld = false; start(); }

  // ---------------------------------------------------------------- after the flag
  function flag() { go('flag'); input.setMode('menu'); place!.rig.startFinish(views[0]); cars[0].setCockpit(cockpit = false); }
  function showResults() {
    if (phase !== 'flag' || !run || !place) return; go('results'); sinceUi = 0;
    const r = run.race, me = r.state[0], best = r.bestLapPath(0), ms = Math.round(me.bestLap * 1000), t = place.track, drawn = !run.req.challenge && !sheetIsPreset(t);
    const url = buildShareUrl(location.href, { code: t.code, name: t.name, ...(ms > 0 ? { ms, ghost: encodeGhost(t, best, ms) || undefined } : {}) });
    try { history.replaceState(null, '', url); } catch { /* sandboxed page */ }
    run.hud.setVisible(false); o.audio()?.setRunning(false);
    results.open({ track: t, playerId: 0, state: r.state, laps: run.laps, bestPath: best, shareUrl: url, drawn, challenge: run.dare, captureFrame: f => shot(f, best) });
    window.setTimeout(mount, 340);
  }
  const PRINTED = /^(saltmarsh|col de verre|old harbour|pinewood|little oval)$/i, sheetIsPreset = (t: Track) => PRINTED.test(t.name);
  /** While the results are up, the race goes on in a small print on the sheet. */
  function mount() {
    if (phase !== 'results' || mounted || !live.offsetParent) { if (phase === 'results' && !live.offsetParent) stopDraw = 0; return; }
    mounted = true; liveSlot.append(canvas); pipe.resize(); pipe.cut();
  }
  function unmount() { if (!mounted) return; mounted = false; stage.append(canvas); pipe.resize(); pipe.cut(); }

  /** One real frame of the race for the share card: everybody where they were at the hardest corner of the best lap. */
  async function shot(format: CardFormat, best: readonly PathSample[]) {
    if (!run || !place || best.length < 30) return null; const pan = { x: 0, z: 0 }, fences = pipe.scene.getObjectsByProperty('name', 'fence'); const p = place, r = run.race, all = r.recording(0), others = r.cars.map((_, i) => i ? r.recording(i) : []);
    return takeShareFrame({
      camera: pipe.camera, capture: (w, h) => { const seen = fences.map(f => f.visible); for (const f of fences) f.visible = false; const b = pipe.capture(w, h, pan); fences.forEach((f, i) => { f.visible = seen[i]; }); return b; }, path: best, format,
      pose(s) {
        pan.x = Math.sin(s.yaw) * s.v / 110; pan.z = Math.cos(s.yaw) * s.v / 110;
        let t0 = 0, d = 1e9; for (const q of all) { const e = Math.hypot(q.x - s.x, q.z - s.z) + Math.abs(q.v - s.v); if (e < d) { d = e; t0 = q.t; } }
        views.forEach((v, i) => { const q = i ? sampleAt(others[i], t0) : s; if (!q) return; standAt(v, p.track, p.ground, q.s, q.x, q.z, q.yaw, q.v); v.latG = q.latG; v.brake = q.brake; v.throttle = q.brake > .05 ? 0 : 1; v.rpm = 11000; });
        const c = pipe.camera, sn = Math.sin(s.yaw), cs = Math.cos(s.yaw); c.position.set(s.x - sn * 6 - cs * 5, s.y + 2, s.z - cs * 6 + sn * 5); c.lookAt(s.x, s.y + .3, s.z); c.updateMatrixWorld(); cars[0].forceLod(0);
        if (run?.ghostCar) run.ghostCar.setFade(0);
        ctx.dt = 1 / 30; for (let k = 0; k < 24; k++) p.world.update(ctx); p.env.update(ctx); for (let k = 0; k < 10; k++) for (let i = 0; i < views.length; i++) cars[i].update(views[i], ctx); pipe.setCars(views); pipe.cut();
      },
      restore() { cars[0].forceLod(null); r.step(0, OFF); updateCars(0); pipe.cut(); },
    });
  }

  // ---------------------------------------------------------------- frame
  const OFF = { throttle: 0, brake: 0, steer: 0, device: 'keys' as const, shift: 0 as const };
  function updateCars(dt: number) { ctx.dt = dt; for (let i = 0; i < views.length; i++) cars[i].update(views[i], ctx); }
  function events(r: Run, p: Place) {
    const q = r.race.events, a = o.audio(); if (!q.length) return;
    for (let i = 0; i < q.length; i++) {
      const e: RaceEvent = q[i]; r.hud.event(e); a?.race(e); p.fx.race(e); log?.push(e);
      if (e.t === 'lamp') { p.world.setLamps(e.count); lampsSeen = true; } else if (e.t === 'go') { p.world.setLamps(0); throttleHeld = false; go('race'); }
      else if (e.t === 'finish' && e.car === 0) flag();
    }
    q.length = 0;
  }
  function ghosts(r: Run, dt: number) {
    if (!r.ghost || !r.ghostCar) return; const me = r.race.state[0], on = r.race.phase === 'racing' && r.ghost.at(me.lapTime, dt); let k = 0;
    if (on) { const g = r.ghost.view.pos, c = pipe.camera.position, near = Math.hypot(g.x - c.x, g.y - c.y, g.z - c.z); k = Math.min(1, Math.max(0, (near - 5) / 7)); }   // never a wall of glass in front of the lens
    ghostK += (k - ghostK) * Math.min(1, dt * 6); r.ghostCar.setFade(ghostK < .01 ? 0 : ghostK); if (ghostK >= .01 && on) r.ghostCar.update(r.ghost.view, ctx);
  }
  let log: RaceEvent[] | null = o.debug ? [] : null, camHook: ((c: typeof pipe.camera, v: CarView) => void) | null = null, timing: ((cpu: number, dt: number) => void) | null = null;

  function frame(dt: number) {
    const p = place, r = run, a = o.audio(); clock += dt; ctx.time += dt; ctx.dt = dt;
    if (phase === 'reveal') {
      const on = reveal ? reveal.update(dt) : false;
      if (r && p) { updateCars(dt); p.world.update(ctx); p.env.update(ctx); pipe.setCars(views); if (reveal && reveal.time > 3) a?.frame(ctx, 'chase'); }
      if (!on && r && p) { land(); p.rig.update(0, views[0]); }
      gov.frame(dt, pipe.sheetOnly && p?.warmed ? 'still' : 'idle'); pipe.render(dt); return;
    }
    if (!r || !p) return;
    if (turned && (phase === 'grid' || phase === 'race')) { input.read(dt); r.hud.update(r.race, 0); return; }      // the prompt covers the picture
    if (phase === 'paused') { input.read(dt); if ((stopDraw -= dt) > 0) pipe.render(dt); return; }
    const you = input.read(dt), rig = p.rig;
    if (phase === 'grid') {
      if (clock > .5) r.race.start();
      // Throttle held from before the first lamp is not a jump start: it only counts once it is pressed again.
      if (!lampsSeen) throttleHeld = you.throttle > .05; else if (you.throttle < .05) throttleHeld = false;
      if (throttleHeld || !lampsSeen) you.throttle = 0;
    }
    if (phase === 'race' && r.req.settings.brakes !== 'off') brakeHelp(p.track, r.race.locs[0], views[0].speed, views[0].yaw, you);
    r.race.step(dt, you); events(r, p); updateCars(dt); ghosts(r, dt);
    if (rig.shot === 'none' && rig.mode !== wantCam && (phase === 'grid' || phase === 'race')) rig.setMode(wantCam);
    const inside = rig.shot === 'none' && rig.mode === 'cockpit'; if (inside !== cockpit) cars[0].setCockpit(cockpit = inside);
    rig.update(dt, views[0]); camHook?.(pipe.camera, views[0]); pipe.tele = !mounted && (rig.shot === 'finish' || (rig.shot === 'none' && rig.mode === 'tv'));
    p.world.update(ctx); p.env.update(ctx); p.fx.update(ctx); pipe.setCars(views);
    a?.frame(ctx, rig.shot === 'finish' ? 'tv' : rig.mode); if (phase === 'race') input.feedback(views[0]);
    if (phase !== 'results') r.hud.update(r.race, dt); else if ((sinceUi += dt) > .5) { sinceUi = 0; results.update(r.race.state); liveCap.textContent = r.race.allFinished() ? '레이스 종료' : '레이스 진행 중'; }
    if (phase === 'flag') { if (clock > 3.4) r.hud.setVisible(false); if (clock > 7.5) showResults(); }
    if (phase !== 'results' || mounted || clock < .5) pipe.render(dt);
    gov.frame(dt, phase === 'grid' && clock > .4 ? 'grid' : phase === 'race' ? 'race' : 'idle');
    if (gov.slow && !slowTold && phase === 'race') { slowTold = true; r.hud.message('Running slowly on this device'); }
  }
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick); const dt = Math.min(.1, Math.max(0, (now - last) / 1000)); last = now; const t0 = timing ? performance.now() : 0;
    try { frame(dt); } catch (e) { stop(); console.error('[race] stopped', e); notice('The race stopped because of an error.', { action: 'Reload', onAction: () => location.reload() }); }
    timing?.(performance.now() - t0, dt);
  };
  function start() { if (raf) return; last = performance.now(); raf = requestAnimationFrame(tick); }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  // ---------------------------------------------------------------- controls
  input.onAction(a => {
    const driving = phase === 'grid' || phase === 'race';
    if (a === 'mute') { if (phase === 'sheet') return; const m = !o.muted(); o.onMute(m); if (run && phase !== 'results') run.hud.message(m ? '소리 꺼짐' : '소리 켜짐'); }
    else if (a === 'pause' && driving) doPause();
    else if (a === 'back') { if (phase === 'paused') pause.back(); else if (phase === 'results') results.back(); else if (phase === 'flag') showResults(); }
    else if (a === 'confirm' && phase === 'flag' && clock > 1.5) showResults();
    else if (a === 'camera' && driving && place) { if (place.rig.shot !== 'none') place.rig.endGrid(.6); else { wantCam = place.rig.cycle(); save(); } }
    else if (a === 'reset' && phase === 'race' && run && ctx.time - resetAt > 1.2) { resetAt = ctx.time; run.race.resetCar(0); }
    else if (a === 'hud' && driving && run) { prefs.hud = run.hud.cycle(); save(); }
  });
  const skipKey = (e: KeyboardEvent) => { if (phase === 'reveal' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && e.key !== 'm' && e.key !== 'M' && e.key !== 'Tab') { e.preventDefault(); reveal?.skip(); } }, skipTap = () => { if (phase === 'reveal') reveal?.skip(); else if (phase === 'flag' && clock > 1.5) showResults(); };
  const onSize = () => { pipe.resize(); };
  addEventListener('keydown', skipKey); stage.addEventListener('pointerdown', skipTap); addEventListener('resize', onSize);
  const watch = new ResizeObserver(onSize); watch.observe(stage);                                      // turning a phone can report its new size late
  // Phones stop the sound for a call or a locked screen, and only a touch may start it again.
  const wake = () => { const a = o.audio(); if (phase !== 'sheet' && a?.context && a.context.state !== 'running' && !o.muted()) void a.resume(); }; addEventListener('pointerup', wake, { passive: true });
  const theme = document.querySelector<HTMLMetaElement>('meta[name=theme-color]'); function setTheme(raceOn: boolean) { if (theme) theme.content = raceOn ? '#14161A' : '#F1F2EE'; }
  const alive = () => { if (coarse) running(!dead && !document.hidden && (!!place || !!building)); }; document.addEventListener('visibilitychange', alive); const gone = () => { if (coarse) running(false); }; addEventListener('pagehide', gone);
  pipe.onContext(s => { if (s === 'lost' && coarse) { gone(); playSafe(); } if (s === 'lost' && phase === 'sheet' && o.onLost) { o.onLost(); return; } stop(); o.audio()?.setRunning(false); if (s === 'lost') notice('The graphics card dropped the picture. Reload to carry on; your circuit is kept.', { action: 'Reload', onAction: () => location.reload() }); });

  return {
    race, prepare, forget,
    get phase() { return phase; },
    dispose() { dead = true; stop(); endRun(); drop(); for (const c of cars) c.dispose(); input.dispose(); pause.dispose(); results.dispose(); removeEventListener('keydown', skipKey); removeEventListener('resize', onSize); removeEventListener('pointerup', wake); document.removeEventListener('visibilitychange', alive); removeEventListener('pagehide', gone); gone(); watch.disconnect(); pipe.dispose(); stage.remove(); title.remove(); },
    /** Test hooks only: src/app/debug.ts. */
    inside: {
      pipe, input, gov, ctx, views, get cars() { return cars; }, get place() { return place; }, get run() { return run; }, get reveal() { return reveal; }, phone, speed: prefs.speed, get log() { return log; }, get quality() { return quality; },
      frame, start, stop, showResults, leave, again, doPause, resume, shot, setTier,
      setCamera(m: CameraMode) { wantCam = m; }, set camHook(f: typeof camHook) { camHook = f; }, set timing(f: typeof timing) { timing = f; },
    },
  };
}
