// Turbo Tumble Kart GP — a complete top-down kart racer in one file.
// Eight karts, three laps, drift-boosts, item boxes (mushroom / banana /
// shell / star), AI rivals with rubber-banding, minimap, live standings,
// synthesized WebAudio (engine, skids, pickups, a little race tune) and
// hand-drawn canvas art. No assets, no network, no libraries.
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
// Sunnyvale Circuit: a long start straight, a sweeping right, an S-bend,
// a tight hairpin around the pond, then a fast kink home. Control points
// are joined with a closed Catmull-Rom spline and resampled evenly.
const CONTROL = [
  [420, 1560], [1150, 1600], [1850, 1560], [2280, 1320], [2320, 920],
  [2050, 640], [1620, 700], [1380, 460], [1080, 520], [900, 300],
  [560, 320], [380, 620], [620, 900], [420, 1180],
];
const TRACK_W = 168;                 // asphalt width in world units
const SAMPLES = 900;
const center = [];                   // {x,y,tx,ty,nx,ny,s} per sample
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
  // resample evenly by arc length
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

// point at arc-length s (wraps), lateral offset off the centreline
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
// nearest centreline sample near a hint index (window search, karts move
// continuously so the true nearest is always inside the window)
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
function distToTrack(x, y) {          // full search, scenery placement only
  let best = Infinity;
  for (let i = 0; i < SAMPLES; i += 3) {
    const dx = center[i].x - x, dy = center[i].y - y;
    best = Math.min(best, dx * dx + dy * dy);
  }
  return Math.sqrt(best);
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
  // tire stacks guard the outside of the sharpest corners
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
// Everything is synthesized: engine hum, skid noise, item jingles, the
// countdown, a fanfare, and a chirpy bass+arp loop while racing.
const AudioBox = {
  ac: null, master: null, muted: false, engineOsc: null, engineGain: null,
  skidGain: null, musicTimer: 0, musicStep: 0,
  init() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ac = new AC();
    this.master = this.ac.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(this.ac.destination);
    // engine: two detuned saws through a lowpass, pitch follows speed
    const lp = this.ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    this.engineGain = this.ac.createGain(); this.engineGain.gain.value = 0;
    this.engineOsc = this.ac.createOscillator(); this.engineOsc.type = 'sawtooth';
    const sub = this.ac.createOscillator(); sub.type = 'square';
    const subGain = this.ac.createGain(); subGain.gain.value = 0.5;
    this.engineOsc.connect(lp); sub.connect(subGain); subGain.connect(lp);
    lp.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc.start(); sub.start(); this.engineSub = sub;
    // skid: looped filtered noise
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
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
}
bindTouch('tLeft', 'left'); bindTouch('tRight', 'right');
bindTouch('tGas', 'gas'); bindTouch('tBrake', 'brake');
bindTouch('tDrift', 'drift'); bindTouch('tItem', 'item', () => useItem(player()));
if ('ontouchstart' in window || navigator.maxTouchPoints > 0) $('touch').dataset.available = '1';

function playerControls() {
  return {
    gas: keys.ArrowUp || keys.KeyW || touch.gas,
    brake: keys.ArrowDown || keys.KeyS || touch.brake,
    left: keys.ArrowLeft || keys.KeyA || touch.left,
    right: keys.ArrowRight || keys.KeyD || touch.right,
    drift: keys.ShiftLeft || keys.ShiftRight || touch.drift,
  };
}

// -------------------------------------------------------------------- items
function rollItem(kart) {
  // catch-up weighting: leaders get bananas, tail-enders get the good stuff
  const r = rng();
  const back = (kart.place - 1) / 7;               // 0 leading … 1 last
  if (r < 0.34 - back * 0.18) return 'banana';
  if (r < 0.62) return 'shell';
  if (r < 0.62 + 0.16 + back * 0.14) return 'mushroom';
  return 'star';
}
function useItem(kart) {
  if (!kart || !kart.item || game.state !== 'racing' || kart.spinTime > 0) return;
  const item = kart.item;
  kart.item = null;
  const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
  if (item === 'mushroom') {
    kart.boostTime = Math.max(kart.boostTime, 1.15);
    if (kart.isPlayer) { AudioBox.boost(); toast('🍄 Mushroom boost!'); }
    burst(kart.x, kart.y, '#ffd166', 14, 130);
  } else if (item === 'banana') {
    game.bananas.push({ x: kart.x - fx * 34, y: kart.y - fy * 34, owner: kart.idx, age: 0, wobble: rng() * TAU });
    if (kart.isPlayer) toast('🍌 Banana dropped!');
  } else if (item === 'shell') {
    // target the nearest racer ahead of the shooter
    let target = null, bestGap = Infinity;
    for (const other of game.karts) {
      if (other === kart || other.finished) continue;
      const gap = other.progress - kart.progress;
      if (gap > 0 && gap < bestGap) { bestGap = gap; target = other; }
    }
    game.shells.push({
      x: kart.x + fx * 36, y: kart.y + fy * 36,
      vx: fx * 560 + kart.vx * 0.4, vy: fy * 560 + kart.vy * 0.4,
      owner: kart.idx, target, age: 0, spin: 0,
    });
    if (kart.isPlayer) { AudioBox.shellFire(); toast(target ? `🐚 Shell away — after ${target.def.name}!` : '🐚 Shell away!'); }
  } else if (item === 'star') {
    kart.starTime = 6;
    kart.boostTime = Math.max(kart.boostTime, 1.4);
    if (kart.isPlayer) { AudioBox.lapJingle(true); toast('⭐ STAR POWER — ram them!'); }
    burst(kart.x, kart.y, '#ffe45e', 22, 170);
  }
  if (kart.isPlayer) refreshItemSlot();
}
function spinOut(kart, cause) {
  if (kart.starTime > 0 || kart.spinTime > 0 || kart.finished) return;
  kart.spinTime = 1.25;
  kart.spinDir = rng() > 0.5 ? 1 : -1;
  kart.drifting = false; kart.driftCharge = 0;
  burst(kart.x, kart.y, '#ffffff', 16, 150);
  if (kart.isPlayer) {
    AudioBox.spinOut(); game.shake = 9;
    toast(cause === 'banana' ? '🍌 Banana! You spun out!' : '🐚 Shell hit! You spun out!');
  } else if (Math.hypot(kart.x - player().x, kart.y - player().y) < 520) {
    AudioBox.bonk();
  }
}
function burst(x, y, color, count, speed) {
  for (let i = 0; i < count; i++) {
    const a = rng() * TAU, v = speed * (0.35 + rng() * 0.85);
    game.particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      life: 0.45 + rng() * 0.5, age: 0, r: 3 + rng() * 5, color,
    });
  }
}

