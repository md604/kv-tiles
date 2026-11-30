// Background measuring grid (graph paper with edge rulers) and the measure-tool
// overlay. Both are plain 2D canvases: the grid sits behind the transparent
// WebGL canvas, the measure layer sits in front of it. The scene's dirty-flag
// loop calls draw() after every render.

import { computeEdgeMarks } from './tiles.js';

const MAJORS = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]; // cm

const COL = {
  bg: '#0f1216',
  minor: 'rgba(148, 163, 184, 0.065)',
  major: 'rgba(148, 163, 184, 0.15)',
  stripBg: 'rgba(13, 17, 23, 0.9)',
  tick: 'rgba(148, 163, 184, 0.45)',
  label: '#7d8ba0',
  dim: '#58627a',
  mea: '#6ea8ff',
  meaSoft: 'rgba(110, 168, 255, 0.45)',
  meaFaint: 'rgba(110, 168, 255, 0.28)',
  pill: 'rgba(10, 14, 20, 0.88)',
  text: '#a7ccff',
  mark: 'rgba(148, 178, 220, 0.5)',
  markText: '#9db4d8',
};

const RULER_H = 22; // top strip height (px)
const RULER_W = 30; // left strip width (px)
const DIM_OFF = 18; // px offset of tile-edge dimension marks from the wall side
const MONO = '10px ui-monospace, "SF Mono", Menlo, Consolas, monospace';

const round1 = (v) => Math.round(v * 10) / 10;
const fmtNum = (v) => {
  const r = round1(Math.abs(v));
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

export class GridRuler {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = 0; this.H = 0; this.dpr = 1;
  }

  setSize(w, h, dpr) {
    this.W = w; this.H = h; this.dpr = dpr;
    this.c.width = Math.max(1, Math.round(w * dpr));
    this.c.height = Math.max(1, Math.round(h * dpr));
  }

  draw(scene) {
    const { ctx } = this;
    const W = scene.W, H = scene.H, ppc = scene.ppc;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, W, H);

    const x0 = scene.cx - W / 2 / ppc, x1 = scene.cx + W / 2 / ppc;
    const y0 = scene.cy - H / 2 / ppc, y1 = scene.cy + H / 2 / ppc;

    const major = MAJORS.find((m) => m * ppc >= 64) ?? MAJORS[MAJORS.length - 1];
    const minor = major / 5;
    const step = minor * ppc >= 9 ? minor : major;

    const toPxX = (wx) => W / 2 + (wx - scene.cx) * ppc;
    const toPxY = (wy) => H / 2 - (wy - scene.cy) * ppc;

    const isMajor = (i) => ((i % 5) + 5) % 5 === 0;

    const vMinor = [], vMajor = [], hMinor = [], hMajor = [];
    for (let i = Math.floor(x0 / step) - 1; i <= Math.ceil(x1 / step) + 1; i++) {
      const px = Math.round(toPxX(i * step)) + 0.5;
      if (px < RULER_W || px > W) continue;
      (isMajor(i) ? vMajor : vMinor).push(px);
    }
    for (let j = Math.floor(y0 / step) - 1; j <= Math.ceil(y1 / step) + 1; j++) {
      const py = Math.round(toPxY(j * step)) + 0.5;
      if (py < RULER_H || py > H) continue;
      (isMajor(j) ? hMajor : hMinor).push(py);
    }

    const lines = (xs, ys, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const px of xs) { ctx.moveTo(px, 0); ctx.lineTo(px, H); }
      for (const py of ys) { ctx.moveTo(0, py); ctx.lineTo(W, py); }
      ctx.stroke();
    };
    lines(vMinor, hMinor, COL.minor);
    lines(vMajor, hMajor, COL.major);

    // Ruler strips along the top and left edges.
    ctx.fillStyle = COL.stripBg;
    ctx.fillRect(0, 0, W, RULER_H);
    ctx.fillRect(0, 0, RULER_W, H);
    ctx.strokeStyle = COL.tick;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const px of vMajor) { ctx.moveTo(px + 0.5, RULER_H); ctx.lineTo(px + 0.5, RULER_H + 6); }
    for (const py of hMajor) { ctx.moveTo(RULER_W, py + 0.5); ctx.lineTo(RULER_W + 6, py + 0.5); }
    ctx.stroke();
    ctx.strokeStyle = COL.major;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H + 0.5); ctx.lineTo(W, RULER_H + 0.5);
    ctx.moveTo(RULER_W + 0.5, 0); ctx.lineTo(RULER_W + 0.5, H);
    ctx.stroke();

    ctx.font = MONO;
    ctx.fillStyle = COL.label;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (let i = Math.floor(x0 / major); i <= Math.ceil(x1 / major); i++) {
      const px = toPxX(i * major);
      if (px < RULER_W + 10 || px > W - 4) continue;
      ctx.fillText(fmtNum(i * major), px, 13);
    }
    ctx.textAlign = 'right';
    for (let j = Math.floor(y0 / major); j <= Math.ceil(y1 / major); j++) {
      const py = toPxY(j * major);
      if (py < RULER_H + 10 || py > H - 4) continue;
      ctx.fillText(fmtNum(j * major), RULER_W - 5, py + 3);
    }
    ctx.fillStyle = COL.dim;
    ctx.fillText('cm', RULER_W - 5, 13);
    ctx.textAlign = 'left';
  }
}

