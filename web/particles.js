// A fixed pool of point sprites. Each particle carries its own velocity, gravity and lifetime.
import * as THREE from 'three';

let spriteTex = null;
function sprite() {
  if (spriteTex) return spriteTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  spriteTex = new THREE.CanvasTexture(c);
  return spriteTex;
}

export class Particles {
  constructor(scene, { max = 200, size = 0.3, additive = true } = {}) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.vel = new Float32Array(max * 3);
    this.base = new Float32Array(max * 4);
    this.grav = new Float32Array(max);
    this.age = new Float32Array(max).fill(1);
    this.life = new Float32Array(max).fill(1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.PointsMaterial({
      size, map: sprite(), vertexColors: true, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, sizeAttenuation: true
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  // Positions and velocities in world units; colour is rgb with a base alpha.
  emit(x, y, z, vx, vy, vz, r, g, b, a, life, grav = 0) {
    const i = this.next;
    this.next = (i + 1) % this.max;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.base.set([r, g, b, a], i * 4);
    this.grav[i] = grav;
    this.age[i] = 0;
    this.life[i] = life;
  }

  update(dt) {
    let dirty = false;
    const drag = Math.exp(-1.6 * dt);
    for (let i = 0; i < this.max; i++) {
      if (this.age[i] >= this.life[i]) {
        if (this.col[i * 4 + 3] !== 0) { this.col[i * 4 + 3] = 0; dirty = true; }
        continue;
      }
      const a = (this.age[i] += dt);
      this.vel[i * 3 + 1] += this.grav[i] * dt;
      for (let k = 0; k < 3; k++) {
        this.vel[i * 3 + k] *= drag;
        this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
      }
      const f = 1 - a / this.life[i];
      for (let k = 0; k < 4; k++) this.col[i * 4 + k] = this.base[i * 4 + k] * (k === 3 ? f : f * f);
      dirty = true;
    }
    if (dirty) {
      this.points.geometry.attributes.position.needsUpdate = true;
      this.points.geometry.attributes.color.needsUpdate = true;
    }
  }
}