// ------------------------------------------------------------------ physics
const TOP_SPEED = 452;
function driveKart(kart, ctl, dt) {
  const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
  let fSpeed = kart.vx * fx + kart.vy * fy;          // forward speed
  let lSpeed = -kart.vx * fy + kart.vy * fx;         // lateral (slide) speed
  const boosting = kart.boostTime > 0 || kart.starTime > 0;
  let top = TOP_SPEED * (kart.isPlayer ? 1 : DIFFS[game.diff].aiTop * kart.aiSkill);
  if (boosting) top = 585;
  if (kart.offTrack && !boosting) top = Math.min(top, 205);   // grass drag
  if (kart.spinTime > 0) top = 0;

  // --- steering & drift state
  const steer = (ctl.right ? 1 : 0) - (ctl.left ? 1 : 0);
  kart.steerVis = lerp(kart.steerVis, steer, Math.min(1, dt * 12));
  const speedFrac = clamp(Math.abs(fSpeed) / TOP_SPEED, 0, 1);
  if (ctl.drift && steer !== 0 && fSpeed > 215 && kart.spinTime <= 0) {
    if (!kart.drifting) { kart.drifting = true; kart.driftDir = steer; kart.driftCharge = 0; }
  }
  if (kart.drifting) {
    if (!ctl.drift || fSpeed < 130 || kart.spinTime > 0) {
      // release: charged drift pays out as a boost
      if (kart.driftCharge > 0.55 && kart.spinTime <= 0) {
        kart.boostTime = Math.max(kart.boostTime, 0.55 + kart.driftCharge * 0.75);
        if (kart.isPlayer) { AudioBox.boost(); toast(kart.driftCharge > 1.25 ? '🔥 MEGA drift boost!' : '💨 Drift boost!'); }
        burst(kart.x - fx * 26, kart.y - fy * 26, '#7dd3fc', 12, 120);
      }
      kart.drifting = false; kart.driftCharge = 0;
    } else {
      kart.driftCharge = Math.min(1.6, kart.driftCharge + dt * (steer === kart.driftDir ? 1.15 : 0.45));
    }
  }
  const turnRate = (kart.drifting ? 2.55 : 1.92) * clamp(speedFrac * 1.7, 0, 1) *
    (fSpeed < 0 ? -1 : 1);
  if (kart.spinTime > 0) kart.angle += kart.spinDir * 9.5 * dt;
  else kart.angle += steer * turnRate * dt;

  // --- throttle / brake
  if (kart.spinTime <= 0) {
    if (ctl.gas) fSpeed += (boosting ? 430 : 315) * dt * clamp(1 - fSpeed / (top * 1.12), 0.12, 1);
    else if (ctl.brake) fSpeed -= (fSpeed > 30 ? 460 : 190) * dt;
  }
  // drag toward top speed / rolling resistance
  if (fSpeed > top) fSpeed = Math.max(top, fSpeed - 340 * dt);
  if (!ctl.gas && !ctl.brake) fSpeed -= fSpeed * 0.55 * dt;
  if (kart.offTrack && !boosting) fSpeed -= fSpeed * 0.9 * dt;
  fSpeed = clamp(fSpeed, -150, 640);

  // --- grip: kill lateral slide (much less while drifting = the slide)
  const grip = kart.drifting ? 2.1 : 9.5;
  lSpeed -= lSpeed * Math.min(1, grip * dt);
  if (kart.drifting) lSpeed += kart.driftDir * 150 * dt;    // kick the tail out

  const nfx = Math.cos(kart.angle), nfy = Math.sin(kart.angle);
  kart.vx = nfx * fSpeed - nfy * lSpeed;
  kart.vy = nfy * fSpeed + nfx * lSpeed;
  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  kart.wheelSpin += fSpeed * dt * 0.09;
  kart.fSpeed = fSpeed; kart.lSpeed = lSpeed;

  // drift smoke + skid marks
  if (kart.drifting && Math.abs(lSpeed) > 40) {
    kart.driftSmoke -= dt;
    if (kart.driftSmoke <= 0) {
      kart.driftSmoke = 0.028;
      const bx = kart.x - nfx * 24, by = kart.y - nfy * 24;
      game.particles.push({
        x: bx + (rng() - 0.5) * 16, y: by + (rng() - 0.5) * 16,
        vx: -kart.vx * 0.12, vy: -kart.vy * 0.12,
        life: 0.55 + rng() * 0.4, age: 0, r: 7 + rng() * 8,
        color: kart.driftCharge > 1.1 ? 'rgba(244,114,182,.55)' :
               kart.driftCharge > 0.55 ? 'rgba(125,211,252,.55)' : 'rgba(255,255,255,.5)',
        smoke: true,
      });
      game.skidMarks.push({ x: bx, y: by, a: kart.angle, age: 0 });
      if (game.skidMarks.length > 700) game.skidMarks.shift();
    }
  }
  if (boosting && fSpeed > 300 && rng() > 0.35) {
    game.particles.push({
      x: kart.x - nfx * 30, y: kart.y - nfy * 30,
      vx: -nfx * 190 + (rng() - 0.5) * 60, vy: -nfy * 190 + (rng() - 0.5) * 60,
      life: 0.3, age: 0, r: 8 + rng() * 7,
      color: kart.starTime > 0 ? '#ffe45e' : '#fb923c', smoke: true,
    });
  }
  if (kart.starTime > 0 && rng() > 0.4) {
    game.particles.push({
      x: kart.x + (rng() - 0.5) * 44, y: kart.y + (rng() - 0.5) * 44,
      vx: 0, vy: -46, life: 0.6, age: 0, r: 4 + rng() * 4, color: '#fff7ae',
    });
  }
}

// progress / lap bookkeeping from the nearest centreline sample
function updateProgress(kart) {
  const near = nearestSample(kart.x, kart.y, kart.sampleIdx);
  kart.sampleIdx = near.idx;
  const sample = center[near.idx];
  kart.offTrack = near.dist > TRACK_W / 2 + 6;
  kart.lateral = (kart.x - sample.x) * sample.nx + (kart.y - sample.y) * sample.ny;
  let delta = sample.s - kart.s;
  if (delta > trackLen / 2) delta -= trackLen;
  if (delta < -trackLen / 2) delta += trackLen;
  // ignore impossible jumps (track folding back near itself)
  if (Math.abs(delta) < 260) kart.progress += delta;
  kart.s = sample.s;
  const lapNow = clamp(Math.floor(kart.progress / trackLen) + 1, 1, LAPS);
  if (game.state === 'racing' && lapNow > kart.lap && !kart.finished) {
    const lapTime = game.time - kart.lapStart;
    kart.lastLap = lapTime;
    if (!kart.bestLap || lapTime < kart.bestLap) kart.bestLap = lapTime;
    kart.lapStart = game.time;
    if (kart.isPlayer) {
      if (lapNow === LAPS) { banner('FINAL LAP!', true); AudioBox.lapJingle(true); }
      else { banner(`LAP ${lapNow}`, true); AudioBox.lapJingle(false); }
    }
  }
  kart.lap = lapNow;
  if (game.state === 'racing' && !kart.finished && kart.progress >= LAPS * trackLen) {
    kart.finished = true;
    kart.finishTime = game.time;
    if (kart.isPlayer) finishRace();
  }
}
function updatePlaces() {
  const sorted = [...game.karts].sort((a, b) =>
    (a.finishTime ?? Infinity) - (b.finishTime ?? Infinity) || b.progress - a.progress);
  sorted.forEach((k, i) => { k.place = i + 1; });
  return sorted;
}

