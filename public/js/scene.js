// three.js scene: orthographic 2D camera (1 unit = 1 cm), pan/zoom,
// wall picking + dragging, HTML overlay labels.

import * as THREE from 'three';
import { WallView } from './wallview.js';
import { clamp, esc, fmtCm } from './utils.js';

const SNAP_RANGE = [0.03, 40]; // px per cm

export class SceneApp {
  constructor(viewport, canvas, labelsEl, cursorEl, actions, extras = {}) {
    this.viewport = viewport;
    this.canvas = canvas;
    this.labelsEl = labelsEl;
    this.cursorEl = cursorEl;
    this.actions = actions;
    this.gridRuler = extras.gridRuler ?? null;
    this.measureLayer = extras.measureLayer ?? null;
    this.getState = () => ({ walls: [], tiles: [], selection: null, snap: 5 });

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 2000);
    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.views = new Map();
    this.labelEls = new Map();

    this.W = viewport.clientWidth || 800;
    this.H = viewport.clientHeight || 600;
    this.cx = 0;
    this.cy = 125;
    this.ppc = 0.6; // pixels per cm

    this.hoverId = null;
    this.dragId = null;
    this.dirty = true;
    this.showEdgeMarks = true;
    this.measure = { on: false, list: [], drag: null, anchor: null, cursor: null };
    this.onMeasureChange = null;

    this.resize();
    new ResizeObserver(() => this.resize()).observe(viewport);
    this.bindPointer();