export class MeasureLayer {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = 0; this.H = 0; this.dpr = 1;
  }

  setSize(w, h, dpr) {
    this.W = w; this.H = h; this.dpr = dpr;
    this.c.width = Math.max(1, Math.round(w * dpr));
    this.c.height = Math.max(1, Math.round(h * dpr));
  }

  draw(scene) {
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    const m = scene?.measure;
    if (!m) return;

    if (scene.showEdgeMarks) this.edgeMarks(ctx, scene);

    const items = m.list.slice();
    let preview = null;
    if (m.drag && (m.drag.cx !== m.drag.ax || m.drag.cy !== m.drag.ay)) {
      preview = { ax: m.drag.ax, ay: m.drag.ay, bx: m.drag.cx, by: m.drag.cy };
    } else if (m.anchor && m.cursor) {
      preview = { ax: m.anchor.x, ay: m.anchor.y, bx: m.cursor.x, by: m.cursor.y };
    }
    if (preview) items.push({ ...preview, preview: true });
    for (const it of items) this.legs(ctx, scene, it);
    if (m.anchor) this.crosshair(ctx, scene, m.anchor);
  }

  legs(ctx, scene, m) {
    const A = scene.worldToScreen(m.ax, m.ay);
    const B = scene.worldToScreen(m.bx, m.by);
    const C = scene.worldToScreen(m.bx, m.ay); // corner of the L
    const solid = m.preview ? COL.meaSoft : COL.mea;
    const dx = Math.abs(m.bx - m.ax);
    const dy = Math.abs(m.by - m.ay);

    ctx.lineWidth = 1.5;
    if (dx > 0.01) {
      ctx.strokeStyle = solid;
      ctx.beginPath(); ctx.moveTo(A.sx, A.sy); ctx.lineTo(C.sx, C.sy); ctx.stroke();
    }
    if (dy > 0.01) {
      ctx.strokeStyle = solid;
      ctx.beginPath(); ctx.moveTo(C.sx, C.sy); ctx.lineTo(B.sx, B.sy); ctx.stroke();
    }
    if (dx > 0.01 && dy > 0.01) {
      ctx.strokeStyle = m.preview ? COL.meaFaint : COL.meaFaint;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(A.sx, A.sy); ctx.lineTo(B.sx, B.sy); ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = solid;
    for (const p of [A, B, C]) {
      ctx.beginPath(); ctx.arc(p.sx, p.sy, 3, 0, Math.PI * 2); ctx.fill();
    }

    if (dx > 0.5) {
      this.pill(ctx, `↔ ${fmtNum(dx)} cm`, (A.sx + C.sx) / 2, A.sy - 10, 'center');
    }
    if (dy > 0.5) {
      this.pill(ctx, `↕ ${fmtNum(dy)} cm`, C.sx - 8, (A.sy + B.sy) / 2 + 3, 'right');
    }
    ctx.fillStyle = COL.dim;
    ctx.font = MONO;
    ctx.textAlign = 'left';
    ctx.fillText(`(${fmtNum(m.ax)}, ${fmtNum(m.ay)})`, A.sx + 6, A.sy + 12);
    if (!m.preview) ctx.fillText(`(${fmtNum(m.bx)}, ${fmtNum(m.by)})`, B.sx + 6, B.sy + 12);
  }

  crosshair(ctx, scene, p) {
    const s = scene.worldToScreen(p.x, p.y);
    ctx.strokeStyle = COL.mea;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(s.sx - 7, s.sy); ctx.lineTo(s.sx + 7, s.sy);
    ctx.moveTo(s.sx, s.sy - 7); ctx.lineTo(s.sx, s.sy + 7);
    ctx.stroke();
  }

  // Dimension marks along the four wall sides: the visible extent of every
  // tile part touching that side (with a dimension-line pill per segment).
  edgeMarks(ctx, scene) {
    const st = scene.getState();
    for (const wall of st.walls) {
      const tile = st.tiles.find((t) => t.id === wall.tileId) ?? null;
      if (!tile) continue;
      const marks = computeEdgeMarks(wall, tile, wall.grid);
      this.dimH(ctx, scene, wall, marks.bottom, 1);
      this.dimH(ctx, scene, wall, marks.top, -1);
      this.dimV(ctx, scene, wall, marks.left, -1);
      this.dimV(ctx, scene, wall, marks.right, 1);
    }
  }

  dimH(ctx, scene, wall, spans, side) {
    if (!spans?.length) return;
    for (const [a, b] of spans) {
      const wy = side > 0 ? wall.y : wall.y + wall.h;
      const P1 = scene.worldToScreen(wall.x + a, wy);
      const P2 = scene.worldToScreen(wall.x + b, wy);
      const y = P1.sy + side * DIM_OFF;
      if (P1.sx > this.W + 40 || P2.sx < -40 || y < -20 || y > this.H + 20) continue;
      const x1 = Math.max(P1.sx, RULER_W + 2), x2 = Math.min(P2.sx, this.W - 2);
      const span = P2.sx - P1.sx;
      if (span < 10) continue;
      ctx.strokeStyle = COL.mark;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y); ctx.lineTo(x2, y);
      ctx.moveTo(x1, y - 4); ctx.lineTo(x1, y + 4);
      ctx.moveTo(x2, y - 4); ctx.lineTo(x2, y + 4);
      ctx.stroke();
      const text = fmtNum(b - a);
      const w = ctx.measureText(text).width + 10;
      if (span > w + 12) this.pill(ctx, text, (P1.sx + P2.sx) / 2, y + 4, 'center', COL.markText);
    }
  }

  dimV(ctx, scene, wall, spans, side) {
    if (!spans?.length) return;
    const clampTickY = (v) => Math.min(this.H, Math.max(RULER_H, v));
    for (const [a, b] of spans) {
      const wx = side > 0 ? wall.x + wall.w : wall.x;
      const P1 = scene.worldToScreen(wx, wall.y + a);
      const P2 = scene.worldToScreen(wx, wall.y + b);
      const x = P1.sx + side * DIM_OFF;
      if (x < -20 || x > this.W + 20) continue;
      const top = Math.max(Math.min(P1.sy, P2.sy), -40);
      const bottom = Math.min(Math.max(P1.sy, P2.sy), this.H + 40);
      if (bottom - top < 10) continue;
      const y1 = Math.max(top, RULER_H + 2), y2 = Math.min(bottom, this.H - 2);
      if (y2 - y1 < 4) continue;
      ctx.strokeStyle = COL.mark;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y1); ctx.lineTo(x, y2);
      ctx.moveTo(x - 4, clampTickY(P1.sy)); ctx.lineTo(x + 4, clampTickY(P1.sy));
      ctx.moveTo(x - 4, clampTickY(P2.sy)); ctx.lineTo(x + 4, clampTickY(P2.sy));
      ctx.stroke();
      const text = fmtNum(b - a);
      const w = ctx.measureText(text).width + 10;
      if (bottom - top > w + 12) this.pill(ctx, text, x, (P1.sy + P2.sy) / 2 + 5, 'center', COL.markText);
    }
  }

  pill(ctx, text, x, y, align, color = COL.text) {
    ctx.font = MONO;
    const w = ctx.measureText(text).width + 12;
    const h = 16;
    const left = align === 'right' ? x - w : x - w / 2;
    ctx.fillStyle = COL.pill;
    ctx.strokeStyle = COL.meaFaint;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(left, y - h + 2, w, h, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.fillText(text, left + 6, y - 4);
  }
}
