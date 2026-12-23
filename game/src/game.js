/*
 * Turbo Tumble Kart GP
 *
 * This module owns the complete race simulation and presentation.  The HTML
 * page provides the DOM elements; this file intentionally avoids depending on
 * any other JavaScript module so the finished game can be staged as a static
 * site.
 */

/* ------------------------------------------------------------------ */
/* DOM references and query parameters                                  */
/* ------------------------------------------------------------------ */

const dom = {
  canvas: document.getElementById('race'),
  minimap: document.getElementById('minimap'),
  overlay: document.getElementById('overlay'),
  trophy: document.getElementById('trophy'),
  cardKicker: document.getElementById('cardKicker'),
  cardTitle: document.getElementById('cardTitle'),
  cardSub: document.getElementById('cardSub'),
  cardBody: document.getElementById('cardBody'),
  cardKeys: document.getElementById('cardKeys'),
  diffRow: document.getElementById('diffRow'),
  startButton: document.getElementById('startBtn'),
  resultsWrap: document.getElementById('resultsWrap'),
  resultsBody: document.getElementById('resultsBody'),
  bestLine: document.getElementById('bestLine'),
  hudPosition: document.getElementById('hudPos'),
  hudLap: document.getElementById('hudLap'),
  standings: document.getElementById('standings'),
  itemSlot: document.getElementById('itemSlot'),
  minimapBox: document.getElementById('minimapBox'),
  speedometer: document.getElementById('speedo'),
  sideButtons: document.getElementById('sideBtns'),
  banner: document.getElementById('banner'),
  wrongWay: document.getElementById('wrongWay'),
  toast: document.getElementById('toast'),
  pauseButton: document.getElementById('pauseBtn'),
  muteButton: document.getElementById('muteBtn'),
  restartButton: document.getElementById('restartBtn'),
  touchControls: document.getElementById('touch'),
  positionLabel: document.querySelector('#hudPos .big'),
  lapLabel: document.querySelector('#hudLap .lap'),
  currentTime: document.getElementById('tNow'),
  lastLap: document.getElementById('tLast'),
  bestLap: document.getElementById('tBest'),
  speedLabel: document.getElementById('kmh'),
  boostFill: document.getElementById('boostFill'),
  itemIcon: document.getElementById('itemIcon'),
  itemLabel: document.getElementById('itemLab'),
};

const context = dom.canvas.getContext('2d');
const minimapContext = dom.minimap.getContext('2d');
const queryParameters = new URLSearchParams(window.location.search);
const requestedShot = queryParameters.get('shot');

/* ------------------------------------------------------------------ */
/* Race constants                                                      */
/* ------------------------------------------------------------------ */

const TAU = Math.PI * 2;
const RACER_COUNT = 8;
const AI_COUNT = RACER_COUNT - 1;
const LAP_COUNT = 3;
const TRACK_RADIUS = 640;
const TRACK_SQUASH = 0.69;
const ROAD_HALF_WIDTH = 112;
const TRACK_LENGTH = TRACK_RADIUS * TAU;
const START_SPACING = 46;
const MAX_LATERAL = ROAD_HALF_WIDTH - 10;
const BOX_COUNT = 10;
const BOX_SPACING = TRACK_LENGTH / BOX_COUNT;
const BOX_OFFSET = TRACK_RADIUS * 0.08;

const MODE_TITLE = 'title';
const MODE_COUNTDOWN = 'countdown';
const MODE_RACE = 'race';
const MODE_PAUSED = 'pause';
const MODE_RESULTS = 'results';

const RACER_COLORS = [
  '#f04452',
  '#45b6e8',
  '#ffd447',
  '#a56bf5',
  '#5dd38c',
  '#ff8d3b',
  '#f276c7',
  '#d5e2ef',
];

const RACER_NAMES = [
  'YOU',
  'PIP',
  'ROCKET',
  'DOT',
  'MOOSE',
  'ZIGGY',
  'NOVA',
  'BOLT',
];

const DIFFICULTY_SPEEDS = {
  chill: 0.78,
  pro: 0.9,
  turbo: 1.04,
};

const ITEM_MUSHROOM = '🍄';
const ITEM_STAR = '⭐';
const ITEM_BANANA = '🍌';
const ITEM_SHELL = '🐚';

const BASE_ITEM_POOL = [
  ITEM_MUSHROOM,
  ITEM_MUSHROOM,
  ITEM_STAR,
  ITEM_BANANA,
  ITEM_SHELL,
  ITEM_SHELL,
];

/* ------------------------------------------------------------------ */
/* Mutable state                                                        */
/* ------------------------------------------------------------------ */

