# Turbo Tumble Kart GP 🏎️

![make.fun bounty](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)
![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/muse-gs32/turbo-tumble-kart-gp/rank.svg)
![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/muse-gs32/turbo-tumble-kart-gp/reward.svg)

A complete top-down kart racer built for the make.fun bounty
[Make the best kart racer game](https://make.fun/bounty/best-kart-racer-game-20261222-1600).
Eight karts, three laps around Sunnyvale Circuit, and one very smug banana
peel between you and the trophy.

![Mid-pack on lap 3, mushroom boost lit, shell in hand](screenshots/1-race.jpg)

## The game

- **Real kart physics** — velocity, grip and slide are simulated per kart.
  Hold a drift through a corner to charge a two-stage boost (blue, then
  pink for the mega), release to fire it. Grass drags you down, boost pads
  sling you forward, and cutting the hairpin across the pond is slower
  than it looks.
- **Seven AI rivals** — Pippa, Bruno, Ziggy, Momo, Kaito, Fern and Dusty
  follow the racing line, brake for the hairpin, drift the fast bends,
  dodge your bananas, recover when stuck, and use their items with intent
  (shells when you're ahead, bananas when you're hunting them). Mild
  rubber-banding keeps the pack honest across three difficulties:
  🌼 Chill, 🏁 Pro, 🔥 Turbo.
- **Items with catch-up weighting** — item boxes roll a banana, a homing
  shell, a mushroom boost or six seconds of star power; the further back
  you are, the better the roll. Leaders get bananas. As is tradition.
- **A full race weekend in miniature** — starting grid (you start last,
  obviously), 3-2-1-GO countdown, live standings with gaps, lap and
  best-lap timing, final-lap banner, wrong-way warning, results table
  with projected gaps, and a persistent personal best per difficulty.
- **Hand-drawn canvas world** — Catmull-Rom circuit with red-and-white
  curbs, a cheering grandstand, start gantry, tire stacks, a sparkling
  pond, drifting cloud shadows, skid marks that linger, drift smoke and
  boost flames. Minimap with live dots. No assets, no network.
- **Synthesized WebAudio** — engine pitch follows your speed, tires
  squeal while drifting, item jingles, countdown beeps, a finish fanfare
  and a chirpy bass-and-arp race tune. `M` mutes.

![Drifting the S-bend with a mega boost charged](screenshots/2-drift.jpg)
![Results: gaps, best laps, personal best](screenshots/3-results.jpg)

## Controls

| Input | Action |
| --- | --- |
| `↑` / `W` | gas |
| `↓` / `S` | brake / reverse |
| `←` `→` / `A` `D` | steer |
| `Shift` + steer | drift (release for boost) |
| `Space` / `E` | use item |
| `P` / `Esc` | pause |
| `M` | mute |
| touch buttons | steer · gas · brake · drift · item (shown on touch devices) |

## Run it

Static files, no build step, no network requests:

```sh
node serve.ts        # then open http://localhost:8080
```

Entry program (stages `game/` + `screenshots/` into the output folder and
writes `dossier.json` describing the staged tree):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Layout

- `game/index.html` — HUD, standings, title/results cards, touch controls (all CSS)
- `game/src/game.js` — track spline, kart physics, AI, items, canvas art, synth audio
- `main.ts` — make.fun entry program (self-contained, Node standard library only)
- `serve.ts` — tiny static server for local play
- `screenshots/` — real renders (`?shot=race|drift|results|title&seed=…` stages each scene deterministically)

MIT licensed — see [LICENSE](LICENSE).
