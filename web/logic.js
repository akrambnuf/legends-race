// Pure game rules: no DOM, no Three.js, so they can be tested in Node.
(function (g) {
  const LANES = [-5.4, -1.8, 1.8, 5.4];
  const ROW_GAP = 106;        // metres between traffic rows: room for two lane changes at top speed
  const CARS = [
    { name: 'شبح', price: 0, top: 230 },
    { name: 'صقر الصحراء', price: 400, top: 265 },
    { name: 'تنين النيترو', price: 1000, top: 310 },
    { name: 'الأسطورة X', price: 2200, top: 360 },
    { name: 'البرق الأزرق', price: 3500, top: 390 },
    { name: 'الفهد الأسود', price: 5000, top: 420 },
    { name: 'الإمبراطور', price: 7500, top: 450 },
    { name: 'الشهاب', price: 10000, top: 450 }
  ];
  const COLORS = ['#e01e37', '#ff7a18', '#ffc300', '#18b26b', '#12b5e5', '#2450d8', '#8b35d6', '#e8ecf2'];
  const WORLDS = ['desert', 'neon', 'space', 'sunset'], QUALITIES = ['low', 'mid', 'high'];

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const defaults = () => ({ coins: 0, best: 0, owned: [0], car: 0, colors: [0, 4, 3, 2, 5, 6, 2, 7], world: 'desert', quality: 'mid', muted: false, music: true });
  function loadSave(text) {
    const d = defaults();
    let s;
    try { s = JSON.parse(text); } catch (e) { return d; }
    if (!s || typeof s !== 'object') return d;
    const count = v => Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
    d.coins = count(s.coins); d.best = count(s.best);
    if (Array.isArray(s.owned)) d.owned = [...new Set([0, ...s.owned.filter(i => Number.isInteger(i) && i >= 0 && i < CARS.length)])];
    if (d.owned.includes(s.car)) d.car = s.car;
    if (Array.isArray(s.colors)) d.colors = d.colors.map((c, i) => Number.isInteger(s.colors[i]) && s.colors[i] >= 0 && s.colors[i] < 8 ? s.colors[i] : c);
    if (WORLDS.includes(s.world)) d.world = s.world;
    if (QUALITIES.includes(s.quality)) d.quality = s.quality;
    d.muted = s.muted === true;
    d.music = s.music !== false;
    return d;
  }
  // A row blocks at most two of four lanes. Cars in one row share z and speed.
  // Difficulty rises from 0 to 1 with score. Denser rows and faster traffic; a row still leaves two lanes open.
  function difficulty(score) { return Math.min(1, Math.max(0, score / 6000)); }
  function makeRow(rand, z, d = 0) {
    const lanes = [0, 1, 2, 3];
    const n = rand() < 0.45 + 0.3 * d ? 2 : 1;
    const speed = 18 + rand() * 20 + 12 * d;
    const cars = [];
    for (let i = 0; i < n; i++) cars.push({ lane: lanes.splice(Math.floor(rand() * lanes.length), 1)[0], truck: rand() < 0.3 });
    return { z, speed, cars, passed: false };
  }
  // Road coordinates: player is at z = 0, ahead is negative. rows[0] is the farthest ahead... last is newest.
  function stepRows(rows, dt, playerSpeed) {
    rows.sort((a, b) => a.z - b.z);
    for (const r of rows) r.z += (playerSpeed - r.speed) * dt;
    // Rows never close to less than ROW_GAP: the one behind (larger z) is held back.
    for (let i = 1; i < rows.length; i++) {
      const ahead = rows[i - 1], r = rows[i];
      if (r.z - ahead.z < ROW_GAP) { r.z = ahead.z + ROW_GAP; r.speed = ahead.speed; }
    }
    return rows;
  }
  // Tyre and chassis model for sideways motion (metres, seconds). Pure, so Node can test it.
  // The driver asks for a lateral acceleration toward the lane. Grip caps what the tyres can deliver.
  // When the demand far exceeds grip, the car slides: sideways speed decays slowly and the slip state rises.
  const G = 9.81, MU = 0.95;                 // gravity; dry-asphalt friction coefficient
  const steerGain = speed => speed <= 30 ? 1 : Math.max(0.5, 1 - (speed - 30) / 160); // less steering authority at high speed
  // st: { x, v, a, slip }. speed in m/s. o: { brake, boost } change grip (braking and wheelspin under nitro).
  function stepChassis(st, target, speed, dt, o = {}) {
    const mu = MU * (o.brake ? 0.82 : 1) * (o.boost ? 0.75 : 1);
    const amax = mu * G;                     // grip limit, m/s^2
    const aSteer = 14 * steerGain(speed);    // driver's maximum steering demand, m/s^2
    const demand = Math.max(-aSteer, Math.min(aSteer, 12 * (target - st.x) - 2.5 * st.v));
    const sliding = Math.abs(demand) > amax * 1.6; // the tyres let go only when demand exceeds grip by 60%
    st.a = Math.max(-amax, Math.min(amax, demand));
    st.v += st.a * dt;
    st.v *= Math.exp(-(sliding ? 0.8 : 2) * dt);
    st.x += st.v * dt;
    st.slip += ((sliding ? 1 : 0) - st.slip) * Math.min(1, dt * (sliding ? 4 : 1.5));
    return st;
  }
  g.Logic = { LANES, ROW_GAP, CARS, COLORS, WORLDS, QUALITIES, rng, defaults, loadSave, difficulty, makeRow, stepRows, stepChassis };
  if (typeof module !== 'undefined') module.exports = g.Logic;
})(typeof window !== 'undefined' ? window : globalThis);
