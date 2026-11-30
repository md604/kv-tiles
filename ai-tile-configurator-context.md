# AI Agent Handoff — KV Tiles Configurator

Single source of truth for picking this project up. Read this fully before changing
anything; it encodes the decisions, invariants and traps discovered while building it.

## 1. What this is

A client-side **2D bathroom tile grid configurator**:

- Add walls (width/height in cm), drag them on an orthographic 2D canvas.
- Pick a preconfigured tile type per wall; the tile lattice is drawn inside the
  wall and cropped to its bounds.
- Move the lattice (offset X/Y), rotate it, and shift individual rows (brick-bond
  patterns and manual per-row overrides).
- Background graph-paper rulers with labels; a CAD-style measure tool; dimension
  marks on every wall side showing the visible size of each tile adjacent to that side.
- Named projects saved inside browser storage + export/import of the project as a
  `.json` file.

Stack: **Node.js (zero-dependency static server) + vanilla JS ES modules + three.js
(orthographic camera, `1 unit = 1 cm`)**. Node ≥ 18 (runs on 22), no build step.

## 2. Running & verification

```bash
npm install        # only dependency: three (^0.187 used; written by npm as ^0.187.0-ish)
npm start          # → http://localhost:3000  (PORT env supported)
```

- Server: `server.js` — static files from `public/`, serves `three.module.js` and
  **`three.core.js`** (both required, r167+ bundles import the core file) from
  `node_modules/three/build/` under `/vendor/...`. Sends `Cache-Control: no-cache`.
- Tests:
  - **Pure geometry**: `tiles.js` has no DOM/three imports. Run snippets with
    `node --input-type=module -e "const t = await import('file:///ABS/PATH/tiles.js'); …"`.
    Beware: `\n` inside the `-e` argument is eaten by JSON encoding — avoid it.
  - **Whole app**: used Chrome via the `chrome-devtools` MCP (`new_page`, `take_screenshot`,
    `evaluate_script`, `list_console_messages`). Drive state via the debug hook
    `window.__app = { store, scene, ui }`; simulate input by dispatching real
    `PointerEvent`s (include `clientX/clientY` on `pointerup` too) and
    `KeyboardEvent`s; compute expected coordinates with `scene.worldToScreen(...)`.
  - `node --check <file>` for cheap syntax validation after edits.
- Server process management in this environment: start with
  `(nohup node server.js &>/tmp/opencode/kv-server.log &)`. To stop, `kill <pid>`
  (recorded at start) — `pkill -f "node server.js"` matches its own shell.

## 3. Repository map

```
server.js                 static server + /vendor routing + POST /api/export (writes
                          drawing files into ./exports; zero deps, ESM)
public/index.html         markup: sidebar, viewport canvases, HUD, dialogs, importmap
public/css/style.css      dark theme; canvas layers; hud; toast; dialogs
public/js/main.js         bootstrap: wires store/scene/ui; keyboard shortcuts
public/js/state.js        state + mutations + localStorage + project files (no DOM/three)
public/js/tiles.js        pure grid geometry: cells, rows, shifts, edge-mark intervals,
                          visible-tile polygons (computeVisibleTiles)
public/js/wallview.js     one wall's three.js objects (base, border, tile meshes, clipping)
public/js/ruler.js        2D canvas layers: GridRuler (background) + MeasureLayer (overlay)
public/js/scene.js        SceneApp: camera, pan/zoom, picking, drag, measure tool,
                          dirty-flag render loop, HTML label overlay
public/js/ui.js           DOM UI: wall list, wall properties, dialogs, HUD, toasts
public/js/pdf-export.js   drawing exports: vector PDF per wall (jsPDF UMD) + JPG renders;
                          both POST to /api/export (saved into ./exports), browser
                          download only as fallback
exports/                  drawings written by the server on export (created on demand)
```

jsPDF is served as `/vendor/jspdf.umd.min.js` (classic deferred script in
`index.html`; `window.jspdf.jsPDF` is used at export time — `exportDrawingPdf`
throws a friendly error if it has not finished loading yet).

