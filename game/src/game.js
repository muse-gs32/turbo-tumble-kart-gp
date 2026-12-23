// Turbo Tumble Kart GP — top-down kart racer, one self-contained module.
// Eight karts race three laps of Sunnyvale Circuit: drift to charge a
// two-stage boost, grab item boxes (mushroom, banana, homing shell, star),
// outrun seven AI rivals, and cross the finish first. Canvas art and
// WebAudio are synthesized in code; there are no assets and no network.
//
// Screenshot staging: ?shot=title|race|drift|results&seed=<anything>
// renders one deterministic scene and sets window.__shotReady.

const $ = (id) => document.getElementById(id);
const canvas = $('race');
const ctx = canvas.getContext('2d');
const mini = $('minimap');
const mctx = mini.getContext('2d');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

// ---------------------------------------------------------------- utilities
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
function angWrap(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }
function fmtTime(sec) {
  if (!isFinite(sec) || sec == null) return '--:--.--';
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

// ------------------------------------------------------------------- track
// Sunnyvale Circuit: long start straight, sweeping right, S-bend, tight
// hairpin around the pond, fast kink home. Closed Catmull-Rom spline,
// resampled evenly by arc length.
const CONTROL = [
  [420, 1560], [1150, 1600], [1850, 1560], [2280, 1320], [2320, 920],
  [2050, 640], [1620, 700], [1380, 460], [1080, 520], [900, 300],
  [560, 320], [380, 620], [620, 900], [420, 1180],
];
const TRACK_W = 168;
const SAMPLES = 900;
const center = [];
let trackLen = 0;
const bounds = { minX: 1e9, minY: 1e9, maxX: -1e9, maxY: -1e9 };

function buildTrack() {
  const pts = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i - 1 + n) % n], p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n], p3 = CONTROL[(i + 2) % n];
    for (let j = 0; j < 60; j++) {
      const t = j / 60, t2 = t * t, t3 = t2 * t;
      pts.push([
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1], b = pts[i % pts.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  trackLen = cum[cum.length - 1];
  let seg = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const target = (i / SAMPLES) * trackLen;
    while (seg < pts.length - 1 && cum[seg + 1] < target) seg++;
    const a = pts[seg % pts.length], b = pts[(seg + 1) % pts.length];
    const span = cum[seg + 1] - cum[seg] || 1;
    const t = clamp((target - cum[seg]) / span, 0, 1);
    center.push({ x: lerp(a[0], b[0], t), y: lerp(a[1], b[1], t), s: target });
  }
  for (let i = 0; i < SAMPLES; i++) {
    const p = center[i], q = center[(i + 4) % SAMPLES], r = center[(i - 4 + SAMPLES) % SAMPLES];
    let tx = q.x - r.x, ty = q.y - r.y;
    const m = Math.hypot(tx, ty) || 1; tx /= m; ty /= m;
    p.tx = tx; p.ty = ty; p.nx = -ty; p.ny = tx;
    bounds.minX = Math.min(bounds.minX, p.x); bounds.maxX = Math.max(bounds.maxX, p.x);
    bounds.minY = Math.min(bounds.minY, p.y); bounds.maxY = Math.max(bounds.maxY, p.y);
  }
  bounds.minX -= 320; bounds.maxX += 320; bounds.minY -= 320; bounds.maxY += 320;
}
buildTrack();

function trackPoint(s, lateral = 0) {
  const wrapped = ((s % trackLen) + trackLen) % trackLen;
  const f = (wrapped / trackLen) * SAMPLES;
  const i = Math.floor(f) % SAMPLES, j = (i + 1) % SAMPLES, t = f - Math.floor(f);
  const a = center[i], b = center[j];
  return {
    x: lerp(a.x, b.x, t) + lerp(a.nx, b.nx, t) * lateral,
    y: lerp(a.y, b.y, t) + lerp(a.ny, b.ny, t) * lateral,
    tx: lerp(a.tx, b.tx, t), ty: lerp(a.ty, b.ty, t),
    nx: lerp(a.nx, b.nx, t), ny: lerp(a.ny, b.ny, t),
  };
}
function nearestSample(x, y, hint) {
  let best = hint, bestD = Infinity;
  for (let k = -70; k <= 70; k++) {
    const i = ((hint + k) % SAMPLES + SAMPLES) % SAMPLES;
    const dx = center[i].x - x, dy = center[i].y - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bestD) };
}
function distToTrack(x, y) {
  let best = Infinity;
  for (let i = 0; i < SAMPLES; i += 3) {
    const dx = center[i].x - x, dy = center[i].y - y;
    best = Math.min(best, dx * dx + dy * dy);
  }
  return Math.sqrt(best);
}
// curvature ahead: signed turn of the tangent over the next stretch
function curvatureAt(s, ahead = 260) {
  const a = trackPoint(s), b = trackPoint(s + ahead);
  return a.tx * b.ty - a.ty * b.tx;
}

// ----------------------------------------------------------------- scenery
const rngScenery = mulberry32(hashSeed('sunnyvale-scenery'));
const trees = [], flowers = [], tireStacks = [], grassPatches = [];
(function scatter() {
  for (let i = 0; i < 900 && trees.length < 240; i++) {
    const x = bounds.minX + rngScenery() * (bounds.maxX - bounds.minX);
    const y = bounds.minY + rngScenery() * (bounds.maxY - bounds.minY);
    if (distToTrack(x, y) < TRACK_W / 2 + 46) continue;
    trees.push({ x, y, r: 22 + rngScenery() * 26, hue: rngScenery() });
  }
  for (let i = 0; i < 700; i++) {
    const x = bounds.minX + rngScenery() * (bounds.maxX - bounds.minX);
    const y = bounds.minY + rngScenery() * (bounds.maxY - bounds.minY);
    if (distToTrack(x, y) < TRACK_W / 2 + 14) continue;
    flowers.push({ x, y, c: ['#ffd166', '#f9a8d4', '#fff', '#c4b5fd'][i % 4] });
  }
  for (let i = 0; i < 130; i++) {
    const x = bounds.minX + rngScenery() * (bounds.maxX - bounds.minX);
    const y = bounds.minY + rngScenery() * (bounds.maxY - bounds.minY);
    grassPatches.push({ x, y, r: 60 + rngScenery() * 150, dark: rngScenery() > 0.5 });
  }
  for (let i = 0; i < SAMPLES; i += 6) {
    const a = center[i], b = center[(i + 26) % SAMPLES];
    const turn = a.tx * b.ty - a.ty * b.tx;
    if (Math.abs(turn) > 0.34) {
      const side = turn > 0 ? -1 : 1;
      tireStacks.push({
        x: a.x + a.nx * side * (TRACK_W / 2 + 26),
        y: a.y + a.ny * side * (TRACK_W / 2 + 26),
        c: tireStacks.length % 2 ? '#e63946' : '#f1fa8c',
      });
    }
  }
})();
const POND = { x: 1180, y: 1010, rx: 300, ry: 190 };
const BOOST_PADS = [0.16, 0.47, 0.78].map((f) => f * trackLen);
const ITEM_ROWS = [0.07, 0.3, 0.55, 0.86].map((f) => f * trackLen);