// ----------------------------------------------------------------------- AI
function aiControls(kart, dt) {
  const diff = DIFFS[game.diff];
  kart.aiWander += dt * 0.35;
  // aim at a point ahead on the racing line; further ahead when faster
  const speed = Math.hypot(kart.vx, kart.vy);
  const lookAhead = 120 + speed * 0.52;
  let targetLat = kart.aiOffset + Math.sin(kart.aiWander) * 22;
  // dodge bananas sitting on the line ahead
  for (const b of game.bananas) {
    const dx = b.x - kart.x, dy = b.y - kart.y;
    const ahead = dx * Math.cos(kart.angle) + dy * Math.sin(kart.angle);
    if (ahead > 30 && ahead < 190 && Math.abs(dx * -Math.sin(kart.angle) + dy * Math.cos(kart.angle)) < 46) {
      targetLat += (kart.lateral > 0 ? 58 : -58);
    }
  }
  const target = trackPoint(kart.s + lookAhead, clamp(targetLat, -58, 58));
  const want = Math.atan2(target.y - kart.y, target.x - kart.x);
  const err = angWrap(want - kart.angle);
  // how sharp is the road ahead? brake for the hairpin, not the kink
  const far = trackPoint(kart.s + 330, 0);
  const bend = Math.abs(angWrap(Math.atan2(far.ty, far.tx) - Math.atan2(
    center[kart.sampleIdx].ty, center[kart.sampleIdx].tx)));
  // mild rubber-banding keeps the pack honest but beatable
  const gapToPlayer = player().progress - kart.progress;
  const rubber = clamp(gapToPlayer / 2600, -1, 1) * diff.rubber;
  const ctl = { gas: true, brake: false, left: err < -0.045, right: err > 0.045, drift: false };
  const cornerSpeed = TOP_SPEED * diff.aiTop * kart.aiSkill * (1 + rubber) *
    clamp(1.12 - bend * 0.62, 0.42, 1);
  if (speed > cornerSpeed + 26) { ctl.gas = false; ctl.brake = speed > cornerSpeed + 95; }
  if (Math.abs(err) > 0.62 && speed > 265 && kart.spinTime <= 0) ctl.drift = true;
  if (kart.offTrack) { ctl.drift = false; if (speed > 300) ctl.brake = true; }
  // stuck recovery: reverse out briefly
  if (speed < 26 && game.time > 2 && kart.spinTime <= 0) kart.stuckTime += dt;
  else kart.stuckTime = Math.max(0, kart.stuckTime - dt * 2);
  if (kart.stuckTime > 1.1) {
    ctl.gas = false; ctl.brake = true;
    ctl.left = err > 0; ctl.right = err <= 0;
    if (kart.stuckTime > 1.9) kart.stuckTime = 0;
  }
  // item use: shells when someone is ahead, bananas when chased, boost on straights
  kart.aiItemTimer -= dt;
  if (kart.item && kart.aiItemTimer <= 0 && kart.spinTime <= 0) {
    kart.aiItemTimer = (2.2 + rng() * 3.4) / diff.itemRate;
    const someoneAhead = game.karts.some((o) => o !== kart &&
      o.progress > kart.progress && o.progress - kart.progress < 1500);
    const someoneBehind = game.karts.some((o) => o !== kart &&
      kart.progress > o.progress && kart.progress - o.progress < 620);
    if (kart.item === 'shell' && someoneAhead) useItem(kart);
    else if (kart.item === 'banana' && someoneBehind) useItem(kart);
    else if (kart.item === 'mushroom' && bend < 0.35) useItem(kart);
    else if (kart.item === 'star') useItem(kart);
  }
  return ctl;
}

// ---------------------------------------------------------------- race loop
function stepRace(dt) {
  game.time += dt;
  for (const kart of game.karts) {
    kart.boostTime = Math.max(0, kart.boostTime - dt);
    kart.starTime = Math.max(0, kart.starTime - dt);
    kart.spinTime = Math.max(0, kart.spinTime - dt);
    kart.itemCooldown = Math.max(0, kart.itemCooldown - dt);
    let ctl;
    if (kart.finished) ctl = aiControls(kart, dt);        // victory lap cruise
    else if (kart.isPlayer && !game.autopilot) ctl = playerControls();
    else ctl = aiControls(kart, dt);
    driveKart(kart, ctl, dt);
    updateProgress(kart);
  }
  // kart-vs-kart bumps (star karts bowl everyone over)
  for (let i = 0; i < game.karts.length; i++) {
    for (let j = i + 1; j < game.karts.length; j++) {
      const a = game.karts[i], b = game.karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > 46 * 46 || d2 === 0) continue;
      const d = Math.sqrt(d2), push = (46 - d) / 2;
      const nx = dx / d, ny = dy / d;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) {
        a.vx += nx * rel * 0.55; a.vy += ny * rel * 0.55;
        b.vx -= nx * rel * 0.55; b.vy -= ny * rel * 0.55;
        if ((a.isPlayer || b.isPlayer) && rel < -70) { AudioBox.bonk(); game.shake = Math.max(game.shake, 4); }
      }
      if (a.starTime > 0 && b.starTime <= 0) spinOut(b, 'star');
      if (b.starTime > 0 && a.starTime <= 0) spinOut(a, 'star');
    }
  }
  // item boxes
  for (const box of game.itemBoxes) {
    box.spin += dt * 2.4;
    if (!box.active) {
      box.respawn -= dt;
      if (box.respawn <= 0) box.active = true;
      continue;
    }
    for (const kart of game.karts) {
      if (kart.item || kart.itemCooldown > 0 || kart.finished) continue;
      if (Math.hypot(kart.x - box.x, kart.y - box.y) < 44) {
        kart.item = rollItem(kart);
        kart.itemCooldown = 0.6;
        box.active = false; box.respawn = 5.5;
        burst(box.x, box.y, '#a5f3fc', 10, 110);
        if (kart.isPlayer) {
          AudioBox.pickup(); refreshItemSlot();
          toast(`${ITEM_DEFS[kart.item].icon} ${ITEM_DEFS[kart.item].label} — Space to use!`);
        }
        break;
      }
    }
  }
  // boost pads
  for (const kart of game.karts) {
    if (kart.offTrack || Math.abs(kart.lateral) > 46) continue;
    for (const padS of BOOST_PADS) {
      let d = Math.abs(((kart.s - padS) % trackLen + trackLen) % trackLen);
      d = Math.min(d, trackLen - d);
      if (d < 30 && kart.boostTime < 0.4) {
        kart.boostTime = 0.85;
        if (kart.isPlayer) AudioBox.boost();
      }
    }
  }
  // bananas
  for (const banana of game.bananas) {
    banana.age += dt;
    for (const kart of game.karts) {
      if (banana.age < 0.7 && kart.idx === banana.owner) continue;
      if (Math.hypot(kart.x - banana.x, kart.y - banana.y) < 30) {
        banana.dead = true;
        spinOut(kart, 'banana');
        break;
      }
    }
  }
  game.bananas = game.bananas.filter((b) => !b.dead && b.age < 45);
  // shells home in, bounce off nothing, expire after 7s
  for (const shell of game.shells) {
    shell.age += dt; shell.spin += dt * 14;
    if (shell.target && !shell.target.finished) {
      const want = Math.atan2(shell.target.y - shell.y, shell.target.x - shell.x);
      const now = Math.atan2(shell.vy, shell.vx);
      const turn = clamp(angWrap(want - now), -2.6 * dt, 2.6 * dt);
      const sp = Math.min(660, Math.hypot(shell.vx, shell.vy) + 260 * dt);
      shell.vx = Math.cos(now + turn) * sp;
      shell.vy = Math.sin(now + turn) * sp;
    }
    shell.x += shell.vx * dt; shell.y += shell.vy * dt;
    if (rng() > 0.5) game.particles.push({
      x: shell.x, y: shell.y, vx: 0, vy: 0, life: 0.32, age: 0,
      r: 5, color: 'rgba(134,239,172,.7)', smoke: true,
    });
    for (const kart of game.karts) {
      if (kart.idx === shell.owner && shell.age < 0.8) continue;
      if (Math.hypot(kart.x - shell.x, kart.y - shell.y) < 32) {
        shell.dead = true;
        spinOut(kart, 'shell');
        break;
      }
    }
  }
  game.shells = game.shells.filter((s) => !s.dead && s.age < 7);
  // particles & skid marks age out
  for (const p of game.particles) {
    p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= (1 - dt * 2.2); p.vy *= (1 - dt * 2.2);
  }
  game.particles = game.particles.filter((p) => p.age < p.life);
  for (const m of game.skidMarks) m.age += dt;
  game.skidMarks = game.skidMarks.filter((m) => m.age < 14);
  updatePlaces();
}

