import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

import * as audio from './audio.js';
import { loadCarTemplate, carTemplateReady, makeRealCar, rollWheels, templateOrientation } from './realcar.js';
import { mesaGeometry, canyonPlacements } from './canyon.js';
import { Particles } from './particles.js';
import { SkidMarks } from './skid.js';

const L = window.Logic;
const $ = id => document.getElementById(id);
const $$ = s => [...document.querySelectorAll(s)];
const KEY = 'legends3d';
const read = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
const save = L.loadSave(read());
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) {} };

// ---------- renderer ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 900);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1);
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(18, 30, 12);
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 30, bottom: -30, near: 1, far: 90 });
scene.add(hemi, sun);

// ---------- procedural textures ----------
function canvasTex(size, paint, srgb) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  paint(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
// One height field drives albedo, roughness and normal, so the three maps match and tile.
function asphalt(size = 256) {
  const rand = L.rng(77), h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = rand();
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  const smooth = (x, y) => (at(x, y) * 4 + at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) / 8;
  const map = (fn, srgb) => canvasTex(size, ctx => {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4, [r, g, b] = fn(x, y);
      img.data[p] = r; img.data[p + 1] = g; img.data[p + 2] = b; img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, srgb);
  return {
    albedo: map((x, y) => { const v = 34 + smooth(x, y) * 34; return [v, v, v + 3]; }, true),
    rough: map((x, y) => { const v = 90 + smooth(x, y) * 110; return [v, v, v]; }),
    normal: map((x, y) => {
      const dx = (smooth(x - 1, y) - smooth(x + 1, y)) * 2, dy = (smooth(x, y + 1) - smooth(x, y - 1)) * 2;
      const n = Math.hypot(dx, dy, 1);
      return [(dx / n * .5 + .5) * 255, (dy / n * .5 + .5) * 255, (1 / n * .5 + .5) * 255];
    })
  };
}
function windowTex(seed, colors) {
  const rand = L.rng(seed);
  return canvasTex(128, ctx => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 128, 128);
    for (let y = 4; y < 128; y += 12) for (let x = 4; x < 128; x += 12) {
      if (rand() < 0.55) continue;
      ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
      ctx.fillRect(x, y, 7, 7);
    }
  }, true);
}

// ---------- road + planar reflection ----------
const ROAD_W = 15.4, ROAD_LEN = 420, TILE = 8;
const tex = asphalt();
for (const t of Object.values(tex)) t.repeat.set(ROAD_W / TILE, ROAD_LEN / TILE);
const roadMat = new THREE.MeshPhysicalMaterial({
  map: tex.albedo, roughnessMap: tex.rough, normalMap: tex.normal, roughness: 1, metalness: 0.05,
  clearcoat: 0.3, clearcoatRoughness: 0.35, transparent: true, depthWrite: false
});
const flat = (w, len) => new THREE.PlaneGeometry(w, len).rotateX(-Math.PI / 2);
const road = new THREE.Mesh(flat(ROAD_W, ROAD_LEN), roadMat);
road.position.set(0, 0.012, -ROAD_LEN / 2 + 25);
road.receiveShadow = true;
road.renderOrder = 1;
const mirror = new Reflector(new THREE.PlaneGeometry(ROAD_W, ROAD_LEN), { textureWidth: 512, textureHeight: 512, color: 0x888888, clipBias: 0.003 });
mirror.rotation.x = -Math.PI / 2;
mirror.position.copy(road.position).setY(0);
// Sand: speckled albedo tiled over the desert, so the ground is not one flat colour.
const sandTex = canvasTex(256, (ctx, n) => {
  const r = L.rng(31);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, n, n);
  for (let i = 0; i < 9000; i++) {
    const g = 150 + Math.floor(r() * 105);
    ctx.fillStyle = `rgba(${g},${g * 0.86 | 0},${g * 0.66 | 0},${0.25 + r() * 0.5})`;
    ctx.fillRect(r() * n, r() * n, 1 + r() * 2, 1 + r() * 2);
  }
}, true);
sandTex.repeat.set(40, 40);
const groundMat = new THREE.MeshStandardMaterial({ map: sandTex, roughness: 1, metalness: 0 });
// Low, uneven dunes instead of a perfectly flat plane (same position, so gameplay is unchanged).
function duneGround(w, len, seed, side) {
  const g = new THREE.PlaneGeometry(w, len, 48, 72).rotateX(-Math.PI / 2);
  const pos = g.attributes.position, r = L.rng(seed);
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = 0.35 * Math.sin(x * 0.11 + ph[0]) * Math.cos(z * 0.035 + ph[1]) + 0.12 * Math.sin(x * 0.37 + z * 0.21 + ph[2]);
    // distance from the road edge: flat right beside the road, dunes rising 30 m away
    const fromRoad = side > 0 ? x + w / 2 : w / 2 - x;
    pos.setY(i, Math.max(-0.02, h * Math.min(1, Math.max(0, fromRoad) / 30)));
  }
  g.computeVertexNormals();
  return g;
}
const sides = [-1, 1].map(s => {
  const m = new THREE.Mesh(duneGround(200, ROAD_LEN, 61 + (s > 0 ? 1 : 0), s), groundMat);
  m.position.set(s * (ROAD_W / 2 + 100), -0.02, road.position.z);
  return m;
});
scene.add(mirror, road, ...sides);

// ---------- volumetric cone ----------
function volumeMat(color, strength) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uStrength: { value: strength } },
    vertexShader: `
      varying float vT; varying vec3 vN; varying vec3 vV;
      void main(){
        vT = uv.y;
        vec4 p = vec4(position,1.0); vec3 n = normal;
        #ifdef USE_INSTANCING
          p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
        #endif
        vec4 mv = modelViewMatrix * p;
        vN = normalize(normalMatrix * n); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uStrength;
      varying float vT; varying vec3 vN; varying vec3 vV;
      void main(){
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0);
        gl_FragColor = vec4(uColor, uStrength * edge * vT * vT);
      }`
  });
}

