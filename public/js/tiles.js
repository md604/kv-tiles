// Pure tile-grid geometry (no DOM / three.js imports, so it also runs under Node for tests).
//
// Terms:
//   wall-local space : origin at the wall's bottom-left corner, cm, y up.
//   grid-local space : the tile lattice frame, rotated by "angle" around the grid
//                      origin, which sits at (offsetX, offsetY) in wall space.
//   pitch            : tile size + grout gap (the lattice step).
//   row k            : the lattice band whose tiles start at y = k * pitchY in
//                      grid space; rows can carry a horizontal shift (mm/cm).

import { deg2rad } from './utils.js';

export const PATTERNS = { stack: 1, brick50: 2, third33: 3, quarter25: 4 };
export const MAX_CELLS = 1600;
// Dimension intervals of the VISIBLE tile parts touching each wall side.
// Each tile rect is clipped to the wall rect, then to a thin band along the
// side; the sliver's tangential extent is the contact interval on that side.

const SEG_EPS = 0.03;  // cm — only merge truly overlapping intervals
const MIN_SPAN = 0.2;  // cm — ignore hairline corner touches
const BAND = 0.05;     // cm — half-thickness of the contact band per side

function segIntersect(p, q, nx, ny, c) {
  const dp = nx * p[0] + ny * p[1] - c;
  const dq = nx * q[0] + ny * q[1] - c;
  const t = dp / (dp - dq);
  return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
}

// Sutherland–Hodgman clip of a convex polygon onto the inside of n·p <= c.
function clipPoly(poly, planes) {
  for (const [nx, ny, c] of planes) {
    if (!poly.length) return [];
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const prev = poly[(i + poly.length - 1) % poly.length];
      const dCur = nx * cur[0] + ny * cur[1] - c;
      const dPrev = nx * prev[0] + ny * prev[1] - c;
      const curIn = dCur <= 0;
      const prevIn = dPrev <= 0;
      if (curIn) {
        if (!prevIn) out.push(segIntersect(prev, cur, nx, ny, c));
        out.push(cur);
      } else if (prevIn) {
        out.push(segIntersect(prev, cur, nx, ny, c));
      }
    }
    poly = out;
  }
  return poly;
}

function bandExtent(poly, extraPlanes, axis) {
  const clipped = clipPoly(poly, extraPlanes);
  if (clipped.length < 2) return null;
  let mn = Infinity, mx = -Infinity;
  for (const [x, y] of clipped) {
    const t = axis === 'x' ? x : y;
    if (t < mn) mn = t;
    if (t > mx) mx = t;
  }
  return [mn, mx];
}