**Do not shorten the blob-URL lifetime in `downloadBlob`** — it revokes after
40 s on purpose. Revoking earlier (e.g. 3 s) makes Chrome's download spinner hang
forever with no file when downloads are queued (the blob source is gone before
the browser commits the download). `exportDrawingJpg` encodes ALL walls first,
then fires the downloads back-to-back (fallback path only — see below). Same
care shape as jsPDF's `doc.save()` path used by the PDF export fallback.

**Drawing exports go to `<project>/exports/` via `POST /api/export`** (server.js).
Body: `{ files: [{ name, base64 }] }` — server sanitises names (only
`[A-Za-z0-9._-]`, extension must be `.pdf`/`.jpg`, no path tricks), decodes,
`mkdir -p exports`, overwrites same-name files, and logs each write. Limits: 16
files, 32 MB each, 64 MB total. Both `exportDrawingPdf` (async now — `doc.output('arraybuffer')`)
and `exportDrawingJpg` try the server first and KEEP `downloadBlob`/`doc.save`
only as a fallback when the server is unreachable (`via: 'browser'` in the
result); `ui.exportDrawing` words the toast accordingly.

**jsPDF `lines()` takes deltas relative to the PREVIOUS point**
(`x4 = leg[0] + x4`), not absolute points — each `rel` entry must be
`vertex[i] − vertex[i-1]`. Computing every delta against vertex 0 fans all
segments out of the first vertex: giant wrong triangles with the outline
rect still correct (an earlier bug that shipped and was caught).

**Dimension marks are wall-LOCAL — never add `wall.x`/`wall.y` in the export
renderers.** `computeEdgeMarks` returns spans in local `0..w` (bottom/top) and
`0..h` (left/right); `X()/Y()` already map local cm to page/px. An earlier bug
added the wall's world position, which shifted every dimension line by
`wall.x*s` / `wall.y*s` — marks landed over the wall interior or completely off
the image. Correct placement: `ly = Y(0)+off` (below bottom edge, page-y grows
down), `ly = Y(wall.h)-off` (above top), `lx = X(wall.w)+off` / `X(0)-off`.

**Wall renaming**: `updateWall(id, { name }, 'name')` already existed; the UI
exposes it via `#p-name` (props panel) + ✏️/double-click in the wall list. A
`name` event only re-renders the wall list (never `renderProps`, so the input
keeps focus while typing); `scene.updateLabels()` picks the new name up from
state on the next dirty frame (backgrounded tabs throttle rAF to ~1 fps —
labels then update a second later).

## 4. Architecture (the part that matters)

**State & events.** `state.js` owns a single mutable `state`
(`{ walls, tiles, selection, snap, projectName }`). Every mutation validates/clamps,
persists (debounced) and `emit()`s an event to `subscribe()`d handlers — currently
`scene.handle` + `ui.handle`. Event types:

- `load` — full replacement (boot, project import/new): scene runs `diffViews`
  (adds/removes wall views) + `syncAll` + `fitView`; UI re-renders everything.
- `walls` — list added/removed (diff + sync).
- `wall` — `{ id, part: 'pos' | 'size' | 'tile' | 'grid' | 'name' }`. UI skips
  'pos'; per-wall scene sync is hash-guarded anyway.
- `tiles`, `select`, `project` (active project changed), `snap`.

Scene/UI also cache computed data and self-guard against redundant work (see § 10).

**Rendering stack (bottom → top on screen):**
1. `#grid`   — 2D canvas, background graph paper + labeled rulers (`GridRuler`).
2. `#gl`     — three.js WebGL canvas, **transparent** (`alpha: true`,
   `scene.background = null`, `setClearColor(0x000000, 0)`, `localClippingEnabled = true`).
   1 world unit = 1 cm, camera at `(cx, cy, 100)`, frustum = `±W/(2·ppc)`, `±H/(2·ppc)`.
3. `#measure` — 2D canvas overlay: measure-tool artifacts **and wall-edge dimension marks**.
4. `#vignette` (CSS), `#labels` (HTML wall labels), `#hud`, dialogs.