// -------------------------------------------------------------------- audio
// Synthesized WebAudio: engine pitch tracks speed, skid noise while
// drifting, jingles for pickups and laps, countdown beeps, a fanfare,
// and a chirpy bass-and-arp loop under the race. M mutes.
const AudioBox = {
  ac: null, master: null, muted: false, engineOsc: null, engineSub: null,
  engineGain: null, skidGain: null, musicTimer: 0, musicStep: 0,
  init() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ac = new AC();
    this.master = this.ac.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(this.ac.destination);
    const lp = this.ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    this.engineGain = this.ac.createGain(); this.engineGain.gain.value = 0;
    this.engineOsc = this.ac.createOscillator(); this.engineOsc.type = 'sawtooth';
    const sub = this.ac.createOscillator(); sub.type = 'square';
    const subGain = this.ac.createGain(); subGain.gain.value = 0.5;
    this.engineOsc.connect(lp); sub.connect(subGain); subGain.connect(lp);
    lp.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc.start(); sub.start(); this.engineSub = sub;
    const len = this.ac.sampleRate;
    const buf = this.ac.createBuffer(1, len, this.ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.ac.createBufferSource(); noise.buffer = buf; noise.loop = true;
    const bp = this.ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 1.2;
    this.skidGain = this.ac.createGain(); this.skidGain.gain.value = 0;
    noise.connect(bp); bp.connect(this.skidGain); this.skidGain.connect(this.master);
    noise.start();
  },
  tone(freq, dur, { type = 'sine', vol = 0.2, slide = 0, delay = 0 } = {}) {
    if (!this.ac) return;
    const t0 = this.ac.currentTime + delay;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(this.master); o.start(t0); o.stop(t0 + dur + 0.02);
  },
  beep(final) { this.tone(final ? 880 : 440, final ? 0.55 : 0.22, { type: 'square', vol: 0.16 }); },
  pickup() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.14, { type: 'triangle', vol: 0.2, delay: i * 0.06 })); },
  boost() { this.tone(300, 0.45, { type: 'sawtooth', vol: 0.14, slide: 900 }); },
  shellFire() { this.tone(1200, 0.3, { type: 'sawtooth', vol: 0.1, slide: -800 }); },
  spinOut() { this.tone(700, 0.6, { type: 'square', vol: 0.13, slide: -560 }); },
  bonk() { this.tone(140, 0.16, { type: 'sine', vol: 0.3, slide: -70 }); },
  lapJingle(final) {
    const notes = final ? [523, 659, 784, 1047] : [659, 784, 1047];
    notes.forEach((f, i) => this.tone(f, 0.22, { type: 'triangle', vol: 0.2, delay: i * 0.1 }));
  },
  fanfare() {
    [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) =>
      this.tone(f, 0.34, { type: 'triangle', vol: 0.22, delay: i * 0.16 }));
  },
  setEngine(speedFrac, drifting, racing) {
    if (!this.ac) return;
    const t = this.ac.currentTime;
    const f = 55 + speedFrac * 165;
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.05);
    this.engineSub.frequency.setTargetAtTime(f / 2, t, 0.05);
    this.engineGain.gain.setTargetAtTime(racing ? 0.05 + speedFrac * 0.05 : 0, t, 0.09);
    this.skidGain.gain.setTargetAtTime(drifting && racing ? 0.055 : 0, t, 0.05);
  },
  musicTick(dt, racing) {
    if (!this.ac || !racing) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 0.21;
    const bass = [131, 131, 196, 131, 147, 147, 220, 147, 165, 165, 247, 165, 196, 175, 147, 123];
    const arp = [523, 659, 784, 659, 587, 740, 880, 740, 659, 784, 988, 784, 880, 784, 659, 587];
    const i = this.musicStep++ % 16;
    this.tone(bass[i], 0.19, { type: 'triangle', vol: 0.11 });
    if (i % 2 === 0) this.tone(arp[i], 0.16, { type: 'square', vol: 0.028 });
  },
  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
    return this.muted;
  },
};

// ------------------------------------------------------------------ racers
const RACER_DEFS = [
  { name: 'YOU',     body: '#e63946', trim: '#fff3d6', helmet: '#ffd166' },
  { name: 'Pippa',   body: '#4361ee', trim: '#caf0f8', helmet: '#f72585' },
  { name: 'Bruno',   body: '#2a9d8f', trim: '#e9f5db', helmet: '#264653' },
  { name: 'Ziggy',   body: '#f4a261', trim: '#fff3d6', helmet: '#6a4c93' },
  { name: 'Momo',    body: '#ef476f', trim: '#ffe5ec', helmet: '#118ab2' },
  { name: 'Kaito',   body: '#7209b7', trim: '#e0aaff', helmet: '#ffd60a' },
  { name: 'Fern',    body: '#57cc99', trim: '#eafff3', helmet: '#e63946' },
  { name: 'Dusty',   body: '#8d6e63', trim: '#ffe0b2', helmet: '#37474f' },
];
const DIFFS = {
  chill: { label: 'Chill', aiTop: 0.86, aiSkill: 0.82, rubber: 0.05, itemRate: 0.5 },
  pro:   { label: 'Pro',   aiTop: 0.95, aiSkill: 0.94, rubber: 0.035, itemRate: 0.8 },
  turbo: { label: 'Turbo', aiTop: 1.02, aiSkill: 1.0,  rubber: 0.02, itemRate: 1.15 },
};
const LAPS = 3;
const ITEM_DEFS = {
  mushroom: { icon: '🍄', label: 'Mushroom boost' },
  banana:   { icon: '🍌', label: 'Banana peel' },
  shell:    { icon: '🐚', label: 'Homing shell' },
  star:     { icon: '⭐', label: 'Star power' },
};

let rng = mulberry32(hashSeed(params.get('seed') || 'turbo-tumble'));
const game = {
  state: 'title',            // title | countdown | racing | paused | finished
  diff: 'pro',
  time: 0, countdown: 0, countdownStep: 4,
  karts: [], bananas: [], shells: [], particles: [], skidMarks: [],
  itemBoxes: [], bannerUntil: 0, toastUntil: 0, shake: 0,
  camX: 0, camY: 0, camZoom: 1, finishedAt: 0, autopilot: false,
};
const player = () => game.karts[0];

function makeKart(def, i) {
  return {
    def, idx: i, isPlayer: i === 0,
    x: 0, y: 0, vx: 0, vy: 0, angle: 0, steerVis: 0,
    sampleIdx: 0, s: 0, progress: 0, lateral: 0, offTrack: false,
    lap: 1, lapStart: 0, lastLap: null, bestLap: null, finishTime: null,
    place: i + 1, item: null, itemCooldown: 0,
    boostTime: 0, starTime: 0, spinTime: 0, spinDir: 1,
    drifting: false, driftDir: 0, driftCharge: 0, driftSmoke: 0,
    aiOffset: 0, aiWander: rng() * TAU, aiSkill: 1, aiItemTimer: 2 + rng() * 4,
    stuckTime: 0, finished: false, wheelSpin: 0,
  };
}

function resetRace() {
  rng = mulberry32(hashSeed((params.get('seed') || 'turbo-tumble') + ':' + game.diff));
  game.karts = RACER_DEFS.map(makeKart);
  game.bananas = []; game.shells = []; game.particles = []; game.skidMarks = [];
  game.time = 0; game.finishedAt = 0; game.shake = 0;
  // starting grid: two columns behind the line, player starts last (8th)
  const order = [1, 2, 3, 4, 5, 6, 7, 0];
  order.forEach((kartIdx, slot) => {
    const k = game.karts[kartIdx];
    const row = Math.floor(slot / 2), col = slot % 2;
    const back = 70 + row * 78;
    const p = trackPoint(-back, col === 0 ? -38 : 38);
    k.x = p.x; k.y = p.y;
    k.angle = Math.atan2(p.ty, p.tx);
    k.progress = -back;
    k.s = ((trackLen - back) % trackLen + trackLen) % trackLen;
    k.sampleIdx = Math.floor((k.s / trackLen) * SAMPLES) % SAMPLES;
    k.aiOffset = (rng() - 0.5) * 56;
    k.aiSkill = DIFFS[game.diff].aiSkill * (0.93 + rng() * 0.1);
    k.place = slot + 1;
  });
  game.itemBoxes = [];
  for (const rowS of ITEM_ROWS) {
    for (const lat of [-52, 0, 52]) {
      const p = trackPoint(rowS, lat);
      game.itemBoxes.push({ x: p.x, y: p.y, s: rowS, lat, active: true, respawn: 0, spin: rng() * TAU });
    }
  }
  const p0 = player();
  game.camX = p0.x; game.camY = p0.y; game.camZoom = 1;
  updatePlaces();
}