// ----------------------------------------------------------------- rendering
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
}
addEventListener('resize', resize);
resize();

function traceTrack(c) {
  c.beginPath();
  for (let i = 0; i <= SAMPLES; i += 2) {
    const p = center[i % SAMPLES];
    if (i === 0) c.moveTo(p.x, p.y); else c.lineTo(p.x, p.y);
  }
  c.closePath();
}
function drawWorld() {
  const W = canvas.width, H = canvas.height;
  const p = player();
  const speed = Math.hypot(p.vx, p.vy);
  const targetZoom = (W / 1180) * clamp(1.06 - speed / 2600, 0.82, 1.06);
  game.camZoom = lerp(game.camZoom, targetZoom, 0.045);
  const lookX = p.x + p.vx * 0.34, lookY = p.y + p.vy * 0.34;
  game.camX = lerp(game.camX, lookX, 0.085);
  game.camY = lerp(game.camY, lookY, 0.085);
  const shakeX = game.shake > 0 ? (rng() - 0.5) * game.shake * 2 : 0;
  const shakeY = game.shake > 0 ? (rng() - 0.5) * game.shake * 2 : 0;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#79b84a';
  ctx.fillRect(0, 0, W, H);
  ctx.translate(W / 2 + shakeX, H / 2 + shakeY);
  ctx.scale(game.camZoom, game.camZoom);
  ctx.translate(-game.camX, -game.camY);
  const viewR = Math.hypot(W, H) / game.camZoom / 2 + 120;
  const inView = (x, y, r = 0) => Math.abs(x - game.camX) < viewR + r && Math.abs(y - game.camY) < viewR + r;

  // mown grass patches + flowers
  for (const g of grassPatches) {
    if (!inView(g.x, g.y, g.r)) continue;
    ctx.fillStyle = g.dark ? 'rgba(46,110,40,.20)' : 'rgba(190,230,130,.16)';
    ctx.beginPath(); ctx.ellipse(g.x, g.y, g.r, g.r * 0.66, g.x * 0.01, 0, TAU); ctx.fill();
  }
  // pond with a sandy rim and sparkle
  ctx.fillStyle = '#e8d8a8';
  ctx.beginPath(); ctx.ellipse(POND.x, POND.y, POND.rx + 22, POND.ry + 22, -0.24, 0, TAU); ctx.fill();
  const pondGrad = ctx.createRadialGradient(POND.x - 70, POND.y - 50, 40, POND.x, POND.y, POND.rx);
  pondGrad.addColorStop(0, '#7dd3fc'); pondGrad.addColorStop(1, '#0284c7');
  ctx.fillStyle = pondGrad;
  ctx.beginPath(); ctx.ellipse(POND.x, POND.y, POND.rx, POND.ry, -0.24, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 4;
  for (let i = 0; i < 5; i++) {
    const a = i * 1.31 + game.time * 0.14;
    ctx.beginPath();
    ctx.ellipse(POND.x + Math.cos(a) * 130, POND.y + Math.sin(a) * 72, 44, 13, -0.24, 0.3, 2.5);
    ctx.stroke();
  }
  for (const f of flowers) {
    if (!inView(f.x, f.y)) continue;
    ctx.fillStyle = f.c;
    ctx.beginPath(); ctx.arc(f.x, f.y, 4.4, 0, TAU); ctx.fill();
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath(); ctx.arc(f.x, f.y, 1.8, 0, TAU); ctx.fill();
  }

  // grandstand + start gantry dressing near the line
  drawGrandstand();
  // curbs: white base, red dashes, then asphalt
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  traceTrack(ctx);
  ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = TRACK_W + 30; ctx.stroke();
  traceTrack(ctx);
  ctx.strokeStyle = '#e63946'; ctx.lineWidth = TRACK_W + 30;
  ctx.setLineDash([52, 52]); ctx.stroke(); ctx.setLineDash([]);
  traceTrack(ctx);
  const asphalt = ctx.createLinearGradient(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY);
  asphalt.addColorStop(0, '#4b5563'); asphalt.addColorStop(0.5, '#565f6e'); asphalt.addColorStop(1, '#454e5c');
  ctx.strokeStyle = asphalt; ctx.lineWidth = TRACK_W; ctx.stroke();
  // worn racing line + centre dashes
  traceTrack(ctx);
  ctx.strokeStyle = 'rgba(20,24,32,.16)'; ctx.lineWidth = TRACK_W * 0.52; ctx.stroke();
  traceTrack(ctx);
  ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 5;
  ctx.setLineDash([34, 46]); ctx.stroke(); ctx.setLineDash([]);

  // skid marks under everything that moves
  ctx.fillStyle = 'rgba(15,18,24,.34)';
  for (const m of game.skidMarks) {
    if (!inView(m.x, m.y)) continue;
    ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(m.a);
    ctx.globalAlpha = clamp(1 - m.age / 14, 0, 1);
    ctx.fillRect(-13, -17, 26, 7); ctx.fillRect(-13, 10, 26, 7);
    ctx.restore();
  }
  ctx.globalAlpha = 1;

  drawStartLine();
  drawBoostPads();
  for (const t of tireStacks) if (inView(t.x, t.y, 40)) drawTireStack(t);
  for (const box of game.itemBoxes) if (box.active && inView(box.x, box.y, 60)) drawItemBox(box);
  for (const b of game.bananas) if (inView(b.x, b.y, 50)) drawBanana(b);
  for (const s of game.shells) drawShell(s);
  // karts sorted so lower ones overlap naturally; player marker on top
  const drawOrder = [...game.karts].sort((a, b) => a.y - b.y);
  for (const kart of drawOrder) drawKart(kart);
  drawPlayerMarker();
  // particles (smoke soft, sparks bright)
  for (const pt of game.particles) {
    const t = 1 - pt.age / pt.life;
    ctx.globalAlpha = pt.smoke ? t * 0.75 : t;
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.r * (pt.smoke ? 1 + (1 - t) * 1.5 : t), 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // trees last: canopies lean over the track edges
  for (const t of trees) if (inView(t.x, t.y, t.r + 30)) drawTree(t);
  drawCloudShadows(W, H);
}

function drawGrandstand() {
  const p = trackPoint(120, -(TRACK_W / 2 + 150));
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.ty, p.tx));
  ctx.fillStyle = 'rgba(0,0,0,.18)';
  ctx.fillRect(-206, -64, 424, 140);
  ctx.fillStyle = '#334155'; ctx.fillRect(-214, -76, 424, 140);
  const crowd = ['#f87171', '#fbbf24', '#60a5fa', '#a7f3d0', '#f9a8d4', '#fff'];
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i < 34; i++) {
      ctx.fillStyle = crowd[(i * 7 + row * 3) % crowd.length];
      const bob = Math.sin(game.time * 5 + i * 1.7 + row) * 2.4;
      ctx.beginPath();
      ctx.arc(-196 + i * 12, -52 + row * 24 + bob, 4.6, 0, TAU);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#e63946'; ctx.fillRect(-224, -96, 444, 22);
  ctx.fillStyle = '#fff'; ctx.font = '900 17px Trebuchet MS, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('★ SUNNYVALE CIRCUIT ★', 0, -80);
  ctx.restore();
  // start gantry posts + banner
  const a = trackPoint(0, -(TRACK_W / 2 + 16)), b = trackPoint(0, TRACK_W / 2 + 16);
  ctx.strokeStyle = '#1f2937'; ctx.lineWidth = 13; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  for (let i = 0; i < 9; i++) {
    const t = (i + 0.5) / 9;
    ctx.fillStyle = i % 2 ? '#111827' : '#f8fafc';
    ctx.beginPath();
    ctx.arc(lerp(a.x, b.x, t), lerp(a.y, b.y, t), 9, 0, TAU);
    ctx.fill();
  }
}
function drawStartLine() {
  const rows = 3, cols = 10, cell = TRACK_W / cols;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = trackPoint((r - 1) * cell, -TRACK_W / 2 + (c + 0.5) * cell);
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.ty, p.tx));
      ctx.fillStyle = (r + c) % 2 ? '#111827' : '#f8fafc';
      ctx.fillRect(-cell / 2, -cell / 2, cell, cell);
      ctx.restore();
    }
  }
}
function drawBoostPads() {
  for (const padS of BOOST_PADS) {
    const p = trackPoint(padS, 0);
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.ty, p.tx));
    const pulse = 0.72 + Math.sin(game.time * 7) * 0.28;
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = `rgba(56,189,248,${pulse - i * 0.2})`;
      ctx.beginPath();
      const x = -34 + i * 30;
      ctx.moveTo(x, -42); ctx.lineTo(x + 24, 0); ctx.lineTo(x, 42);
      ctx.lineTo(x + 12, 0); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
}
function drawTireStack(t) {
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  ctx.beginPath(); ctx.ellipse(t.x + 4, t.y + 7, 21, 15, 0, 0, TAU); ctx.fill();
  for (const [dx, dy] of [[-11, 6], [11, 6], [0, -9]]) {
    ctx.fillStyle = '#1f2937';
    ctx.beginPath(); ctx.arc(t.x + dx, t.y + dy, 14, 0, TAU); ctx.fill();
    ctx.fillStyle = t.c;
    ctx.beginPath(); ctx.arc(t.x + dx, t.y + dy, 8.5, 0, TAU); ctx.fill();
    ctx.fillStyle = '#374151';
    ctx.beginPath(); ctx.arc(t.x + dx, t.y + dy, 4, 0, TAU); ctx.fill();
  }
}
function drawTree(t) {
  ctx.fillStyle = 'rgba(20,60,25,.28)';
  ctx.beginPath(); ctx.ellipse(t.x + t.r * 0.45, t.y + t.r * 0.55, t.r * 1.05, t.r * 0.62, 0.5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#7c4a21';
  ctx.beginPath(); ctx.arc(t.x, t.y, t.r * 0.2, 0, TAU); ctx.fill();
  const greens = ['#2f7d32', '#388e3c', '#43a047', '#66bb6a'];
  for (let i = 0; i < 5; i++) {
    const a = i * 1.256 + t.hue * 4;
    const rr = t.r * (i === 0 ? 0.78 : 0.52);
    ctx.fillStyle = greens[(i + Math.floor(t.hue * 4)) % 4];
    ctx.beginPath();
    ctx.arc(t.x + Math.cos(a) * t.r * 0.38, t.y + Math.sin(a) * t.r * 0.38 - 3, rr, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,220,.16)';
  ctx.beginPath(); ctx.arc(t.x - t.r * 0.3, t.y - t.r * 0.42, t.r * 0.4, 0, TAU); ctx.fill();
}
function drawItemBox(box) {
  const bob = Math.sin(game.time * 3.4 + box.spin) * 4;
  ctx.save(); ctx.translate(box.x, box.y + bob);
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.beginPath(); ctx.ellipse(0, 20 - bob, 19, 7, 0, 0, TAU); ctx.fill();
  ctx.rotate(Math.sin(box.spin) * 0.34);
  const g = ctx.createLinearGradient(-19, -19, 19, 19);
  g.addColorStop(0, '#a5f3fc'); g.addColorStop(0.5, '#38bdf8'); g.addColorStop(1, '#818cf8');
  ctx.fillStyle = g;
  ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(-19, -19, 38, 38, 9); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = '900 27px Trebuchet MS, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, 2);
  ctx.restore();
}
function drawBanana(b) {
  ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(Math.sin(b.wobble) * 0.5);
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.beginPath(); ctx.ellipse(2, 6, 15, 6, 0, 0, TAU); ctx.fill();
  ctx.font = '30px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('🍌', 0, 0);
  ctx.restore();
}
function drawShell(s) {
  ctx.save(); ctx.translate(s.x, s.y);
  ctx.fillStyle = 'rgba(0,0,0,.28)';
  ctx.beginPath(); ctx.ellipse(2, 7, 16, 7, 0, 0, TAU); ctx.fill();
  ctx.rotate(s.spin);
  ctx.fillStyle = '#16a34a';
  ctx.beginPath(); ctx.arc(0, 0, 16, 0, TAU); ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath(); ctx.arc(0, 0, 10.5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#16a34a';
  ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, TAU); ctx.fill();
  ctx.restore();
}
function drawKart(kart) {
  const { def } = kart;
  ctx.save(); ctx.translate(kart.x, kart.y);
  // soft shadow, offset like a midday sun
  ctx.fillStyle = 'rgba(10,25,15,.32)';
  ctx.beginPath(); ctx.ellipse(6, 10, 30, 19, kart.angle, 0, TAU); ctx.fill();
  ctx.rotate(kart.angle);
  const squash = kart.spinTime > 0 ? 1 + Math.sin(game.time * 26) * 0.06 : 1;
  ctx.scale(1, squash);
  if (kart.starTime > 0) {
    ctx.strokeStyle = `hsla(${(game.time * 320) % 360}, 95%, 65%, .9)`;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.ellipse(0, 0, 38, 27, 0, 0, TAU); ctx.stroke();
  }
  // wheels (front pair steers)
  ctx.fillStyle = '#14181f';
  for (const [wx, wy, front] of [[17, -19, 1], [17, 19, 1], [-17, -20, 0], [-17, 20, 0]]) {
    ctx.save(); ctx.translate(wx, wy);
    if (front) ctx.rotate(kart.steerVis * 0.42);
    ctx.beginPath(); ctx.roundRect(-10, -6, 20, 12, 5); ctx.fill();
    ctx.fillStyle = '#9ca3af';
    ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, TAU); ctx.fill();
    ctx.fillStyle = '#14181f';
    ctx.restore();
  }
  // chassis: nose, side pods, seat, rear wing
  ctx.fillStyle = def.body;
  ctx.beginPath();
  ctx.moveTo(34, 0); ctx.quadraticCurveTo(30, -14, 12, -16);
  ctx.lineTo(-20, -17); ctx.quadraticCurveTo(-30, -16, -30, -7);
  ctx.lineTo(-30, 7); ctx.quadraticCurveTo(-30, 16, -20, 17);
  ctx.lineTo(12, 16); ctx.quadraticCurveTo(30, 14, 34, 0);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = def.trim;
  ctx.beginPath(); ctx.roundRect(6, -7, 24, 14, 6); ctx.fill();          // nose stripe
  ctx.fillStyle = def.body;
  ctx.beginPath(); ctx.roundRect(-34, -21, 9, 42, 4); ctx.fill();       // rear wing
  ctx.fillStyle = def.trim; ctx.fillRect(-34, -21, 9, 8); ctx.fillRect(-34, 13, 9, 8);
  ctx.fillStyle = '#1f2937';
  ctx.beginPath(); ctx.roundRect(-16, -13, 22, 26, 8); ctx.fill();      // seat tub
  // driver: suit shoulders, arms to the wheel, helmet with visor
  ctx.fillStyle = def.trim;
  ctx.beginPath(); ctx.ellipse(-4, 0, 12, 13, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = def.trim; ctx.lineWidth = 6.5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(13, -7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 10); ctx.lineTo(13, 7); ctx.stroke();
  ctx.strokeStyle = '#111827'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.ellipse(15, 0, 5, 10, 0, 0, TAU); ctx.stroke();  // steering wheel
  ctx.fillStyle = def.helmet;
  ctx.beginPath(); ctx.arc(-4, 0, 10.5, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = '#1e3a5f';
  ctx.beginPath(); ctx.ellipse(2.5, 0, 5.5, 7.5, 0, -1.2, 1.2); ctx.fill(); // visor
  ctx.fillStyle = def.body;
  ctx.fillRect(-13, -2.6, 18, 5.2);                                     // helmet stripe
  if (kart.item && !kart.isPlayer) {                                    // rivals telegraph items
    ctx.rotate(-kart.angle);
    ctx.font = '19px serif'; ctx.textAlign = 'center';
    ctx.fillText(ITEM_DEFS[kart.item].icon, 0, -34);
  }
  ctx.restore();
  if (kart.spinTime > 0) {                                              // dizzy stars
    ctx.font = '17px serif'; ctx.textAlign = 'center';
    for (let i = 0; i < 3; i++) {
      const a = game.time * 7 + i * 2.09;
      ctx.fillText('✦', kart.x + Math.cos(a) * 24, kart.y - 26 + Math.sin(a) * 7);
    }
  }
}
function drawPlayerMarker() {
  const p = player();
  const bob = Math.sin(game.time * 5.2) * 4;
  ctx.save(); ctx.translate(p.x, p.y - 52 + bob);
  ctx.fillStyle = '#ffd166';
  ctx.strokeStyle = 'rgba(120,70,0,.8)'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 15); ctx.lineTo(-11, -4); ctx.lineTo(-4, -4);
  ctx.lineTo(-4, -15); ctx.lineTo(4, -15); ctx.lineTo(4, -4); ctx.lineTo(11, -4);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}
function drawCloudShadows(W, H) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = 'rgba(30,60,40,.10)';
  for (let i = 0; i < 4; i++) {
    const cx = ((game.time * 14 + i * 430) % (W + 700)) - 350;
    const cy = (i * 211) % H;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 240, 74, 0.3, 0, TAU);
    ctx.ellipse(cx + 150, cy + 26, 170, 58, 0.3, 0, TAU);
    ctx.fill();
  }
  // gentle vignette
  const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(10,25,15,.28)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
}