**Dirty-flag loop** (scene.js): `renderer.render → updateLabels → GridRuler.draw →
MeasureLayer.draw`, only when `dirty`. Every interaction/camera change marks dirty;
`resize()` syncs the 2D canvases (`setSize(w, h, dpr)` with `dpr = min(devicePixelRatio, 2)`).

**Wall views.** `WallView` per wall: `Group` positioned at the wall's bottom-left
world corner; children in wall-local cm. Layers: grout/base plane (z 0), tile meshes
(z 0.5) with `LineLoop` grout-outline child (+0.02), wall border (z 1), selection box
(z 1.2, +3 cm pad), grid-origin cross marker (z 1.3, shown when selected). Tile crops
are done with **four world-space clipping planes per wall** assigned to the wall's tile
fill + outline materials only.

**Structural hash sync.** `WallView.sync(wall, tile)` computes
`JSON.stringify([w, h, tileId, tile, grid])` and only rebuilds the tile meshes when it
changes — **x/y deliberately excluded** so wall dragging never rebuilds the lattice.
Clip-plane constants are updated on every sync (cheap).

**HTML labels** (crisp text): one `div.wall-label` per wall in `#labels`, positioned
each dirty render via `worldToScreen(wall.x + w/2, wall.y + h)`, hidden when off-screen.

## 5. Coordinate system & units

- World = wall plane, **cm**, **y up**. Wall group origin = bottom-left corner.
- Grid frame: lattice rotated by `angle` (deg, CCW, `rotation.z = θ`) around the grid
  origin at `(grid.offsetX, grid.offsetY)` in wall-local space.
- Wall → grid: `toGridFrame` (rotation by `-θ`); grid → wall: `x = ox + gx·cosθ − gy·sinθ`,
  `y = oy + gx·sinθ + gy·cosθ`.
- Screen: `worldToScreen: sx = W/2 + (wx−cx)·ppc ; sy = H/2 − (wy−cy)·ppc` (**y flipped** —
  every 2D-layer code path must mind the flip).
- Tile pitch = tile size + grout gap (`tiles.js pitchOf`; tile `gap` is stored in
  **mm**, divided by 10 there). Lattice cell `i,k`: `x0 = i·pitchW + shift(k)`,
  `y0 = k·pitchH`; tile occupies `[x0, x0+tile.w] × [y0, y0+tile.h]` (gap trails the tile).
- `computeGrid` returns `{ cells: [{x, y (wall-local centre), k, i, shift}], rows: [{k, shift, y0, y1}], capped }`.
  Bounding-box prefilter + exact per-cell test; hard cap `MAX_CELLS = 1600`
  (`capped: true`) to keep absurd configurations from hanging the tab.

## 6. Edge dimension marks (`tiles.js computeEdgeMarks` + `ruler.js dimH/dimV`)

- Per wall with a tile: each tile rect (wall-local polygon) is Sutherland–Hodgman
  clipped to the wall rect, then to a **thin band (BAND = 0.05 cm) along each side**;
  the sliver's tangential extent is the visible contact interval on that side.
  Intervals are merged only when truly overlapping (`SEG_EPS = 0.03`) — grout gaps
  and zero-gap tile joints stay separate; spans < 0.2 cm are dropped.
- Drawn in `MeasureLayer.draw` **before** measure-tool items, only when
  `scene.showEdgeMarks` (HUD `#hud-dims` toggle, on by default). Dimension lines are
  screen-offset `DIM_OFF = 18px` outside each side; pill labels only when the span is
  wide enough on screen (< 10 px spans are skipped entirely).
- They are computed from live geometry every dirty render — cheap (few cells, ≤ 8-vertex
  polygons). The Y flip matters in `dimV` (spans ascend in wall space, screen y descends).

## 7. Measure tool

`scene.measure = { on, list, drag, anchor, cursor }`; drawn by `MeasureLayer`.

- `M` or HUD ⌖ toggles (`setMeasureMode`); in mode, left-drag = measure, click = set
  anchor then click = measure, middle/right-drag still pans, wheel still zooms.
- Shape = L: A→corner→B plus dashed A→B; pill labels show |Δx| and |Δy| in cm plus
  endpoint coordinates. Multiple measurements accumulate; toggling off / `Esc` clears.