// ------------------------------------------------------------------- input
const keys = {};
const touch = { left: false, right: false, gas: false, brake: false, drift: false, item: false };
addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'KeyM') toggleMute();
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  if ((e.code === 'Space' || e.code === 'KeyE' || e.code === 'Enter')) {
    if (game.state === 'title' || game.state === 'finished') startRace();
    else useItem(player());
  }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
function bindTouch(id, prop, onTap) {
  const el = $(id);
  const on = (e) => { e.preventDefault(); touch[prop] = true; el.classList.add('on'); if (onTap) onTap(); };
  const off = (e) => { e.preventDefault(); touch[prop] = false; el.classList.remove('on'); };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointerleave', off);
  el.addEventListener('pointercancel', off);
}
bindTouch('tLeft', 'left'); bindTouch('tRight', 'right');
bindTouch('tGas', 'gas'); bindTouch('tBrake', 'brake');
bindTouch('tDrift', 'drift');
bindTouch('tItem', 'item', () => { if (game.state === 'racing') useItem(player()); });
if (matchMedia('(pointer: coarse)').matches) $('touch').classList.remove('hidden');

function playerInput() {
  return {
    gas: !!(keys.ArrowUp || keys.KeyW || touch.gas),
    brake: !!(keys.ArrowDown || keys.KeyS || touch.brake),
    steer: ((keys.ArrowLeft || keys.KeyA || touch.left) ? -1 : 0) +
           ((keys.ArrowRight || keys.KeyD || touch.right) ? 1 : 0),
    drift: !!(keys.ShiftLeft || keys.ShiftRight || touch.drift),
  };
}

// ----------------------------------------------------------------- physics
// Velocity is split into forward and lateral parts each step: grip kills
// the lateral part, drifting keeps some of it, so karts slide with intent
// instead of rotating on rails. Grass and pond drag hard; boost pads and
// mushrooms raise the top speed for a while.
const TOP_SPEED = 430;
function surfaceAt(k) {
  const inPond = ((k.x - POND.x) / POND.rx) ** 2 + ((k.y - POND.y) / POND.ry) ** 2 < 1;
  if (inPond && k.lateral !== undefined && Math.abs(k.lateral) > TRACK_W / 2) return 'pond';
  return Math.abs(k.lateral) <= TRACK_W / 2 + 6 ? 'asphalt' : 'grass';
}
function stepKart(k, input, dt) {
  const speed = Math.hypot(k.vx, k.vy);
  const fx = Math.cos(k.angle), fy = Math.sin(k.angle);
  let fwd = k.vx * fx + k.vy * fy;
  let lat = -k.vx * fy + k.vy * fx;
  const surf = surfaceAt(k);
  const boosting = k.boostTime > 0 || k.starTime > 0;
  let top = TOP_SPEED * (k.isPlayer ? 1 : DIFFS[game.diff].aiTop * k.aiSkill);
  if (!k.isPlayer) {
    // mild rubber-banding: rivals behind the player find a little pace,
    // rivals far ahead ease off, so the pack stays honest
    const gap = player().progress - k.progress;
    top *= 1 + clamp(gap / trackLen, -0.6, 0.6) * DIFFS[game.diff].rubber * 2.2;
  }
  if (boosting) top *= 1.42;
  if (surf === 'grass') top *= 0.52;
  if (surf === 'pond') top *= 0.34;

  if (k.spinTime > 0) {
    k.spinTime -= dt;
    k.angle += k.spinDir * 9 * dt;
    fwd *= Math.max(0, 1 - 2.6 * dt);
    lat *= Math.max(0, 1 - 3 * dt);
    k.drifting = false; k.driftCharge = 0;
  } else {
    const steerAuthority = clamp(Math.abs(fwd) / 160, 0, 1) * (fwd < 0 ? -1 : 1);
    const wantDrift = input.drift && input.steer !== 0 && fwd > 190;
    if (wantDrift && !k.drifting) { k.drifting = true; k.driftDir = input.steer; k.driftCharge = 0; }
    if (k.drifting) {
      if (!input.drift || fwd < 120) {
        // release: two-stage boost, blue then pink for the mega
        if (k.driftCharge > 1.15) { k.boostTime = Math.max(k.boostTime, 1.25); if (k.isPlayer) AudioBox.boost(); }
        else if (k.driftCharge > 0.45) { k.boostTime = Math.max(k.boostTime, 0.65); if (k.isPlayer) AudioBox.boost(); }
        k.drifting = false; k.driftCharge = 0;
      } else {
        k.driftCharge += dt * (input.steer === k.driftDir ? 1.15 : 0.55);
        k.angle += k.driftDir * 2.55 * steerAuthority * dt;
        if (input.steer !== 0 && input.steer !== k.driftDir) k.angle += input.steer * 0.7 * dt;
      }
    } else {
      k.angle += input.steer * 2.35 * steerAuthority * dt;
    }
    k.steerVis = lerp(k.steerVis, input.steer, 1 - Math.exp(-12 * dt));

    const accel = boosting ? 520 : 330;
    if (input.gas && fwd < top) fwd += accel * dt * (1 - Math.max(0, fwd) / (top * 1.25));
    if (input.brake) fwd -= (fwd > 20 ? 560 : 190) * dt;
    if (!input.gas && !input.brake) fwd -= fwd * 0.55 * dt;
    fwd -= fwd * (surf === 'asphalt' ? 0.12 : 0.85) * dt;
    fwd = clamp(fwd, -130, top * 1.18);
    const grip = k.drifting ? 2.1 : 9.5;
    lat *= Math.exp(-grip * dt);
    if (k.drifting) lat += k.driftDir * fwd * 0.55 * dt;
  }
  if (k.boostTime > 0) k.boostTime -= dt;
  if (k.starTime > 0) k.starTime -= dt;
  if (k.itemCooldown > 0) k.itemCooldown -= dt;

  const nfx = Math.cos(k.angle), nfy = Math.sin(k.angle);
  k.vx = nfx * fwd - nfy * lat;
  k.vy = nfy * fwd + nfx * lat;
  k.x += k.vx * dt;
  k.y += k.vy * dt;
  k.wheelSpin += fwd * dt * 0.06;

  // progress along the centreline, unwrapped across laps
  const near = nearestSample(k.x, k.y, k.sampleIdx);
  const c = center[near.idx];
  const newS = c.s + ((k.x - c.x) * c.tx + (k.y - c.y) * c.ty);
  let ds = newS - k.s;
  if (ds > trackLen / 2) ds -= trackLen;
  if (ds < -trackLen / 2) ds += trackLen;
  if (Math.abs(ds) < 900) k.progress += ds;
  k.s = ((newS % trackLen) + trackLen) % trackLen;
  k.sampleIdx = near.idx;
  k.lateral = (k.x - c.x) * c.nx + (k.y - c.y) * c.ny;
  k.offTrack = Math.abs(k.lateral) > TRACK_W / 2 + 6;

  // boost pads
  for (const padS of BOOST_PADS) {
    let d = Math.abs(((k.s - padS) % trackLen + trackLen) % trackLen);
    if (d > trackLen / 2) d = trackLen - d;
    if (d < 46 && Math.abs(k.lateral) < 52 && k.boostTime < 0.55) {
      k.boostTime = 0.85;
      if (k.isPlayer) { AudioBox.boost(); toast('🚀 Boost pad!'); }
    }
  }
  // lap counting: progress crosses each multiple of the track length
  const lapNow = Math.floor(k.progress / trackLen) + 1;
  if (lapNow > k.lap && !k.finished) {
    const lapTime = game.time - k.lapStart;
    if (k.lap >= 1 && game.time > 5) {
      k.lastLap = lapTime;
      if (!k.bestLap || lapTime < k.bestLap) k.bestLap = lapTime;
    }
    k.lapStart = game.time;
    k.lap = lapNow;
    if (k.lap > LAPS) {
      k.finished = true;
      k.finishTime = game.time;
      if (k.isPlayer) finishRace();
    } else if (k.isPlayer) {
      AudioBox.lapJingle(k.lap === LAPS);
      banner(k.lap === LAPS ? '🏁 FINAL LAP!' : `LAP ${k.lap}`, true);
    }
  }
  // drift smoke, boost flames, skid marks
  if (k.drifting && speed > 150) {
    k.driftSmoke -= dt;
    if (k.driftSmoke <= 0) {
      k.driftSmoke = 0.03;
      spawnParticle(k.x - nfx * 16, k.y - nfy * 16, -k.vx * 0.15, -k.vy * 0.15, 0.55, 9, 'rgba(240,240,240,.55)');
      game.skidMarks.push({ x: k.x, y: k.y, a: k.angle, life: 6 });
      if (game.skidMarks.length > 700) game.skidMarks.splice(0, 80);
    }
  }
  if (boosting && speed > 200 && rng() < 0.75) {
    spawnParticle(k.x - nfx * 22, k.y - nfy * 22, -nfx * 190, -nfy * 190, 0.3, 8,
      k.starTime > 0 ? 'rgba(255,209,102,.9)' : 'rgba(96,165,250,.85)');
  }
}

