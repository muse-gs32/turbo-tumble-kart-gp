// Entry program for Turbo Tumble Kart GP (make.fun kart-racer bounty).
// The grader runs this file with Node; it stages the playable game and its
// screenshots into the output folder, then asks the vendored kit library to
// describe that staged tree as dossier.json. Nothing here touches the
// network, and the game itself is plain static files under game/.
//
// Try it locally:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play it locally: node serve.ts   (then http://localhost:8080)

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const root = dirname(fileURLToPath(import.meta.url));
const destination = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Caps mirror the scorer's: the text budget shapes dossier.json, the rest
// make this program refuse exactly what the scorer would refuse (too many
// screenshots, one oversized, an overgrown game tree, overlong paths).
const limits: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function stage(folder: string): void {
  const from = join(root, folder);
  if (existsSync(from)) {
    cpSync(from, join(destination, folder), { recursive: true });
  }
}

mkdirSync(destination, { recursive: true });
stage('game');
stage('screenshots');

try {
  const dossier = buildDossier(destination, limits);
  writeFileSync(join(destination, 'dossier.json'), dossier);
  console.log(`Turbo Tumble Kart GP staged in ${destination} (game, screenshots, dossier.json)`);
} catch (problem) {
  const message = problem instanceof Error ? problem.message : String(problem);
  console.error(`dossier refused: ${message}`);
  process.exitCode = 1;
}
