// One wall's scene objects: base panel, border, selection box, tile lattice,
// grid-origin marker. Tiles are cropped to the wall rectangle with WebGL
// clipping planes (localClippingEnabled), so oversized lattices are cut at
// the wall edges exactly.

import * as THREE from 'three';
import { computeGrid } from './tiles.js';
import { deg2rad } from './utils.js';

// Shared geometry (module singletons — scaled per object, never disposed).
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
const UNIT_SQUARE = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(
    [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  return g;
})();
const UNIT_CROSS = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(
    [-0.5, 0, 0, 0.5, 0, 0, 0, -0.5, 0, 0, 0.5, 0], 3));
  return g;
})();

const EMPTY_COLOR = '#252a32';
const BORDER_COLORS = { base: '#565f6d', hover: '#8e99a8', sel: '#58a6ff' };
const SEL_PAD = 3; // cm

export class WallView {
  constructor(wall) {
    this.id = wall.id;
    this.group = new THREE.Group();
    this.group.userData.wallId = wall.id;

    // Tile crops: keep the side each plane's normal points to.
    // left x>=x0, right x<=x1, bottom y>=y0, top y<=y1 (world space).
    this.planes = [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), 0),
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0),
      new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
      new THREE.Plane(new THREE.Vector3(0, -1, 0), 0),
    ];

    this.baseMat = new THREE.MeshBasicMaterial({ color: EMPTY_COLOR });
    this.base = new THREE.Mesh(UNIT_PLANE, this.baseMat);
    this.base.position.z = 0;

    this.borderMat = new THREE.LineBasicMaterial({ color: BORDER_COLORS.base });
    this.border = new THREE.LineLoop(UNIT_SQUARE, this.borderMat);
    this.border.position.z = 1;

    this.selMat = new THREE.LineBasicMaterial({ color: BORDER_COLORS.sel, transparent: true, opacity: 0.9 });
    this.sel = new THREE.LineLoop(UNIT_SQUARE, this.selMat);
    this.sel.position.z = 1.2;
    this.sel.visible = false;

    this.tiles = new THREE.Group();
    this.fillMat = new THREE.MeshBasicMaterial({ color: '#ffffff', clippingPlanes: this.planes });
    this.lineMat = new THREE.LineBasicMaterial({
      color: '#000000', transparent: true, opacity: 0.42, clippingPlanes: this.planes,
    });

    this.markerMat = new THREE.LineBasicMaterial({ color: BORDER_COLORS.sel, transparent: true, opacity: 0.85 });
    this.marker = new THREE.LineSegments(UNIT_CROSS, this.markerMat);
    this.marker.position.z = 1.3;
    this.marker.scale.setScalar(6);
    this.marker.visible = false;

    this.group.add(this.base, this.border, this.sel, this.tiles, this.marker);
    this._sig = null;
    this._selected = false;
  }

  addTo(scene3) { scene3.add(this.group); }

  remove(scene3) {
    scene3.remove(this.group);
    for (const m of [this.baseMat, this.borderMat, this.selMat, this.fillMat, this.lineMat, this.markerMat]) m.dispose();
  }

  setLook(selected, hovered) {
    this._selected = selected;
    this.sel.visible = selected;
    this.marker.visible = selected && this.tiles.children.length > 0;
    this.borderMat.color.set(selected ? BORDER_COLORS.sel : hovered ? BORDER_COLORS.hover : BORDER_COLORS.base);
  }

  sync(wall, tile) {
    // Structural signature ignores x/y (dragging must not rebuild the lattice).
    const sig = JSON.stringify([wall.w, wall.h, wall.tileId, tile ?? null, wall.grid]);
    const rebuild = sig !== this._sig;
    this._sig = sig;

    this.group.position.set(wall.x, wall.y, 0);
    this.updateClip(wall);
    // UNIT_PLANE / UNIT_SQUARE are centred on their origin -> offset to the wall's centre.
    this.base.position.set(wall.w / 2, wall.h / 2, 0);
    this.base.scale.set(wall.w, wall.h, 1);
    this.border.position.set(wall.w / 2, wall.h / 2, 1);
    this.border.scale.set(wall.w, wall.h, 1);
    this.sel.position.set(wall.w / 2, wall.h / 2, 1.2);
    this.sel.scale.set(wall.w + SEL_PAD * 2, wall.h + SEL_PAD * 2, 1);
    this.baseMat.color.set(tile ? tile.grout : EMPTY_COLOR);

    if (tile) {
      this.fillMat.color.set(tile.color);
      if (rebuild) this.rebuildTiles(wall, tile, wall.grid);
      this.marker.position.set(wall.grid.offsetX, wall.grid.offsetY, 1.3);
      this.marker.visible = this._selected && this.tiles.children.length > 0;
    } else {
      this.clearTiles();
    }
  }

  updateClip(wall) {
    const x0 = wall.x, x1 = wall.x + wall.w, y0 = wall.y, y1 = wall.y + wall.h;
    this.planes[0].constant = -x0;
    this.planes[1].constant = x1;
    this.planes[2].constant = -y0;
    this.planes[3].constant = y1;
  }

  rebuildTiles(wall, tile, grid) {
    this.clearTiles();
    const { cells } = computeGrid(wall, tile, grid);
    const rot = deg2rad(grid.angle || 0);
    for (const c of cells) {
      const mesh = new THREE.Mesh(UNIT_PLANE, this.fillMat);
      mesh.scale.set(tile.w, tile.h, 1);
      mesh.rotation.z = rot;
      mesh.position.set(c.x, c.y, 0.5);
      const edge = new THREE.LineLoop(UNIT_SQUARE, this.lineMat); // inherits scale/rotation
      edge.position.z = 0.02;
      mesh.add(edge);
      this.tiles.add(mesh);
    }
  }

  clearTiles() {
    while (this.tiles.children.length) this.tiles.remove(this.tiles.children[this.tiles.children.length - 1]);
    this.marker.visible = false;
  }
}