function spawnParticle(x, y, vx, vy, life, r, color) {
  game.particles.push({ x, y, vx, vy, life, maxLife: life, r, color });
  if (game.particles.length > 420) game.particles.splice(0, 60);
}

// ---------------------------------------------------------------------- AI
// Rivals aim at a point up the racing line, offset by a personal wander,
// brake for curvature ahead, drift the fast bends, steer around bananas
// and recover by reversing when stuck against the scenery.
function aiInput(k, dt) {
  const lookAhead = 190 + Math.hypot(k.vx, k.vy) * 0.55;
  k.aiWander += dt * 0.35;
  let targetLat = k.aiOffset + Math.sin(k.aiWander) * 26;
  const curve = curvatureAt(k.s + 120, 300);
  targetLat += clamp(-curve * 90, -34, 34);   // swing wide, cut the apex
  // dodge bananas and shells sitting on the line ahead
  for (const b of game.bananas) {
    const dx = b.x - k.x, dy = b.y - k.y;
    const ahead = dx * Math.cos(k.angle) + dy * Math.sin(k.angle);
    const side = -dx * Math.sin(k.angle) + dy * Math.cos(k.angle);
    if (ahead > 30 && ahead < 230 && Math.abs(side) < 46) targetLat += side > 0 ? -58 : 58;
  }
  targetLat = clamp(targetLat, -58, 58);
  const tp = trackPoint(k.s + lookAhead, targetLat);
  const want = Math.atan2(tp.y - k.y, tp.x - k.x);
  const diff = angWrap(want - k.angle);
  const steer = clamp(diff * 2.4, -1, 1);
  const speed = Math.hypot(k.vx, k.vy);
  const bend = Math.abs(curvatureAt(k.s + 160, 340));
  const cornerSpeed = TOP_SPEED * clamp(1.12 - bend * 1.05, 0.42, 1) * k.aiSkill;
  const gas = speed < cornerSpeed + 40;
  const brake = speed > cornerSpeed + 95;
  const drift = bend > 0.34 && speed > 265 && Math.abs(steer) > 0.45;
  // stuck recovery: barely moving while trying to go -> reverse and turn
  if (speed < 26 && game.state === 'racing') k.stuckTime += dt; else k.stuckTime = 0;
  if (k.stuckTime > 1.1) {
    return { gas: false, brake: true, steer: steer > 0 ? -1 : 1, drift: false };
  }
  // items: shells at whoever is ahead, bananas when hunted, boost on straights
  k.aiItemTimer -= dt * DIFFS[game.diff].itemRate;
  if (k.item && k.aiItemTimer <= 0) {
    const ahead = game.karts.some((o) => o !== k && o.progress > k.progress && o.progress - k.progress < 700);
    const hunted = game.karts.some((o) => o !== k && o.progress < k.progress && k.progress - o.progress < 420);
    if ((k.item === 'shell' && ahead) || (k.item === 'banana' && hunted) ||
        k.item === 'mushroom' || k.item === 'star') {
      useItem(k);
      k.aiItemTimer = 3 + rng() * 5;
    } else {
      k.aiItemTimer = 0.8;
    }
  }
  return { gas, brake, steer, drift };
}

// ------------------------------------------------------------------- items
// Item boxes roll with catch-up weighting: leaders mostly get bananas,
// the back of the pack rolls shells, mushrooms and stars.
function rollItem(k) {
  const back = (k.place - 1) / 7;               // 0 leader .. 1 last
  const table = [
    ['banana', 0.62 - back * 0.42],
    ['mushroom', 0.2 + back * 0.14],
    ['shell', 0.12 + back * 0.2],
    ['star', 0.06 + back * 0.18],
  ];
  let r = rng(), acc = 0;
  for (const [name, w] of table) { acc += w; if (r <= acc) return name; }
  return 'banana';
}
function useItem(k) {
  if (!k || !k.item || game.state !== 'racing' || k.spinTime > 0) return;
  const item = k.item;
  k.item = null;
  k.itemCooldown = 0.6;
  const fx = Math.cos(k.angle), fy = Math.sin(k.angle);
  if (item === 'mushroom') {
    k.boostTime = Math.max(k.boostTime, 1.5);
    if (k.isPlayer) { AudioBox.boost(); toast('🍄 Mushroom boost!'); }
  } else if (item === 'star') {
    k.starTime = 6;
    if (k.isPlayer) { AudioBox.lapJingle(true); toast('⭐ Star power — untouchable!'); }
  } else if (item === 'banana') {
    game.bananas.push({ x: k.x - fx * 34, y: k.y - fy * 34, owner: k, arm: 0.7 });
    if (k.isPlayer) toast('🍌 Banana dropped!');
  } else if (item === 'shell') {
    // target: nearest kart ahead in progress
    let target = null, best = Infinity;
    for (const o of game.karts) {
      if (o === k || o.finished) continue;
      const d = o.progress - k.progress;
      if (d > 0 && d < best) { best = d; target = o; }
    }
    game.shells.push({
      x: k.x + fx * 34, y: k.y + fy * 34,
      vx: fx * 560 + k.vx * 0.4, vy: fy * 560 + k.vy * 0.4,
      owner: k, target, life: 7, s: k.s, sampleIdx: k.sampleIdx,
    });
    if (k.isPlayer) { AudioBox.shellFire(); toast('🐚 Shell away!'); }
  }
  if (k.isPlayer) refreshItemSlot();
}
function spinKart(k, cause) {
  if (k.starTime > 0 || k.spinTime > 0) return false;
  k.spinTime = 1.15;
  k.spinDir = rng() > 0.5 ? 1 : -1;
  k.drifting = false; k.driftCharge = 0;
  for (let i = 0; i < 12; i++) {
    spawnParticle(k.x, k.y, (rng() - 0.5) * 260, (rng() - 0.5) * 260, 0.5, 6, 'rgba(255,209,102,.9)');
  }
  if (k.isPlayer) {
    AudioBox.spinOut(); game.shake = 9;
    toast(cause === 'banana' ? '🍌 Banana! You spun out!' : '🐚 Shell hit! You spun out!');
  } else if (cause === 'shell') {
    toast(`🐚 ${k.def.name} got shelled!`);
  }
  return true;
}
function stepItems(dt) {
  for (const box of game.itemBoxes) {
    box.spin += dt * 2.4;
    if (!box.active) {
      box.respawn -= dt;
      if (box.respawn <= 0) box.active = true;
      continue;
    }
    for (const k of game.karts) {
      if (k.item || k.itemCooldown > 0 || k.finished) continue;
      if (Math.hypot(k.x - box.x, k.y - box.y) < 40) {
        box.active = false; box.respawn = 6;
        k.item = rollItem(k);
        if (k.isPlayer) {
          AudioBox.pickup();
          toast(`${ITEM_DEFS[k.item].icon} ${ITEM_DEFS[k.item].label} — Space to use`);
          refreshItemSlot();
        }
        break;
      }
    }
  }
  game.bananas = game.bananas.filter((b) => {
    if (b.arm > 0) b.arm -= dt;
    for (const k of game.karts) {
      if (b.arm > 0 && k === b.owner) continue;
      if (Math.hypot(k.x - b.x, k.y - b.y) < 30) {
        if (k.starTime > 0) return false;
        return !spinKart(k, 'banana');
      }
    }
    return true;
  });
  game.shells = game.shells.filter((sh) => {
    sh.life -= dt;
    if (sh.life <= 0) return false;
    if (sh.target && !sh.target.finished) {
      const want = Math.atan2(sh.target.y - sh.y, sh.target.x - sh.x);
      const cur = Math.atan2(sh.vy, sh.vx);
      const turn = clamp(angWrap(want - cur), -2.6 * dt, 2.6 * dt);
      const sp = Math.min(640, Math.hypot(sh.vx, sh.vy) + 240 * dt);
      sh.vx = Math.cos(cur + turn) * sp;
      sh.vy = Math.sin(cur + turn) * sp;
    }
    sh.x += sh.vx * dt; sh.y += sh.vy * dt;
    if (rng() < 0.6) spawnParticle(sh.x, sh.y, 0, 0, 0.32, 5, 'rgba(167,243,208,.8)');
    for (const k of game.karts) {
      if (k === sh.owner) continue;
      if (Math.hypot(k.x - sh.x, k.y - sh.y) < 34) {
        if (k.starTime > 0) return false;
        spinKart(k, 'shell');
        return false;
      }
    }
    return true;
  });
  // kart-to-kart bumps: gentle separation, star karts shove rivals aside
  for (let i = 0; i < game.karts.length; i++) {
    for (let j = i + 1; j < game.karts.length; j++) {
      const a = game.karts[i], b = game.karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.01 && d < 44) {
        const push = (44 - d) / 2, ux = dx / d, uy = dy / d;
        a.x -= ux * push; a.y -= uy * push;
        b.x += ux * push; b.y += uy * push;
        if (a.starTime > 0 && b.starTime <= 0) spinKart(b, 'star');
        if (b.starTime > 0 && a.starTime <= 0) spinKart(a, 'star');
        if ((a.isPlayer || b.isPlayer) && Math.abs(a.vx - b.vx) + Math.abs(a.vy - b.vy) > 240) {
          AudioBox.bonk(); game.shake = Math.max(game.shake, 4);
        }
      }
    }
  }
}
function updatePlaces() {
  const sorted = [...game.karts].sort((a, b) =>
    (b.finished - a.finished) || (b.progress - a.progress));
  sorted.forEach((k, i) => { k.place = i + 1; });
  return sorted;
}

