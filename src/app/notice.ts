/** One paper slip for things that went wrong or take long. A new one replaces the old. */
let open: HTMLElement | null = null, timer = 0;
export function notice(text: string, o: { action?: string; onAction?: () => void; ms?: number } = {}): () => void {
  open?.remove(); clearTimeout(timer);
  const el = document.createElement('div'); el.className = 'app-notice slip'; el.setAttribute('role', o.action ? 'alertdialog' : 'status'); el.setAttribute('aria-label', '알림');
  const p = document.createElement('p'); p.textContent = text; el.append(p);
  if (o.action) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn-text'; b.textContent = o.action; b.onclick = () => { close(); o.onAction?.(); }; el.append(b); }
  const close = () => { el.remove(); if (open === el) open = null; };
  (document.getElementById('app') ?? document.body).append(el); open = el; if (o.ms) timer = window.setTimeout(close, o.ms);
  return close;
}