- `finishMeasure(e)` prefers the last tracked `m.cursor` over `e.clientX/Y` — survives
  coordinate-less `pointerup` events (synthetic tests). `dragMoved` threshold 3 px.

## 8. Ruler background

`GridRuler`: opaque bg `#0f1216`, minor lines (major/5), major lines with **labeled
ruler strips on top (22 px) and left (30 px)** with tick marks; adaptive major step via
`MAJORS = [0.5 … 1000]` picking the first with `step·ppc ≥ 64 px`. "cm" unit in the
top-left corner cell. Labels are skipped near the strips' overlap and viewport borders.

## 9. State, persistence & projects

- **Autosave**: `kvtc.v1` → `{ v: 1, walls, tiles, snap }` written 200 ms after any
  change (debounce) **and flushed on `pagehide`** (a debounced write would otherwise
  be lost on unload). Boot: `boot()` → parse or seed (see § 13).
- **Named project files**: `kvtc.projects` → `{ [name]: {app, v, name, savedAt, walls, tiles, snap} }`,
  `kvtc.activeProject` → name. `projectName` is metadata on state; shown in the
  sidebar (`.p-name`), with a ● unsaved-dot (`projectDirty()` = structural JSON compare
  against the stored entry) and 💾 button (`saveProject()`, also `Ctrl+S`).
- **`newProject(name)`**: name 1..40 chars; resets to empty walls + seed tiles, snap 5,
  becomes active, and writes the initial project file immediately. Emits `project` + `load`.
- **`exportProject()`** → `{ app: 'kv-tiles-configurator', v: 1, name, savedAt, walls, tiles, snap }`
  (UI downloads as `kv-tiles-<slug>-<date>.json`). **`importProject(data)`**:
  throws for wrong shape / unknown `v` / "no valid walls" (walls array non-empty but
  every entry invalid); empty `walls: []` is legal; bad tile refs → `tileId = null`;
  missing tiles → seeds; a `name` in the file becomes the active project.
  `Ctrl+O` / ⭱ buttons feed files through the real `FileReader` path.

## 10. Data shapes

```js
Wall = {
  id, name: "Wall N",
  x, y, // bottom-left corner in world cm
  w, h, // cm
  tileId: string | null,
  grid: { offsetX, offsetY,        // cm, wall-local
          angle,                   // deg, CCW
          pattern: 'stack'|'brick50'|'third33'|'quarter25',
          overrides: { [k: integer]: cmShift } }  // manual per-row shifts
}
Tile = { id, name, w, h,        // cm
         color, grout,          // #rrggbb
         gap }                  // mm
```

Row indexing: row 0 is the band starting at the grid origin's y; rows below are
negative. Effective shift: `overrides[k] ?? pattern(k)` where pattern ⇒
stack: 0; brick50: `(k mod 2) · pitchW/2`; third33: `(k mod 3) · pitchW/3`;
quarter25: `(k mod 4) · pitchW/4` (negative-safe modulo). `setPattern` clears overrides.

## 11. UI map

- Sidebar: header (＋ Add wall, Tile types) → Walls list (select/delete) → Selected
  wall props (size inputs, tile type select, grid position sliders + 0°/90°/180°,
  pattern segmented buttons, per-row shift list) → Project section (name row + 💾 +
  ●, ＋ New project | ⭳ Export / ⭱ Import) → hints.
- HUD (top-right): ⌖ measure (badge = measurement count), ⤢ fit, ＋/− zoom, snap select.
- Dialogs: Add wall (width/height cm, auto-naming "Wall N", spawn at view centre with
  collision cascade; `ui.createWall` fits the view after adding), Tile types (live
  editing; each field writes through; delete reassigns walls), New project (name).
- Keyboard: `F` fit · arrows nudge (Shift ×10) · `M` measure · `Ctrl+S` save project
  file · `Ctrl+O` import · `Del` remove wall · `Esc` clears measure then deselects.
- UI guardrails: rendered inputs are only re-written when not `document.activeElement`
  (dragging a slider must not kill focus); rows list rebuild is signature-based
  (`rowsSig = tile.id | sorted row keys`); toast for project/messsage feedback.

