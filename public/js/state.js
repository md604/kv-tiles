// Application state: walls, tile types, selection, snapping + localStorage persistence.
// Every mutation emits an event consumed by the scene and the UI panels.

import { clamp, num, uid } from './utils.js';

const LS_KEY = 'kvtc.v1';
const SNAPS = [0, 1, 5, 10, 25];

export function defaultGrid() {
  return { offsetX: 0, offsetY: 0, angle: 0, pattern: 'stack', overrides: {} };
}

function seedTiles() {
  return [
    { id: 'tile-white', name: 'White matte', w: 120, h: 60, color: '#e7eaee', grout: '#c7ccd2', gap: 2 },
    { id: 'tile-sand', name: 'Sand beige', w: 120, h: 60, color: '#e3d7c3', grout: '#cbc2ad', gap: 2 },
    { id: 'tile-graphite', name: 'Graphite square', w: 60, h: 60, color: '#3d434c', grout: '#292e35', gap: 2 },
  ];
}

function seedWalls() {
  return [
    { id: 'wall-1', name: 'Wall 1', x: 0, y: 0, w: 320, h: 250, tileId: 'tile-white', grid: defaultGrid() },
    { id: 'wall-2', name: 'Wall 2', x: 420, y: 0, w: 260, h: 250, tileId: 'tile-sand', grid: defaultGrid() },
  ];
}

// ---------- normalization ----------

function normGrid(g) {
  const out = defaultGrid();
  if (g && typeof g === 'object') {
    out.offsetX = clamp(num(g.offsetX, 0), -10000, 10000);
    out.offsetY = clamp(num(g.offsetY, 0), -10000, 10000);
    out.angle = clamp(num(g.angle, 0), -360, 360);
    if (['stack', 'brick50', 'third33', 'quarter25'].includes(g.pattern)) out.pattern = g.pattern;
    if (g.overrides && typeof g.overrides === 'object') {
      for (const [k, v] of Object.entries(g.overrides)) {
        const key = parseInt(k, 10);
        const val = num(v, NaN);
        if (Number.isInteger(key) && Number.isFinite(val)) out.overrides[key] = val;
      }
    }
  }
  return out;
}

function normWall(w) {
  if (!w || typeof w !== 'object') return null;
  if (!Number.isFinite(num(w.w, NaN)) || !Number.isFinite(num(w.h, NaN))) return null;
  return {
    id: typeof w.id === 'string' && w.id ? w.id : uid('wall'),
    name: typeof w.name === 'string' && w.name ? w.name : 'Wall',
    x: clamp(num(w.x, 0), -100000, 100000),
    y: clamp(num(w.y, 0), -100000, 100000),
    w: clamp(num(w.w, 250), 10, 3000),
    h: clamp(num(w.h, 250), 10, 3000),
    tileId: typeof w.tileId === 'string' ? w.tileId : null,
    grid: normGrid(w.grid),
  };
}

const HEX = /^#[0-9a-f]{6}$/i;
function normTile(t) {
  if (!t || typeof t !== 'object') return null;
  if (!Number.isFinite(num(t.w, NaN)) || !Number.isFinite(num(t.h, NaN))) return null;
  return {
    id: typeof t.id === 'string' && t.id ? t.id : uid('tile'),
    name: typeof t.name === 'string' && t.name.trim() ? t.name.trim() : 'Tile',
    w: clamp(num(t.w, 120), 1, 500),
    h: clamp(num(t.h, 60), 1, 500),
    color: HEX.test(t.color) ? t.color : '#dfe3e8',
    grout: HEX.test(t.grout) ? t.grout : '#c3c9cf',
    gap: clamp(num(t.gap, 2), 0, 30),
  };
}

// ---------- store core ----------

let state = null;
const subs = new Set();
const saveTimer = { t: 0 };

function emit(ev) { for (const fn of subs) fn(ev); }
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export function getState() {
  // Pre-boot neutral snapshot so early consumers (UI/scene constructors) never see null.
  return state ?? { walls: [], tiles: [], selection: null, snap: 5, projectName: null };
}