// ---------------------------------------------------------------- rendering
function resize() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
}
addEventListener('resize', resize);
resize();

function ribbon(width, style) {
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const p = center[i % SAMPLES];
    const x = p.x + p.nx * width / 2, y = p.y + p.ny * width / 2;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  for (let i = SAMPLES; i >= 0; i--) {
    const p = center[i % SAMPLES];
    ctx.lineTo(p.x - p.nx * width / 2, p.y - p.ny * width / 2);
  }
  ctx.closePath();
  ctx.fillStyle = style;
  ctx.fill();
}
function drawWorld(now) {
  // grass base with mowed patches
  ctx.fillStyle = '#79b84a';
  ctx.fillRect(bounds.minX - 600, bounds.minY - 600,
    bounds.maxX - bounds.minX + 1200, bounds.maxY - bounds.minY + 1200);
  for (const g of grassPatches) {
    ctx.fillStyle = g.dark ? 'rgba(46,110,40,.20)' : 'rgba(190,230,130,.16)';
    ctx.beginPath(); ctx.ellipse(g.x, g.y, g.r, g.r * 0.62, 0.4, 0, TAU); ctx.fill();
  }
  // pond with sparkle
  ctx.fillStyle = '#4aa3df';
  ctx.beginPath(); ctx.ellipse(POND.x, POND.y, POND.rx, POND.ry, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#7cc4f0';
  ctx.beginPath(); ctx.ellipse(POND.x - 40, POND.y - 30, POND.rx * 0.72, POND.ry * 0.66, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  for (let i = 0; i < 14; i++) {
    const a = i * 2.399 + now * 0.0004;
    const rr = 0.35 + (i % 5) * 0.13;
    ctx.beginPath();
    ctx.ellipse(POND.x + Math.cos(a) * POND.rx * rr, POND.y + Math.sin(a) * POND.ry * rr, 16, 4, a, 0, TAU);
    ctx.fill();
  }
  // curbs, then asphalt, then centre dashes
  ribbon(TRACK_W + 26, '#e63946');
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 2) {
    const p = center[i % SAMPLES];
    const x = p.x + p.nx * (TRACK_W / 2 + 13), y = p.y + p.ny * (TRACK_W / 2 + 13);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  for (let i = SAMPLES; i >= 0; i -= 2) {
    const p = center[i % SAMPLES];
    ctx.lineTo(p.x - p.nx * (TRACK_W / 2 + 13), p.y - p.ny * (TRACK_W / 2 + 13));
  }
  ctx.closePath(); ctx.clip();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 26; ctx.setLineDash([46, 46]);
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const p = center[i % SAMPLES];
    const x = p.x + p.nx * (TRACK_W / 2 + 13), y = p.y + p.ny * (TRACK_W / 2 + 13);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const p = center[i % SAMPLES];
    const x = p.x - p.nx * (TRACK_W / 2 + 13), y = p.y - p.ny * (TRACK_W / 2 + 13);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
  ctx.setLineDash([]);
  ribbon(TRACK_W, '#4b5563');
  ribbon(TRACK_W - 10, '#565f6e');
  ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 5; ctx.setLineDash([34, 40]);
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const p = center[i % SAMPLES];
    if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  // skid marks under everything that moves
  for (const m of game.skidMarks) {
    ctx.save();
    ctx.translate(m.x, m.y); ctx.rotate(m.a);
    ctx.fillStyle = `rgba(20,20,24,${0.34 * clamp(m.life / 6, 0, 1)})`;
    ctx.fillRect(-14, -17, 26, 6);
    ctx.fillRect(-14, 11, 26, 6);
    ctx.restore();
  }
  // boost pads: glowing chevrons
  for (const padS of BOOST_PADS) {
    const p = trackPoint(padS, 0);
    ctx.save();
    ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.ty, p.tx));
    const pulse = 0.75 + Math.sin(now * 0.008) * 0.25;
    ctx.fillStyle = `rgba(56,189,248,${0.5 * pulse})`;
    ctx.fillRect(-42, -52, 84, 104);
    ctx.fillStyle = `rgba(224,242,254,${0.95 * pulse})`;
    for (const off of [-26, 2, 30]) {
      ctx.beginPath();
      ctx.moveTo(off - 12, -38); ctx.lineTo(off + 14, 0); ctx.lineTo(off - 12, 38);
      ctx.lineTo(off - 24, 38); ctx.lineTo(off + 2, 0); ctx.lineTo(off - 24, -38);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  drawStartLine();
  drawGrandstand(now);
  // flowers, tire stacks, trees (sorted so canopies overlap naturally)
  for (const f of flowers) {
    ctx.fillStyle = f.c;
    ctx.beginPath(); ctx.arc(f.x, f.y, 4.2, 0, TAU); ctx.fill();
  }
  for (const t of tireStacks) {
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.ellipse(t.x + 4, t.y + 6, 21, 12, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#22262e';
    ctx.beginPath(); ctx.arc(t.x, t.y, 19, 0, TAU); ctx.fill();
    ctx.fillStyle = t.c;
    ctx.beginPath(); ctx.arc(t.x, t.y, 12.5, 0, TAU); ctx.fill();
    ctx.fillStyle = '#22262e';
    ctx.beginPath(); ctx.arc(t.x, t.y, 6.5, 0, TAU); ctx.fill();
  }
  const sortedTrees = [...trees].sort((a, b) => a.y - b.y);
  for (const t of sortedTrees) {
    ctx.fillStyle = 'rgba(0,0,0,.22)';
    ctx.beginPath(); ctx.ellipse(t.x + 8, t.y + 12, t.r * 0.95, t.r * 0.5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#7a4a21';
    ctx.fillRect(t.x - 4, t.y - 2, 8, 16);
    const greens = ['#2e7d32', '#388e3c', '#43a047', '#1b5e20'];
    ctx.fillStyle = greens[Math.floor(t.hue * 4) % 4];
    ctx.beginPath(); ctx.arc(t.x, t.y - t.r * 0.35, t.r, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    ctx.beginPath(); ctx.arc(t.x - t.r * 0.32, t.y - t.r * 0.62, t.r * 0.52, 0, TAU); ctx.fill();
  }
  // drifting cloud shadows
  ctx.fillStyle = 'rgba(30,50,30,.13)';
  for (let i = 0; i < 5; i++) {
    const cx = bounds.minX + ((now * 0.012 + i * 977) % (bounds.maxX - bounds.minX + 900)) - 450;
    const cy = bounds.minY + ((i * 613) % (bounds.maxY - bounds.minY));
    ctx.beginPath(); ctx.ellipse(cx, cy, 300, 130, 0.3, 0, TAU); ctx.fill();
  }
}
function drawStartLine() {
  const p = trackPoint(0, 0);
  ctx.save();
  ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.ty, p.tx));
  const cell = TRACK_W / 8;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 8; c++) {
      ctx.fillStyle = (r + c) % 2 ? '#15181e' : '#ffffff';
      ctx.fillRect(-cell / 2 + r * cell, -TRACK_W / 2 + c * cell, cell, cell);
    }
  }
  // gantry posts and banner
  ctx.fillStyle = '#374151';
  ctx.fillRect(-7, -TRACK_W / 2 - 42, 14, 42);
  ctx.fillRect(-7, TRACK_W / 2, 14, 42);
  ctx.fillStyle = '#c0392b';
  ctx.fillRect(-16, -TRACK_W / 2 - 58, 32, TRACK_W + 116);
  ctx.fillStyle = '#fff';
  ctx.font = '900 25px Trebuchet MS, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.save(); ctx.rotate(-Math.PI / 2);
  ctx.fillText('★ TURBO TUMBLE GP ★', 0, 0);
  ctx.restore();
  ctx.restore();
}
function drawGrandstand(now) {
  const p = trackPoint(trackLen * 0.965, -(TRACK_W / 2 + 150));
  ctx.save();
  ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.ty, p.tx));
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.fillRect(-128, -38, 268, 92);
  ctx.fillStyle = '#e8eef7'; ctx.fillRect(-140, -52, 280, 92);
  ctx.fillStyle = '#c0392b'; ctx.fillRect(-140, -52, 280, 18);
  const crowd = ['#ffd166', '#4361ee', '#ef476f', '#57cc99', '#f4a261', '#fff'];
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 22; i++) {
      const bob = Math.sin(now * 0.006 + i * 1.7 + row) * 2.4;
      ctx.fillStyle = crowd[(i + row * 3) % crowd.length];
      ctx.beginPath();
      ctx.arc(-126 + i * 12, -22 + row * 15 + bob, 4.6, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}
function drawItemBoxes(now) {
  for (const box of game.itemBoxes) {
    if (!box.active) continue;
    const bob = Math.sin(now * 0.005 + box.spin) * 5;
    ctx.save();
    ctx.translate(box.x, box.y + bob);
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath(); ctx.ellipse(0, 24 - bob, 20, 8, 0, 0, TAU); ctx.fill();
    ctx.rotate(Math.sin(box.spin) * 0.22);
    const grad = ctx.createLinearGradient(-20, -20, 20, 20);
    grad.addColorStop(0, '#ffe29a'); grad.addColorStop(0.5, '#ffb703'); grad.addColorStop(1, '#fb8500');
    ctx.fillStyle = grad;
    ctx.strokeStyle = '#fff3d6'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(-20, -20, 40, 40, 9); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#7c2d12';
    ctx.font = '900 27px Trebuchet MS, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 1);
    ctx.restore();
  }
  for (const b of game.bananas) {
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.font = '30px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🍌', 0, 0);
    ctx.restore();
  }
  for (const sh of game.shells) {
    ctx.save();
    ctx.translate(sh.x, sh.y); ctx.rotate(Math.atan2(sh.vy, sh.vx));
    ctx.fillStyle = '#16a34a';
    ctx.beginPath(); ctx.ellipse(0, 0, 17, 13, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#bbf7d0';
    ctx.beginPath(); ctx.ellipse(2, 0, 10, 7.5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#14532d';
    ctx.beginPath(); ctx.arc(12, 0, 4.5, 0, TAU); ctx.fill();
    ctx.restore();
  }
}
function drawKart(k, now) {
  ctx.save();
  ctx.translate(k.x, k.y);
  ctx.fillStyle = 'rgba(0,0,0,.3)';
  ctx.beginPath(); ctx.ellipse(4, 9, 30, 17, k.angle, 0, TAU); ctx.fill();
  ctx.rotate(k.angle);
  if (k.starTime > 0) {
    ctx.fillStyle = `hsla(${(now * 0.35) % 360}, 95%, 62%, .5)`;
    ctx.beginPath(); ctx.arc(0, 0, 38 + Math.sin(now * 0.02) * 4, 0, TAU); ctx.fill();
  }
  // wheels, fronts steer visually
  ctx.fillStyle = '#15181e';
  const wheel = (x, y, steer) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(steer);
    ctx.beginPath(); ctx.roundRect(-9, -5.5, 18, 11, 4); ctx.fill();
    ctx.fillStyle = '#9ca3af'; ctx.fillRect(-2, -5.5, 4, 11);
    ctx.fillStyle = '#15181e';
    ctx.restore();
  };
  wheel(17, -19, k.steerVis * 0.42); wheel(17, 19, k.steerVis * 0.42);
  wheel(-17, -20, 0); wheel(-17, 20, 0);
  // body: nose, cockpit, spoiler, stripe
  ctx.fillStyle = k.def.body;
  ctx.beginPath();
  ctx.moveTo(30, 0); ctx.lineTo(16, -15); ctx.lineTo(-8, -17);
  ctx.lineTo(-24, -13); ctx.lineTo(-24, 13); ctx.lineTo(-8, 17);
  ctx.lineTo(16, 15); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = k.def.trim;
  ctx.beginPath();
  ctx.moveTo(30, 0); ctx.lineTo(8, -6); ctx.lineTo(-14, -6);
  ctx.lineTo(-14, 6); ctx.lineTo(8, 6); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(15,23,42,.88)';
  ctx.beginPath(); ctx.ellipse(-4, 0, 13, 10.5, 0, 0, TAU); ctx.fill();
  // driver helmet with visor
  ctx.fillStyle = k.def.helmet;
  ctx.beginPath(); ctx.arc(-4, 0, 8.6, 0, TAU); ctx.fill();
  ctx.fillStyle = '#1f2937';
  ctx.beginPath(); ctx.ellipse(1.5, 0, 4.6, 6.4, 0, -1.2, 1.2); ctx.fill();
  ctx.fillStyle = k.def.body;
  ctx.fillRect(-31, -21, 9, 42);
  ctx.fillStyle = k.def.trim;
  ctx.fillRect(-31, -21, 9, 7); ctx.fillRect(-31, 14, 9, 7);
  // exhausts
  ctx.fillStyle = '#6b7280';
  ctx.fillRect(-29, -8, 7, 4.5); ctx.fillRect(-29, 3.5, 7, 4.5);
  ctx.restore();
  // name tag + player marker
  ctx.save();
  ctx.font = '800 13px Trebuchet MS, sans-serif';
  ctx.textAlign = 'center';
  const label = k.isPlayer ? '▼ YOU' : k.def.name;
  ctx.fillStyle = 'rgba(10,16,30,.55)';
  const w = ctx.measureText(label).width + 14;
  ctx.beginPath(); ctx.roundRect(k.x - w / 2, k.y - 52, w, 19, 9); ctx.fill();
  ctx.fillStyle = k.isPlayer ? '#ffd166' : '#fff';
  ctx.fillText(label, k.x, k.y - 38);
  ctx.restore();
}

// ---------------------------------------------------------------------- HUD
const hudEls = ['hudPos', 'standings', 'hudLap', 'itemSlot', 'minimapBox', 'speedo', 'sideBtns'];
function showHud(on) {
  for (const id of hudEls) $(id).classList.toggle('hidden', !on);
  if (on && matchMedia('(pointer: coarse)').matches) $('touch').classList.remove('hidden');
}
function banner(text, small = false) {
  const el = $('banner');
  el.textContent = text;
  el.classList.toggle('small', small);
  el.classList.remove('hidden');
  game.bannerUntil = performance.now() + (small ? 1600 : 1100);
}
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  game.toastUntil = performance.now() + 2100;
}
function refreshItemSlot() {
  const k = player();
  const slot = $('itemSlot');
  if (k && k.item) {
    $('itemIcon').textContent = ITEM_DEFS[k.item].icon;
    $('itemLab').textContent = ITEM_DEFS[k.item].label;
    slot.classList.add('ready');
  } else {
    $('itemIcon').textContent = '·';
    $('itemLab').textContent = 'no item';
    slot.classList.remove('ready');
  }
}
function refreshHud() {
  const k = player();
  if (!k) return;
  const sorted = updatePlaces();
  const ord = ORDINAL[k.place - 1];
  $('posBig').innerHTML = `${k.place}<sup>${ord.slice(1)}</sup>`;
  $('lapNow').textContent = clamp(k.lap, 1, LAPS);
  $('tNow').textContent = fmtTime(game.time);
  $('tLast').textContent = fmtTime(k.lastLap);
  $('tBest').textContent = fmtTime(k.bestLap);
  const speed = Math.hypot(k.vx, k.vy);
  $('kmh').textContent = Math.round(speed * 0.36);
  const charge = k.drifting ? clamp(k.driftCharge / 1.3, 0, 1)
    : (k.boostTime > 0 || k.starTime > 0 ? 1 : 0);
  $('boostFill').style.width = `${Math.round(charge * 100)}%`;
  $('boostLab').textContent = k.starTime > 0 ? '⭐ STAR POWER'
    : k.boostTime > 0 ? '🚀 BOOSTING'
    : k.driftCharge > 1.15 ? '🔥 MEGA BOOST READY'
    : k.drifting ? 'drift charging…' : 'drift boost';
  // live standings with gaps in seconds at current pace
  const leader = sorted[0];
  $('standings').innerHTML = sorted.map((r) => {
    const gap = r === leader ? '—' : `+${Math.max(0, (leader.progress - r.progress) / 360).toFixed(1)}`;
    return `<div class="row${r.isPlayer ? ' me' : ''}"><span>${r.place}</span>` +
      `<span class="dot" style="background:${r.def.body}"></span>` +
      `<span>${r.def.name}</span><span class="gap">${gap}</span></div>`;
  }).join('');
  // wrong-way: facing against the centreline while moving
  const c = center[k.sampleIdx];
  const facing = Math.cos(k.angle) * c.tx + Math.sin(k.angle) * c.ty;
  $('wrongWay').classList.toggle('hidden',
    !(game.state === 'racing' && facing < -0.45 && speed > 90));
  drawMinimap(sorted);
}
function drawMinimap(sorted) {
  const W = mini.width, H = mini.height;
  mctx.clearRect(0, 0, W, H);
  const sx = W / (bounds.maxX - bounds.minX), sy = H / (bounds.maxY - bounds.minY);
  const sc = Math.min(sx, sy) * 0.94;
  const ox = (W - (bounds.maxX - bounds.minX) * sc) / 2 - bounds.minX * sc;
  const oy = (H - (bounds.maxY - bounds.minY) * sc) / 2 - bounds.minY * sc;
  mctx.strokeStyle = 'rgba(255,255,255,.85)';
  mctx.lineWidth = 7; mctx.lineJoin = 'round';
  mctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 6) {
    const p = center[i % SAMPLES];
    const x = p.x * sc + ox, y = p.y * sc + oy;
    if (i === 0) mctx.moveTo(x, y); else mctx.lineTo(x, y);
  }
  mctx.stroke();
  mctx.strokeStyle = '#4b5563'; mctx.lineWidth = 4;
  mctx.stroke();
  for (const k of [...sorted].reverse()) {
    mctx.fillStyle = k.def.body;
    mctx.strokeStyle = k.isPlayer ? '#ffd166' : '#fff';
    mctx.lineWidth = k.isPlayer ? 3 : 1.6;
    mctx.beginPath();
    mctx.arc(k.x * sc + ox, k.y * sc + oy, k.isPlayer ? 6 : 4.6, 0, TAU);
    mctx.fill(); mctx.stroke();
  }
}