    const loop = () => {
      if (this.dirty) {
        this.dirty = false;
        this.renderer.render(this.scene, this.camera);
        this.updateLabels();
        this.gridRuler?.draw(this);
        this.measureLayer?.draw(this);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  setStore(getState) { this.getState = getState; }

  handle(ev) {
    const st = this.getState();
    if (ev.type === 'load') {
      this.diffViews(st); // after a project import, walls may have been replaced wholesale
      this.syncAll(st);
      this.fitView();
    } else if (ev.type === 'walls') {
      this.diffViews(st);
      this.syncAll(st);
    } else if (ev.type === 'wall' || ev.type === 'select' || ev.type === 'tiles') {
      this.syncAll(st);
    }
    this.dirty = true;
  }

  ensureView(wall) {
    let v = this.views.get(wall.id);
    if (!v) {
      v = new WallView(wall);
      v.addTo(this.root);
      this.views.set(wall.id, v);
    }
    return v;
  }

  diffViews(st) {
    const ids = new Set(st.walls.map((w) => w.id));
    for (const [id, view] of this.views) {
      if (!ids.has(id)) {
        view.remove(this.root);
        this.views.delete(id);
      }
    }
    for (const w of st.walls) this.ensureView(w);
  }

  syncAll(st) {
    for (const wall of st.walls) {
      const view = this.ensureView(wall);
      view.sync(wall, st.tiles.find((t) => t.id === wall.tileId) ?? null);
      view.setLook(st.selection === wall.id, this.hoverId === wall.id);
    }
  }

  // ----- camera / view -----

  resize() {
    const w = Math.max(1, this.viewport.clientWidth);
    const h = Math.max(1, this.viewport.clientHeight);
    this.W = w; this.H = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.gridRuler?.setSize(w, h, dpr);
    this.measureLayer?.setSize(w, h, dpr);
    this.applyCamera();
    this.dirty = true;
  }

  applyCamera() {
    const cam = this.camera;
    cam.left = -this.W / (2 * this.ppc);
    cam.right = this.W / (2 * this.ppc);
    cam.top = this.H / (2 * this.ppc);
    cam.bottom = -this.H / (2 * this.ppc);
    cam.position.set(this.cx, this.cy, 100);
    cam.updateProjectionMatrix();
  }

  fitView() {
    const walls = this.getState().walls;
    if (!walls.length) {
      this.cx = 0; this.cy = 125; this.ppc = 0.6;
      this.applyCamera(); this.dirty = true;
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const w of walls) {
      minX = Math.min(minX, w.x); minY = Math.min(minY, w.y);
      maxX = Math.max(maxX, w.x + w.w); maxY = Math.max(maxY, w.y + w.h);
    }
    const m = 60; // CSS px margin
    const bw = Math.max(50, maxX - minX);
    const bh = Math.max(50, maxY - minY);
    this.ppc = clamp(Math.min((this.W - m * 2) / bw, (this.H - m * 2) / bh), SNAP_RANGE[0], SNAP_RANGE[1]);
    this.cx = (minX + maxX) / 2;
    this.cy = (minY + maxY) / 2;
    this.applyCamera();
    this.dirty = true;
  }

  zoomBy(factor) {
    this.ppc = clamp(this.ppc * factor, SNAP_RANGE[0], SNAP_RANGE[1]);
    this.applyCamera();
    this.dirty = true;
  }

  viewCenter() { return { x: this.cx, y: this.cy }; }

  screenToWorld(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const sx = clientX - r.left;
    const sy = clientY - r.top;
    return {
      x: this.cx + (sx - this.W / 2) / this.ppc,
      y: this.cy - (sy - this.H / 2) / this.ppc,
    };
  }

  worldToScreen(x, y) {
    return {
      sx: this.W / 2 + (x - this.cx) * this.ppc,
      sy: this.H / 2 - (y - this.cy) * this.ppc,
    };
  }

  // ----- picking -----

  pick(p) {
    const st = this.getState();
    for (let i = st.walls.length - 1; i >= 0; i--) {
      const w = st.walls[i];
      if (p.x >= w.x - 1 && p.x <= w.x + w.w + 1 && p.y >= w.y - 1 && p.y <= w.y + w.h + 1) return w;
    }
    return null;
  }

  setHover(id) {
    if (this.hoverId === id) return;
    this.hoverId = id;
    const st = this.getState();
    for (const wall of st.walls) {
      const v = this.views.get(wall.id);
      if (v) v.setLook(st.selection === wall.id, this.hoverId === wall.id);
    }
    if (!this.measure.on) this.canvas.style.cursor = id ? 'move' : 'default';
    this.dirty = true;
  }

  // ----- measure tool -----

  setMeasureMode(on) {
    this.measure.on = !!on;
    if (!on) {
      this.measure.list = [];
      this.measure.drag = null;
      this.measure.anchor = null;
      this.measure.cursor = null;
    }
    this.setHover(null);
    this.canvas.style.cursor = this.measure.on ? 'crosshair' : 'default';
    this.dirty = true;
    this.onMeasureChange?.();
  }

  // A drag between two points measures immediately; a click sets an anchor and a
  // second click measures. The L-shape reports the horizontal and vertical delta.
  finishMeasure(e) {
    const m = this.measure;
    const d = m.drag;
    m.drag = null;
    const dragMoved = Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3;
    // Prefer the last tracked pointer position — synthetic or odd pointerup
    // events always carry valid client coordinates, so fall back to them.
    const p = (m.cursor && (m.cursor.x !== d.ax || m.cursor.y !== d.ay))
      ? { x: m.cursor.x, y: m.cursor.y }
      : this.screenToWorld(e.clientX, e.clientY);
    if (dragMoved) {
      if (Math.hypot(p.x - d.ax, p.y - d.ay) > 0.2) {
        m.list.push({ ax: d.ax, ay: d.ay, bx: p.x, by: p.y });
      }
      m.anchor = null;
      m.cursor = null;
    } else if (m.anchor) {
      if (Math.hypot(p.x - m.anchor.x, p.y - m.anchor.y) > 0.2) {
        m.list.push({ ax: m.anchor.x, ay: m.anchor.y, bx: p.x, by: p.y });
      }
      m.anchor = null;
      m.cursor = null;
    } else {
      m.anchor = { x: d.ax, y: d.ay };
    }
    this.dirty = true;
    this.onMeasureChange?.();
  }

  // ----- pointer interaction -----

  bindPointer() {
    const c = this.canvas;
    let mode = null; // 'wall' | 'pan'
    let grab = null;
    let lastClient = null;
    let downClient = null;
    let moved = false;

    c.addEventListener('contextmenu', (e) => e.preventDefault());

    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      try { c.setPointerCapture(e.pointerId); } catch { /* pointer not active (e.g. synthetic events) */ }
      if (this.measure.on && e.button === 0) {
        const p = this.screenToWorld(e.clientX, e.clientY);
        this.measure.drag = { ax: p.x, ay: p.y, cx: p.x, cy: p.y, sx: e.clientX, sy: e.clientY };
        this.measure.cursor = { x: p.x, y: p.y };
        this.dirty = true;
        return;
      }
      const p = this.screenToWorld(e.clientX, e.clientY);
      downClient = { x: e.clientX, y: e.clientY };
      lastClient = { ...downClient };
      moved = false;
      if (e.button === 0) {
        const hit = this.pick(p);
        if (hit) {
          mode = 'wall';
          this.dragId = hit.id;
          grab = { dx: p.x - hit.x, dy: p.y - hit.y };
          this.actions.select(hit.id);
        } else {
          mode = 'pan';
        }
      } else {
        mode = 'pan';
      }
      if (mode === 'pan') c.style.cursor = 'grabbing';
    });

    c.addEventListener('pointermove', (e) => {
      const p = this.screenToWorld(e.clientX, e.clientY);
      this.showCursorPos(p);
      if (this.measure.on) {
        const m = this.measure;
        if (m.drag) { m.drag.cx = p.x; m.drag.cy = p.y; }
        m.cursor = { x: p.x, y: p.y };
        this.dirty = true;
        return;
      }
      if (!mode) {
        this.setHover(this.pick(p)?.id ?? null);
        return;
      }
      if (downClient && (Math.abs(e.clientX - downClient.x) > 3 || Math.abs(e.clientY - downClient.y) > 3)) moved = true;
      if (mode === 'wall' && this.dragId) {
        const st = this.getState();
        const wall = st.walls.find((w) => w.id === this.dragId);
        if (wall) {
          const snap = st.snap || 0;
          let nx = p.x - grab.dx;
          let ny = p.y - grab.dy;
          if (snap > 0) { nx = Math.round(nx / snap) * snap; ny = Math.round(ny / snap) * snap; }
          nx = Math.round(nx * 10) / 10;
          ny = Math.round(ny * 10) / 10;
          if (nx !== wall.x || ny !== wall.y) this.actions.moveWall(wall.id, nx, ny);
        }
      } else if (mode === 'pan' && lastClient) {
        this.cx -= (e.clientX - lastClient.x) / this.ppc;
        this.cy += (e.clientY - lastClient.y) / this.ppc;
        lastClient.x = e.clientX;
        lastClient.y = e.clientY;
        this.applyCamera();
        this.dirty = true;
      }
    });

    const end = (e) => {
      if (this.measure.drag) this.finishMeasure(e);
      mode = null; grab = null; this.dragId = null; downClient = null;
      c.style.cursor = this.measure.on ? 'crosshair' : (this.hoverId ? 'move' : 'default');
      if (c.hasPointerCapture?.(e.pointerId)) c.releasePointerCapture(e.pointerId);
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);

    c.addEventListener('pointerleave', () => {
      if (!mode) this.setHover(null);
      this.cursorEl.hidden = true;
    });

    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const fixed = this.screenToWorld(e.clientX, e.clientY);
      const r = this.canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      this.ppc = clamp(this.ppc * Math.exp(-e.deltaY * 0.0015), SNAP_RANGE[0], SNAP_RANGE[1]);
      // Keep the point under the cursor stationary while zooming.
      this.cx = fixed.x - (sx - this.W / 2) / this.ppc;
      this.cy = fixed.y + (sy - this.H / 2) / this.ppc;
      this.applyCamera();
      this.dirty = true;
    }, { passive: false });
  }

  showCursorPos(p) {
    this.cursorEl.hidden = false;
    this.cursorEl.textContent = `${Math.round(p.x)}, ${Math.round(p.y)} cm`;
  }

  // ----- HTML overlay labels -----

  updateLabels() {
    const st = this.getState();
    const seen = new Set();
    for (const w of st.walls) {
      seen.add(w.id);
      let el = this.labelEls.get(w.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'wall-label';
        this.labelsEl.appendChild(el);
        this.labelEls.set(w.id, el);
      }
      const tile = st.tiles.find((t) => t.id === w.tileId) ?? null;
      const html = `<b>${esc(w.name)}</b><span>${fmtCm(w.w)} × ${fmtCm(w.h)} cm</span>` +
        (tile ? `<span class="chip"><i style="background:${esc(tile.color)}"></i>${esc(tile.name)}</span>` : '');
      if (el._html !== html) { el.innerHTML = html; el._html = html; }
      const { sx, sy } = this.worldToScreen(w.x + w.w / 2, w.y + w.h);
      const off = sx < -260 || sx > this.W + 260 || sy < -90 || sy > this.H + 260;
      el.style.display = off ? 'none' : '';
      el.style.transform = `translate(${sx.toFixed(1)}px, ${(sy - 8).toFixed(1)}px) translate(-50%, -100%)`;
      el.classList.toggle('sel', st.selection === w.id);
    }
    for (const [id, el] of this.labelEls) {
      if (!seen.has(id)) { el.remove(); this.labelEls.delete(id); }
    }
  }
}