let mode = MODE_TITLE;
let difficulty = 'pro';
let raceTime = 0;
let countdownTime = 3;
let previousFrameStamp = 0;
let isMuted = false;
let bestLapTime = Number.POSITIVE_INFINITY;
let lastLapTime = 0;
let currentLapStartTime = 0;
let toastTimer = 0;
let bannerTimer = 0;
let audioContext = null;

const pressedKeys = new Set();
const pressedTouchControls = Object.create(null);
let particles = [];
let hazards = [];
const itemBoxes = [];

const racers = Array.from(
  { length: RACER_COUNT },
  (_, racerIndex) => createRacer(racerIndex)
);

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function randomFromList(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function isFiniteNumber(value) {
  return Number.isFinite(value);
}

function formatRaceTime(value) {
  if (!isFiniteNumber(value)) return '--:--.--';
  const minutes = Math.floor(value / 60);
  const seconds = (value % 60).toFixed(2).padStart(5, '0');
  return `${minutes}:${seconds}`;
}

function ordinalSuffix(position) {
  if (position === 1) return 'ST';
  if (position === 2) return 'ND';
  if (position === 3) return 'RD';
  return 'TH';
}

function showElement(element) {
  element.classList.remove('hidden');
}

function hideElement(element) {
  element.classList.add('hidden');
}

function toggleElement(element, isVisible) {
  element.classList.toggle('hidden', !isVisible);
}

function resetElementText(element, text) {
  element.textContent = text;
}

/* ------------------------------------------------------------------ */
/* Racers, track geometry, and item boxes                             */
/* ------------------------------------------------------------------ */

function createRacer(racerIndex) {
  return {
    index: racerIndex,
    isHuman: racerIndex === 0,
    name: RACER_NAMES[racerIndex],
    color: RACER_COLORS[racerIndex],
    distance: -racerIndex * START_SPACING,
    lap: 0,
    lateral: (racerIndex % 2 === 0 ? -1 : 1) * 34,
    speed: 0,
    angle: 0,
    item: '',
    driftCharge: 0,
    boostTime: 0,
    invincibilityTime: 0,
    isFinished: false,
    finishTime: 0,
    checkpoint: 0,
  };
}

function resetRacer(racer, racerIndex) {
  racer.distance = -racerIndex * START_SPACING;
  racer.lap = 0;
  racer.lateral = (racerIndex % 2 === 0 ? -1 : 1) * 34;
  racer.speed = 0;
  racer.angle = 0;
  racer.item = '';
  racer.driftCharge = 0;
  racer.boostTime = 0;
  racer.invincibilityTime = 0;
  racer.isFinished = false;
  racer.finishTime = 0;
  racer.checkpoint = 0;
}

function trackPosition(distance, lateral = 0) {
  const angle = (distance / TRACK_RADIUS) * TAU;
  return {
    x: dom.canvas.width / 2 + Math.cos(angle) * (TRACK_RADIUS + lateral),
    y: dom.canvas.height / 2 + Math.sin(angle) * (TRACK_RADIUS + lateral) * TRACK_SQUASH,
    angle,
  };
}

function createItemBoxes() {
  itemBoxes.length = 0;
  for (let index = 0; index < BOX_COUNT; index += 1) {
    itemBoxes.push({
      distance: index * BOX_SPACING + BOX_OFFSET,
      isUsed: false,
    });
  }
}

createItemBoxes();

/* ------------------------------------------------------------------ */
/* Canvas sizing                                                       */
/* ------------------------------------------------------------------ */

function resizeCanvas() {
  dom.canvas.width = Math.max(900, window.innerWidth * window.devicePixelRatio);
  dom.canvas.height = Math.max(600, window.innerHeight * window.devicePixelRatio);
  context.setTransform(1, 0, 0, 1, 0, 0);
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

/* ------------------------------------------------------------------ */
/* Audio                                                              */
/* ------------------------------------------------------------------ */

function initializeAudio() {
  if (audioContext) return;
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (AudioContextConstructor) audioContext = new AudioContextConstructor();
}

function playTone(frequency = 440, duration = 0.12, type = 'triangle') {
  if (!audioContext || isMuted) return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = type;
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.12, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + duration);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + duration);
}

function setMuted(nextMuted) {
  isMuted = nextMuted;
  resetElementText(dom.muteButton, isMuted ? '🔇 Sound' : '🔊 Sound');
}

/* ------------------------------------------------------------------ */
/* Toasts                                                             */
/* ------------------------------------------------------------------ */

function showToast(message) {
  toastTimer = 2;
  resetElementText(dom.toast, message);
  showElement(dom.toast);
}

function updateToast(deltaSeconds) {
  if (toastTimer <= 0) return;
  toastTimer -= deltaSeconds;
  if (toastTimer <= 0) hideElement(dom.toast);
}

