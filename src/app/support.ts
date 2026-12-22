// What this machine can do, and what the player chose last time.
import type { CameraMode, Quality } from '../contracts';
import type { HudMode } from '../ui/hud';

export const NO_3D = '이 브라우저에서는 레이스를 표시할 수 없어요. 최신 Chrome, Safari, Edge 또는 Firefox에서 열어 주세요.';
let known: { ok: boolean; gpu: string } | null = null;
export function probe(): { ok: boolean; gpu: string } {
  if (known) return known;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 1; const gl = c.getContext('webgl2');
    if (!gl) return known = { ok: false, gpu: '' };
    const x = gl.getExtension('WEBGL_debug_renderer_info'), gpu = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''), ok = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('WEBGL_lose_context')?.loseContext(); return known = { ok, gpu };
  } catch { return known = { ok: false, gpu: '' }; }
}
/** Starting tier from the name of the graphics chip. The governor corrects it on the grid. */
export function tierFor(gpu: string, coarse: boolean): Quality {
  if (coarse) return 'low';
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (/intel.*\bu?hd graphics|intel.*\bgma\b|mali-|adreno|powervr/i.test(gpu)) return 'low';             // a tenth of an M1: Medium would start with a slide show
  if (/apple m\d+ (pro|max|ultra)|rtx|radeon.*(rx [5-9]\d{3}|pro w)|geforce gtx 1[06][678]0|arc\S* [ab]\d{3}/i.test(gpu)) return 'high';
  return 'medium';
}

export interface Prefs { quality?: Quality; gpu?: string; /** Best speed ever measured, see phoneSpeed(). */ speed?: number; camera?: CameraMode; hud?: HudMode }
const KEY = 'paperprix.race.1', QS = ['low', 'medium', 'high'], CAMS = ['chase', 'tcam', 'cockpit', 'tv'], HUDS = ['full', 'minimal', 'off'];
export function readPrefs(): Prefs {
  try { const j = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; return { quality: QS.includes(j.quality) ? j.quality : undefined, gpu: typeof j.gpu === 'string' ? j.gpu : undefined, speed: Number.isFinite(j.speed) ? j.speed : undefined, camera: CAMS.includes(j.camera) ? j.camera : undefined, hud: HUDS.includes(j.hud) ? j.hud : undefined }; } catch { return {}; }
}
export function writePrefs(p: Prefs) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode */ } }

// ---------------------------------------------------------------- phones: their chips do not say what they are, so ask them to work
/** Billions of multiply-adds a second, times two (GFLOPS), from a small hidden picture. Takes about 0.2 s, so it runs once per visit, while nothing moves. 0 if it cannot be measured. */
export function phoneSpeed(): number {
  try {
    const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const gl = c.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'high-performance' }); if (!gl) return 0;
    const sh = (t: number, s: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x); return x; }, p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\nvoid main(){ gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }'));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; uniform int n; out vec4 o; void main(){ vec4 a = gl_FragCoord.xyxy * .001, b = a.yzwx + .5; for (int i = 0; i < n; i++) { a = a * b + b; b = b * a - a; a = a * .5 + b; b = b * .25 + a; a = fract(a); b = fract(b); } o = a + b; }'));
    gl.linkProgram(p); gl.useProgram(p); const u = gl.getUniformLocation(p, 'n'), px = new Uint8Array(4); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return 0;
    const run = (n: number) => { gl.uniform1i(u, n); const t = performance.now(); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t; };
    run(1); let n = 8, best = 0; const t0 = performance.now();                    // an idle chip starts at a low clock: keep it busy, and believe the best round
    while (performance.now() - t0 < 180) { const ms = run(n); if (ms >= 4) best = Math.max(best, S * S * 40 * n / ms / 1e6); if (ms < 8) n *= 2; }
    gl.getExtension('WEBGL_lose_context')?.loseContext(); return Math.round(best);
  } catch { return 0; }
}

// ---------------------------------------------------------------- a phone that runs out of memory reloads the page without a word
const RUN = 'paperprix.running', SAFE = 'paperprix.safe', DAYS = 14;
const put = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } };
/** Down while the 3D world is up and in view. If the page starts and finds it still down, the last visit ended in a crash. */
export const running = (on: boolean) => put(RUN, on ? '1' : null);
export const playSafe = () => put(SAFE, String(Date.now()));
/** True after a crash or a lost picture in the last two weeks: stay on plain Low. Call once, before running(true). */
export function mustPlaySafe(now = Date.now()): boolean {
  try { if (localStorage.getItem(RUN)) { running(false); playSafe(); } const t = Number(localStorage.getItem(SAFE)); return t > 0 && now - t < DAYS * 864e5; } catch { return false; }
}