// ---------- worlds: instanced, seeded, recycled ----------
const THEMES = {
  desert: { seed: 11, sky: 0xf2b36a, top: '#3f7fc4', sunColor: [6, 4.2, 2], sunAt: [-90, 62, -420], fog: [50, 330], ground: 0xb9773a, hemi: [0xffe2b8, 0x8a4a20, 1.3], sun: [0xffc98a, 3.2], exposure: 1.0, tint: [1.08, 1.0, 0.9], line: 0xffe9b0, lamp: 0xffb45a, night: false, wet: 0.92, bloom: 0.45 },
  neon: { seed: 23, sky: 0x060819, fog: [40, 260], ground: 0x0a0c16, hemi: [0x5566cc, 0x08040f, 0.7], sun: [0x8899ff, 0.7], exposure: 0.95, tint: [0.95, 1.0, 1.12], line: 0x55eaff, lamp: 0x38d6ff, night: true, wet: 0.8, bloom: 0.3 },
  space: { seed: 37, sky: 0x14062e, fog: [50, 300], ground: 0x1a0b35, hemi: [0xb87cff, 0x14042a, 0.9], sun: [0xff8ad8, 1.1], exposure: 0.9, tint: [1.08, 0.94, 1.14], line: 0xff55d0, lamp: 0xc05cff, night: true, wet: 0.82, bloom: 0.28 },
  sunset: { seed: 53, sky: 0xf0785a, top: '#2b2259', sunColor: [7, 2.6, 0.9], sunAt: [45, 34, -420], fog: [60, 360], ground: 0x1c2430, hemi: [0xffb0a0, 0x14303a, 1.0], sun: [0xff8a5a, 2.2], exposure: 0.95, tint: [1.08, 0.98, 1.02], line: 0xfff0d8, lamp: 0xffa050, night: false, wet: 0.82, bloom: 0.35 }
};
const PERIOD = 300;
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const rock = new THREE.IcosahedronGeometry(1, 1);
const canyonGeo = mesaGeometry();
const poleGeo = new THREE.CylinderGeometry(0.09, 0.14, 7, 8).translate(0, 3.5, 0);
const bulbGeo = new THREE.SphereGeometry(0.32, 10, 8);
const coneGeo = new THREE.ConeGeometry(2.4, 7, 20, 1, true).translate(0, -3.5, 0);
const ringGeo = new THREE.TorusGeometry(10, 0.28, 8, 48);
const starGeo = new THREE.BufferGeometry();
{
  const r = L.rng(5), p = [];
  for (let i = 0; i < 700; i++) p.push((r() - .5) * 700, 20 + r() * 220, -200 - r() * 400);
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
}
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.4, fog: false }));
scene.add(stars);
let world = null, theme = null, volumes = [], owned = [];

const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(22, 48), new THREE.MeshBasicMaterial({ fog: false }));
scene.add(sunDisc);
const hills = new THREE.Group();
{
  const geo = new THREE.ConeGeometry(1, 1, 5), mat = new THREE.MeshBasicMaterial({ color: 0xb8663c, fog: false }), r = L.rng(91);
  for (let i = 0; i < 18; i++) {
    const m = new THREE.Mesh(geo, mat), s = i % 2 ? 1 : -1, h = 20 + r() * 36;
    m.scale.set(45 + r() * 60, h, 30);
    m.position.set(s * (45 + r() * 330), h / 2 - 3, -470 - r() * 30);
    hills.add(m);
  }
}
scene.add(hills);
let skyTex = null;
function gradientSky(top, horizon) {
  return canvasTex(256, ctx => {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, top); g.addColorStop(0.44, '#' + horizon.toString(16).padStart(6, '0'));
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
  }, true);
}

const dummy = new THREE.Object3D();
function instanced(group, geo, mat, list) {
  const m = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach((it, i) => {
    dummy.position.set(...it.p);
    dummy.scale.set(...(it.s || [1, 1, 1]));
    dummy.rotation.set(...(it.r || [0, 0, 0]));
    dummy.updateMatrix();
    m.setMatrixAt(i, dummy.matrix);
  });
  m.computeBoundingSphere();
  group.add(m);
  return m;
}
const own = x => { owned.push(x); return x; };
function buildWorld() {
  if (world) { scene.remove(world); world.traverse(o => o.isInstancedMesh && o.dispose()); }
  owned.forEach(x => x.dispose()); owned = [];
  theme = THEMES[save.world];
  const th = theme, rand = L.rng(th.seed), low = save.quality === 'low';
  const chunk = new THREE.Group();
  const std = o => own(new THREE.MeshStandardMaterial(o));

  const lines = [], edges = [];
  for (let z = 0; z < PERIOD; z += 10) for (const x of [-3.6, 0, 3.6]) lines.push({ p: [x, 0.03, -z], s: [0.14, 0.02, 4] });
  for (const x of [-7.4, 7.4]) edges.push({ p: [x, 0.04, -PERIOD / 2 + 5], s: [0.18, 0.03, PERIOD] });
  const lineMat = std({ color: 0x222222, emissive: th.line, emissiveIntensity: th.night ? 1.8 : 0.8 });
  instanced(chunk, unitBox, lineMat, lines.concat(edges));

  const poles = [], bulbs = [], cones = [];
  for (let z = 0; z < PERIOD; z += 30) for (const s of [-1, 1]) {
    poles.push({ p: [s * 9.2, 0, -z] });
    bulbs.push({ p: [s * 8.6, 7, -z] });
    cones.push({ p: [s * 8.6, 6.9, -z] });
  }
  instanced(chunk, poleGeo, std({ color: 0x444a58, metalness: 0.8, roughness: 0.4 }), poles);
  instanced(chunk, bulbGeo, std({ color: 0x000000, emissive: th.lamp, emissiveIntensity: th.night ? 6 : 1.5 }), bulbs);
  const lampVol = instanced(chunk, coneGeo, own(volumeMat(th.lamp, th.night ? 0.55 : 0.08)), cones);
  lampVol.name = 'volume';

  if (save.world === 'desert') {
    const rocks = [];
    const n = low ? 60 : 130;
    for (let i = 0; i < n; i++) {
      const s = rand() < 0.5 ? -1 : 1, size = 1 + rand() * rand() * 9;
      rocks.push({ p: [s * (12 + size + rand() * 55), size * 0.3, -rand() * PERIOD], s: [size, size * (0.6 + rand()), size], r: [rand(), rand() * 6, rand()] });
    }
    instanced(chunk, rock, std({ color: 0x9a5a2e, roughness: 0.95, flatShading: true }), rocks);
    // Canyon walls: sandstone mesas with strata, set back from the road on both sides.
    instanced(chunk, canyonGeo, own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true })), canyonPlacements(rand, low));
  } else {
    const palettes = save.world === 'sunset' ? [['#ff9a4a', '#ffd9a0'], ['#ff6a3a', '#ffc070'], ['#7fe0d8', '#ffb060']] : save.world === 'neon' ? [['#38d6ff', '#9ff3ff'], ['#b05cff', '#ff6ad5'], ['#ffd27a', '#38d6ff']] : [['#ff55d0', '#ffffff'], ['#b05cff', '#7a8cff'], ['#ff8ae0', '#c58cff']];
    palettes.forEach((colors, k) => {
      const t = own(windowTex(th.seed + k, colors));
      const mat = std({ color: save.world === 'sunset' ? 0x1d4a52 : 0x10121f, roughness: 0.4, metalness: 0.6, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 1.7 });
      const list = [], n = low ? 16 : 34;
      for (let i = 0; i < n; i++) {
        const s = rand() < 0.5 ? -1 : 1, w = 5 + rand() * 7, h = 10 + rand() * rand() * 48;
        list.push({ p: [s * (13 + w / 2 + rand() * 30), h / 2, -rand() * PERIOD], s: [w, h, w] });
      }
      instanced(chunk, unitBox, mat, list);
    });
  }
  if (save.world === 'neon' || save.world === 'space') {
    const strips = [];
    for (let i = 0; i < 40; i++) strips.push({ p: [(i % 2 ? -1 : 1) * 11, 0.6 + rand() * 4, -rand() * PERIOD], s: [0.15, 0.15, 4 + rand() * 8] });
    instanced(chunk, unitBox, std({ color: 0, emissive: th.lamp, emissiveIntensity: 2.4 }), strips);
  }
  if (save.world === 'space') {
    const rings = [];
    for (let z = 0; z < PERIOD; z += 75) rings.push({ p: [0, 1, -z] });
    instanced(chunk, ringGeo, std({ color: 0, emissive: 0xff44cc, emissiveIntensity: 2.6 }), rings);
  }

  world = new THREE.Group();
  for (let i = -1; i < 2; i++) {
    const c = i === -1 ? chunk : chunk.clone();
    c.position.z = -(i + 1) * PERIOD + PERIOD * 0.2;
    world.add(c);
  }
  scene.add(world);
  volumes = [];
  world.traverse(o => o.name === 'volume' && volumes.push(o));

  if (skyTex) skyTex.dispose();
  skyTex = th.top ? gradientSky(th.top, th.sky) : null;
  scene.background = skyTex || new THREE.Color(th.sky);
  sunDisc.visible = !!th.sunColor;
  if (th.sunColor) { sunDisc.material.color.setRGB(...th.sunColor); sunDisc.position.set(...th.sunAt); }
  hills.visible = save.world === 'desert';
  scene.fog = new THREE.Fog(th.sky, th.fog[0], th.fog[1]);
  groundMat.color.set(th.ground);
  dustRGB = new THREE.Color(th.ground).lerp(new THREE.Color(0xffffff), 0.45).toArray();
  hemi.color.set(th.hemi[0]); hemi.groundColor.set(th.hemi[1]); hemi.intensity = th.hemi[2];
  sun.color.set(th.sun[0]); sun.intensity = th.sun[1];
  renderer.toneMappingExposure = th.exposure;
  stars.visible = th.night;
  applyQuality();
}

