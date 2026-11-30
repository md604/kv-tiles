// App bootstrap: wires the store, the three.js scene and the DOM UI together.

import * as store from './state.js';
import { SceneApp } from './scene.js';
import { UI } from './ui.js';
import { GridRuler, MeasureLayer } from './ruler.js';

const byId = (id) => document.getElementById(id);

const gridRuler = new GridRuler(byId('grid'));
const measureLayer = new MeasureLayer(byId('measure'));

const scene = new SceneApp(byId('viewport'), byId('gl'), byId('labels'), byId('cursor-pos'), {
  select: (id) => store.select(id),
  moveWall: (id, x, y) => store.updateWall(id, { x, y }, 'pos'),
}, { gridRuler, measureLayer });
scene.setStore(store.getState);

const ui = new UI(store, scene);
scene.onMeasureChange = () => ui.syncMeasureUi();

store.subscribe((ev) => {
  scene.handle(ev);
  ui.handle(ev);
});

window.addEventListener('keydown', (e) => {
  const t = e.target;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); ui.saveToProjectFile(); return; }
    if (k === 'o') { e.preventDefault(); ui.openProjectFile(); return; }
  }
  if (t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'f' || e.key === 'F') {
    e.preventDefault();
    scene.fitView();
    return;
  }
  if (e.key === 'm' || e.key === 'M') {
    e.preventDefault();
    scene.setMeasureMode(!scene.measure.on);
    return;
  }
  if (e.key === 'Escape' && (scene.measure.on || scene.measure.list.length || scene.measure.anchor)) {
    scene.setMeasureMode(false);
    return;
  }
  const st = store.getState();
  if (!st.selection) return;
  const step = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case 'ArrowLeft': e.preventDefault(); store.nudgeSelected(-step, 0); break;
    case 'ArrowRight': e.preventDefault(); store.nudgeSelected(step, 0); break;
    case 'ArrowUp': e.preventDefault(); store.nudgeSelected(0, step); break;
    case 'ArrowDown': e.preventDefault(); store.nudgeSelected(0, -step); break;
    case 'Delete':
    case 'Backspace': {
      const w = st.walls.find((x) => x.id === st.selection);
      if (w && confirm(`Delete ${w.name}?`)) store.removeWall(w.id);
      break;
    }
    case 'Escape': store.select(null); break;
    default: break;
  }
});

store.boot();

// Handy for debugging / scripted tests.
window.__app = { store, scene, ui };