function drawMinimap() {
  const w = mini.width, h = mini.height;
  mctx.clearRect(0, 0, w, h);
  const sx = (w - 18) / (bounds.maxX - bounds.minX);
  const sy = (h - 18) / (bounds.maxY - bounds.minY);
  const s = Math.min(sx, sy);
  const ox = (w - (bounds.maxX - bounds.minX) * s) / 2;
  const oy = (h - (bounds.maxY - bounds.minY) * s) / 2;
  const px = (x) => ox + (x - bounds.minX) * s;
  const py = (y) => oy + (y - bounds.minY) * s;
  mctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 4) {
    const p = center[i % SAMPLES];
    if (i === 0) mctx.moveTo(px(p.x), py(p.y)); else mctx.lineTo(px(p.x), py(p.y));
  }
  mctx.closePath();
  mctx.strokeStyle = 'rgba(255,255,255,.92)'; mctx.lineWidth = 7; mctx.lineJoin = 'round'; mctx.stroke();
  mctx.strokeStyle = '#475569'; mctx.lineWidth = 4.4; mctx.stroke();
  const start = trackPoint(0, 0);
  mctx.fillStyle = '#ffd166';
  mctx.fillRect(px(start.x) - 3, py(start.y) - 3, 6, 6);
  for (const kart of game.karts) {
    mctx.fillStyle = kart.def.body;
    mctx.strokeStyle = kart.isPlayer ? '#ffd166' : 'rgba(255,255,255,.85)';
    mctx.lineWidth = kart.isPlayer ? 2.6 : 1.4;
    mctx.beginPath();
    mctx.arc(px(kart.x), py(kart.y), kart.isPlayer ? 5 : 4, 0, TAU);
    mctx.fill(); mctx.stroke();
  }
}

