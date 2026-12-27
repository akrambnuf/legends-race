// Synthesised engine, road noise and an original music loop. No audio files.
let ac = null, master, engineBus, filter, oscs, lfo, wind, turbo, screech, music, noiseBuf, nextNote = 0, step = 0;

function noiseLoop(type, freq, q) {
  const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = noiseBuf; src.loop = true;
  f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
  src.connect(f).connect(g).connect(master); src.start();
  return { f, g };
}
export function unlock() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ac) {
    ac = new AC();
    master = ac.createDynamicsCompressor(); master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const shaper = ac.createWaveShaper(), curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 512 - 1) * 3);
    shaper.curve = curve;
    filter = ac.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = 3;
    const throb = ac.createGain(); throb.gain.value = 0.75;
    engineBus = ac.createGain(); engineBus.gain.value = 0;
    shaper.connect(filter).connect(throb).connect(engineBus).connect(master);
    // Firing-order pulse: amplitude wobble that rises with revs.
    lfo = ac.createOscillator(); const depth = ac.createGain(); depth.gain.value = 0.25;
    lfo.connect(depth).connect(throb.gain); lfo.start();
    oscs = [['sawtooth', 1, 0.5], ['square', 0.5, 0.35], ['sawtooth', 2.01, 0.18], ['triangle', 0.25, 0.4]].map(([type, ratio, vol]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type; g.gain.value = vol; o.connect(g).connect(shaper); o.start();
      return { o, ratio };
    });
    wind = noiseLoop('lowpass', 700, 0.5);
    turbo = noiseLoop('bandpass', 2600, 4);
    screech = noiseLoop('bandpass', 1900, 14);
    music = ac.createGain(); music.gain.value = 0; music.connect(master);
  }
  if (ac.state === 'suspended') ac.resume();
}
export function tone(freq, dur, type = 'square', to = freq, vol = 0.15, out = master, when = 0) {
  if (!ac || tone.muted) return;
  const o = ac.createOscillator(), g = ac.createGain(), t = when || ac.currentTime;
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + dur);
}
function hit(t, dur, freq, vol) {
  const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(music); s.start(t); s.stop(t + dur);
}
// 16th-note sequencer at 126 BPM over an original four-bar progression.
const ROOTS = [55, 43.65, 65.41, 49], CHORD = [[1, 1.189, 1.498], [1, 1.26, 1.498], [1, 1.26, 1.498], [1, 1.26, 1.498]];
const LEAD = [0, -1, 2, -1, 1, 2, -1, 0, -1, 2, 1, -1, 0, -1, 1, 2];
function sequence() {
  const len = 60 / 126 / 4;
  if (nextNote < ac.currentTime) nextNote = ac.currentTime + 0.05;
  while (nextNote < ac.currentTime + 0.25) {
    const t = nextNote, i = step % 16, bar = Math.floor(step / 16) % 4, root = ROOTS[bar];
    if (i % 4 === 0) tone(150, 0.22, 'sine', 40, 0.9, music, t);
    if (i === 4 || i === 12) hit(t, 0.16, 1500, 0.35);
    if (i % 2 === 1) hit(t, 0.05, 7000, 0.18);
    if (i % 2 === 0) tone(root * (i % 4 === 2 ? 2 : 1), len * 1.7, 'sawtooth', root * (i % 4 === 2 ? 2 : 1), 0.22, music, t);
    if (LEAD[i] >= 0 && Math.floor(step / 64) % 2 === 1) tone(root * 8 * CHORD[bar][LEAD[i]], len * 1.5, 'square', root * 8 * CHORD[bar][LEAD[i]], 0.07, music, t);
    nextNote += len; step++;
  }
}
export function update({ driving, speed, boost, brake, car, muted, musicOn }) {
  tone.muted = muted;
  if (!ac || ac.state !== 'running') return;
  const t = ac.currentTime, set = (p, v, k = 0.06) => p.setTargetAtTime(v, t, k);
  // Six gears: revs climb inside each gear and drop on the shift.
  const gearSize = 20, gear = Math.min(5, Math.floor(speed / gearSize));
  const rev = Math.min(1.4, (speed - gear * gearSize) / gearSize);
  const base = 48 + car * 5 + gear * 7 + rev * 55 + (boost ? 18 : 0);
  oscs.forEach(x => set(x.o.frequency, base * x.ratio, 0.04));
  set(lfo.frequency, base / 2);
  set(filter.frequency, 350 + rev * 900 + speed * 5 + (boost ? 600 : 0));
  const on = driving && !muted;
  set(engineBus.gain, on ? 0.16 : 0);
  set(wind.g.gain, on ? Math.min(0.12, speed * 0.001) : 0);
  set(turbo.g.gain, on && boost ? 0.09 : 0, 0.15);
  set(screech.g.gain, on && brake && speed > 30 ? 0.07 : 0);
  set(music.gain, !muted && musicOn ? (driving ? 0.22 : 0.32) : 0, 0.2);
  if (!muted && musicOn) sequence();
}
export const suspend = () => { if (ac) ac.suspend(); };
export const resume = () => { if (ac) ac.resume(); };
