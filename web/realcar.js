// Loads the CarConcept model (CC BY 4.0, Eric Chadwick, Khronos glTF Sample Assets) once,
// then hands out cheap clones. Every failure returns null so the procedural car stays the fallback.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MODEL = 'assets/car/CarConcept.glb';
const LENGTH = 4.6;   // metres, nose to tail
const GROUND = 0.03;  // lowest point of the tyres sits just above the asphalt (road plane is at y 0.012)
// Interior and hidden parts: never visible from the chase camera, so they are removed to save draw calls.
// BodyUnderside is not listed: the body and wheel nodes are its children, so pruning it would remove them too.
const PRUNE = /^(Interior|Engine|Axles|License|BodyHoodInterior|BodyHoodUnder|BodyWindshieldWipers)/;
// Wheel parts that rotate with the road (brake pads stay still).
const WHEEL = /^Wheel(Front|Rear)[LR](Rim|BrakeDisc)?$/;

let tpl = null, orientation = null;
export const carTemplateReady = () => tpl !== null;
// Diagnostic: how the model was oriented at load time.
export const templateOrientation = () => orientation;

export async function loadCarTemplate() {
  try {
    const gltf = await new GLTFLoader().loadAsync(MODEL);
    tpl = buildTemplate(gltf.scene);
  } catch (e) {
    console.warn('Car model unavailable, using the procedural car', e);
    tpl = null;
  }
  return tpl !== null;
}

const avg = vs => vs.reduce((a, v) => a.add(v), new THREE.Vector3()).multiplyScalar(1 / vs.length);
// The thinnest world axis of an object is its axle direction (tyres and discs are flat).
function thinAxis(obj) {
  const s = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  const key = s.x <= s.y && s.x <= s.z ? 'x' : s.y <= s.z ? 'y' : 'z';
  // Extents across the axle: these give the wheel radius.
  const perp = [s.x, s.y, s.z].filter((_, i) => ['x', 'y', 'z'][i] !== key);
  return { key, perp };
}

function buildTemplate(src) {
  const dead = [];
  src.traverse(o => { if (o !== src && PRUNE.test(o.name)) dead.push(o); });
  dead.forEach(o => o.removeFromParent());

  const root = new THREE.Group();
  root.add(src);
  root.updateMatrixWorld(true);

  // Orientation: nose toward -Z, the same as the procedural cars. Front wheels must sit ahead of the rear ones.
  const at = n => src.getObjectByName(n).getWorldPosition(new THREE.Vector3());
  let fit = false;
  for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    root.rotation.y = a;
    root.updateMatrixWorld(true);
    const f = avg([at('WheelFrontL'), at('WheelFrontR')]), r = avg([at('WheelRearL'), at('WheelRearR')]);
    if (f.z < r.z && Math.abs(f.z - r.z) > 2 * Math.abs(f.x - r.x)) { fit = true; break; }
  }
  if (!fit) { root.rotation.y = 0; root.updateMatrixWorld(true); }

  // Scale so the car is LENGTH long, then centre it on x/z and rest it on the ground.
  const place = () => {
    let box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    root.scale.setScalar(LENGTH / size.z);
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    root.position.set(-c.x, GROUND - box.min.y, -c.z);
    root.updateMatrixWorld(true);
  };
  place();
  // Final check on the placed model: the nose must be at -Z. If the earlier fit was wrong, turn the car round.
  const frontRear = () => [avg([at('WheelFrontL'), at('WheelFrontR')]).z, avg([at('WheelRearL'), at('WheelRearR')]).z];
  let [fz, rz] = frontRear();
  const flipped = fz > rz;
  if (flipped) {
    root.rotation.y += Math.PI;
    root.updateMatrixWorld(true);
    place();
    [fz, rz] = frontRear();
  }
  orientation = { fitted: fit, flipped, frontZ: +fz.toFixed(3), rearZ: +rz.toFixed(3) };

  // Wheel spin: each rotating node gets its axle direction in its parent's frame.
  const nodes = [];
  root.traverse(o => {
    if (!WHEEL.test(o.name)) return;
    let p = o.parent, nested = false;
    while (p) { if (WHEEL.test(p.name)) nested = true; p = p.parent; }
    if (!nested) nodes.push(o);
  });
  const pq = new THREE.Quaternion();
  const wheels = nodes.map(o => {
    const { key } = thinAxis(o);
    const world = new THREE.Vector3(key === 'x' ? 1 : 0, key === 'y' ? 1 : 0, key === 'z' ? 1 : 0);
    o.parent.getWorldQuaternion(pq);
    // Front wheels steer about the car's vertical axis, expressed in the parent's frame.
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(pq.invert()).normalize();
    return { name: o.name, axis: world.applyQuaternion(pq.invert()).normalize(), up, steer: o.name.startsWith('WheelFront') };
  });
  // Tyre radius from the front-left wheel, in metres after scaling.
  const fl = thinAxis(src.getObjectByName('WheelFrontL'));
  const R = Math.max(fl.perp[0], fl.perp[1]) / 2;

  // Tinted glass: transmission is too expensive for a phone, so the glass uses plain transparency.
  src.traverse(o => {
    const m = o.isMesh && o.material;
    if (m && m.name === 'Glass') {
      if ('transmission' in m) m.transmission = 0;
      m.transparent = true; m.opacity = 0.55; m.depthWrite = false;
    }
  });
  return { root, wheels, R: R > 0.05 ? R : 0.35 };
}

// A new car from the template: geometry and textures are shared, paint is per car.
export function makeRealCar(hex) {
  if (!tpl) return null;
  try {
    // The model keeps its orientation on a child node. The game's per-frame rotations act on the outer group,
    // so they never overwrite the nose-to-(-Z) orientation.
    const group = new THREE.Group();
    group.add(tpl.root.clone());
    const mats = [];
    group.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      const m = o.material;
      if (m && m.name && m.name.startsWith('Paint')) {
        const c = m.clone();
        c.color.set(hex);
        o.material = c;
        mats.push(c);
      }
    });
    const wheels = tpl.wheels
      .map(w => { const node = group.getObjectByName(w.name); return node ? { node, axis: w.axis, up: w.up, steer: w.steer, base: node.quaternion.clone(), a: 0 } : null; })
      .filter(Boolean);
    return { group, body: mats[0] || new THREE.MeshStandardMaterial(), mats, wheels, R: tpl.R };
  } catch (e) {
    console.warn('Could not build the real car', e);
    return null;
  }
}

const spinQ = new THREE.Quaternion(), steerQ = new THREE.Quaternion();
// Rolls the wheels by the distance travelled (metres). steer is the front-wheel angle in radians.
export function rollWheels(real, dist, steer = 0) {
  if (!real) return;
  for (const w of real.wheels) {
    w.a += dist / real.R;
    spinQ.setFromAxisAngle(w.axis, w.a);
    if (w.steer) spinQ.premultiply(steerQ.setFromAxisAngle(w.up, steer)); // steer first, then spin about the axle
    w.node.quaternion.copy(spinQ).multiply(w.base);
  }
}