// ---------- cars ----------
const MAT = {
  glass: new THREE.MeshPhysicalMaterial({ color: 0x0c1c30, metalness: 0.4, roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.82 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.85 }),
  rim: new THREE.MeshStandardMaterial({ color: 0xd8dde6, metalness: 1, roughness: 0.18 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x15171d, metalness: 0.6, roughness: 0.45 }),
  head: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xfff2cc, emissiveIntensity: 4 }),
  tail: new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1422, emissiveIntensity: 1.8 }),
  flameO: new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 2.4, 0.3), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
  flameB: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.4, 9), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
};
const paint = hex => new THREE.MeshPhysicalMaterial({ color: hex, metalness: 0.65, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06 });
const tireGeo = new THREE.CylinderGeometry(0.47, 0.47, 0.38, 24).rotateZ(Math.PI / 2);
const pipeGeo = new THREE.TorusGeometry(0.085, 0.03, 8, 18);
const lampRing = new THREE.TorusGeometry(0.11, 0.035, 8, 22);
// Half-ring wheel arch in the car's side plane.
const fenderGeo = new THREE.TorusGeometry(0.56, 0.13, 10, 20, Math.PI).rotateY(Math.PI / 2);
const rimGeo = new THREE.TorusGeometry(0.29, 0.045, 8, 24).rotateY(Math.PI / 2);
const spokeGeo = new THREE.BoxGeometry(0.05, 0.56, 0.07);
const flameOGeo = new THREE.ConeGeometry(0.19, 1.7, 12, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.85);
const flameBGeo = new THREE.ConeGeometry(0.1, 1.1, 12, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.55);
const beamGeo = new THREE.ConeGeometry(1.4, 14, 20, 1, true).translate(0, -7, 0).rotateX(Math.PI / 2);
const beamMat = volumeMat(0xcfe8ff, 0.22);

function add(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = !mat.transparent;
  parent.add(m);
  return m;
}
// Side profile (x = forward), extruded across the width with a bevel for rounded edges.
function profile(points, width, bevel) {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.length === 4) s.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else s.lineTo(p[0], p[1]);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 10 });
  g.translate(0, 0, -(width / 2 - bevel)).rotateY(Math.PI / 2);
  return g;
}
const SHAPES = [
  { w: 2.0, nose: 0.62, roof: 1.42, wing: 1.12, len: 2.2 },
  { w: 2.08, nose: 0.56, roof: 1.34, wing: 1.2, len: 2.3 },
  { w: 2.16, nose: 0.5, roof: 1.27, wing: 1.32, len: 2.35 },
  { w: 2.24, nose: 0.44, roof: 1.2, wing: 1.42, len: 2.45 },
  { w: 2.1, nose: 0.4, roof: 1.16, wing: 1.2, len: 2.55, fin: true },
  { w: 2.34, nose: 0.42, roof: 1.12, wing: 1.3, len: 2.45, wing2: true },
  { w: 2.36, nose: 0.38, roof: 1.14, wing: 1.55, len: 2.65, fin: true, wing2: true }
];
// ---------- hero car: lofted body (original design) ----------
// Stations from nose (-z) to tail: [z, half width, floor, centre height, side crest height]
const HULL = [[-2.55, 0.55, 0.36, 0.5, 0.52], [-2.35, 0.9, 0.3, 0.6, 0.66], [-1.9, 1.08, 0.28, 0.7, 0.9], [-1.5, 1.12, 0.28, 0.78, 1.02],
  [-1.0, 1.06, 0.28, 0.86, 0.95], [-0.3, 0.98, 0.28, 0.9, 0.9], [0.4, 1.03, 0.28, 0.92, 0.96], [1.1, 1.17, 0.3, 0.96, 1.12],
  [1.55, 1.19, 0.32, 0.98, 1.14], [2.05, 1.12, 0.38, 0.96, 1.05], [2.4, 0.98, 0.48, 0.9, 0.95]];