// ---------------------------------------------------------------- race flow
function startRace() {
  AudioBox.init();
  resetRace();
  game.state = 'countdown';
  game.countdown = 3.6;
  game.countdownStep = 4;
  $('overlay').classList.add('hidden');
  showHud(true);
  refreshItemSlot();
  refreshHud();
}
function finishRace() {
  game.state = 'finished';
  game.finishedAt = game.time;
  AudioBox.fanfare();
  const k = player();
  const sorted = updatePlaces();
  // projected gaps for rivals still running
  const rows = sorted.map((r) => {
    let t;
    if (r.finished) t = fmtTime(r.finishTime);
    else if (r === k) t = fmtTime(game.time);
    else {
      const remain = LAPS * trackLen - r.progress;
      t = `+${(remain / 355).toFixed(1)}s`;
    }
    return `<tr class="${r.isPlayer ? 'me' : ''}"><td class="pos">${ORDINAL[r.place - 1]}</td>` +
      `<td><span class="dot" style="background:${r.def.body}"></span>${r.def.name}</td>` +
      `<td class="tm">${t}</td></tr>`;
  }).join('');
  $('resultsBody').innerHTML = rows;
  const bestKey = `turbo-tumble-best-${game.diff}`;
  let best = null;
  try {
    const prev = Number(localStorage.getItem(bestKey));
    if (!prev || game.time < prev) localStorage.setItem(bestKey, String(game.time));
    best = Math.min(prev || Infinity, game.time);
  } catch { best = game.time; }
  $('bestLine').textContent =
    `Your time ${fmtTime(game.time)} · best lap ${fmtTime(k.bestLap)} · ` +
    `personal best (${DIFFS[game.diff].label}) ${fmtTime(best)}`;
  $('cardKicker').textContent = `${DIFFS[game.diff].label} · Sunnyvale Circuit · 3 laps`;
  $('trophy').classList.toggle('hidden', k.place > 3);
  $('trophy').textContent = k.place === 1 ? '🏆' : k.place === 2 ? '🥈' : '🥉';
  $('cardTitle').innerHTML = k.place === 1 ? 'You win the<br>Turbo Tumble GP!'
    : `Finished ${ORDINAL[k.place - 1]}`;
  $('cardSub').textContent = k.place === 1 ? 'champion of Sunnyvale Circuit'
    : k.place <= 3 ? 'on the podium — one more run for gold?'
    : 'the banana peel sends its regards';
  $('cardBody').classList.add('hidden');
  $('cardKeys').classList.add('hidden');
  $('resultsWrap').classList.remove('hidden');
  $('startBtn').innerHTML = '🏎️ &nbsp;Race again!';
  $('overlay').classList.remove('hidden');
  banner('🏁 FINISH!');
}
function togglePause() {
  if (game.state === 'racing') {
    game.state = 'paused';
    banner('⏸ PAUSED', true);
    $('pauseBtn').textContent = '▶ Resume';
  } else if (game.state === 'paused') {
    game.state = 'racing';
    $('banner').classList.add('hidden');
    $('pauseBtn').textContent = '⏸ Pause';
  }
}
function toggleMute() {
  AudioBox.init();
  const muted = AudioBox.toggleMute();
  $('muteBtn').textContent = muted ? '🔇 Muted' : '🔊 Sound';
}
$('startBtn').addEventListener('click', startRace);
$('pauseBtn').addEventListener('click', togglePause);
$('muteBtn').addEventListener('click', toggleMute);
$('restartBtn').addEventListener('click', startRace);
document.querySelectorAll('#diffRow button').forEach((btn) => {
  btn.addEventListener('click', () => {
    game.diff = btn.dataset.diff;
    document.querySelectorAll('#diffRow button').forEach((b) =>
      b.classList.toggle('sel', b === btn));
    if (game.state === 'title') { resetRace(); }
  });
});

