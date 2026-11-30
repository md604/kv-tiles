# KV Tiles Configurator

A 2D web editor for choosing a **tile grid configuration** for bathroom walls.

Built with **Node.js** (zero-dependency static server), **vanilla JavaScript** and
**three.js** (orthographic 2D camera, 1 unit = 1 cm).

## Quick start

```bash
npm install
npm start          # → http://localhost:3000  (or PORT=8080 npm start)
```

## Features

- **Walls** — “＋ Add wall” opens a dialog with width/height in **cm**. Walls are
  free rectangles on the canvas.
- **Move walls with the mouse** — drag any wall (snap selectable: off / 1 / 5 / 10 / 25 cm,
  Shift + arrows nudges by 10 cm). Drag the background to pan, scroll to zoom, `F` fits the view.
- **Tile types** — managed in the “Tile types” dialog: name, format (W×H cm),
  tile colour, grout colour and grout gap (mm). Shipped with defaults including
  the standard **120 × 60 cm** format. Editing a type live updates every wall that uses it.
- **Per-wall tile** — pick a tile type for every wall; the tile lattice is drawn
  inside the wall and is **cropped to the wall edges** whenever the grid is
  larger than the wall (WebGL clipping planes).
- **Grid positioning** — move the whole lattice up/down/left/right (offset X/Y in cm)
  and **rotate it** (−180…180°, plus 0°/90°/180° quick buttons). Rotation and
  offsets pivot around the grid origin (small cross marker on the selected wall).
- **Row shifts** — shift each row of the lattice left/right in cm
  (rows are counted from the grid origin row; rows below it are negative).
  Presets: Stack, Brick ½, ⅓ offset, ¼ offset — individual row slider overrides on top.
- **Tile edge dimensions** — dimension marks along all four wall sides show the size
  of the tile part touching each side, including cropped edge tiles (toggle in the
  top-right HUD). They recomputed live as you move the lattice, rotate it or shift rows.
- **Measure** — the background is graph paper with labeled rulers (top / left edges;
  the step adapts to zoom: 0.5 cm … 1000 cm). Press the ⌖ button (or `M`) and
  **drag between two points**: an L-shaped guide shows the **horizontal** and
  the **vertical** distance in cm with endpoint coordinates. Multiple measurements
  stay on screen while the tool is on; toggling it off (or `Esc`) clears them.
- **Named projects** — the current project name is shown in the sidebar. `＋ New project`
  starts an empty project (the button is visible while no project is active) and
  creates its own named file in browser storage; the 💾 button (or `Ctrl+S`) saves
  the current internal state into it, with a ● marker whenever there are unsaved
  changes. An imported `.json` file becomes the active project if it carries a name.
- **Export / import** — `⭳ Export project` writes the whole project (walls, tile
  types, grid settings, row shifts) as a JSON file on disk; `⭱ Import project`
  loads it back on any machine. Files are validated and normalised on load:
  unknown versions/garbage rejected, missing tile references fall back to “no tile”.
- **Drawing exports** — `⤓ PDF drawing`: vector PDF (jsPDF) with **one A4 page per wall**
  (page orientation follows the wall aspect) — grout/tile colours, cropped tile
  polygons and all dimension marks with mm-precision labels. `⤓ JPG drawing`: one
  opaque JPEG per wall (~1500 px long side) with the same content. Dimensions are
  always included in exports, regardless of the on-screen toggle. The PDF page
  header shows the current **wall name**, and JPG files are named
  `kv-tiles-<wall>-<W>x<H>-<date>.jpg`, so renamed walls flow straight into
  filenames and headers.
  Both exports are **saved directly to the project's `exports/` folder by the
  server** (`POST /api/export`) — no browser "save file" dialog. If the local
  server is unreachable (e.g. the page is served elsewhere), the export falls
  back to the normal browser download and the toast says so. Files are
  overwritten on each export with the same name.
- **Persistence** — everything (walls, tiles, sizes, grids, row shifts) is stored in
  `localStorage`, so the browser restores your layout on reload.

## Controls

| Action | Mouse | Keys |
| --- | --- | --- |
| Select | click | — |
| Move wall | drag wall (snaps) | arrows (Shift = ×10 cm) |
| Rename wall | ✏️ in the list, or double-click item / edit the name field in the wall panel | — |
| Pan | drag background / middle- / right-drag | — |
| Zoom | scroll (zooms to cursor) | — |
| Fit view | ⤢ button | `F` |
| Delete wall | 🗑 in list/panel | `Del` (selected) |
| Tile edge sizes | dimensions on/off toggle (on by default) | — |
| Measure | ⌖ button, then drag between two points | `M` toggle, `Esc` clears |
| Export / import | ⭳ / ⭱ buttons | `Ctrl+O` for import |
| Export drawing | ⤓ PDF / ⤓ JPG buttons — saved to `exports/` by the server, no save dialog | — |

## Project layout

```
server.js              static file server (also serves three.js from node_modules)
public/
  index.html           markup + import map ("three" → /vendor/three.module.js)
  css/style.css        dark theme styles
  js/main.js           bootstrap + keyboard shortcuts
  js/state.js          state store, mutations, localStorage persistence
  js/tiles.js          pure grid geometry (cells, rows, shifts, patterns)
  js/wallview.js       per-wall three.js objects (base, border, tiles, clipping)
  js/scene.js          ortho camera, pan/zoom, picking, HTML label overlay
  js/ui.js             sidebar panels + dialogs
```

The state is plain JSON (`{ walls, tiles, selection, snap }`); the canvas is a
single orthographic scene where each wall is a group and tile crops are four
world-space clipping planes assigned to that wall’s tile materials.

Tile format defaults live in `js/state.js` → `seedTiles()`.
