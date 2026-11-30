// DOM panels: wall list, selected-wall properties (tile + grid controls),
// dialogs (add wall, tile types), HUD bindings.

import { computeGrid, pitchOf, PATTERNS as PATTERN_ORDER } from './tiles.js';
import { esc, fmtCm, num } from './utils.js';
import { exportDrawingPdf, exportDrawingJpg } from './pdf-export.js';

const PATTERN_LABELS = [
  { id: 'stack', label: 'Stack' },
  { id: 'brick50', label: 'Brick ½' },
  { id: 'third33', label: '⅓ offset' },
  { id: 'quarter25', label: '¼ offset' },
];
const ROW_CAP = 60;

export class UI {
  constructor(store, scene) {
    this.store = store;
    this.scene = scene;
    this.rowsSig = '';
    this.currentWallId = null;
    this.lastWall = { w: 300, h: 250 };

    const el = (id) => document.getElementById(id);
    this.el = {
      wallList: el('wall-list'),
      wallCount: el('wall-count'),
      wallProps: el('wall-props'),
      emptyHint: el('empty-hint'),
      hudFit: el('hud-fit'),
      hudZin: el('hud-zin'),
      hudZout: el('hud-zout'),
      hudSnap: el('hud-snap'),
      hudDims: el('hud-dims'),
      hudMeasure: el('hud-measure'),
      measureBadge: el('measure-badge'),
      cursorPos: el('cursor-pos'),
      dlgWall: el('dlg-add-wall'),
      formWall: el('form-add-wall'),
      wallW: el('wall-w'),
      wallH: el('wall-h'),
      btnWallCancel: el('btn-wall-cancel'),
      dlgTiles: el('dlg-tiles'),
      tileList: el('tile-list'),
      btnTileAdd: el('btn-tile-add'),
      btnExportProject: el('btn-export-project'),
      btnImportProject: el('btn-import-project'),
      btnExportPdf: el('btn-export-pdf'),
      btnExportJpg: el('btn-export-jpg'),
      btnSaveProjectFile: el('btn-save-project-file'),
      btnNewProject: el('btn-new-project'),
      projectName: el('project-name'),
      projectDirty: el('project-dirty'),
      projectNameRow: el('project-name-row'),
      projectHint: el('project-hint'),
      dlgNewProject: el('dlg-new-project'),
      formNewProject: el('form-new-project'),
      projectNameInput: el('project-name-input'),
      btnProjectCancel: el('btn-project-cancel'),
      fileOpen: el('file-open'),
      toast: el('toast'),
    };
    this.defaultProjectHint = el('project-hint').textContent;

    this.bindStatic();
  }