export function boot() {
  state = load() ?? { walls: seedWalls(), tiles: seedTiles(), selection: 'wall-1', snap: 5 };
  state.projectName = readActiveProjectName();
  emit({ type: 'load' });
}

function persistSoon() {
  clearTimeout(saveTimer.t);
  saveTimer.t = setTimeout(persist, 200);
}

function persist() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      v: 1,
      walls: state.walls,
      tiles: state.tiles,
      snap: state.snap,
    }));
  } catch (err) {
    console.warn('Could not persist state:', err);
  }
}

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || d.v !== 1 || !Array.isArray(d.walls) || !Array.isArray(d.tiles)) return null;
    const walls = d.walls.map(normWall).filter(Boolean);
    const tiles = d.tiles.map(normTile).filter(Boolean);
    if (!tiles.length) tiles.push(...seedTiles().map((t) => normTile(t)));
    const ids = new Set(tiles.map((t) => t.id));
    for (const w of walls) if (w.tileId && !ids.has(w.tileId)) w.tileId = null;
    return { walls, tiles, selection: null, snap: SNAPS.includes(d.snap) ? d.snap : 5 };
  } catch {
    return null;
  }
}

function findWall(id) { return state.walls.find((w) => w.id === id) ?? null; }
function findTile(id) { return state.tiles.find((t) => t.id === id) ?? null; }

