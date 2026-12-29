const assert = require('assert');
const L = require('../web/logic.js');

for (const bad of [null, '', '{', '5', 'null', '{"coins":-4,"owned":"x","car":9,"colors":[99],"world":"mars","quality":1}'])
  assert.deepStrictEqual(L.loadSave(bad), L.defaults());
assert.strictEqual(L.loadSave('{"owned":[2],"car":2}').car, 2);
assert.strictEqual(L.difficulty(0), 0); assert.strictEqual(L.difficulty(1e9), 1);

// Survival: a bot that changes one lane per 0.2 s (after 0.35 s reaction) at the fastest car + nitro never crashes.
let rows = 0;
for (const d of [0, 1]) for (let seed = 1; seed <= 300; seed++) {
  const rand = L.rng(seed), speed = Math.max(...L.CARS.map(c => c.top)) * 1.15 / 3.6, dt = 1 / 60;
  let list = [], lane = 1, next = 0, react = 0, target = 1;
  for (let t = 0; t < 60; t += dt) {
    const far = list.reduce((z, r) => Math.min(z, r.z), -40);
    if (far >= -300) { list.push(L.makeRow(rand, far - L.ROW_GAP - rand() * 30, d)); rows++; }
    L.stepRows(list, dt, speed);
    const ahead = list.filter(r => r.z < 6).sort((a, b) => b.z - a.z)[0];
    if (ahead) {
      const blocked = ahead.cars.map(c => c.lane);
      if (blocked.includes(target)) {
        target = [0, 1, 2, 3].filter(l => !blocked.includes(l)).sort((a, b) => Math.abs(a - lane) - Math.abs(b - lane))[0];
        react = t + 0.35;
      }
    }
    if (lane !== target && t >= react && t >= next) { lane += Math.sign(target - lane); next = t + 0.2; }
    for (const r of list) assert(!(Math.abs(r.z) < 4.5 && r.cars.some(c => c.lane === lane)), 'crash seed ' + seed + ' t ' + t);
    list = list.filter(r => r.z <= 30);
  }
}
console.log('logic OK,', rows, 'traffic rows survived');

// Chassis: a lane change settles within 2 s at every speed and grip condition, and never runs away.
for (const v0 of [20, 40, 70, 120]) for (const o of [{}, { brake: true }, { boost: true }]) {
  const st = { x: 1.8, v: 0, a: 0, slip: 0 };
  let settled = null;
  for (let i = 0; i <= 360; i++) {
    L.stepChassis(st, -1.8, v0, 1 / 60, o);
    assert(Number.isFinite(st.x) && Math.abs(st.v) < 8, 'chassis ran away at ' + v0 + ' m/s ' + JSON.stringify(o));
    if (settled === null && Math.abs(st.x + 1.8) < 0.15) settled = i / 60;
  }
  assert(settled !== null && settled < 2, 'lane change too slow at ' + v0 + ' m/s ' + JSON.stringify(o));
}
// Normal driving grips: no slide, even on a lane change at 20 m/s.
{ const st = { x: 1.8, v: 0, a: 0, slip: 0 }; let peak = 0; for (let i = 0; i < 120; i++) { L.stepChassis(st, -1.8, 20, 1 / 60, {}); peak = Math.max(peak, st.slip); } assert(peak < 0.05, 'normal driving slides'); }
// Braking reduces grip enough to produce a drift on a hard lane change.
{ const st = { x: 1.8, v: 0, a: 0, slip: 0 }; let peak = 0; for (let i = 0; i < 120; i++) { L.stepChassis(st, -1.8, 40, 1 / 60, { brake: true }); peak = Math.max(peak, st.slip); } assert(peak > 0.5, 'braking did not drift'); }
console.log('chassis OK');