  bindStatic() {
    document.getElementById('btn-add-wall').addEventListener('click', () => this.openAddWall());
    document.getElementById('btn-tiles').addEventListener('click', () => this.openTiles());

    this.el.formWall.addEventListener('submit', (e) => { e.preventDefault(); this.createWall(); });
    this.el.btnWallCancel.addEventListener('click', () => this.el.dlgWall.close());
    this.el.dlgWall.addEventListener('click', (e) => { if (e.target === this.el.dlgWall) this.el.dlgWall.close(); });

    document.getElementById('btn-tiles-close').addEventListener('click', () => this.el.dlgTiles.close());
    document.getElementById('btn-tiles-done').addEventListener('click', () => this.el.dlgTiles.close());
    this.el.dlgTiles.addEventListener('click', (e) => { if (e.target === this.el.dlgTiles) this.el.dlgTiles.close(); });
    this.el.btnTileAdd.addEventListener('click', () => { this.store.addTile(); this.renderTileEditor(); });

    this.el.hudFit.addEventListener('click', () => this.scene.fitView());
    this.el.hudZin.addEventListener('click', () => this.scene.zoomBy(1.4));
    this.el.hudZout.addEventListener('click', () => this.scene.zoomBy(1 / 1.4));
    this.el.hudSnap.addEventListener('change', () => this.store.setSnap(Number(this.el.hudSnap.value)));
    this.el.hudMeasure.addEventListener('click', () => this.scene.setMeasureMode(!this.scene.measure.on));
    this.el.hudDims.addEventListener('click', () => {
      this.scene.showEdgeMarks = !this.scene.showEdgeMarks;
      this.scene.dirty = true;
      this.el.hudDims.classList.toggle('on', this.scene.showEdgeMarks);
    });
    this.el.btnExportProject.addEventListener('click', () => this.exportProjectFile());
    this.el.btnImportProject.addEventListener('click', () => this.el.fileOpen.click());
    this.el.fileOpen.addEventListener('change', () => this.loadProjectFile());
    this.el.btnExportPdf.addEventListener('click', () => this.exportDrawing('pdf'));
    this.el.btnExportJpg.addEventListener('click', () => this.exportDrawing('jpg'));
    this.el.btnSaveProjectFile.addEventListener('click', () => this.saveToProjectFile());
    this.el.btnNewProject.addEventListener('click', () => this.openNewProject());
    this.el.formNewProject.addEventListener('submit', (e) => { e.preventDefault(); this.createNewProject(); });
    this.el.btnProjectCancel.addEventListener('click', () => this.el.dlgNewProject.close());
    this.el.dlgNewProject.addEventListener('click', (e) => { if (e.target === this.el.dlgNewProject) this.el.dlgNewProject.close(); });
    this.syncMeasureUi();
    this.syncProjectUi();
  }

  // ----- named project (browser storage) -----

  syncProjectUi() {
    const name = this.store.getState().projectName ?? null;
    const has = !!name;
    this.el.projectNameRow.hidden = !has;
    this.el.btnNewProject.hidden = has;
    if (has) {
      this.el.projectName.textContent = name;
      this.el.projectName.title = `Current project: ${name}`;
      this.el.projectHint.textContent = 'The project file lives in this browser storage — ⭳ Export project gives you a .json backup on disk.';
      this.el.projectDirty.hidden = !this.store.projectDirty();
    } else {
      this.el.projectHint.textContent = this.defaultProjectHint;
    }
    document.title = has ? `${name} — KV Tiles` : 'KV Tiles Configurator';
  }

  saveToProjectFile() {
    const name = this.store.getState().projectName;
    if (!name) {
      this.toast('No active project — create one with ＋ New project', true);
      return;
    }
    this.store.saveProject();
    this.syncProjectUi();
    this.toast(`Saved to project “${name}”`);
  }

  openNewProject() {
    this.el.projectNameInput.value = this.lastProjectName || 'My bathroom';
    this.el.dlgNewProject.showModal();
    this.el.projectNameInput.focus();
    this.el.projectNameInput.select();
  }

  createNewProject() {
    const name = this.el.projectNameInput.value.trim().slice(0, 40);
    if (!name) {
      this.toast('Enter a project name first', true);
      return;
    }
    this.lastProjectName = name;
    this.store.newProject(name);
    this.el.dlgNewProject.close();
    this.toast(`Project “${name}” created — Ctrl+S saves into it from now on`);
  }

  openProjectFile() {
    this.el.fileOpen.click();
  }

  exportProjectFile() {
    const data = this.store.exportProject();
    const stamp = new Date().toISOString().slice(0, 10);
    const slug = String(data.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const base = slug ? `kv-tiles-${slug}-${stamp}.json` : `kv-tiles-${stamp}.json`;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = base;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    this.toast(`Exported ${base}`);
  }

  loadProjectFile() {
    const file = this.el.fileOpen.files && this.el.fileOpen.files[0];
    this.el.fileOpen.value = ''; // allow re-selecting the same file later
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      this.toast('File is too large.', true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const res = this.store.importProject(JSON.parse(String(reader.result)));
        this.scene.fitView();
        const name = this.store.getState().projectName;
        this.toast(`Project${name ? ` “${name}”` : ''} loaded — ${res.walls} wall${res.walls === 1 ? '' : 's'}, ${res.tiles} tile type${res.tiles === 1 ? '' : 's'}${res.skipped ? `, ${res.skipped} invalid entr${res.skipped === 1 ? 'y' : 'ies'} skipped` : ''}`);
      } catch (err) {
        console.warn('Project import failed:', err);
        this.toast(`Could not load project: ${err instanceof Error ? err.message : 'invalid file'}`, true);
      }
    };
    reader.onerror = () => this.toast('Could not read the file.', true);
    reader.readAsText(file);
  }

