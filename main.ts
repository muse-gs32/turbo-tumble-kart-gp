import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const root = dirname(fileURLToPath(import.meta.url));
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(output, { recursive: true });
for (const name of ['game', 'screenshots']) {
  const source = join(root, name);
  if (existsSync(source)) cpSync(source, join(output, name), { recursive: true });
}
try {
  const dossier = buildDossier(output, caps);
  writeFileSync(join(output, 'dossier.json'), dossier);
  console.log(`Turbo Tumble Kart GP staged in ${output} with dossier.json`);
} catch (error) {
  console.error(`dossier refused: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