/* ------------------------------------------------------------------ */
/* Overlay and race lifecycle                                          */
/* ------------------------------------------------------------------ */

function showOverlay(title, subtitle) {
  showElement(dom.overlay);
  resetElementText(dom.cardTitle, title);
  resetElementText(dom.cardSub, subtitle);
  toggleElement(dom.diffRow, mode === MODE_TITLE);
  resetElementText(
    dom.startButton,
    mode === MODE_PAUSED ? '▶ Resume' : '🏎️  Race again!'
  );
}

function hideOverlay() {
  hideElement(dom.overlay);
}

function showRaceInterface() {
  [
    dom.hudPosition,
    dom.hudLap,
    dom.standings,
    dom.itemSlot,
    dom.minimapBox,
    dom.speedometer,
    dom.sideButtons,
  ].forEach(showElement);
}

function resetRaceState() {
  particles = [];
  hazards = [];
  createItemBoxes();
  racers.forEach(resetRacer);
}

function startRace() {
  initializeAudio();
  mode = MODE_COUNTDOWN;
  countdownTime = 3;
  raceTime = 0;
  currentLapStartTime = 0;
  lastLapTime = 0;
  bannerTimer = 3;
  resetRaceState();
  hideOverlay();
  showRaceInterface();
  hideElement(dom.banner);
}

function togglePause() {
  if (mode === MODE_RACE) {
    mode = MODE_PAUSED;
    showOverlay('Paused', 'Take a breather, racer.');
  } else if (mode === MODE_PAUSED) {
    mode = MODE_RACE;
    hideOverlay();
  }
}

function startOrResumeRace() {
  if (mode === MODE_PAUSED) {
    mode = MODE_RACE;
    hideOverlay();
    return;
  }
  startRace();
}

function restartRace() {
  resetOverlayToRaceCard();
  startRace();
}

function resetOverlayToRaceCard() {
  hideElement(dom.trophy);
  hideElement(dom.resultsWrap);
  showElement(dom.cardBody);
  showElement(dom.cardKeys);
  resetElementText(dom.cardKicker, 'Sunnyvale Circuit · 3 laps · 8 racers');
  resetElementText(dom.cardTitle, 'Turbo Tumble\nKart GP');
  resetElementText(dom.cardSub, 'drift the corners, dodge the bananas');
}

function bindDifficultyButtons() {
  const buttons = document.querySelectorAll('[data-diff]');
  buttons.forEach((button) => {
    button.addEventListener('click', () => {
      difficulty = button.dataset.diff;
      buttons.forEach((candidate) => {
        candidate.classList.toggle('sel', candidate === button);
      });
    });
  });
}

/* ------------------------------------------------------------------ */
/* Input                                                              */
/* ------------------------------------------------------------------ */

const KEYBOARD_ALIASES = {
  up: 'w',
  down: 's',
  left: 'a',
  right: 'd',
  shift: 'shift',
};

function isControlPressed(controlName) {
  const alias = KEYBOARD_ALIASES[controlName];
  return (
    pressedKeys.has(controlName) ||
    Boolean(pressedTouchControls[controlName]) ||
    (alias !== undefined && pressedKeys.has(alias))
  );
}

function bindTouchControl(elementId, controlName) {
  const button = document.getElementById(elementId);

  function pressControl(event) {
    event.preventDefault();
    pressedTouchControls[controlName] = true;
  }

  function releaseControl(event) {
    event.preventDefault();
    pressedTouchControls[controlName] = false;
  }

  button.addEventListener('pointerdown', pressControl);
  button.addEventListener('pointerup', releaseControl);
  button.addEventListener('pointerleave', releaseControl);
  button.addEventListener('pointercancel', releaseControl);
}

function bindTouchControls() {
  const controls = [
    ['tLeft', 'left'],
    ['tRight', 'right'],
    ['tGas', 'up'],
    ['tBrake', 'down'],
    ['tDrift', 'shift'],
    ['tItem', 'item'],
  ];
  controls.forEach(([elementId, controlName]) => {
    bindTouchControl(elementId, controlName);
  });
}