function nextWallName() {
  let max = 0;
  for (const w of state.walls) {
    const m = /Wall\s+(\d+)$/.exec(w.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Wall ${max + 1}`;
}

// ---------- wall actions ----------

export function addWall(w, h, preferredCenter) {
  w = Math.round(clamp(num(w, 250), 10, 3000));
  h = Math.round(clamp(num(h, 250), 10, 3000));
  let x, y;
  if (preferredCenter) {
    x = Math.round(preferredCenter.x - w / 2);
    y = Math.round(preferredCenter.y - h / 2);
  } else {
    const right = state.walls.reduce((m, o) => Math.max(m, o.x + o.w), -Infinity);
    x = Number.isFinite(right) ? right + 40 : 0;
    y = 0;
  }
  // Nudge right while it would land on top of an existing wall.
  let guard = 0;
  while (state.walls.some((o) => x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y) && guard++ < 200) {
    x += w + 24;
  }
  const wall = { id: uid('wall'), name: nextWallName(), x, y, w, h, tileId: null, grid: defaultGrid() };
  state.walls.push(wall);
  state.selection = wall.id;
  persistSoon();
  emit({ type: 'walls' });
  emit({ type: 'select' });
  return wall.id;
}

export function removeWall(id) {
  const i = state.walls.findIndex((w) => w.id === id);
  if (i === -1) return;
  state.walls.splice(i, 1);
  if (state.selection === id) state.selection = null;
  persistSoon();
  emit({ type: 'walls' });
  emit({ type: 'select' });
}

export function updateWall(id, patch, part) {
  const w = findWall(id);
  if (!w) return;
  if (patch.x !== undefined) w.x = clamp(num(patch.x, w.x), -100000, 100000);
  if (patch.y !== undefined) w.y = clamp(num(patch.y, w.y), -100000, 100000);
  if (patch.w !== undefined) w.w = Math.round(clamp(num(patch.w, w.w), 10, 3000));
  if (patch.h !== undefined) w.h = Math.round(clamp(num(patch.h, w.h), 10, 3000));
  if (patch.name !== undefined && String(patch.name).trim()) w.name = String(patch.name).trim();
  persistSoon();
  emit({ type: 'wall', id, part: part ?? 'pos' });
}

export function setTileOnWall(id, tileId) {
  const w = findWall(id);
  if (!w) return;
  const next = tileId && findTile(tileId) ? tileId : null;
  if ((w.tileId ?? null) === next) return;
  w.tileId = next;
  w.grid = defaultGrid(); // a fresh tile starts with a clean lattice
  persistSoon();
  emit({ type: 'wall', id, part: 'tile' });
}

export function setGrid(id, patch) {
  const w = findWall(id);
  if (!w) return;
  if (patch.offsetX !== undefined) w.grid.offsetX = clamp(num(patch.offsetX, 0), -10000, 10000);
  if (patch.offsetY !== undefined) w.grid.offsetY = clamp(num(patch.offsetY, 0), -10000, 10000);
  if (patch.angle !== undefined) w.grid.angle = clamp(num(patch.angle, 0), -360, 360);
  persistSoon();
  emit({ type: 'wall', id, part: 'grid' });
}

export function setPattern(id, pattern) {
  const w = findWall(id);
  if (!w || !['stack', 'brick50', 'third33', 'quarter25'].includes(pattern)) return;
  if (w.grid.pattern === pattern) return;
  w.grid.pattern = pattern;
  w.grid.overrides = {}; // the pattern defines every row again
  persistSoon();
  emit({ type: 'wall', id, part: 'grid' });
}

export function setRowShift(id, k, cm) {
  const w = findWall(id);
  if (!w) return;
  const key = Number(k);
  if (!Number.isInteger(key)) return;
  w.grid.overrides[key] = clamp(Math.round(num(cm, 0) * 10) / 10, -2000, 2000);
  persistSoon();
  emit({ type: 'wall', id, part: 'grid' });
}

export function clearRowShift(id, k) {
  const w = findWall(id);
  if (!w) return;
  delete w.grid.overrides[Number(k)];
  persistSoon();
  emit({ type: 'wall', id, part: 'grid' });
}

export function nudgeSelected(dx, dy) {
  const w = findWall(state.selection);
  if (!w) return;
  updateWall(w.id, { x: clamp(w.x + dx, -100000, 100000), y: clamp(w.y + dy, -100000, 100000) }, 'pos');
}

// ---------- tile actions ----------

const TILE_COLORS = ['#cfe3ff', '#eadcc3', '#bfd8c6', '#e6cfe0', '#d8dade', '#e8e2b8'];

export function addTile() {
  const t = {
    id: uid('tile'),
    name: `Tile ${state.tiles.length + 1}`,
    w: 120, h: 60,
    color: TILE_COLORS[state.tiles.length % TILE_COLORS.length],
    grout: '#c3c9cf',
    gap: 2,
  };
  state.tiles.push(t);
  persistSoon();
  emit({ type: 'tiles' });
  return t.id;
}

export function updateTile(id, patch) {
  const t = findTile(id);
  if (!t) return;
  if (patch.name !== undefined && String(patch.name).trim()) t.name = String(patch.name).trim();
  if (patch.w !== undefined) t.w = Math.round(clamp(num(patch.w, t.w), 1, 500) * 10) / 10;
  if (patch.h !== undefined) t.h = Math.round(clamp(num(patch.h, t.h), 1, 500) * 10) / 10;
  if (patch.gap !== undefined) t.gap = clamp(num(patch.gap, t.gap), 0, 30);
  if (patch.color !== undefined && HEX.test(patch.color)) t.color = patch.color;
  if (patch.grout !== undefined && HEX.test(patch.grout)) t.grout = patch.grout;
  persistSoon();
  emit({ type: 'tiles' });
}

export function removeTile(id) {
  const i = state.tiles.findIndex((t) => t.id === id);
  if (i === -1) return;
  state.tiles.splice(i, 1);
  for (const w of state.walls) if (w.tileId === id) w.tileId = null;
  persistSoon();
  emit({ type: 'tiles' });
}

// ---------- project file (save / load as JSON) ----------

const PROJECT_APP = 'kv-tiles-configurator';
const PROJECTS_KEY = 'kvtc.projects';
const ACTIVE_KEY = 'kvtc.activeProject';

export function exportProject() {
  return {
    app: PROJECT_APP,
    v: 1,
    name: state.projectName ?? null,
    savedAt: new Date().toISOString(),
    walls: state.walls,
    tiles: state.tiles,
    snap: state.snap,
  };
}

// Named project "files" live in browser storage: kvtc.projects maps a project
// name to its saved data; kvtc.activeProject marks which one is open.

function readProjectFiles() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROJECTS_KEY));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function readActiveProjectName() {
  try {
    const a = localStorage.getItem(ACTIVE_KEY);
    const n = a ? String(a).trim().slice(0, 40) : '';
    return n || null;
  } catch {
    return null;
  }
}

// The serialised project file for the current state (with a fresh timestamp).
function projectData() {
  return {
    app: PROJECT_APP,
    v: 1,
    name: state.projectName ?? null,
    savedAt: new Date().toISOString(),
    walls: state.walls,
    tiles: state.tiles,
    snap: state.snap,
  };
}

export function saveProject() {
  if (!state.projectName) return false;
  const files = readProjectFiles();
  files[state.projectName] = projectData();
  try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(files)); } catch (err) { console.warn('Could not save project file:', err); }
  return true;
}

// True while the current state differs from the project's saved file.
export function projectDirty() {
  if (!state.projectName) return false;
  const entry = readProjectFiles()[state.projectName];
  if (!entry) return true;
  const a = JSON.stringify({ walls: entry.walls, tiles: entry.tiles, snap: entry.snap });
  const b = JSON.stringify({ walls: state.walls, tiles: state.tiles, snap: state.snap });
  return a !== b;
}

// Starts a fresh, empty project with the given name (its file is created at once).
export function newProject(name) {
  const n = String(name ?? '').trim().slice(0, 40);
  if (!n) throw new Error('project name is required');
  state.projectName = n;
  state.walls = [];
  state.tiles = seedTiles().map((t) => normTile(t));
  state.selection = null;
  state.snap = 5;
  try { localStorage.setItem(ACTIVE_KEY, n); } catch { /* storage unavailable */ }
  saveProject();
  persistSoon();
  emit({ type: 'project' });
  emit({ type: 'load' });
  return n;
}

export function importProject(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.walls) || !Array.isArray(data.tiles)) {
    throw new Error('not a KV Tiles project file (missing "walls"/"tiles" arrays)');
  }
  if (data.v !== undefined && data.v !== 1) {
    throw new Error(`unsupported project version: ${data.v}`);
  }
  const walls = data.walls.map(normWall).filter(Boolean);
  // Reject files whose wall entries are all garbage — that is a wrong file,
  // not an empty project (an explicit empty "walls" array is still valid).
  if (data.walls.length && !walls.length) {
    throw new Error('no valid walls in the file');
  }
  const tiles = data.tiles.map(normTile).filter(Boolean);
  if (!tiles.length) tiles.push(...seedTiles().map((t) => normTile(t)));
  const ids = new Set(tiles.map((t) => t.id));
  for (const w of walls) if (w.tileId && !ids.has(w.tileId)) w.tileId = null;
  state.walls = walls;
  state.tiles = tiles;
  state.selection = null;
  if (SNAPS.includes(data.snap)) state.snap = data.snap;
  // An imported file becomes the active project if it carries a name.
  const importName = typeof data.name === 'string' && data.name.trim() ? String(data.name).trim().slice(0, 40) : null;
  state.projectName = importName;
  try { localStorage.setItem(ACTIVE_KEY, importName ?? ''); } catch { /* storage unavailable */ }
  persistSoon();
  emit({ type: 'project' });
  emit({ type: 'load' });
  return { walls: walls.length, tiles: tiles.length, skipped: data.walls.length - walls.length };
}

// ---------- misc ----------

// Flush pending saves when the page goes away — the debounced write could
// otherwise lose the last ~200 ms of changes on unload.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { if (state) persist(); });
}

export function select(id) {
  if (!id || !findWall(id)) id = null;
  if (state.selection === id) return;
  state.selection = id;
  emit({ type: 'select' });
}

export function setSnap(n) {
  if (!SNAPS.includes(Number(n))) return;
  state.snap = Number(n);
  persistSoon();
  emit({ type: 'snap' });
}