const CANOPY = [[-1.15, 0.5, 0.78, 0.86, 0.84], [-0.6, 0.7, 0.8, 1.16, 1.08], [0.05, 0.72, 0.8, 1.34, 1.22], [0.6, 0.64, 0.82, 1.3, 1.18], [1.25, 0.46, 0.84, 1.1, 1.04], [1.8, 0.28, 0.86, 0.97, 0.95]];
const WHEEL_Z = [-1.52, 1.5];
// Smooth interpolation between stations (Catmull-Rom).
function sample(st, z) {
  let i = 0;
  while (i < st.length - 2 && z > st[i + 1][0]) i++;
  const a = st[Math.max(0, i - 1)], b = st[i], c = st[i + 1], d = st[Math.min(st.length - 1, i + 2)];
  const t = Math.min(1, Math.max(0, (z - b[0]) / (c[0] - b[0])));
  return b.map((v, k) => 0.5 * (2 * v + (c[k] - a[k]) * t + (2 * a[k] - 5 * v + 4 * c[k] - d[k]) * t * t + (3 * v - a[k] - 3 * c[k] + d[k]) * t * t * t));
}
function loft(st, arches) {
  const M = 64, N = 40, pos = [], idx = [], z0 = st[0][0], z1 = st[st.length - 1][0];
  for (let i = 0; i <= M; i++) {
    const z = z0 + (z1 - z0) * i / M;
    const [, w, floor, mid, crest] = sample(st, z);
    for (let j = 0; j < N; j++) {
      const th = j / N * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
      const u = Math.sign(c) * Math.pow(Math.abs(c), 0.55);
      const top = mid + (crest - mid) * Math.pow(Math.abs(u), 4);
      const half = (top - floor) / 2;
      let y = floor + half + Math.sign(s) * Math.pow(Math.abs(s), 0.6) * half;
      if (arches && Math.abs(u) > 0.6) for (const wz of WHEEL_Z) {
        const dz = z - wz;
        if (Math.abs(dz) < 0.57) y = Math.max(y, 0.46 + Math.sqrt(0.57 * 0.57 - dz * dz));
      }
      pos.push(u * w, y, z);
    }
  }
  for (let i = 0; i < M; i++) for (let j = 0; j < N; j++) {
    const a = i * N + j, b = i * N + (j + 1) % N, c = a + N, d = b + N;
    idx.push(a, b, c, b, d, c);
  }
  for (const [row, front] of [[0, true], [M, false]]) {
    const base = pos.length / 3;
    let cx = 0, cy = 0;
    for (let j = 0; j < N; j++) {
      const p = (row * N + j) * 3;
      pos.push(pos[p], pos[p + 1], pos[p + 2]);
      cx += pos[p] / N; cy += pos[p + 1] / N;
    }
    const centre = pos.length / 3;
    pos.push(cx, cy, row ? z1 : z0);
    for (let j = 0; j < N; j++) {
      const a = base + j, b = base + (j + 1) % N;
      idx.push(centre, front ? b : a, front ? a : b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const caliper = new THREE.MeshStandardMaterial({ color: 0xffb300, metalness: 0.4, roughness: 0.3 });
const heroTire = new THREE.TorusGeometry(0.36, 0.13, 16, 40).rotateY(Math.PI / 2);
const heroLip = new THREE.TorusGeometry(0.33, 0.022, 8, 48).rotateY(Math.PI / 2);
const heroDisc = new THREE.CylinderGeometry(0.25, 0.25, 0.06, 32).rotateZ(Math.PI / 2);
const heroHub = new THREE.CylinderGeometry(0.08, 0.08, 0.12, 20).rotateZ(Math.PI / 2);
const heroSpoke = new THREE.BoxGeometry(0.035, 0.3, 0.055).translate(0, 0.18, 0);
const heroCaliper = new THREE.BoxGeometry(0.06, 0.13, 0.24);
function makeHero(color) {
  const car = new THREE.Group(), body = paint(color);
  body.roughness = 0.24; body.metalness = 0.8;
  add(car, loft(HULL, true), body);
  add(car, loft(CANOPY, false), MAT.glass);
  add(car, new RoundedBoxGeometry(1.7, 0.16, 3.0, 4, 0.07), MAT.dark, 0, 0.3, 0);
  add(car, new RoundedBoxGeometry(1.9, 0.08, 0.5, 4, 0.035), MAT.dark, 0, 0.26, -2.35);
  add(car, new RoundedBoxGeometry(1.75, 0.34, 0.14, 4, 0.06), MAT.dark, 0, 0.74, 2.4);
  add(car, new RoundedBoxGeometry(1.5, 0.22, 0.4, 4, 0.08), MAT.dark, 0, 0.42, 2.25);
  add(car, new RoundedBoxGeometry(2.0, 0.05, 0.34, 4, 0.022), MAT.dark, 0, 1.08, 2.28).rotation.x = -0.1;
  for (const x of [-0.55, -0.28, 0, 0.28, 0.55]) add(car, new THREE.BoxGeometry(0.035, 0.2, 0.45), MAT.tire, x, 0.32, 2.32);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) add(car, new RoundedBoxGeometry(0.07, 0.24, 0.05, 2, 0.02), MAT.tail, s * (0.45 + k * 0.16), 0.75, 2.49).rotation.z = -s * 0.35;
    add(car, pipeGeo, MAT.rim, s * 0.22, 0.52, 2.48).scale.set(1.5, 1.2, 2);
    add(car, new RoundedBoxGeometry(0.46, 0.07, 0.2, 3, 0.03), MAT.head, s * 0.62, 0.66, -2.3).rotation.y = -s * 0.45;
    add(car, new RoundedBoxGeometry(0.25, 0.11, 0.2, 3, 0.05), body, s * 1.16, 1.08, -0.7);
    add(car, new THREE.BoxGeometry(0.3, 0.04, 0.06), MAT.dark, s * 1.0, 1.02, -0.7);
    add(car, new RoundedBoxGeometry(0.12, 0.3, 0.7, 4, 0.05), MAT.dark, s * 1.0, 0.62, 0.55);
    for (const z of WHEEL_Z) {
      const x = s * 1.08, y = 0.49;
      add(car, heroTire, MAT.tire, x, y, z);
      add(car, heroDisc, MAT.dark, x - s * 0.04, y, z);
      add(car, heroCaliper, caliper, x + s * 0.01, y + 0.17, z + 0.1);
      add(car, heroLip, MAT.rim, x + s * 0.12, y, z);
      add(car, heroHub, MAT.rim, x + s * 0.07, y, z);
      for (let k = 0; k < 10; k++) add(car, heroSpoke, MAT.rim, x + s * 0.09, y, z).rotation.x = k * Math.PI / 5 + (k % 2 ? 0.08 : -0.08);
    }
  }
  return finishCar(car, body, 2.5, 1.0, 0.66);
}
// Nitro flames and headlight beams, shared by every car.
function finishCar(car, body, n, h, nose) {
  const flames = new THREE.Group();
  for (const s of [-1, 1]) {
    add(flames, flameOGeo, MAT.flameO, s * 0.45, 0.55, n + 0.12);
    add(flames, flameBGeo, MAT.flameB, s * 0.45, 0.55, n + 0.12);
  }
  flames.visible = false;
  const beams = new THREE.Group();
  for (const s of [-1, 1]) add(beams, beamGeo, beamMat, s * h * 0.6, nose, -n - 0.15).rotation.x = -0.04;
  beams.visible = false;
  car.add(flames, beams);
  car.userData = { flames, beams, body, half: n };
  return car;
}

function makeCar(type, color) {
  if (type === 7) return makeHero(color);
  const d = SHAPES[type], car = new THREE.Group(), body = paint(color), h = d.w / 2, n = d.len;
  add(car, profile([[-n, 0.45], [n - 0.15, 0.4], [n + 0.1, 0.45, n, d.nose], [1.0, 0.95, 0.6, 0.93], [-1.4, 0.98], [-n + 0.1, 1.02, -n, 0.85]], d.w, 0.14), body);
  add(car, profile([[-1.35, 0.95], [1.0, 0.92], [0.45, d.roof, -0.1, d.roof], [-0.6, d.roof + 0.02], [-1.0, d.roof - 0.1, -1.35, 0.95]], d.w * 0.74, 0.1), MAT.glass);
  add(car, new RoundedBoxGeometry(d.w * 0.6, 0.08, 0.75, 3, 0.04), body, 0, d.roof + 0.09, 0.4);
  add(car, new RoundedBoxGeometry(d.w + 0.08, 0.16, n * 1.6, 3, 0.07), MAT.dark, 0, 0.42, 0);
  add(car, new RoundedBoxGeometry(d.w + 0.14, 0.07, 0.5, 3, 0.03), MAT.dark, 0, d.wing, n - 0.12).rotation.x = -0.08;
  add(car, new RoundedBoxGeometry(d.w * 0.86, 0.3, 0.08, 3, 0.04), MAT.dark, 0, 0.78, n + 0.1);
  add(car, new RoundedBoxGeometry(d.w * 0.7, 0.2, 0.3, 2, 0.05), MAT.dark, 0, 0.36, n - 0.05);
  for (const x of [-0.45, -0.21, 0.21, 0.45]) {
    add(car, pipeGeo, MAT.rim, x, 0.45, n + 0.08);
  }
  for (const x of [-0.3, 0, 0.3]) add(car, new THREE.BoxGeometry(0.04, 0.16, 0.34), MAT.tire, x, 0.3, n + 0.02);
  for (const s of [-1, 1]) {
    add(car, new THREE.BoxGeometry(0.09, d.wing - 0.9, 0.16), MAT.dark, s * h * 0.65, (d.wing + 0.9) / 2, n - 0.12);
    add(car, new RoundedBoxGeometry(0.5, 0.12, 0.12, 2, 0.05), MAT.head, s * h * 0.62, d.nose + 0.05, -n - 0.1);
    for (const off of [0.42, 0.72]) add(car, lampRing, MAT.tail, s * h * off, 0.8, n + 0.16);
    for (const z of [-n * 0.64, n * 0.64]) add(car, fenderGeo, body, s * (h - 0.06), 0.62, z);
    add(car, new RoundedBoxGeometry(0.22, 0.14, 0.3, 2, 0.05), body, s * (h + 0.14), 1.04, -0.75);
    for (const z of [-n * 0.64, n * 0.64]) {
      add(car, tireGeo, MAT.tire, s * h, 0.47, z);
      add(car, rimGeo, MAT.rim, s * (h + 0.2), 0.47, z);
      for (let k = 0; k < 3; k++) add(car, spokeGeo, MAT.rim, s * (h + 0.2), 0.47, z).rotation.x = k * Math.PI / 3;
    }
  }
  if (d.fin) add(car, profile([[-n + 0.2, 1.0], [0.2, d.roof], [-n + 0.2, d.wing + 0.12]], 0.1, 0.02), body);
  if (d.wing2) add(car, new RoundedBoxGeometry(d.w, 0.06, 0.34, 3, 0.02), body, 0, d.wing - 0.22, n - 0.02);
  return finishCar(car, body, n, h, d.nose);
}
let player = null;
// Sports cars 3 to 6 use the CarConcept model when it has loaded; the rest keep the procedural designs.
const usesRealModel = i => i >= 3 && i <= 6;
function makePlayer(i, col) {
  if (usesRealModel(i) && carTemplateReady()) {
    const real = makeRealCar(col);
    if (real) {
      const car = finishCar(real.group, real.body, 2.3, 0.95, 0.62);
      car.userData.real = real;
      return car;
    }
  }
  return makeCar(i, col);
}
function refreshPlayer() {
  if (player) {
    scene.remove(player);
    const real = player.userData.real;
    if (real) real.mats.forEach(m => m.dispose());
    player.userData.body.dispose();
    if (!real) {
      const shared = [heroTire, heroLip, heroDisc, heroHub, heroSpoke, heroCaliper, pipeGeo, lampRing, fenderGeo, tireGeo, rimGeo, spokeGeo, flameOGeo, flameBGeo, beamGeo];
      player.traverse(o => o.isMesh && !shared.includes(o.geometry) && o.geometry.dispose());
    }
  }
  const i = state === 'garage' ? view : save.car;
  player = makePlayer(i, L.COLORS[save.colors[i]]);
  scene.add(player);
}

// Traffic prototypes: cloned, so geometry and materials are shared.
const truckProto = (() => {
  const g = new THREE.Group();
  add(g, new RoundedBoxGeometry(2.5, 2.7, 6.2, 3, 0.18), paint(0xbfc6d4), 0, 2.15, 0.9);
  add(g, new RoundedBoxGeometry(2.4, 2.2, 1.9, 4, 0.35), paint(0xc0392b), 0, 1.7, -3.3);
  add(g, new RoundedBoxGeometry(2.1, 0.75, 0.1, 2, 0.05), MAT.glass, 0, 2.25, -4.28);
  for (const s of [-1, 1]) {
    add(g, new THREE.BoxGeometry(0.4, 0.3, 0.08), MAT.tail, s * 0.85, 0.95, 4.02);
    add(g, new THREE.BoxGeometry(0.4, 0.2, 0.08), MAT.head, s * 0.8, 1.1, -4.27);
    for (const z of [-3.2, 1.8, 3.1]) add(g, tireGeo, MAT.tire, s * 1.15, 0.55, z).scale.setScalar(1.18);
  }
  g.userData.half = 4.1;
  return g;
})();
const carProtos = [2, 4, 6, 7, 1].map((c, i) => {
  const g = makeCar(i % 3, L.COLORS[c]);
  g.remove(g.userData.flames, g.userData.beams);
  return g;
});

// ---------- coins ----------
const coinGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.12, 20).rotateX(Math.PI / 2);
const coinMat = new THREE.MeshStandardMaterial({ color: 0xffc629, metalness: 1, roughness: 0.25, emissive: 0xaa6a00, emissiveIntensity: 1.4 });
const coins = Array.from({ length: 24 }, () => { const m = new THREE.Mesh(coinGeo, coinMat); m.visible = false; scene.add(m); return m; });

// ---------- speed lines ----------
const streakGeo = new THREE.BufferGeometry();
{
  const r = L.rng(8), p = [];
  for (let i = 0; i < 90; i++) {
    const x = (i % 2 ? 1 : -1) * (3.5 + r() * 8), y = 0.4 + r() * 6, z = -r() * 60;
    p.push(x, y, z, x, y, z - 3 - r() * 4);
  }
  streakGeo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
}
const streaks = new THREE.LineSegments(streakGeo, new THREE.LineBasicMaterial({ color: 0xbfefff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
streaks.visible = false;
scene.add(streaks);
let toastTime = 0;
function nearMiss() {
  score += 150; toastTime = 0.9;
  $('toast').classList.remove('hidden');
  tone(700, 0.18, 'triangle', 1500, 0.12);
}

// ---------- particles: nitro sparks at the exhaust, dust under braking ----------
const sparks = new Particles(scene, { max: 240, size: 0.16, additive: true });
const dust = new Particles(scene, { max: 300, size: 0.55, additive: false });
const skid = new SkidMarks(scene);
let dustRGB = [0.8, 0.7, 0.55], sparkAcc = 0, dustAcc = 0;
const exhaustPt = new THREE.Vector3();
function emitParticles(dt) {
  const tailZ = player.userData.half, sp = speed;
  if (boosting) {
    sparkAcc += dt * 90;
    while (sparkAcc >= 1) {
      sparkAcc -= 1;
      exhaustPt.set((Math.random() < 0.5 ? -1 : 1) * 0.42, 0.5, tailZ + 0.1);
      player.localToWorld(exhaustPt);
      const hot = Math.random() < 0.6;
      // Velocities are in the world frame, where the road moves toward the camera at the car's speed.
      sparks.emit(exhaustPt.x, exhaustPt.y, exhaustPt.z, (Math.random() - 0.5) * 1.2, Math.random() * 0.8, sp + 4 + Math.random() * 6,
        hot ? 1 : 0.45, hot ? 0.55 : 0.75, hot ? 0.15 : 1, 1, 0.22 + Math.random() * 0.2, 0);
    }
  }
  if ((input.brake || drifting) && sp > 6) {
    dustAcc += dt * 45;
    while (dustAcc >= 1) {
      dustAcc -= 1;
      exhaustPt.set((Math.random() < 0.5 ? -1 : 1) * 1.0, 0.15, tailZ - 0.5);
      player.localToWorld(exhaustPt);
      dust.emit(exhaustPt.x, exhaustPt.y, exhaustPt.z, (Math.random() - 0.5) * 2.2, 0.6 + Math.random() * 1.2, sp * 0.9 + Math.random() * 2,
        dustRGB[0], dustRGB[1], dustRGB[2], 0.45, 0.9 + Math.random() * 0.6, 0.4);
    }
  }
}

// ---------- post processing ----------
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.2, 1.15);
composer.addPass(bloom);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uContrast: { value: 1.08 }, uSat: { value: 1.12 }, uGrain: { value: 0.018 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec3 uTint; uniform float uContrast, uSat, uGrain; varying vec2 vUv;
    void main(){
      vec2 d = vUv - 0.5; float r = dot(d,d);
      vec2 o = d * r * 0.004;
      vec3 c = vec3(texture2D(tDiffuse, vUv + o).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - o).b);
      c *= uTint;
      c = max(vec3(0.0), (c - 0.18) * uContrast + 0.18);
      c = max(vec3(0.0), mix(vec3(dot(c, vec3(0.2126,0.7152,0.0722))), c, uSat));
      c *= 1.0 - r * 0.55;
      float g = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      c += g * uGrain;
      gl_FragColor = vec4(c, 1.0);
    }`
});
composer.addPass(grade);
composer.addPass(new OutputPass());

function applyQuality() {
  const q = save.quality, low = q === 'low', high = q === 'high';
  const dpr = window.devicePixelRatio || 1;
  const ratio = low ? Math.min(dpr, 1) * 0.75 : Math.min(dpr, high ? 2 : 1.25);
  renderer.setPixelRatio(ratio);
  composer.setPixelRatio(ratio);
  mirror.visible = !low;
  roadMat.opacity = low ? 1 : (theme ? theme.wet : 0.8);
  roadMat.depthWrite = low;
  roadMat.needsUpdate = true;
  const rs = high ? 1024 : 512;
  mirror.getRenderTarget().setSize(rs, rs);
  bloom.enabled = !low;
  if (theme) { bloom.strength = theme.bloom * (high ? 1 : 0.8); grade.uniforms.uTint.value.set(...theme.tint); }
  volumes.forEach(v => { v.visible = !low; });
  renderer.shadowMap.enabled = high;
  sun.castShadow = high;
  scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => { m.needsUpdate = true; }); });
  resize();
}
function resize() {
  const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
document.addEventListener('fullscreenchange', () => setTimeout(resize, 100));
if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', () => setTimeout(resize, 150));

// ---------- audio ----------
addEventListener('pointerdown', audio.unlock);
addEventListener('keydown', audio.unlock);
const tone = audio.tone;

// ---------- state ----------
let state = 'menu', view = save.car;
let speed = 0, lane = 1, score = 0, runCoins = 0, nitro = 1, boosting = false;
let rows = [], coinTimer = 2, scroll = 0, spin = 0;
let chassis = { x: 0, v: 0, a: 0, slip: 0 }, drifting = false, bodyRoll = 0, bodyPitch = 0, prevSpeed = 0; // tyre/chassis and body state
const input = { nitro: false, brake: false };
let rand = L.rng(Date.now());

function show(next) {
  state = next;
  input.nitro = input.brake = false;
  $('menu').classList.toggle('hidden', next !== 'menu');
  $('garage').classList.toggle('hidden', next !== 'garage');
  $('paused').classList.toggle('hidden', next !== 'paused');
  $('over').classList.toggle('hidden', next !== 'over');
  $('hud').classList.toggle('hidden', next !== 'racing');
  ui();
}
function clearTraffic() {
  rows.forEach(r => r.cars.forEach(c => scene.remove(c.mesh)));
  rows = [];
  coins.forEach(c => { c.visible = false; });
}
function start() {
  clearTraffic();
  rand = L.rng(Date.now());
  toastTime = 0; $('toast').classList.add('hidden');
  camInit = false;
  chassis = { x: L.LANES[1], v: 0, a: 0, slip: 0 }; drifting = false; bodyRoll = 0; bodyPitch = 0;
  skid.clear();
  speed = 30; prevSpeed = 30; lane = 1; score = 0; runCoins = 0; nitro = 1; boosting = false; coinTimer = 1.5;
  show('racing');
  refreshPlayer();
  player.position.set(L.LANES[lane], 0, 0);
}
function home() {
  clearTraffic();
  speed = 0; boosting = false;
  show('menu');
  refreshPlayer();
}
function crash() {
  tone(180, 0.6, 'sawtooth', 30, 0.4);
  speed = 0; boosting = false;
  save.best = Math.max(save.best, Math.floor(score));
  persist();
  $('fScore').textContent = Math.floor(score);
  $('fCoins').textContent = runCoins;
  show('over');
}
function pause() { if (state === 'racing') show('paused'); else if (state === 'paused') show('racing'); }
function steer(d) { if (state === 'racing') lane = Math.max(0, Math.min(3, lane + d)); }

function spawn() {
  const farthest = rows.reduce((z, r) => Math.min(z, r.z), -40);
  if (farthest < -300) return;
  const row = L.makeRow(rand, farthest - L.ROW_GAP - rand() * 30, L.difficulty(score));
  for (const c of row.cars) {
    c.mesh = (c.truck ? truckProto : carProtos[Math.floor(rand() * carProtos.length)]).clone();
    scene.add(c.mesh);
  }
  rows.push(row);
}
function spawnCoins() {
  const free = coins.filter(c => !c.visible);
  if (free.length < 8) return;
  const x = L.LANES[Math.floor(rand() * 4)];
  for (let i = 0; i < 8; i++) { free[i].position.set(x, 0.9, -200 - i * 4); free[i].visible = true; }
}

function update(dt) {
  const top = L.CARS[save.car].top;
  const boost = input.nitro && !input.brake && nitro > (boosting ? 0 : 0.15);
  if (boost && !boosting) tone(120, 0.5, 'sawtooth', 600, 0.12);
  boosting = boost;
  nitro = Math.max(0, Math.min(1, nitro + dt * (boost ? -0.33 : 0.09)));
  // speed is in m/s; displayed km/h = speed * 3.6
  const target = (input.brake ? top * 0.35 : boost ? top * 1.15 : top) / 3.6;
  const rate = input.brake ? 2.2 : boost ? 1.6 : 0.45;
  speed += (target - speed) * Math.min(1, dt * rate);
  score += speed * dt * (boost ? 2 : 1);

  // Tyres and chassis: the steering demand is capped by grip, and past the grip limit the car slides.
  chassis.x = player.position.x;
  L.stepChassis(chassis, L.LANES[lane], speed, dt, { brake: input.brake, boost: boosting });
  player.position.x = chassis.x;
  drifting = chassis.slip > 0.5;
  // Body: roll follows lateral acceleration, pitch follows longitudinal acceleration, yaw follows the slip angle.
  const longA = dt > 0 ? (speed - prevSpeed) / dt : 0;
  prevSpeed = speed;
  bodyRoll += (-chassis.a * 0.008 - bodyRoll) * Math.min(1, dt * 8);
  bodyPitch += (longA * 0.0025 - bodyPitch) * Math.min(1, dt * 6);
  player.rotation.z = Math.max(-0.12, Math.min(0.12, bodyRoll));
  player.rotation.x = Math.max(-0.06, Math.min(0.06, bodyPitch));
  player.rotation.y = Math.max(-0.25, Math.min(0.25, Math.atan2(chassis.v, Math.max(speed, 1)) * 1.4));

  L.stepRows(rows, dt, speed);
  spawn();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    for (const c of r.cars) {
      c.mesh.position.set(L.LANES[c.lane], 0, r.z);
      const reach = (c.mesh.userData.half + player.userData.half) * 0.92;
      if (Math.abs(r.z) < reach && Math.abs(L.LANES[c.lane] - player.position.x) < 1.95) return crash();
    }
    if (!r.near && r.z > 0) {
      r.near = true;
      if (r.cars.some(c => Math.abs(L.LANES[c.lane] - player.position.x) < 4)) nearMiss();
    }
    if (!r.passed && r.z > 7) { r.passed = true; score += 100 * r.cars.length; }
    if (r.z > 30) { r.cars.forEach(c => scene.remove(c.mesh)); rows.splice(i, 1); }
  }
  if (toastTime > 0 && (toastTime -= dt) <= 0) $('toast').classList.add('hidden');
  coinTimer -= dt;
  if (coinTimer <= 0) { spawnCoins(); coinTimer = 2.5 + rand() * 2; }
  for (const c of coins) {
    if (!c.visible) continue;
    const before = c.position.z;
    c.position.z += speed * dt;
    c.rotation.y += dt * 4;
    if (before < 2.5 && c.position.z > -2.5 && Math.abs(c.position.x - player.position.x) < 1.5) {
      c.visible = false; runCoins++; save.coins++; persist(); tone(900, 0.12, 'square', 1600);
    } else if (c.position.z > 12) c.visible = false;
  }
  $('score').textContent = Math.floor(score);
  $('runCoins').textContent = runCoins;
  $('speed').textContent = Math.round(speed * 3.6);
  $('gear').textContent = Math.min(6, 1 + Math.floor(speed * 3.6 / 65)); // one gear per 65 km/h, six gears
  $('nitroBar').style.width = nitro * 100 + '%';
}

const look = new THREE.Vector3();
// The chase rig eases toward its target instead of snapping, so lane changes feel weighty.
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), tgtPos = new THREE.Vector3(), tgtLook = new THREE.Vector3();
let camInit = false, camRoll = 0;
function frameCamera(dt) {
  const portrait = camera.aspect < 1;
  if (state === 'menu' || state === 'garage') {
    spin += dt * 0.35;
    player.position.set(0, 0, 0);
    player.rotation.set(0, spin, 0);
    camera.position.set(portrait ? 0 : 3.2, portrait ? 3.6 : 2.8, portrait ? 11 : 7.5);
    look.set(portrait ? 0 : 3.2, portrait ? -1.2 : 0.6, 0);
    camera.fov = portrait ? 62 : 52;
    camInit = false; camRoll = 0;
  } else {
    const x = player.position.x;
    tgtPos.set(x * 0.62, portrait ? 4.6 : 3.3, portrait ? 10.5 : 7.6);
    tgtLook.set(x * 0.8, 1, -9);
    if (!camInit || camPos.distanceTo(tgtPos) > 6) {
      camPos.copy(tgtPos); camLook.copy(tgtLook); camInit = true; // first frame or a large jump: snap
    } else {
      const k = 1 - Math.exp(-dt * 6);
      camPos.lerp(tgtPos, k); camLook.lerp(tgtLook, k);
    }
    camera.position.copy(camPos);
    look.copy(camLook);
    // Slight roll into the lane the car is moving toward.
    const rollT = Math.max(-0.05, Math.min(0.05, (L.LANES[lane] - x) * 0.02));
    camRoll += (rollT - camRoll) * Math.min(1, dt * 5);
    const fov = (portrait ? 72 : 60) + (boosting ? 15 : 0);
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 5);
  }
  if (state === 'racing' && boosting) {
    camera.position.x += (Math.random() - 0.5) * 0.06;
    camera.position.y += (Math.random() - 0.5) * 0.05;
  }
  camera.lookAt(look);
  camera.rotateZ(camRoll);
  camera.updateProjectionMatrix();
}

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (state === 'racing') update(dt);
  const moving = state === 'racing';
  if (moving) {
    rollWheels(player.userData.real, speed * dt, Math.max(-0.3, Math.min(0.3, -chassis.a * 0.02)));
    emitParticles(dt);
    skid.advance(speed * dt);
    if (drifting) {
      // Both rear tyres leave a mark while the car slides.
      for (const side of [0, 1]) { exhaustPt.set(side ? 0.95 : -0.95, 0.03, player.userData.half - 0.5); player.localToWorld(exhaustPt); skid.mark(side, exhaustPt.x, exhaustPt.z); }
    } else skid.reset();
  } else skid.reset();
  sparks.update(dt); dust.update(dt);
  if (moving) scroll += speed * dt;
  world.position.z = scroll % PERIOD;
  for (const t of Object.values(tex)) t.offset.y = (scroll / TILE) % 1;
  streaks.visible = boosting && moving;
  if (streaks.visible) streaks.position.z = (scroll * 1.6) % 20;
  player.userData.flames.visible = boosting && moving;
  player.userData.flames.scale.z = 0.85 + Math.random() * 0.35;
  player.userData.beams.visible = save.quality !== 'low' && (theme.night || boosting);
  audio.update({ driving: moving, speed, boost: boosting, brake: input.brake || (moving && drifting), car: save.car, muted: save.muted, musicOn: save.music });
  frameCamera(dt);
  composer.render();
  requestAnimationFrame(loop);
}

// ---------- UI ----------
function chips(el, items, selected, pick) {
  el.replaceChildren(...items.map((label, i) => {
    const b = document.createElement('button');
    b.textContent = label;
    if (i === selected) b.className = 'on';
    b.onclick = () => pick(i);
    return b;
  }));
}
function ui() {
  $$('.bank').forEach(e => { e.textContent = save.coins; });
  $$('.best').forEach(e => { e.textContent = save.best; });
  $$('.mute').forEach(e => { e.textContent = save.muted ? '🔇' : '🔊'; });
  $('music').textContent = save.music ? '🎵 الموسيقى: تعمل' : '🎵 الموسيقى: متوقفة';
  chips($('worlds'), ['الصحراء الذهبية', 'مدينة النيون', 'البوابة الفضائية', 'غروب المدينة'], L.WORLDS.indexOf(save.world), i => { save.world = L.WORLDS[i]; persist(); buildWorld(); ui(); });
  chips($('quality'), ['اقتصادي', 'متوازن', 'فائق'], L.QUALITIES.indexOf(save.quality), i => {
    const was = save.quality;
    save.quality = L.QUALITIES[i]; persist();
    if ((was === 'low') !== (save.quality === 'low')) buildWorld(); else applyQuality();
    ui();
  });
  chips($('cars'), L.CARS.map(c => c.name), view, i => { view = i; if (save.owned.includes(i)) { save.car = i; persist(); } refreshPlayer(); ui(); });
  const car = L.CARS[view], has = save.owned.includes(view);
  $('carInfo').textContent = 'السرعة القصوى ' + car.top + ' كم/س · ' + (has ? 'مملوكة' : 'السعر ' + car.price);
  $('buy').textContent = has ? 'مختارة' : 'شراء';
  $('buy').disabled = has || save.coins < car.price;
  $('colors').replaceChildren(...L.COLORS.map((hex, i) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (save.colors[view] === i ? ' on' : '');
    b.style.background = hex;
    b.setAttribute('aria-label', 'لون ' + (i + 1));
    b.onclick = () => { save.colors[view] = i; persist(); refreshPlayer(); ui(); };
    return b;
  }));
}
$('play').onclick = start;
$('again').onclick = start;
$('resume').onclick = pause;
$('pauseBtn').onclick = pause;
$('music').onclick = () => { save.music = !save.music; persist(); ui(); };
$('toGarage').onclick = () => { view = save.car; show('garage'); refreshPlayer(); };
$$('.home').forEach(b => { b.onclick = home; });
$$('.mute').forEach(b => { b.onclick = () => { save.muted = !save.muted; persist(); ui(); }; });
$('buy').onclick = () => {
  const car = L.CARS[view];
  if (save.owned.includes(view) || save.coins < car.price) return;
  save.coins -= car.price; save.owned.push(view); save.car = view; persist();
  tone(500, 0.35, 'triangle', 1400, 0.25);
  ui();
};

async function fullscreen(landscape) {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
  } catch (e) { console.warn('fullscreen refused', e); }
  if (landscape) {
    try { if (window.Android) window.Android.landscape(); } catch (e) {}
    try { if (document.fullscreenElement) await screen.orientation.lock('landscape'); } catch (e) {}
  }
  resize();
}
$('fsLand').onclick = () => fullscreen(true);
$$('.fs').forEach(b => { b.onclick = () => fullscreen(true); });

$$('.pad button').forEach(b => {
  const k = b.dataset.k;
  const set = v => { if (k === 'nitro' || k === 'brake') input[k] = v; };
  b.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (k === 'left') steer(-1);
    if (k === 'right') steer(1);
    set(true);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => set(false));
});
addEventListener('contextmenu', e => e.preventDefault());
const keyName = e => e.code === 'Space' || e.code === 'ArrowUp' ? 'nitro' : e.code === 'ArrowDown' ? 'brake' : null;
addEventListener('keydown', e => {
  if (e.code === 'Escape') { if (state === 'garage' || state === 'over') home(); else pause(); return; }
  if (state !== 'racing') return;
  e.preventDefault();
  if (keyName(e)) input[keyName(e)] = true;
  if (e.repeat) return;
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') steer(-1);
  if (e.code === 'ArrowRight' || e.code === 'KeyD') steer(1);
});
addEventListener('keyup', e => { if (keyName(e)) input[keyName(e)] = false; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (state === 'racing') pause(); audio.suspend(); }
  else audio.resume();
});
// Android back button: returns true when the game handled it.
window.onAndroidBack = () => {
  if (state === 'menu') return false;
  if (state === 'racing') pause(); else home();
  return true;
};

// Read-only state for automated checks (screenshot and drift tests).
window.aubierDebug = () => {
  // World z of named parts: negative z is the nose, so this shows whether the model faces the right way.
  const zOf = names => { let z = null; if (player) player.traverse(o => { if (z === null && names.includes(o.name)) z = +o.getWorldPosition(new THREE.Vector3()).z.toFixed(3); }); return z; };
  return { state, speed, slip: chassis.slip, drifting, steerDemand: chassis.a, marks: skid.next,
    frontWheelsZ: zOf(['WheelFrontL', 'WheelFrontR']), rearWheelsZ: zOf(['WheelRearL', 'WheelRearR']),
    template: templateOrientation() };
};
refreshPlayer();
buildWorld();
ui();
requestAnimationFrame(loop);
// The car model loads in the background; once it is ready, swap the menu and garage cars to it.
loadCarTemplate().then(ok => { if (ok && (state === 'menu' || state === 'garage')) refreshPlayer(); });
