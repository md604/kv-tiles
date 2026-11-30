// Small shared helpers.

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function num(v, fallback = 0) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

export const round1 = (v) => Math.round(v * 10) / 10;

export function fmtCm(v) {
  return String(round1(num(v)));
}

export function uid(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}${(Date.now() % 46656).toString(36)}`;
}

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

export const deg2rad = (d) => (Number(d) * Math.PI) / 180;