function mergeIntervals(list) {
  list.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const iv of list) {
    const last = out[out.length - 1];
    if (last && iv[0] < last[1] - SEG_EPS) last[1] = Math.max(last[1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out.filter(([a, b]) => b - a >= MIN_SPAN);
}

export function computeEdgeMarks(wall, tile, grid) {
  const polys = computeVisibleTiles(wall, tile, grid);
  const W = wall.w, H = wall.h;
  const bottom = [], top = [], left = [], right = [];

  for (const poly of polys) {
    const b = bandExtent(poly, [[0, 1, BAND], [0, -1, BAND]], 'x');
    if (b) bottom.push(b);
    const t = bandExtent(poly, [[0, 1, H + BAND], [0, -1, -(H - BAND)]], 'x');
    if (t) top.push(t);
    const l = bandExtent(poly, [[1, 0, BAND], [-1, 0, BAND]], 'y');
    if (l) left.push(l);
    const r = bandExtent(poly, [[1, 0, W + BAND], [-1, 0, -(W - BAND)]], 'y');
    if (r) right.push(r);
  }
  return {
    bottom: mergeIntervals(bottom),
    top: mergeIntervals(top),
    left: mergeIntervals(left),
    right: mergeIntervals(right),
  };
}

// The visible part of every tile: each lattice tile clipped to the wall rect.
// Convex polygons in wall-local coordinates (up to 8 vertices).
export function computeVisibleTiles(wall, tile, grid) {
  const a = deg2rad(grid.angle || 0);
  const c = Math.cos(a), s = Math.sin(a);
  const { cells } = computeGrid(wall, tile, grid);
  const hw = tile.w / 2, hh = tile.h / 2;
  const wallPlanes = [[-1, 0, 0], [1, 0, wall.w], [0, -1, 0], [0, 1, wall.h]];
  const polys = [];
  for (const cell of cells) {
    const poly0 = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]
      .map(([px, py]) => [cell.x + px * c - py * s, cell.y + px * s + py * c]);
    const poly = clipPoly(poly0, wallPlanes);
    if (poly.length >= 3) polys.push(poly);
  }
  return polys;
}



const EPS = 0.05; // cm tolerance so edge-touching rows/cells are included

export function pitchOf(tile) {
  const gap = Math.max(0, Number(tile.gap) || 0) / 10; // mm -> cm
  return { pw: tile.w + gap, ph: tile.h + gap, gap };
}

// Effective horizontal shift of row k (cm). Manual overrides win over the pattern.
export function rowShiftCm(grid, pw, k) {
  const o = grid.overrides ? grid.overrides[k] : undefined;
  if (Number.isFinite(o)) return o;
  const n = PATTERNS[grid.pattern] ?? 1;
  const m = ((k % n) + n) % n;
  return (m * pw) / n;
}

// Wall point (bottom-left origin) -> grid frame (inverse of the grid transform).
export function toGridFrame(x, y, grid) {
  const a = -deg2rad(grid.angle || 0);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = x - (grid.offsetX || 0);
  const dy = y - (grid.offsetY || 0);
  return [dx * c - dy * s, dx * s + dy * c];
}

// Computes all tile cells near the wall and the rows that intersect it.
// A cell covers [i*pitchW + shift_k, +tileW] x [k*pitchH, +tileH] in grid space.
export function computeGrid(wall, tile, grid) {
  const { pw, ph } = pitchOf(tile);
  if (!(pw > 0) || !(ph > 0)) return { cells: [], rows: [], capped: false };

  const a = deg2rad(grid.angle || 0);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const ox = grid.offsetX || 0;
  const oy = grid.offsetY || 0;

  // Wall corners in grid frame -> bounding box (superset of the wall polygon).
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [qx, qy] of [[0, 0], [wall.w, 0], [wall.w, wall.h], [0, wall.h]]) {
    const [gx, gy] = toGridFrame(qx, qy, grid);
    if (gx < minX) minX = gx;
    if (gx > maxX) maxX = gx;
    if (gy < minY) minY = gy;
    if (gy > maxY) maxY = gy;
  }
  minX -= EPS; minY -= EPS; maxX += EPS; maxY += EPS;

  // Rows whose tile band intersects the wall's grid-frame bounding box.
  const kStart = Math.floor(minY / ph) - 1;
  const kEnd = Math.ceil(maxY / ph) + 1;
  const rows = [];
  let smin = Infinity, smax = -Infinity;
  for (let k = kStart; k <= kEnd; k++) {
    const y0 = k * ph;
    const y1 = y0 + tile.h;
    if (y1 > minY && y0 < maxY) {
      const shift = rowShiftCm(grid, pw, k);
      rows.push({ k, shift, y0, y1 });
      if (shift < smin) smin = shift;
      if (shift > smax) smax = shift;
    }
  }
  if (!rows.length) return { cells: [], rows: [], capped: false };
  if (!Number.isFinite(smin)) { smin = 0; smax = 0; }

  // Columns: iStart/iEnd cover the widest shifted row, exact test per cell.
  const iStart = Math.floor((minX - tile.w - smax) / pw) - 1;
  const iEnd = Math.ceil((maxX - smin) / pw) + 1;
  const cells = [];
  let capped = false;
  for (const row of rows) {
    for (let i = iStart; i <= iEnd; i++) {
      const x0 = i * pw + row.shift;
      const x1 = x0 + tile.w;
      if (x1 <= minX || x0 >= maxX) continue;
      if (cells.length >= MAX_CELLS) { capped = true; break; }
      // Tile centre in grid space -> wall space (grid transform).
      const gx = x0 + tile.w / 2;
      const gy = row.y0 + tile.h / 2;
      cells.push({
        x: ox + gx * c - gy * s,
        y: oy + gx * s + gy * c,
        k: row.k,
        i,
        shift: row.shift,
      });
    }
    if (capped) break;
  }
  return { cells, rows, capped };
}