## 12. Traps & invariants (learned the hard way)

1. **`PlaneGeometry` is centred** — the base/border/sel meshes are positioned at
   `(w/2, h/2)`, not at the group origin. Keep it that way.
2. **Clipping semantics** (verified against three r187 GPU shader):
   `discard` when `dot(vClipPosition, plane.xyz) > plane.w`, `vClipPosition = -mvPosition.xyz`
   ⇒ **kept region is the side the plane normal points to**. Per-wall planes
   (left `n(1,0,0) c=−x0`, right `n(−1,0,0) c=x1`, bottom `n(0,1,0) c=−y0`,
   top `n(0,−1,0) c=y1`). If tiles ever vanish, suspect these constants.
3. **Screen y is flipped** vs world y in every 2D layer; `dimV` sorts spans carefully.
4. **`hidden` vs CSS `display`**: `#project-name-row[hidden] { display:none }` exists
   because the component's `display:flex` rule would override the `hidden` attribute.
   Same trap for any element whose `display` you set explicitly.
5. **`setPointerCapture` throws for non-active pointers** (headless/synthetic events) —
   wrapped in try/catch in `pointerdown`.
6. **State objects mutate in place** — a test comparing "before/after" on the same
   reference reads 0; snapshot values first.
7. **`getState()` is safe pre-boot** (returns a neutral snapshot) — UI/scene
   constructors may run before `boot()`. Never return `null` from it again.
8. **localStorage clearing gets overwritten by the pagehide flush.** To reset
   programmatically, call `importProject(seedShapedData)` instead of
   `clear() + reload`.
9. **three r187 needs both** `/vendor/three.module.js` **and** `/vendor/three.core.js`.
10. Materials with `clippingPlanes` are per-wall; shared geometries
    (`UNIT_PLANE`, `UNIT_SQUARE`, `UNIT_CROSS`) are module singletons — scale, never
    dispose them; `WallView.remove` disposes only its materials.
11. Tile `gap` is **mm**, wall/pitch everything else is **cm**.
12. Console "No label associated with a form field" advisories are known/cosmetic —
    real controls carry `aria-label`s; don't chase them.
13. The dev Chrome window may be resized between sessions (huge inner sizes, dpr 1):
    keep tests resolution-agnostic (use `fitView()`).
14. Max cells per wall is 1600 (`capped`); the row-shifts panel caps display at 60 rows.

## 13. Seeds & defaults

- Tiles: `White matte 120×60` (#e7eaee, grout #c7ccd2, gap 2 mm), `Sand beige 120×60`
  (#e3d7c3, #cbc2ad, 2), `Graphite square 60×60` (#3d434c, #292e35, 2).
- Walls on first run: `Wall 1` 320×250 @ (0,0) White matte; `Wall 2` 260×250 @ (420,0)
  Sand beige; wall 1 preselected; snap 5 cm; no active project (＋ New project visible).
- Reset the app to this state for demos via `importProject` with seed-shaped data
  (name omitted ⇒ no active project).

## 14. Roadmap ideas (not promised, just cheap wins)

- Project switcher: `kvtc.projects` already stores every named project; only a
  dropdown/panel to open/delete them is missing (`openProject(name)` ≈ import stored data).
- Wall-level rotation of whole walls; measure-tool measurements included in
  exports; export selected wall only; export the full multi-wall sheet as one JPG.
- Perf guard if scenes grow: cap edge marks to walls intersecting the viewport.

## 15. Verification checklist (run after any change)

1. `node --check` every touched JS file.
2. Geometry changes → Node snippet against `tiles.js` (seed wall → expect
   bottom `120, 120, 79.6`; left `60, 60, 60, 60, 9.2`).
3. Reload in Chrome (`navigate_page`) → console free of errors (two a11y advisories OK).
4. Screenshot: seed walls render, marks/rulers/labels aligned (Wall 1 spans ruler 0→320).
5. Scripted flows via `window.__app`: drag wall (position + snap), pattern/rotation/
   offset (view recomputes), measure drag (Δvalues), add/delete wall, save/load project.
```