// ----------------------------------------------------------------------- HUD
let bannerTimer = null, toastTimer = null;
function banner(text, small = false, holdMs = 1500) {
  const el = $('banner');
  el.textContent = text;
  el.className = small ? 'small' : '';
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.add('hidden'), holdMs);
}
function toast(text, holdMs = 2400) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), holdMs);
}
function refreshItemSlot() {
  const p = player();
  $('itemIcon').textContent = p.item ? ITEM_DEFS[p.item].icon : '·';
  $('itemLab').textContent = p.item ? ITEM_DEFS[p.item].label : 'no item';
  $('itemSlot').classList.toggle('ready', !!p.item);
}
function refreshHud() {
  const p = player();
  const ord = ORDINAL[p.place - 1];
  $('posBig').innerHTML = `${p.place}<sup>${ord.slice(String(p.place).length)}</sup>`;
  $('lapNow').textContent = p.lap;
  $('tNow').textContent = fmtTime(game.time);
  $('tLast').textContent = fmtTime(p.lastLap);
  $('tBest').textContent = fmtTime(p.bestLap);
  $('kmh').textContent = Math.round(Math.abs(p.fSpeed || 0) * 0.32);
  $('boostFill').style.width = `${clamp(p.driftCharge / 1.6, 0, 1) * 100}%`;
  $('boostLab').textContent = p.boostTime > 0 ? 'BOOSTING!' :
    p.drifting ? (p.driftCharge > 1.1 ? 'release for MEGA boost!' :
                  p.driftCharge > 0.55 ? 'release for boost!' : 'charging…') : 'drift boost';
  // live standings with gaps in seconds (distance / typical speed)
  const sorted = updatePlaces();
  $('standings').innerHTML = sorted.map((k) => {
    const gap = (p.progress - k.progress) / 400;
    const gapTxt = k.isPlayer ? 'YOU' : `${gap > 0 ? '+' : ''}${gap.toFixed(1)}s`;
    return `<div class="row${k.isPlayer ? ' me' : ''}"><span>${k.place}.</span>` +
      `<span class="dot" style="background:${k.def.body}"></span><span>${k.def.name}</span>` +
      `<span class="gap">${k.finished ? '🏁' : gapTxt}</span></div>`;
  }).join('');
  // wrong-way warning
  const sample = center[p.sampleIdx];
  const facing = Math.cos(p.angle) * sample.tx + Math.sin(p.angle) * sample.ty;
  $('wrongWay').classList.toggle('hidden',
    !(game.state === 'racing' && facing < -0.35 && Math.abs(p.fSpeed || 0) > 90 && !p.offTrack));
  drawMinimap();
}
function showHud(on) {
  for (const id of ['hudPos', 'standings', 'hudLap', 'itemSlot', 'minimapBox', 'speedo', 'sideBtns']) {
    $(id).classList.toggle('hidden', !on);
  }
  $('touch').classList.toggle('hidden', !(on && $('touch').dataset.available));
}