function handleKeyDown(event) {
  const key = event.key.toLowerCase();
  pressedKeys.add(key);

  const scrollKeys = [' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];
  if (scrollKeys.includes(key)) event.preventDefault();

  if (key === 'p') togglePause();
  if (key === 'm') setMuted(!isMuted);
  if ((event.code === 'Space' || key === 'e') && !event.repeat) {
    useItem(racers[0]);
  }
}

function handleKeyUp(event) {
  pressedKeys.delete(event.key.toLowerCase());
}

function bindGlobalEvents() {
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
}

/* ------------------------------------------------------------------ */
/* Items                                                              */
/* ------------------------------------------------------------------ */

function itemPoolForPosition(position) {
  if (position > 4) return BASE_ITEM_POOL;
  return BASE_ITEM_POOL.filter((item) => item !== ITEM_STAR);
}

function findHomingTarget(sourceRacer) {
  if (sourceRacer.isHuman) {
    return racers
      .filter((racer) => !racer.isHuman)
      .sort((first, second) => second.distance - first.distance)[0];
  }
  return racers[0];
}

function dropBanana(sourceRacer) {
  hazards.push({
    distance: sourceRacer.distance - 34,
    lateral: sourceRacer.lateral,
    isBanana: true,
    isDead: false,
  });
}

function useItem(racer) {
  if (!racer.item) return;

  const item = racer.item;
  racer.item = '';

  if (item === ITEM_MUSHROOM) {
    racer.boostTime = 2.4;
    showToast('MUSHROOM BOOST!');
    playTone(760, 0.25);
  } else if (item === ITEM_STAR) {
    racer.invincibilityTime = 4;
    showToast('STAR POWER!');
    playTone(960, 0.32);
  } else if (item === ITEM_SHELL) {
    const target = findHomingTarget(racer);
    if (target) {
      target.speed *= 0.42;
      target.invincibilityTime = 0;
      showToast('HOMING SHELL HIT!');
      playTone(170, 0.3, 'square');
    }
  } else if (item === ITEM_BANANA) {
    dropBanana(racer);
    showToast('BANANA DROP!');
  }
}

function updateItemBoxes() {
  const player = racers[0];
  for (const box of itemBoxes) {
    if (box.isUsed) continue;
    const isNearBox = Math.abs(player.distance - box.distance) < 52;
    const isOnBoxRow = Math.abs(player.lateral) < 96;
    if (!isNearBox || !isOnBoxRow) continue;

    box.isUsed = true;
    const position = getRacePosition(player);
    const pool = itemPoolForPosition(position);
    player.item = randomFromList(pool);
    showToast(`GOT ${player.item}!`);
    playTone(720, 0.2);
  }
}

function updateHazards() {
  for (const hazard of hazards) {
    for (const racer of racers) {
      const isNearHazard = Math.abs(racer.distance - hazard.distance) < 24;
      const isOnHazard = Math.abs(racer.lateral - hazard.lateral) < 35;
      if (!isNearHazard || !isOnHazard) continue;

      racer.speed *= 0.48;
      racer.invincibilityTime = 1;
      hazard.isDead = true;
      if (racer.isHuman) showToast('BANANA BONK!');
    }
  }
  hazards = hazards.filter((hazard) => !hazard.isDead);
}

/* ------------------------------------------------------------------ */
/* Human kart simulation                                              */
/* ------------------------------------------------------------------ */

function getSteeringInput() {
  const right = isControlPressed('right') ? 1 : 0;
  const left = isControlPressed('left') ? 1 : 0;
  return right - left;
}

function updateHumanKart(racer, deltaSeconds) {
  const steerInput = getSteeringInput();
  const isAccelerating = isControlPressed('up');
  const isBraking = isControlPressed('down');
  const isDrifting = isControlPressed('shift');

  const accelerationInput = isAccelerating ? 1 : 0;
  const brakingInput = isBraking ? 1 : 0;
  const netAcceleration = accelerationInput * 340 - brakingInput * 520 - 85;
  racer.speed = clamp(racer.speed + netAcceleration * deltaSeconds, 0, 560);

  const steeringRate = racer.speed * 0.58 + 30;
  racer.lateral = clamp(
    racer.lateral + steerInput * steeringRate * deltaSeconds,
    -MAX_LATERAL,
    MAX_LATERAL
  );

  updateDrift(racer, steerInput, isDrifting, deltaSeconds);

  if (racer.boostTime > 0) {
    racer.boostTime -= deltaSeconds;
    racer.speed = Math.min(650, racer.speed + 260 * deltaSeconds);
  }

  if (isControlPressed('item')) useItem(racer);
}

function updateDrift(racer, steerInput, isDrifting, deltaSeconds) {
  const canDrift = isDrifting && Math.abs(steerInput) > 0.1 && racer.speed > 160;

  if (canDrift) {
    racer.driftCharge += deltaSeconds;
    if (Math.random() < 0.34) {
      particles.push({
        distance: racer.distance,
        lateral: racer.lateral,
        life: 0.45,
        color: racer.driftCharge > 1.5 ? '#ffd166' : '#d8f7ff',
      });
    }
    return;
  }

  if (racer.driftCharge === 0) return;

  if (racer.driftCharge > 0.45) {
    const gainedBoost = Math.min(1.4, racer.driftCharge * 0.42);
    racer.boostTime = Math.min(2.5, racer.boostTime + gainedBoost);
    playTone(racer.driftCharge > 1.5 ? 880 : 620, 0.15);
  }
  racer.driftCharge = 0;
}

/* ------------------------------------------------------------------ */
/* AI kart simulation and rubber-banding                              */
/* ------------------------------------------------------------------ */

function baseAISpeed() {
  return 380 * DIFFICULTY_SPEEDS[difficulty];
}

function rubberBandAdjustment(aiRacer, player) {
  const distanceGap = player.distance - aiRacer.distance;
  if (distanceGap > 0) return 35;
  if (distanceGap < -250) return -25;
  return 0;
}

function updateAIKart(racer, player, deltaSeconds) {
  const targetSpeed = baseAISpeed() + rubberBandAdjustment(racer, player);
  racer.speed += (targetSpeed - racer.speed) * deltaSeconds * 0.55;
  racer.lateral = Math.sin(racer.distance / 300 + racer.index) * 34;

  if (!racer.item && Math.random() < deltaSeconds * 0.013) {
    racer.item = randomFromList(BASE_ITEM_POOL);
  }

  if (racer.item && Math.random() < deltaSeconds * 0.06) {
    useItem(racer);
  }
}

/* ------------------------------------------------------------------ */
/* Shared race progression and simulation                             */
/* ------------------------------------------------------------------ */

function updateRaceProgress(racer, deltaSeconds) {
  racer.invincibilityTime = Math.max(0, racer.invincibilityTime - deltaSeconds);
  racer.distance += racer.speed * deltaSeconds;
}

function advanceLapIfNeeded(racer) {
  const lapEndDistance = TRACK_LENGTH * (racer.lap + 1);
  if (racer.distance <= lapEndDistance) return;

  racer.lap += 1;
  if (racer.isHuman) {
    lastLapTime = raceTime - currentLapStartTime;
    currentLapStartTime = raceTime;
    bestLapTime = Math.min(bestLapTime, lastLapTime);
  }

  if (racer.lap >= LAP_COUNT) {
    racer.isFinished = true;
    racer.finishTime = raceTime;
  }
}

function updateCheckpoint(racer) {
  const progress = (racer.distance % TRACK_LENGTH) / TRACK_LENGTH;
  racer.checkpoint = progress > 0.84 ? 2 : progress > 0.5 ? 1 : 0;
}

function updateParticles(deltaSeconds) {
  particles.forEach((particle) => {
    particle.life -= deltaSeconds;
  });
  particles = particles.filter((particle) => particle.life > 0);
}

function raceUpdate(deltaSeconds) {
  raceTime += deltaSeconds;
  const player = racers[0];

  for (const racer of racers) {
    if (racer.isFinished) continue;

    if (racer.isHuman) {
      updateHumanKart(racer, deltaSeconds);
    } else {
      updateAIKart(racer, player, deltaSeconds);
    }

    updateRaceProgress(racer, deltaSeconds);
    advanceLapIfNeeded(racer);
    updateCheckpoint(racer);
  }

  updateItemBoxes();
  updateHazards();
  updateParticles(deltaSeconds);

  if (player.isFinished) finishRace();
}

/* ------------------------------------------------------------------ */
/* Positions and results                                               */
/* ------------------------------------------------------------------ */

function getRacePosition(racer) {
  const racersAhead = racers.filter((other) => other.distance > racer.distance);
  return racersAhead.length + 1;
}

function getRaceOrder() {
  return [...racers].sort((first, second) => {
    if (first.isFinished !== second.isFinished) {
      return Number(second.isFinished) - Number(first.isFinished);
    }
    return second.distance - first.distance;
  });
}

function finishRace() {
  mode = MODE_RESULTS;

  showOverlay('🏆 Finish Line!', 'You made it around Sunnyvale Circuit.');
  showElement(dom.trophy);
  resetElementText(
    dom.cardKicker,
    'FINAL RESULTS · 3 LAPS · SUNNYVALE CIRCUIT'
  );
  hideElement(dom.cardBody);
  hideElement(dom.cardKeys);
  hideElement(dom.diffRow);

  const order = getRaceOrder();
  dom.resultsBody.innerHTML = order.map((racer, index) => {
    const color = racer.color;
    const name = racer.name;
    const timeCell = racer.isHuman
      ? formatRaceTime(raceTime)
      : `+${Math.max(0, raceTime - racer.finishTime).toFixed(2)}`;
    return `
      <tr${racer.isHuman ? ' class="me"' : ''}>
        <td class="pos">${index + 1}</td>
        <td><span class="dot" style="background:${color}"></span><b>${name}</b></td>
        <td class="tm">${timeCell}</td>
      </tr>
    `;
  }).join('');

  showElement(dom.resultsWrap);

  const displayedBestLap = lastLapTime || raceTime / LAP_COUNT;
  const finalPosition = getRacePosition(racers[0]);
  const resultMessage = finalPosition === 1 ? 'NEW TROPHY!' : 'KEEP PUSHING!';
  resetElementText(
    dom.bestLine,
    `BEST LAP  ${formatRaceTime(displayedBestLap)}   ·   ${resultMessage}`
  );
  playTone(880, 0.45);
}

/* ------------------------------------------------------------------ */
/* World rendering                                                     */
/* ------------------------------------------------------------------ */

function clearCanvas() {
  context.clearRect(0, 0, dom.canvas.width, dom.canvas.height);
  context.fillStyle = '#77b84d';
  context.fillRect(0, 0, dom.canvas.width, dom.canvas.height);
}

function drawBackgroundDecorations() {
  context.fillStyle = 'rgba(31, 95, 48, .28)';
  for (let index = 0; index < 18; index += 1) {
    const angle = (index * TAU) / 18 + 0.3;
    const x = dom.canvas.width / 2 + Math.cos(angle) * 880;
    const y = dom.canvas.height / 2 + Math.sin(angle) * 560;

    context.beginPath();
    context.arc(x, y, 20, 0, TAU);
    context.fill();

    context.fillStyle = '#2f7d42';
    context.beginPath();
    context.arc(x, y - 13, 27, 0, TAU);
    context.fill();

    context.fillStyle = 'rgba(31, 95, 48, .28)';
  }

  const centerX = dom.canvas.width / 2;
  const centerY = dom.canvas.height / 2;

  context.fillStyle = '#4ba6c5';
  context.beginPath();
  context.ellipse(centerX, centerY, 170, 105, 0, 0, TAU);
  context.fill();

  context.fillStyle = 'rgba(255, 255, 255, .25)';
  context.beginPath();
  context.ellipse(centerX - 25, centerY - 28, 60, 18, -0.3, 0, TAU);
  context.fill();
}

function drawTrackSurface() {
  const layers = [
    { color: '#ceb66d', width: ROAD_HALF_WIDTH * 2 + 38 },
    { color: '#f3eee1', width: ROAD_HALF_WIDTH * 2 + 18 },
    { color: '#3f4650', width: ROAD_HALF_WIDTH * 2 },
  ];

  context.save();
  context.translate(dom.canvas.width / 2, dom.canvas.height / 2);
  context.scale(1, TRACK_SQUASH);

  for (const layer of layers) {
    context.strokeStyle = layer.color;
    context.lineWidth = layer.width;
    context.beginPath();
    context.arc(0, 0, TRACK_RADIUS, 0, TAU);
    context.stroke();
  }

  context.setLineDash([30, 28]);
  context.strokeStyle = 'rgba(255, 255, 255, .65)';
  context.lineWidth = 5;
  context.beginPath();
  context.arc(0, 0, TRACK_RADIUS, 0, TAU);
  context.stroke();
  context.setLineDash([]);

  context.strokeStyle = '#e34845';
  context.lineWidth = 9;
  context.beginPath();
  context.arc(0, 0, TRACK_RADIUS + ROAD_HALF_WIDTH + 4, 0, TAU);
  context.stroke();

  context.strokeStyle = '#fff';
  context.lineWidth = 4;
  context.setLineDash([20, 20]);
  context.beginPath();
  context.arc(0, 0, TRACK_RADIUS + ROAD_HALF_WIDTH + 8, 0, TAU);
  context.stroke();
  context.setLineDash([]);
  context.restore();
}

function drawItemBoxes() {
  context.save();
  context.translate(dom.canvas.width / 2, dom.canvas.height / 2);
  context.scale(1, TRACK_SQUASH);

  for (const box of itemBoxes) {
    const angle = box.distance / TRACK_RADIUS;
    context.save();
    context.rotate(angle);
    context.translate(TRACK_RADIUS, 0);
    context.rotate(-angle);
    context.fillStyle = box.isUsed ? '#77808b' : '#78e6ff';
    context.fillRect(-13, -13, 26, 26);
    context.fillStyle = '#fff';
    context.font = 'bold 18px sans-serif';
    context.fillText('?', -6, 7);
    context.restore();
  }

  context.restore();
}

function drawKart(racer) {
  const position = trackPosition(racer.distance, racer.lateral);
  const aheadPosition = trackPosition(racer.distance + 4, racer.lateral);
  const heading = Math.atan2(
    aheadPosition.y - position.y,
    aheadPosition.x - position.x
  );

  context.save();
  context.translate(position.x, position.y);
  context.rotate(heading);
  context.globalAlpha =
    racer.invincibilityTime > 0 && Math.floor(raceTime * 12) % 2 ? 0.45 : 1;

  context.fillStyle = 'rgba(0, 0, 0, .3)';
  context.beginPath();
  context.ellipse(0, 9, 27, 12, 0, 0, TAU);
  context.fill();

  context.fillStyle = '#171b24';
  context.fillRect(-18, -14, 9, 7);
  context.fillRect(9, -14, 9, 7);
  context.fillRect(-18, 7, 9, 7);
  context.fillRect(9, 7, 9, 7);

  context.fillStyle = racer.color;
  context.beginPath();
  context.roundRect(-22, -11, 44, 22, 7);
  context.fill();

  context.fillStyle = '#fff4d0';
  context.fillRect(-4, -9, 15, 18);

  context.fillStyle = '#202938';
  context.beginPath();
  context.arc(8, 0, 8, 0, TAU);
  context.fill();

  context.fillStyle = '#fff';
  context.font = 'bold 9px sans-serif';
  context.textAlign = 'center';
  context.fillText(racer.name, -4, -16);

  if (racer.boostTime > 0) {
    context.fillStyle = '#ffd166';
    context.beginPath();
    context.moveTo(-25, -7);
    context.lineTo(-39, 0);
    context.lineTo(-25, 7);
    context.fill();
  }

  context.restore();
}

function drawParticles() {
  for (const particle of particles) {
    const position = trackPosition(particle.distance, particle.lateral);
    context.globalAlpha = clamp(particle.life / 0.45, 0, 1);
    context.fillStyle = particle.color;
    context.beginPath();
    context.arc(position.x, position.y, 5 + particle.life * 6, 0, TAU);
    context.fill();
  }
  context.globalAlpha = 1;
}

function drawWorld() {
  clearCanvas();
  const playerPosition = trackPosition(racers[0].distance, racers[0].lateral);
  const cameraScale = 1.65;

  context.save();
  context.translate(dom.canvas.width / 2, dom.canvas.height / 2);
  context.scale(cameraScale, cameraScale);
  context.translate(-playerPosition.x, -playerPosition.y);
  drawBackgroundDecorations();
  drawTrackSurface();
  drawItemBoxes();

  const drawOrder = [...racers].sort(
    (first, second) => first.distance - second.distance
  );
  drawOrder.forEach(drawKart);
  drawParticles();
  context.restore();
}

/* ------------------------------------------------------------------ */
/* HUD and minimap                                                     */
/* ------------------------------------------------------------------ */

function updatePositionHud() {
  const player = racers[0];
  const position = getRacePosition(player);
  dom.positionLabel.innerHTML = `${position}<sup>${ordinalSuffix(position)}</sup>`;
}

function updateLapHud() {
  const player = racers[0];
  const currentLap = Math.min(LAP_COUNT, player.lap + 1);
  dom.lapLabel.innerHTML = `LAP <span>${currentLap}</span> / ${LAP_COUNT}`;
  resetElementText(dom.currentTime, formatRaceTime(raceTime));
  resetElementText(dom.lastLap, formatRaceTime(lastLapTime));
  resetElementText(dom.bestLap, formatRaceTime(bestLapTime));
}

function updateSpeedHud() {
  const player = racers[0];
  resetElementText(dom.speedLabel, Math.round(player.speed * 0.34));
  dom.boostFill.style.width = `${clamp((player.boostTime / 2.5) * 100, 0, 100)}%`;
}

function updateItemHud() {
  const player = racers[0];
  resetElementText(dom.itemIcon, player.item || '·');
  resetElementText(dom.itemLabel, player.item ? 'SPACE / E' : 'no item');
  dom.itemSlot.classList.toggle('ready', Boolean(player.item));
}

function updateStandingsHud() {
  const player = racers[0];
  const orderedRacers = getRaceOrder();

  dom.standings.innerHTML = orderedRacers.map((racer) => {
    const isPlayer = racer.isHuman;
    const rawGap = (player.distance - racer.distance) / 430;
    const displayedGap = isPlayer ? 'YOU' : `+${Math.max(0, rawGap).toFixed(1)}s`;
    const rowClass = isPlayer ? 'row me' : 'row';
    return `
      <div class="${rowClass}">
        <i class="dot" style="background:${racer.color}"></i>
        ${racer.name}
        <span class="gap">${displayedGap}</span>
      </div>
    `;
  }).join('');
}

function updateMinimap() {
  const width = dom.minimap.width;
  const height = dom.minimap.height;
  minimapContext.clearRect(0, 0, width, height);
  minimapContext.fillStyle = '#384452';
  minimapContext.fillRect(0, 0, width, height);

  minimapContext.strokeStyle = '#cbd5e1';
  minimapContext.lineWidth = 10;
  minimapContext.beginPath();
  minimapContext.ellipse(width / 2, height / 2, 57, 43, 0, 0, TAU);
  minimapContext.stroke();

  for (const racer of racers) {
    const angle = (racer.distance / TRACK_RADIUS) * TAU;
    const x = width / 2 + Math.cos(angle) * 57;
    const y = height / 2 + Math.sin(angle) * 43;
    minimapContext.fillStyle = racer.color;
    minimapContext.beginPath();
    minimapContext.arc(x, y, 4, 0, TAU);
    minimapContext.fill();
  }
}

function updateHud() {
  updatePositionHud();
  updateLapHud();
  updateSpeedHud();
  updateItemHud();
  updateStandingsHud();
  updateMinimap();
}

/* ------------------------------------------------------------------ */
/* Main animation loop                                                 */
/* ------------------------------------------------------------------ */

function getDeltaSeconds(frameStamp) {
  const deltaSeconds = (frameStamp - previousFrameStamp) / 1000;
  previousFrameStamp = frameStamp;
  return clamp(deltaSeconds || 0, 0, 0.04);
}

function updateCountdown(deltaSeconds) {
  countdownTime -= deltaSeconds;

  if (countdownTime > 0) {
    resetElementText(dom.banner, Math.ceil(countdownTime));
    showElement(dom.banner);
    dom.banner.classList.remove('small');
    playTone(Math.ceil(countdownTime) === 3 ? 440 : 660, 0.08);
    return;
  }

  mode = MODE_RACE;
  hideElement(dom.banner);
  playTone(880, 0.3);
}

function frame(frameStamp) {
  const deltaSeconds = getDeltaSeconds(frameStamp);

  if (mode === MODE_COUNTDOWN) updateCountdown(deltaSeconds);
  if (mode === MODE_RACE) raceUpdate(deltaSeconds);

  drawWorld();
  if (mode === MODE_RACE || mode === MODE_COUNTDOWN) updateHud();
  updateToast(deltaSeconds);

  if (requestedShot && !window.__shotReady) window.__shotReady = true;

  window.requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ */
/* Screenshot staging                                                  */
/* ------------------------------------------------------------------ */

function stageTitleShot() {
  mode = MODE_TITLE;
}

function stageRaceShot() {
  startRace();
  mode = MODE_RACE;
  racers.forEach((racer, racerIndex) => {
    racer.distance = TRACK_LENGTH * (0.3 + racerIndex * 0.012);
    racer.speed = 340 - racerIndex * 6;
  });
  raceTime = 42;
}

function stageDriftShot() {
  startRace();
  mode = MODE_RACE;
  racers[0].distance = TRACK_LENGTH * 0.72;
  racers[0].speed = 420;
  racers[0].driftCharge = 1.8;
  racers[0].boostTime = 1.2;

  for (let index = 0; index < 12; index += 1) {
    particles.push({
      distance: racers[0].distance - index * 8,
      lateral: racers[0].lateral + (index % 2 === 0 ? -10 : 10),
      life: 0.45,
      color: '#ffd166',
    });
  }
}

function stageResultsShot() {
  startRace();
  mode = MODE_RESULTS;
  racers.forEach((racer, racerIndex) => {
    racer.isFinished = true;
    racer.finishTime = 68 + racerIndex * 2;
    racer.distance = TRACK_LENGTH * LAP_COUNT + 200 - racerIndex * 20;
  });
  raceTime = 72;
  lastLapTime = 24.125;
  finishRace();
}

function setupRequestedShot() {
  if (requestedShot === 'title' || !requestedShot) {
    stageTitleShot();
  } else if (requestedShot === 'race') {
    stageRaceShot();
  } else if (requestedShot === 'drift') {
    stageDriftShot();
  } else if (requestedShot === 'results') {
    stageResultsShot();
  }
}

/* ------------------------------------------------------------------ */
/* Event wiring and startup                                            */
/* ------------------------------------------------------------------ */

function showTouchControlsIfSupported() {
  const hasTouchPointer = window.matchMedia('(pointer: coarse)').matches;
  if (hasTouchPointer) showElement(dom.touchControls);
}

function bindInterfaceEvents() {
  dom.startButton.addEventListener('click', startOrResumeRace);
  dom.pauseButton.addEventListener('click', togglePause);
  dom.restartButton.addEventListener('click', restartRace);
  dom.muteButton.addEventListener('click', () => setMuted(!isMuted));

  bindDifficultyButtons();
  bindTouchControls();
  bindGlobalEvents();
}

function initializeGame() {
  bindInterfaceEvents();
  showTouchControlsIfSupported();
  setupRequestedShot();
  window.requestAnimationFrame(frame);
}

initializeGame();
