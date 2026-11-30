// Exports of the wall drawings WITH dimension marks:
//   PDF — vector, one A4 page per wall (orientation follows the wall aspect).
//   JPG — one opaque image per wall.
// Depends on jsPDF (classic UMD build loaded as /vendor/jspdf.umd.min.js).
import { computeVisibleTiles, computeEdgeMarks } from './tiles.js';

const MARGIN = 12;       // mm page margin (PDF)
const HEADER_MM = 17;    // header text block per page
const FOOTER_MM = 9;
const DIM_OFF_MM = 7;    // dimension line offset from the wall edge (PDF)
const DIM_TICK_MM = 1.5;
const DIM_TXT_PT = 7.4;
const DIM_PAD_MM = 4;    // room for labels beyond the dimension lines

// JPG (px)
const JPG_OFF = 70;
const JPG_PAD = 44;
const JPG_HDR = 96;

function rgb(hex, fallback = [110, 118, 130]) {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// jsPDF core fonts are single-byte; keep everything Latin-1-safe.
const latin1 = (s) => String(s ?? '').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const today = () => new Date().toISOString().slice(0, 10);

// Blob URLs must stay alive until the browser has fully committed the download;
// revoking sooner (a few seconds) makes Chrome's download spinner hang forever and
// no file lands — the same reason jsPDF's own save() waits ~40 s before revoking.
const revokeTimers = new Map();
function downloadBlob(blob, name) {
  if (!(blob instanceof Blob) || blob.size === 0) {
    throw new Error(`empty image blob for “${name}” — the browser could not encode it`);
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 1000);
  clearTimeout(revokeTimers.get(url));
  revokeTimers.set(
    url,
    setTimeout(() => {
      revokeTimers.delete(url);
      URL.revokeObjectURL(url);
    }, 40_000),
  );
}

// ---- save to <project>/exports via the app server ----

const bytesToBase64 = (u8) => {
  let bin = '';
  const CHUNK = 0x8000; // avoid arg-count limits in String.fromCharCode
  for (let i = 0; i < u8.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
  }
  return btoa(bin);
};
const blobToBase64 = async (blob) => bytesToBase64(new Uint8Array(await blob.arrayBuffer()));

// Resolves with the { ok, dir, saved } body of POST /api/export;
// throws when the server is unreachable or rejects the payload.
async function postFilesToServer(files) {
  const res = await fetch('/api/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: files.map((f) => ({ name: f.name, base64: f.base64 })) }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) {
    throw new Error(body?.error ? `${body.error}` : `save failed (HTTP ${res.status})`);
  }
  return body;
}

function hasJsPdf() {
  return typeof window !== 'undefined' && !!(window.jspdf && window.jspdf.jsPDF);
}

// ---- shared geometry per wall ----

function wallDraw(wall, tile) {
  return {
    polys: tile ? computeVisibleTiles(wall, tile, wall.grid) : [],
    marks: tile
      ? computeEdgeMarks(wall, tile, wall.grid)
      : { bottom: [], top: [], left: [], right: [] },
  };
}

const dimSpans = (marks) => [
  { axis: 'h', side: 1, spans: marks.bottom },   // below the bottom edge
  { axis: 'h', side: -1, spans: marks.top },     // above the top edge
  { axis: 'v', side: -1, spans: marks.left },    // left of the left edge
  { axis: 'v', side: 1, spans: marks.right },    // right of the right edge
];

// ---- PDF ----

export async function exportDrawingPdf(state) {
  if (!state.walls.length) throw new Error('there are no walls to export');
  if (!hasJsPdf()) throw new Error('the PDF library is still loading — try again in a second');
  const { jsPDF } = window.jspdf;

  const N = state.walls.length;
  let doc = null;
  let filename = '';
  state.walls.forEach((wall, idx) => {
    const orientation = wall.w >= wall.h ? 'landscape' : 'portrait';
    if (idx === 0) {
      doc = new jsPDF({ unit: 'mm', format: 'a4', orientation, putOnlyUsedFonts: true });
      filename = N === 1
        ? `kv-tiles-${slug(wall.name)}.pdf`
        : `kv-tiles-${slug(state.projectName) || 'walls'}-${today()}.pdf`;
      doc.setProperties({
        title: `${state.projectName ?? 'KV Tiles'} — wall drawings`,
        creator: 'KV Tiles Configurator',
      });
    } else {
      doc.addPage('a4', orientation);
    }
    renderPdfPage(doc, state, wall, idx, N);
  });

  // Preferred: the app server writes the file into <project>/exports (no save dialog).
  try {
    const saved = await postFilesToServer([{
      name: filename,
      base64: bytesToBase64(new Uint8Array(doc.output('arraybuffer'))),
    }]);
    return { pages: N, filename, via: 'server', savedTo: saved.dir, saved: saved.saved };
  } catch (err) {
    // Fallback: let the browser download it (e.g. page served without the local server).
    doc.save(filename);
    return { pages: N, filename, via: 'browser', reason: err instanceof Error ? err.message : 'unknown error' };
  }
}

function renderPdfPage(doc, state, wall, idx, N) {
  const PW = doc.internal.pageSize.getWidth();
  const PH = doc.internal.pageSize.getHeight();
  const tile = state.tiles.find((t) => t.id === wall.tileId) ?? null;
  const { polys, marks } = wallDraw(wall, tile);

  const padSide = DIM_OFF_MM + DIM_PAD_MM;
  const availW = PW - 2 * MARGIN - 2 * padSide;
  const availH = PH - MARGIN - HEADER_MM - FOOTER_MM - 2 * padSide;
  const s = Math.min(availW / wall.w, availH / wall.h); // mm of page per cm of wall
  const ox = MARGIN + padSide + (availW - s * wall.w) / 2;
  const oy = MARGIN + HEADER_MM + padSide + (availH - s * wall.h) / 2;
  const X = (x) => ox + x * s;
  const Y = (y) => oy + (wall.h - y) * s; // y-flip: page y grows downward

  // Header
  doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(30, 36, 46);
  doc.text(latin1(`${state.projectName ?? 'KV Tiles'} — ${wall.name} · ${wall.w}×${wall.h} cm`), MARGIN, 11);
  doc.setFont('helvetica', 'normal').setFontSize(8.6).setTextColor(110, 120, 136);
  const tileTxt = tile
    ? `${tile.name} · ${tile.w}×${tile.h} cm · grout ${tile.gap} mm`
    : 'No tile';
  doc.text(latin1(`Page ${idx + 1} of ${N} · ${tileTxt} · ${today()}`), MARGIN, 15.6);

  // Wall base (grout background)
  const [gr, gg, gb] = rgb(tile ? tile.grout : '#c9ced6', [201, 206, 214]);
  doc.setFillColor(gr, gg, gb);
  doc.setDrawColor(90, 98, 108).setLineWidth(0.12);
  doc.rect(ox, oy, s * wall.w, s * wall.h, 'FD');

  // Tiles (already wall-clipped polygons)
  if (polys.length && tile) {
    const [tr, tg, tb] = rgb(tile.color, [225, 228, 232]);
    doc.setFillColor(tr, tg, tb);
    doc.setDrawColor(74, 82, 94).setLineWidth(0.15);
    for (const poly of polys) {
      // jsPDF lines() takes deltas relative to the PREVIOUS point
      // (x4 = leg[0] + x4), so each entry must be vertex[i] - vertex[i-1];
      // computing them against the first vertex fans every segment out of
      // vertex 0 — giant wrong triangles.
      const rel = [];
      for (let i = 1; i < poly.length; i++) {
        rel.push([X(poly[i][0]) - X(poly[i - 1][0]), Y(poly[i][1]) - Y(poly[i - 1][1])]);
      }
      doc.lines(rel, X(poly[0][0]), Y(poly[0][1]), [1, 1], 'FD', true);
    }
  }

  // Wall outline on top
  doc.setDrawColor(43, 49, 58).setLineWidth(0.35);
  doc.rect(ox, oy, s * wall.w, s * wall.h, 'S');

  // Dimension marks — all wall-LOCAL geometry: never add wall.x / wall.y here,
  // X()/Y() already map local cm to the page. Lines sit outside the wall rect:
  // bottom marks below the bottom edge, top above it, left/right likewise.
  doc.setFont('helvetica', 'normal').setFontSize(DIM_TXT_PT).setTextColor(70, 84, 110);
  for (const group of dimSpans(marks)) {
    const horizontal = group.axis === 'h';
    for (const [a, b] of group.spans) {
      let lx, ly;
      if (horizontal) {
        const ax = X(a);
        const bx = X(b);
        ly = (group.side > 0 ? Y(0) : Y(wall.h)) + group.side * DIM_OFF_MM;
        doc.setDrawColor(120, 128, 140).setLineWidth(0.14);
        doc.line(ax, ly, bx, ly);
        doc.line(ax, ly - DIM_TICK_MM, ax, ly + DIM_TICK_MM);
        doc.line(bx, ly - DIM_TICK_MM, bx, ly + DIM_TICK_MM);
        lx = (ax + bx) / 2;
      } else {
        const ay = Y(a);
        const by = Y(b);
        lx = (group.side > 0 ? X(wall.w) : X(0)) + group.side * DIM_OFF_MM;
        doc.setDrawColor(120, 128, 140).setLineWidth(0.14);
        doc.line(lx, ay, lx, by);
        doc.line(lx - DIM_TICK_MM, ay, lx + DIM_TICK_MM, ay);
        doc.line(lx - DIM_TICK_MM, by, lx + DIM_TICK_MM, by);
        ly = (ay + by) / 2;
      }
      // White halo so the label interrupts the dimension line cleanly
      const text = latin1(fmtLen(b - a));
      const tw = doc.getTextWidth(text);
      doc.setFillColor(255, 255, 255);
      doc.rect(lx - tw / 2 - 0.8, ly - 1.7, tw + 1.6, 3.4, 'F');
      doc.text(text, lx, ly + 1.1, { align: 'center' });
    }
  }

  // Footer
  doc.setFont('helvetica', 'normal').setFontSize(6.8).setTextColor(150, 156, 166);
  doc.text(latin1(`KV Tiles Configurator · exported ${today()}`), MARGIN, PH - 5);
}

const fmtLen = (cm) => {
  const r = Math.round(Math.abs(cm) * 10) / 10;
  return String(Number.isInteger(r) ? r : r.toFixed(1));
};

// ---- JPG ----

export async function exportDrawingJpg(state) {
  if (!state.walls.length) throw new Error('there are no walls to export');
  const N = state.walls.length;
  const stamp = today();
  const parts = [];
  for (const [idx, wall] of state.walls.entries()) {
    const canvas = renderJpgWall(state, wall, idx, N);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (!blob) throw new Error(`the browser could not encode the image for wall “${wall.name}”`);
    parts.push({
      blob,
      name: `kv-tiles-${slug(wall.name) || 'wall'}-${Math.round(wall.w)}x${Math.round(wall.h)}-${stamp}.jpg`,
    });
  }

  // Preferred: the app server writes the files into <project>/exports (no save dialog).
  try {
    const files = [];
    for (const part of parts) {
      files.push({ name: part.name, base64: await blobToBase64(part.blob) });
    }
    const saved = await postFilesToServer(files);
    return { images: N, via: 'server', savedTo: saved.dir, filenames: parts.map((p) => p.name) };
  } catch (err) {
    // Fallback: normal browser downloads (blob URLs stay alive, see downloadBlob).
    for (const part of parts) {
      downloadBlob(part.blob, part.name);
      await new Promise((r) => setTimeout(r, 250)); // let the browser queue each download
    }
    return { images: N, via: 'browser', reason: err instanceof Error ? err.message : 'unknown error' };
  }
}

function renderJpgWall(state, wall, idx, N) {
  const tile = state.tiles.find((t) => t.id === wall.tileId) ?? null;
  const { polys, marks } = wallDraw(wall, tile);

  const s = Math.min(20, 1500 / Math.max(wall.w, wall.h)); // px per cm
  const W = Math.max(420, Math.round(wall.w * s) + 2 * (JPG_OFF + JPG_PAD));
  const H = Math.max(340, Math.round(wall.h * s) + 2 * (JPG_OFF + JPG_PAD) + JPG_HDR);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const ox = (W - wall.w * s) / 2;
  const oy = JPG_HDR + JPG_OFF + (H - JPG_HDR - 2 * JPG_OFF - wall.h * s) / 2;
  const X = (x) => ox + x * s;
  const Y = (y) => oy + (wall.h - y) * s;

  // Header
  ctx.textAlign = 'center';
  ctx.fillStyle = '#303a4a';
  ctx.font = '600 22px system-ui, "Segoe UI", sans-serif';
  ctx.fillText(latin1(`${state.projectName ?? 'KV Tiles'} — ${wall.name} · ${wall.w}×${wall.h} cm`), W / 2, 40);
  ctx.fillStyle = '#7b8698';
  ctx.font = '16px system-ui, "Segoe UI", sans-serif';
  const tileTxt = tile ? `${tile.name} · ${tile.w}×${tile.h} cm · grout ${tile.gap} mm` : 'No tile';
  ctx.fillText(latin1(`Page ${idx + 1} of ${N} · ${tileTxt} · ${today()}`), W / 2, 66);

  // Wall base
  ctx.fillStyle = tile ? tile.grout : '#c9ced6';
  ctx.strokeStyle = '#5a626c';
  ctx.lineWidth = 1.5;
  ctx.fillRect(X(0), Y(wall.h), wall.w * s, wall.h * s);
  ctx.strokeRect(X(0), Y(wall.h), wall.w * s, wall.h * s);

  // Tiles
  if (polys.length && tile) {
    ctx.fillStyle = tile.color;
    ctx.strokeStyle = '#4a525e';
    ctx.lineWidth = 2;
    for (const poly of polys) {
      ctx.beginPath();
      poly.forEach(([px, py], i) => {
        if (i === 0) ctx.moveTo(X(px), Y(py));
        else ctx.lineTo(X(px), Y(py));
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  // Wall outline
  ctx.strokeStyle = '#262c36';
  ctx.lineWidth = 3;
  ctx.strokeRect(X(0), Y(wall.h), wall.w * s, wall.h * s);

  // Dimension marks — all wall-LOCAL geometry: never add wall.x / wall.y here,
  // X()/Y() already map local cm to px. Lines sit outside the wall rect:
  // bottom marks below the bottom edge, top above it, left/right likewise.
  ctx.strokeStyle = '#8492a6';
  ctx.lineWidth = 2;
  ctx.fillStyle = '#3c4c66';
  ctx.font = '20px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  for (const group of dimSpans(marks)) {
    const horizontal = group.axis === 'h';
    for (const [a, b] of group.spans) {
      let ax, ay, bx, by, lx, ly;
      if (horizontal) {
        ax = X(a); bx = X(b);
        ly = (group.side > 0 ? Y(0) : Y(wall.h)) + group.side * JPG_OFF;
        ctx.beginPath();
        ctx.moveTo(ax, ly); ctx.lineTo(bx, ly);
        ctx.moveTo(ax, ly - 7); ctx.lineTo(ax, ly + 7);
        ctx.moveTo(bx, ly - 7); ctx.lineTo(bx, ly + 7);
        ctx.stroke();
        lx = (ax + bx) / 2;
      } else {
        ay = Y(a); by = Y(b);
        lx = (group.side > 0 ? X(wall.w) : X(0)) + group.side * JPG_OFF;
        ctx.beginPath();
        ctx.moveTo(lx, ay); ctx.lineTo(lx, by);
        ctx.moveTo(lx - 7, ay); ctx.lineTo(lx + 7, ay);
        ctx.moveTo(lx - 7, by); ctx.lineTo(lx + 7, by);
        ctx.stroke();
        ly = (ay + by) / 2;
      }
      const text = latin1(fmtLen(Math.abs(b - a)));
      const tw = ctx.measureText(text).width + 14;
      const th = 26;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(lx - tw / 2, ly - th / 2, tw, th);
      ctx.fillStyle = '#3c4c66';
      ctx.fillText(text, lx, ly + 7);
      ctx.strokeStyle = '#8492a6';
    }
  }
  return c;
}
