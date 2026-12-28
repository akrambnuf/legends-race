// Desert canyon walls: flat-shaded sandstone mesas with horizontal strata.
import * as THREE from 'three';

const STRATA = ['#c97a4a', '#e8b07c', '#b56438', '#f2d2a2', '#9a4f2e', '#d69661', '#e3a777'].map(h => new THREE.Color(h));

// One unit-height mesa. Every instance is scaled, so the same geometry serves all of them.
export function mesaGeometry() {
  const g = new THREE.CylinderGeometry(0.72, 1, 1, 6, 18, false).toNonIndexed();
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  for (let v = 0; v < pos.count; v += 3) {
    const y = (pos.getY(v) + pos.getY(v + 1) + pos.getY(v + 2)) / 3;
    const c = STRATA[Math.floor((y + 0.5) * 14 + 100) % STRATA.length];
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (v + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// Placements along both sides of the road, pushed out further where the walls are taller.
export function canyonPlacements(rand, low) {
  const list = [], n = low ? 18 : 34;
  for (let i = 0; i < n; i++) {
    const s = i % 2 ? -1 : 1;
    const d = 14 + rand() * 60;
    const r = 5 + rand() * 9;
    const h = 14 + rand() * 30 + d * 0.25;
    list.push({
      p: [s * (7.7 + d), h / 2 - 2, -rand() * 300],
      s: [r, h, r * (0.8 + rand() * 0.4)],
      r: [0, rand() * Math.PI * 2, 0]
    });
  }
  return list;
}