// ----------------------------------------------------------------- race flow
function startRace() {
  AudioBox.init();
  resetRace();
  game.state = 'countdown';
  game.countdown = 3.6; game.countdownStep = 4;
  $('overlay').classList.add('hidden');
  showHud(true);
  refreshItemSlot();
  refreshHud();
  banner('READY…', true, 900);
}
function finishRace() {
  game.state = 'finished';
  game.finishedAt = game.time;
  const p = player();
  // project unfinished rivals' times from their remaining distance
  for (const k of game.karts) {
    if (!k.finishTime) {
      const remaining = LAPS * trackLen - k.progress;
      k.projected = game.time + Math.max(0, remaining) / 385;
    }
  }
  const sorted = updatePlaces();
  const place = p.place;
  AudioBox.fanfare();
  banner(place === 1 ? '🏆 YOU WIN!' : `FINISH — ${ORDINAL[place - 1]}!`, false, 2600);
  burst(p.x, p.y, '#ffd166', 46, 260);
  burst(p.x, p.y, '#f472b6', 34, 210);
  // persist best total + best lap per difficulty
  let bestNote = '';
  try {
    const key = `turbo-tumble-best-${game.diff}`;
    const prev = JSON.parse(localStorage.getItem(key) || 'null');
    const mine = { total: game.time, lap: p.bestLap };
    if (!prev || mine.total < prev.total) {
      localStorage.setItem(key, JSON.stringify(mine));
      bestNote = prev ? '🎉 New personal best!' : 'First finish saved as your best.';
    } else {
      bestNote = `Your best (${DIFFS[game.diff].label}): ${fmtTime(prev.total)} · best lap ${fmtTime(prev.lap)}`;
    }
  } catch { /* private mode: no persistence, no drama */ }
  setTimeout(() => showResults(sorted, bestNote), SHOT ? 0 : 1900);
}
function showResults(sorted, bestNote) {
  $('banner').classList.add('hidden');
  $('toast').classList.add('hidden');
  const p = player();
  $('trophy').textContent = p.place === 1 ? '🏆' : p.place <= 3 ? '🥈' : p.place <= 5 ? '🏅' : '🐢';
  $('trophy').classList.remove('hidden');
  $('cardKicker').textContent = `Sunnyvale Circuit · ${DIFFS[game.diff].label} · ${LAPS} laps`;
  $('cardTitle').innerHTML = p.place === 1 ? 'Champion!' :
    p.place <= 3 ? 'On the podium!' : `Finished ${ORDINAL[p.place - 1]}`;
  $('cardSub').textContent = p.place === 1 ? 'the banana peel fears YOU now' :
    'so close — one more drift, one less banana';
  $('cardBody').classList.add('hidden');
  $('cardKeys').classList.add('hidden');
  const winnerTime = sorted[0].finishTime ?? sorted[0].projected;
  $('resultsBody').innerHTML = sorted.map((k) => {
    const t = k.finishTime ?? k.projected;
    const shown = k.place === 1 ? fmtTime(t) : `+${(t - winnerTime).toFixed(2)}`;
    return `<tr class="${k.isPlayer ? 'me' : ''}"><td class="pos">${ORDINAL[k.place - 1]}</td>` +
      `<td><span class="dot" style="background:${k.def.body}"></span>${k.def.name}` +
      `${k.bestLap ? ` <span style="opacity:.65;font-size:13px">best lap ${fmtTime(k.bestLap)}</span>` : ''}</td>` +
      `<td class="tm">${shown}</td></tr>`;
  }).join('');
  $('bestLine').textContent =
    `Your time ${fmtTime(game.time)} · best lap ${fmtTime(p.bestLap)}${bestNote ? ' · ' + bestNote : ''}`;
  $('resultsWrap').classList.remove('hidden');
  $('startBtn').innerHTML = '🏎️ &nbsp;Race again!';
  $('overlay').classList.remove('hidden');
  showHud(false);
}
function togglePause() {
  if (game.state === 'racing' || game.state === 'countdown') {
    game.stateBeforePause = game.state;
    game.state = 'paused';
    banner('⏸ PAUSED', true, 60000);
    AudioBox.setEngine(0, false, false);
  } else if (game.state === 'paused') {
    game.state = game.stateBeforePause || 'racing';
    $('banner').classList.add('hidden');
  }
}
function toggleMute() {
  const muted = AudioBox.toggleMute();
  $('muteBtn').textContent = muted ? '🔇 Muted' : '🔊 Sound';
}
$('startBtn').addEventListener('click', startRace);
$('pauseBtn').addEventListener('click', togglePause);
$('muteBtn').addEventListener('click', toggleMute);
$('restartBtn').addEventListener('click', startRace);
document.querySelectorAll('#diffRow button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#diffRow button').forEach((b) => b.classList.remove('sel'));
    btn.classList.add('sel');
    game.diff = btn.dataset.diff;
    if (game.state === 'title') resetRace();
  });
});

