// Original Drawing Lap mark, distinct from the upstream Paper Prix wordmark.
export const markSvg = () => `<svg viewBox="0 0 150 40" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M8 29 20 11c4-6 8-6 12-2l9 9c5 5 1 12-6 11l-9-2c-6-1-11 2-15 5" fill="none" stroke="#d7141a" stroke-width="4" stroke-linecap="round"/><path d="M8 29l9 5" fill="none" stroke="#26282c" stroke-width="2"/><text x="50" y="18" fill="#26282c" font-family="system-ui, sans-serif" font-size="12" font-weight="800">DRAWING</text><text x="50" y="34" fill="#26282c" font-family="system-ui, sans-serif" font-size="13" font-weight="800" letter-spacing="3">LAP</text></svg>`;
export function drawMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): number {
  ctx.save(); ctx.translate(x, y - size); ctx.scale(size / 40, size / 40);
  ctx.strokeStyle = '#d7141a'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke(new Path2D('M8 29 20 11c4-6 8-6 12-2l9 9c5 5 1 12-6 11l-9-2c-6-1-11 2-15 5'));
  ctx.fillStyle = '#26282c'; ctx.textAlign = 'left'; ctx.font = '800 17px sans-serif'; ctx.fillText('DRAWING LAP', 48, 29); const w = 48 + ctx.measureText('DRAWING LAP').width;
  ctx.restore(); return w * size / 40;
}