// ---------------------------------------------------------------- main loop
let lastTs = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  const dt = clamp((ts - lastTs) / 1000 || 0.016, 0, 0.05);
  lastTs = ts;
  step(dt, ts);
  render(ts);
}
function step(dt, now) {
  if (game.state === 'countdown') {
    game.countdown -= dt;
    const stepNow = Math.ceil(game.countdown);
    if (stepNow !== game.countdownStep && stepNow >= 0) {
      game.countdownStep = stepNow;
      if (stepNow > 0) { banner(String(stepNow)); AudioBox.beep(false); }
      else { banner('GO! 🚦'); AudioBox.beep(true); game.state = 'racing'; }
    }
    // revving on the grid: small shake, no movement
    for (const k of game.karts) k.steerVis = Math.sin(now * 0.02 + k.idx) * 0.08;
  }
  if (game.state === 'racing' || game.state === 'finished') {
    if (game.state === 'racing') game.time += dt;
    for (const k of game.karts) {
      const input = k.isPlayer && !game.autopilot
        ? (game.state === 'racing' ? playerInput() : { gas: false, brake: true, steer: 0, drift: false })
        : aiInput(k, dt);
      stepKart(k, input, dt);
    }
    stepItems(dt);
    for (const m of game.skidMarks) m.life -= dt;
    game.skidMarks = game.skidMarks.filter((m) => m.life > 0);
  }
  game.particles = game.particles.filter((p) => {
    p.life -= dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= 0.92; p.vy *= 0.92;
    return p.life > 0;
  });
  if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 26);
  if (game.bannerUntil && now > game.bannerUntil) {
    $('banner').classList.add('hidden');
    game.bannerUntil = 0;
  }
  if (game.toastUntil && now > game.toastUntil) {
    $('toast').classList.add('hidden');
    game.toastUntil = 0;
  }
  const k = player();
  if (k) {
    const speed = Math.hypot(k.vx, k.vy);
    AudioBox.setEngine(clamp(speed / (TOP_SPEED * 1.4), 0, 1),
      k.drifting, game.state === 'racing');
    AudioBox.musicTick(dt, game.state === 'racing');
    if (game.state !== 'title') refreshHud();
  }
}
function render(now) {
  const k = player();
  // camera: follow the player, look ahead with velocity, zoom out at speed
  const viewW = canvas.width, viewH = canvas.height;
  let zoom = Math.min(viewW / 1180, viewH / 760);
  if (game.state === 'title') {
    const t = now * 0.000045;
    const p = trackPoint((t % 1) * trackLen, 0);
    game.camX = lerp(game.camX || p.x, p.x, 0.03);
    game.camY = lerp(game.camY || p.y, p.y, 0.03);
    zoom = Math.min(viewW / 1500, viewH / 950);
  } else if (k) {
    const speed = Math.hypot(k.vx, k.vy);
    zoom *= clamp(1.12 - speed / 1500, 0.82, 1.12);
    const tx = k.x + k.vx * 0.42, ty = k.y + k.vy * 0.42;
    const ease = 1 - Math.exp(-4.2 * 0.016);
    game.camX = lerp(game.camX, tx, ease);
    game.camY = lerp(game.camY, ty, ease);
  }
  game.camZoom = lerp(game.camZoom || zoom, zoom, 0.06);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#79b84a';
  ctx.fillRect(0, 0, viewW, viewH);
  const shakeX = game.shake ? (rng() - 0.5) * game.shake : 0;
  const shakeY = game.shake ? (rng() - 0.5) * game.shake : 0;
  ctx.translate(viewW / 2 + shakeX, viewH / 2 + shakeY);
  ctx.scale(game.camZoom, game.camZoom);
  ctx.translate(-game.camX, -game.camY);
  drawWorld(now);
  drawItemBoxes(now);
  for (const p of game.particles) {
    ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  const drawOrder = [...game.karts].sort((a, b) => a.y - b.y);
  for (const kart of drawOrder) drawKart(kart, now);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// --------------------------------------------------------- screenshot scenes
// Deterministic staging for screenshots/: autopilot the whole field for a
// fixed number of steps, then freeze on a readable moment.
function stageShot(kind) {
  game.autopilot = true;
  resetRace();
  $('overlay').classList.add('hidden');
  showHud(true);
  if (kind === 'title') {
    game.state = 'title';
    $('overlay').classList.remove('hidden');
    showHud(false);
    const p = trackPoint(trackLen * 0.02, 0);
    game.camX = p.x; game.camY = p.y;
    // grid behind the card
    render(1200);
    window.__shotReady = true;
    return;
  }
  game.state = 'racing';
  const steps = kind === 'results' ? 60 * 95 : kind === 'drift' ? 60 * 26 : 60 * 34;
  for (let i = 0; i < steps; i++) {
    game.time += 1 / 60;
    for (const k of game.karts) stepKart(k, aiInput(k, 1 / 60), 1 / 60);
    stepItems(1 / 60);
    if (kind !== 'results' && player().finished) break;
  }
  if (kind === 'drift') {
    const k = player();
    k.drifting = true; k.driftDir = 1; k.driftCharge = 1.25; k.boostTime = 0.8;
    k.item = 'shell';
    for (let i = 0; i < 26; i++) {
      spawnParticle(k.x - Math.cos(k.angle) * 18, k.y - Math.sin(k.angle) * 18,
        -k.vx * 0.2, -k.vy * 0.2, 0.6, 10, 'rgba(240,240,240,.55)');
      game.skidMarks.push({ x: k.x - k.vx * i * 0.016, y: k.y - k.vy * i * 0.016, a: k.angle, life: 6 });
    }
    banner('🔥 MEGA BOOST!', true);
  }
  if (kind === 'race') {
    player().item = 'shell';
    banner('🏁 FINAL LAP!', true);
    player().lap = 3;
  }
  refreshItemSlot();
  refreshHud();
  game.camX = player().x + player().vx * 0.42;
  game.camY = player().y + player().vy * 0.42;
  game.camZoom = Math.min(canvas.width / 1180, canvas.height / 760);
  if (kind === 'results') {
    if (!player().finished) {
      player().finished = true; player().finishTime = game.time;
      finishRace();
    }
    game.state = 'finished';
  }
  render(2400);
  window.__shotReady = true;
}

resetRace();
if (SHOT) {
  stageShot(SHOT);
} else {
  requestAnimationFrame(frame);
}