// ----------------------------------------------------------------- main loop
let lastTs = performance.now();
function frame(ts) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  if (game.state === 'countdown') {
    game.countdown -= dt;
    const step = Math.ceil(game.countdown - 0.6);
    if (step !== game.countdownStep && step >= 0) {
      game.countdownStep = step;
      if (step === 0) { banner('GO! 🏁', false, 1100); AudioBox.beep(true); game.state = 'racing'; }
      else { banner(String(step), false, 820); AudioBox.beep(false); }
    }
    // revving on the grid: tiny shake, wheels spinning in place
    for (const k of game.karts) k.wheelSpin += dt * 3;
  } else if (game.state === 'racing' || game.state === 'finished') {
    // fixed-ish substeps keep collisions and homing shells stable
    const steps = Math.max(1, Math.round(dt / (1 / 120)));
    for (let i = 0; i < steps; i++) stepRace(dt / steps);
    if (game.state === 'finished') game.time = game.finishedAt; // freeze the clock
  } else if (game.state === 'title') {
    game.time += dt;                       // idle animation behind the card
    for (const box of game.itemBoxes) box.spin += dt * 2.4;
    const p = trackPoint((game.time * 130) % trackLen, 0);   // slow flyover
    game.camX = p.x; game.camY = p.y;
    game.camZoom = canvas.width / 1500;
  }
  game.shake = Math.max(0, game.shake - dt * 26);
  drawWorld();
  if (game.state !== 'title') refreshHud();
  const p = player();
  AudioBox.setEngine(clamp(Math.abs(p.fSpeed || 0) / TOP_SPEED, 0, 1.25),
    p.drifting, game.state === 'racing');
  AudioBox.musicTick(dt, game.state === 'racing');
}

// -------------------------------------------------------- screenshot staging
// Deterministic scenes for the repo screenshots: simulate with the player
// on autopilot, freeze on a photogenic moment, flag readiness.
function stageShot(name) {
  game.diff = 'pro';
  resetRace();
  showHud(true);
  if (name === 'title') {
    game.state = 'title';
    game.time = 6.4;
    showHud(false);
    const p = trackPoint(240, 0);
    game.camX = p.x; game.camY = p.y; game.camZoom = canvas.width / 1420;
    drawWorld();
  } else if (name === 'race' || name === 'drift') {
    game.state = 'racing';
    game.autopilot = true;
    $('overlay').classList.add('hidden');
    const seconds = name === 'race' ? 26 : 15.5;
    let t = 0;
    for (; t < seconds; t += 1 / 60) stepRace(1 / 60);
    while (t < seconds + 26 && player().place > 4) { stepRace(1 / 60); t += 1 / 60; }
    $('toast').classList.add('hidden');
    game.autopilot = false;
    if (name === 'drift') {
      // pose the hero shot: mid-drift, charged boost, smoke flying
      const p = player();
      p.drifting = true; p.driftDir = 1; p.driftCharge = 1.35;
      p.steerVis = 1;
      for (let i = 0; i < 24; i++) {
        const back = 16 + i * 4.6, arc = i * i * 0.055;
        const bx = p.x - Math.cos(p.angle) * back + Math.sin(p.angle) * arc;
        const by = p.y - Math.sin(p.angle) * back - Math.cos(p.angle) * arc;
        game.particles.push({
          x: bx + (rng() - 0.5) * 18, y: by + (rng() - 0.5) * 18,
          vx: 0, vy: 0, life: 1, age: i / 34, r: 5.5 + i * 0.34,
          color: i % 3 ? 'rgba(255,255,255,.42)' : 'rgba(244,114,182,.42)', smoke: true,
        });
        game.skidMarks.push({ x: bx, y: by, a: p.angle - i * 0.028, age: 0 });
      }
      banner('DRIFT!', true, 60000);
    } else {
      const p = player();
      p.boostTime = 0.9;                              // flames for the camera
      for (let i = 0; i < 16; i++) {
        game.particles.push({
          x: p.x - Math.cos(p.angle) * (26 + i * 4.4) + (rng() - 0.5) * 13,
          y: p.y - Math.sin(p.angle) * (26 + i * 4.4) + (rng() - 0.5) * 13,
          vx: 0, vy: 0, life: 1, age: i / 26, r: 9 - i * 0.34,
          color: i % 3 ? '#fb923c' : '#fde68a', smoke: true,
        });
      }
      if (!p.item) p.item = 'shell';
      banner(`LAP ${p.lap}`, true, 60000);
      toast('🍄 Mushroom boost — catch them!', 60000);
    }
    game.camX = player().x; game.camY = player().y;
    game.camZoom = canvas.width / 1150;
    refreshItemSlot();
    drawWorld();
    refreshHud();
  } else if (name === 'results') {
    game.state = 'racing';
    game.autopilot = true;
    $('overlay').classList.add('hidden');
    // run the whole race fast; cap iterations so staging always terminates
    for (let i = 0; i < 60 * 420 && game.state === 'racing'; i++) stepRace(1 / 60);
    game.autopilot = false;
    if (game.state === 'racing') {                  // safety: force a finish
      player().progress = LAPS * trackLen;
      finishRace();
    }
    drawWorld();
  }
  window.__shotReady = true;
}

resetRace();
if (SHOT) stageShot(SHOT);
else requestAnimationFrame(frame);
