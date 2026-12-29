// Tyre marks on the asphalt. A fixed ring of quads: each new sample extends a mark from the previous one.
// Marks are advanced with the road, so they stay fixed on the asphalt while the car moves past them.
import * as THREE from 'three';

export class SkidMarks {
  constructor(scene, max = 480) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 6 * 3); // two triangles per quad, three vertices each
    this.last = [null, null];                 // previous sample for the left and right rear tyre
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.MeshBasicMaterial({
      color: 0x141414, transparent: true, opacity: 0.55, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  // Forget the previous sample on both sides, so marks never join across a gap.
  reset() { this.last = [null, null]; }

  // Extends the mark of one tyre (side 0 = left, 1 = right) to the point (x, z), in scene coordinates.
  mark(side, x, z) {
    const p = this.last[side];
    this.last[side] = { x, z };
    if (!p) return;
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < 0.05 || d > 1.2) return; // too short to draw, or a jump (teleport or restart)
    const i = this.next;
    this.next = (i + 1) % this.max;
    const w = 0.11, y = 0.03;
    this.pos.set([
      p.x - w, y, p.z, p.x + w, y, p.z, x - w, y, z,
      p.x + w, y, p.z, x + w, y, z, x - w, y, z
    ], i * 18);
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }

  // Moves every mark by dz (the road's scroll step, in metres).
  advance(dz) {
    const p = this.pos;
    for (let k = 2; k < p.length; k += 3) p[k] += dz;
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }

  clear() {
    this.pos.fill(0);
    this.reset();
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}