  toast(msg, isError = false) {
    const t = this.el.toast;
    if (!t) return;
    t.textContent = msg;
    t.classList.toggle('error', isError);
    t.hidden = false;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { t.hidden = true; }, 3600);
  }

  // ----- drawing exports (PDF / JPG) -----

  async exportDrawing(kind) {
    const st = this.store.getState();
    if (!st.walls.length) {
      this.toast('Nothing to export — add walls first', true);
      return;
    }
    this.toast(kind === 'pdf' ? 'Rendering PDF…' : 'Rendering images…');
    try {
      if (kind === 'pdf') {
        const r = await exportDrawingPdf(st);
        if (r.via === 'server') {
          const n = r.saved?.[0]?.bytes ?? 0;
          this.toast(`Saved to ${r.savedTo}/${r.filename} — ${r.pages} A4 page${r.pages === 1 ? '' : 's'}, ${(n / 1024).toFixed(0)} KB`);
        } else {
          this.toast(`Server save failed (${r.reason}) — the PDF was downloaded via the browser instead`);
        }
      } else {
        const r = await exportDrawingJpg(st);
        if (r.via === 'server') {
          this.toast(`${r.images} image${r.images === 1 ? '' : 's'} saved to ${r.savedTo}/ (${r.filenames?.join(', ') ?? ''})`);
        } else {
          this.toast(`Server save failed (${r.reason}) — ${r.images} image${r.images === 1 ? '' : 's'} downloaded via the browser instead`);
        }
      }
    } catch (err) {
      console.warn('Drawing export failed:', err);
      this.toast(`Export failed: ${err instanceof Error ? err.message : 'unknown error'}`, true);
    }
  }

  syncMeasureUi() {
    const on = this.scene.measure.on;
    this.el.hudMeasure.classList.toggle('on', on);
    const n = this.scene.measure.list.length;
    this.el.measureBadge.hidden = !n;
    this.el.measureBadge.textContent = n > 9 ? '9+' : String(n);
  }

  handle(ev) {
    const st = this.store.getState();
    switch (ev.type) {
      case 'load':
        this.renderWalls();
        this.renderProps();
        this.setSnapValue(st);
        this.syncProjectUi();
        break;
      case 'walls':
        this.renderWalls();
        this.renderProps();
        this.syncProjectUi();
        break;
      case 'wall':
        if (ev.part === 'pos') { this.syncProjectUi(); break; } // moving counts as an unsaved change too
        if (ev.part === 'name') {
          this.renderWalls(); // list + labels; the editing input must keep focus, so no renderProps
          this.syncProjectUi();
          break;
        }
        if (ev.part === 'tile') {
          this.renderWalls();
          this.renderProps();
        } else if (ev.id === this.currentWallId) {
          if (ev.part === 'size') this.renderWalls();
          this.refreshPropValues();
        }
        this.syncProjectUi();
        break;
      case 'tiles':
        this.renderWalls();
        if (st.selection) this.renderProps();
        this.syncProjectUi();
        break;
      case 'select':
        this.renderWalls();
        this.renderProps();
        break;
      case 'project':
        this.syncProjectUi();
        break;
      case 'snap':
        this.setSnapValue(st);
        this.syncProjectUi(); // snap is part of the saved project file
        break;
      default:
        break;
    }
  }

  setSnapValue(st) {
    if (document.activeElement !== this.el.hudSnap) this.el.hudSnap.value = String(st.snap);
  }

  // ----- wall list -----

  renderWalls() {
    const st = this.store.getState();
    const ul = this.el.wallList;
    ul.innerHTML = '';
    if (!st.walls.length) {
      ul.innerHTML = '<li class="hint">No walls yet — add one to begin.</li>';
    }
    for (const w of st.walls) {
      const tile = st.tiles.find((t) => t.id === w.tileId) ?? null;
      const li = document.createElement('li');
      li.className = 'wall-item' + (st.selection === w.id ? ' sel' : '');
      li.innerHTML = `
        <div class="wi-main">
          <span class="wi-name">${esc(w.name)}</span>
          <span class="wi-dims">${fmtCm(w.w)} × ${fmtCm(w.h)}</span>
        </div>
        ${tile
          ? `<span class="chip"><i style="background:${esc(tile.color)}"></i>${esc(tile.name)}</span>`
          : '<span class="chip none">No tile</span>'}
        <button class="icon-btn ren" aria-label="Rename ${esc(w.name)}" title="Rename wall">✏️</button>
        <button class="icon-btn del" aria-label="Delete ${esc(w.name)}" title="Delete wall">🗑</button>`;
      li.addEventListener('click', () => this.store.select(w.id));
      li.addEventListener('dblclick', () => {
        const inp = document.getElementById('p-name');
        if (inp) { inp.focus(); inp.select(); }
      });
      li.querySelector('.ren').addEventListener('click', (e) => {
        e.stopPropagation();
        this.store.select(w.id);
        const inp = document.getElementById('p-name');
        if (inp) { inp.focus(); inp.select(); }
      });
      li.querySelector('.del').addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm(`Delete ${w.name}?`)) this.store.removeWall(w.id);
      });
      ul.appendChild(li);
    }
    this.el.wallCount.textContent = String(st.walls.length);
    this.el.emptyHint.hidden = st.walls.length > 0;
  }

  // ----- selected wall properties -----

  selected() {
    const st = this.store.getState();
    const wall = st.walls.find((w) => w.id === st.selection) ?? null;
    const tile = wall && wall.tileId ? (st.tiles.find((t) => t.id === wall.tileId) ?? null) : null;
    return { wall, tile };
  }

  renderProps() {
    const st = this.store.getState();
    const host = this.el.wallProps;
    const { wall, tile } = this.selected();
    this.rowsSig = '';
    this.currentWallId = wall?.id ?? null;
    if (!wall) {
      host.innerHTML = '<p class="hint">Click a wall in the view or in the list above to edit it.</p>';
      return;
    }

    host.innerHTML = `
      <div class="prop-head">
        <input id="p-name" class="prop-name" type="text" value="${esc(wall.name)}" maxlength="40" aria-label="Wall name"
               title="Wall name — used in the list, the view labels and export files">
      </div>
      <div class="field-grid">
        <label>Width (cm)<input id="p-w" type="number" min="10" max="3000" step="1" value="${fmtCm(wall.w)}"></label>
        <label>Height (cm)<input id="p-h" type="number" min="10" max="3000" step="1" value="${fmtCm(wall.h)}"></label>
      </div>
      <label for="p-tile">Tile type</label>
      <select id="p-tile">
        <option value="">— No tile —</option>
        ${st.tiles.map((t) => `<option value="${esc(t.id)}"${t.id === wall.tileId ? ' selected' : ''}>${esc(t.name)} · ${fmtCm(t.w)}×${fmtCm(t.h)} cm</option>`).join('')}
      </select>
      ${tile ? this.gridControlsHTML(wall, tile) : '<p class="hint small">Pick a tile type above to apply a tile grid to this wall.</p>'}
      <div class="danger-row">
        <button id="p-del" class="btn danger">🗑 Delete wall</button>
        ${tile ? '<button id="p-remove-tile" class="btn">Remove tile</button>' : ''}
      </div>`;

    host.querySelector('#p-name').addEventListener('input', (e) => {
      const v = e.target.value.trim();
      if (v && v !== wall.name) this.store.updateWall(wall.id, { name: v }, 'name');
    });
    host.querySelector('#p-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    });
    host.querySelector('#p-name').addEventListener('blur', (e) => {
      if (!e.target.value.trim()) e.target.value = wall.name; // name can't be empty — restore
    });
    host.querySelector('#p-w').addEventListener('input', (e) => {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v)) this.store.updateWall(wall.id, { w: v }, 'size');
    });
    host.querySelector('#p-h').addEventListener('input', (e) => {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v)) this.store.updateWall(wall.id, { h: v }, 'size');
    });
    host.querySelector('#p-tile').addEventListener('change', (e) => {
      this.store.setTileOnWall(wall.id, e.target.value || null);
    });
    host.querySelector('#p-del').addEventListener('click', () => {
      if (confirm(`Delete ${wall.name}?`)) this.store.removeWall(wall.id);
    });
    const rm = host.querySelector('#p-remove-tile');
    if (rm) rm.addEventListener('click', () => this.store.setTileOnWall(wall.id, null));

    if (tile) this.bindGridControls(host, wall);
    this.refreshPropValues();
  }

  gridControlsHTML(wall, tile) {
    const { pw, ph } = pitchOf(tile);
    const g = wall.grid;
    const slider = (key, label, value, min, max, step) => `
      <div class="slider-row">
        <label>${label}</label>
        <input type="range" data-k="${key}" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${fmtCm(value)}">
        <input type="number" data-k="${key}" aria-label="${label} value" step="${step}" value="${fmtCm(value)}">
        <button class="icon-btn rst" data-k="${key}" aria-label="Reset ${label} to 0" title="Reset to 0">↺</button>
      </div>`;
    return `
      <h3>Grid position</h3>
      <p class="hint small">Moves the whole tile lattice relative to the wall. The lattice keeps growing past the edges — it is cropped to the wall.</p>
      ${slider('offsetX', 'Offset X', g.offsetX, -2 * pw, 2 * pw, 0.5)}
      ${slider('offsetY', 'Offset Y', g.offsetY, -2 * ph, 2 * ph, 0.5)}
      ${slider('angle', 'Rotation °', g.angle, -180, 180, 1)}
      <div class="seg" id="p-rot-quick">
        <button type="button" id="p-rot-0" data-deg="0"${Number(g.angle) === 0 ? ' class="on"' : ''}>0°</button>
        <button type="button" id="p-rot-90" data-deg="90"${Number(g.angle) === 90 ? ' class="on"' : ''}>90°</button>
        <button type="button" id="p-rot-180" data-deg="180"${Number(g.angle) === 180 ? ' class="on"' : ''}>180°</button>
      </div>
      <h3>Row shifts</h3>
      <p class="hint small">Rows are counted from the grid origin — row 0 holds it, rows below are negative. A preset shifts every row; individual rows can be overridden.</p>
      <div class="seg" id="p-pattern">
        ${PATTERN_LABELS.map((p) => `<button type="button" id="p-pattern-${p.id}" data-p="${p.id}"${g.pattern === p.id ? ' class="on"' : ''}>${p.label}</button>`).join('')}
      </div>
      <div class="rows-list" id="p-rows"></div>`;
  }

  bindGridControls(host, wall) {
    host.querySelectorAll('.slider-row input[data-k]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const k = inp.dataset.k;
        const v = parseFloat(inp.value);
        if (!Number.isFinite(v)) return;
        if (k === 'angle') this.store.setGrid(wall.id, { angle: v });
        else if (k === 'offsetX') this.store.setGrid(wall.id, { offsetX: v });
        else this.store.setGrid(wall.id, { offsetY: v });
      });
    });
    host.querySelectorAll('.slider-row .icon-btn.rst').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.k;
        this.store.setGrid(wall.id, k === 'angle' ? { angle: 0 } : k === 'offsetX' ? { offsetX: 0 } : { offsetY: 0 });
      });
    });
    host.querySelectorAll('#p-rot-quick button').forEach((btn) => {
      btn.addEventListener('click', () => this.store.setGrid(wall.id, { angle: Number(btn.dataset.deg) }));
    });
    host.querySelectorAll('#p-pattern button').forEach((btn) => {
      btn.addEventListener('click', () => this.store.setPattern(wall.id, btn.dataset.p));
    });
  }

  refreshPropValues() {
    const wall = (this.store.getState().walls.find((w) => w.id === this.currentWallId)) ?? null;
    if (!wall || !this.currentWallId) return;
    const host = this.el.wallProps;
    const st = this.store.getState();
    const tile = wall.tileId ? (st.tiles.find((t) => t.id === wall.tileId) ?? null) : null;

    const setVal = (el, v) => { if (el && document.activeElement !== el) el.value = fmtCm(v); };
    setVal(host.querySelector('#p-w'), wall.w);
    setVal(host.querySelector('#p-h'), wall.h);

    if (!tile) return;
    const { pw, ph } = pitchOf(tile);

    const map = { offsetX: wall.grid.offsetX, offsetY: wall.grid.offsetY, angle: wall.grid.angle };
    host.querySelectorAll('.slider-row input[data-k]').forEach((inp) => {
      if (document.activeElement === inp) return;
      inp.value = fmtCm(map[inp.dataset.k]);
    });
    host.querySelectorAll('#p-rot-quick button').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.deg) === Number(wall.grid.angle));
    });
    host.querySelectorAll('#p-pattern button').forEach((b) => {
      b.classList.toggle('on', b.dataset.p === wall.grid.pattern);
    });

    const { rows } = computeGrid(wall, tile, wall.grid);
    const sig = `${tile.id}|${rows.map((r) => r.k).join(',')}`;
    if (sig !== this.rowsSig) {
      this.rowsSig = sig;
      this.renderRows(wall, tile, rows, pw);
    } else {
      this.syncRowValues(wall, tile, rows);
    }
  }

  renderRows(wall, tile, rows, pw) {
    const host = this.el.wallProps.querySelector('#p-rows');
    if (!host) return;
    host.innerHTML = '';
    if (!rows.length) {
      host.innerHTML = '<p class="hint small">The lattice does not intersect this wall.</p>';
      return;
    }
    const shown = rows.slice(0, ROW_CAP);
    for (const r of shown) {
      const manual = Number.isFinite(wall.grid.overrides?.[r.k]);
      const row = document.createElement('div');
      row.className = 'row-item' + (manual ? ' manual' : '');
      row.innerHTML = `
        <span class="row-name" title="Tile band y ${fmtCm(r.y0)} … ${fmtCm(r.y1)} cm in the grid frame">Row ${r.k}</span>
        <input type="range" data-row="${r.k}" aria-label="Row ${r.k} shift (cm)" min="${-pw}" max="${pw}" step="0.5" value="${fmtCm(r.shift)}">
        <input type="number" data-row="${r.k}" aria-label="Row ${r.k} shift value (cm)" step="0.5" value="${fmtCm(r.shift)}">
        <button class="icon-btn rst" data-row="${r.k}" aria-label="Reset row ${r.k}" title="Reset row to the pattern value">↺</button>`;
      const commit = (v) => this.store.setRowShift(wall.id, r.k, v);
      row.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('input', () => {
          const v = parseFloat(inp.value);
          if (Number.isFinite(v)) commit(v);
        });
      });
      row.querySelector('.rst').addEventListener('click', () => this.store.clearRowShift(wall.id, r.k));
      host.appendChild(row);
    }
    if (rows.length > ROW_CAP) {
      const note = document.createElement('div');
      note.className = 'rows-note';
      note.textContent = `Showing first ${ROW_CAP} of ${rows.length} rows (denser lattices still render fully in the view).`;
      host.appendChild(note);
    }
  }

  syncRowValues(wall, _tile, rows) {
    const host = this.el.wallProps.querySelector('#p-rows');
    if (!host) return;
    const byK = new Map(rows.map((r) => [String(r.k), r]));
    host.querySelectorAll('.row-item').forEach((item) => {
      const k = item.querySelector('input').dataset.row;
      const r = byK.get(k);
      if (!r) return;
      const manual = Number.isFinite(wall.grid.overrides?.[Number(k)]);
      item.classList.toggle('manual', manual);
      item.querySelectorAll('input').forEach((inp) => {
        if (document.activeElement !== inp) inp.value = fmtCm(r.shift);
      });
    });
  }

  // ----- add wall dialog -----

  openAddWall() {
    if (document.activeElement !== this.el.wallW) this.el.wallW.value = String(this.lastWall.w);
    if (document.activeElement !== this.el.wallH) this.el.wallH.value = String(this.lastWall.h);
    this.el.dlgWall.showModal();
    this.el.wallW.focus();
    this.el.wallW.select();
  }

  createWall() {
    const w = parseFloat(this.el.wallW.value);
    const h = parseFloat(this.el.wallH.value);
    if (!(w >= 10 && w <= 3000 && h >= 10 && h <= 3000)) return;
    this.lastWall = { w, h };
    this.store.addWall(w, h, this.scene.viewCenter());
    this.scene.fitView(); // cascade placement can push past the view — keep the new wall in sight
    this.el.dlgWall.close();
  }

  // ----- tile types dialog -----

  openTiles() {
    this.renderTileEditor();
    this.el.dlgTiles.showModal();
  }

  renderTileEditor() {
    const st = this.store.getState();
    const host = this.el.tileList;
    host.innerHTML = '';
    for (const t of st.tiles) {
      const used = st.walls.filter((w) => w.tileId === t.id).length;
      const row = document.createElement('div');
      row.className = 'tile-row';
      row.innerHTML = `
        <input type="color" class="t-color" value="${esc(t.color)}" aria-label="Tile colour ${esc(t.name)}" title="Tile colour">
        <div class="t-name-col">
          <input type="text" class="t-name" value="${esc(t.name)}" maxlength="40" aria-label="Tile type name">
          <span class="t-format">${fmtCm(t.w)} × ${fmtCm(t.h)} cm · gap ${t.gap} mm · used by ${used} wall${used === 1 ? '' : 's'}</span>
        </div>
        <label class="mini">W (cm)<input type="number" class="t-w" min="1" max="500" step="1" value="${fmtCm(t.w)}"></label>
        <label class="mini">H (cm)<input type="number" class="t-h" min="1" max="500" step="1" value="${fmtCm(t.h)}"></label>
        <label class="mini">Grout<input type="color" class="t-grout" value="${esc(t.grout)}" aria-label="Grout colour ${esc(t.name)}" title="Grout colour"></label>
        <label class="mini">Gap (mm)<input type="number" class="t-gap" min="0" max="30" step="1" value="${t.gap}"></label>
        <button class="icon-btn del" aria-label="Delete tile type ${esc(t.name)}" title="Delete this tile type">🗑</button>`;
      row.querySelector('.t-color').addEventListener('input', (e) => this.store.updateTile(t.id, { color: e.target.value }));
      row.querySelector('.t-grout').addEventListener('input', (e) => this.store.updateTile(t.id, { grout: e.target.value }));
      row.querySelector('.t-name').addEventListener('input', (e) => this.store.updateTile(t.id, { name: e.target.value }));
      row.querySelector('.t-w').addEventListener('input', (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) this.store.updateTile(t.id, { w: v }); });
      row.querySelector('.t-h').addEventListener('input', (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) this.store.updateTile(t.id, { h: v }); });
      row.querySelector('.t-gap').addEventListener('input', (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) this.store.updateTile(t.id, { gap: v }); });
      row.querySelector('.del').addEventListener('click', () => {
        if (confirm(`Delete tile type “${t.name}”? Walls using it will have no tile.`)) {
          this.store.removeTile(t.id);
          this.renderTileEditor();
        }
      });
      host.appendChild(row);
    }
  }
}
