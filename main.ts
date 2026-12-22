// Entry program for Turbo Tumble Kart GP (make.fun kart-racer bounty).
// The grader runs this file with Node; it stages the playable game and its
// screenshots into the output folder, then writes dossier.json describing
// that staged tree (schema makefun/dossier/v1): every game file with its
// size and SHA-256, the screenshots, and a capped text block holding the
// game's sources so a reviewer can read the whole game from one file.
// Self-contained on purpose: Node standard library only, no imports beyond
// node:, nothing touches the network. The game itself is plain static
// files under game/.
//
// Try it locally:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play it locally: node serve.ts   (then http://localhost:8080)

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const destination = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Caps mirror the scorer's: the text budget shapes dossier.json, the rest
// make this program refuse exactly what the scorer would refuse (too many
// screenshots, one oversized, an overgrown game tree, overlong paths).
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};
const SOURCE_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.glsl', '.vert', '.frag', '.wgsl', '.json']);

function stage(folder: string): void {
  const from = join(root, folder);
  if (existsSync(from)) {
    cpSync(from, join(destination, folder), { recursive: true });
  }
}

interface FileEntry {
  path: string;
  bytes: number;
  sha256: string;
  class: 'source' | 'vendored' | 'asset';
}

function classify(relPath: string): FileEntry['class'] {
  const parts = relPath.split('/');
  const name = parts[parts.length - 1].toLowerCase();
  if (parts.includes('vendor') || /\.min\.(js|mjs|css)$/.test(name)) return 'vendored';
  if (SOURCE_EXTENSIONS.has(extname(name))) return 'source';
  return 'asset';
}

function walk(dir: string, base: string, out: FileEntry[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, base, out);
    } else if (entry.isFile()) {
      const rel = relative(base, full).split(sep).join('/');
      const bytes = readFileSync(full);
      out.push({
        path: rel,
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        class: classify(rel),
      });
    } else {
      throw new Error(`refusing special file in game tree: ${full}`);
    }
  }
}

// Canonical JSON: sorted keys, no spaces — one spelling per value.
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

function buildDossier(dir: string): string {
  const gameDir = join(dir, 'game');
  if (!existsSync(gameDir) || !statSync(gameDir).isDirectory()) {
    throw new Error('no game/ directory staged');
  }
  if (!existsSync(join(gameDir, 'index.html'))) {
    throw new Error('game/index.html is required');
  }
  const files: FileEntry[] = [];
  walk(gameDir, gameDir, files);
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const gameBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  if (files.length > CAPS.game_max_files) throw new Error(`game/ holds ${files.length} files, cap is ${CAPS.game_max_files}`);
  if (gameBytes > CAPS.game_max_bytes) throw new Error(`game/ is ${gameBytes} bytes, cap is ${CAPS.game_max_bytes}`);
  for (const f of files) {
    if (Buffer.byteLength(f.path) > CAPS.game_path_max_bytes) {
      throw new Error(`game path too long: ${f.path}`);
    }
  }

  const shotsDir = join(dir, 'screenshots');
  const screenshots: { path: string; bytes: number; sha256: string }[] = [];
  if (existsSync(shotsDir)) {
    for (const name of readdirSync(shotsDir).sort()) {
      const full = join(shotsDir, name);
      if (!statSync(full).isFile()) continue;
      const bytes = readFileSync(full);
      const isJpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
      const isPng = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50;
      if (!isJpeg && !isPng) throw new Error(`screenshot is neither PNG nor JPEG: ${name}`);
      if (bytes.length > CAPS.screenshots.max_bytes) {
        throw new Error(`screenshot ${name} is ${bytes.length} bytes, cap is ${CAPS.screenshots.max_bytes}`);
      }
      screenshots.push({
        path: `screenshots/${name}`,
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
  }
  if (screenshots.length === 0) throw new Error('screenshots/ holds no image');
  if (screenshots.length > CAPS.screenshots.max) {
    throw new Error(`screenshots/ holds ${screenshots.length} images, cap is ${CAPS.screenshots.max}`);
  }

  // Text block: a Game summary, then sources (index.html first, then the
  // rest by path), each under a header naming path/lines/bytes, capped at
  // text_max_bytes with whole lines only.
  const sources = files.filter((f) => f.class === 'source')
    .sort((a, b) => (a.path === 'index.html' ? -1 : b.path === 'index.html' ? 1 : a.path < b.path ? -1 : 1));
  const counts = { source: 0, vendored: 0, asset: 0 };
  for (const f of files) counts[f.class]++;
  let text = [
    '## Game',
    '',
    `files: ${files.length} (${counts.source} source, ${counts.vendored} vendored, ${counts.asset} asset)`,
    `game bytes: ${gameBytes}`,
    `screenshots: ${screenshots.map((s) => `${s.path} (${s.bytes} bytes)`).join(', ')}`,
    '',
  ].join('\n');
  let omittedFiles = 0;
  let omittedBytes = 0;
  for (const source of sources) {
    const body = readFileSync(join(gameDir, source.path), 'utf8');
    const lines = body.split('\n').length;
    const header = `### game/${source.path} (${lines} lines, ${source.bytes} bytes)\n\n\`\`\`\n`;
    const footer = '\n```\n\n';
    if (Buffer.byteLength(text + header + body + footer) <= CAPS.text_max_bytes) {
      text += header + body + footer;
      continue;
    }
    // First source that does not fit whole: keep complete lines that fit.
    const budget = CAPS.text_max_bytes - Buffer.byteLength(text + header + footer) - 120;
    if (budget > 0) {
      let kept = '';
      let keptLines = 0;
      for (const line of body.split('\n')) {
        if (Buffer.byteLength(kept + line + '\n') > budget) break;
        kept += line + '\n';
        keptLines++;
      }
      if (keptLines > 0) {
        text += header + kept + footer +
          `(${lines - keptLines} more lines of game/${source.path} not shown)\n\n`;
        omittedBytes += source.bytes - Buffer.byteLength(kept);
        continue;
      }
    }
    omittedFiles++;
    omittedBytes += source.bytes;
  }
  if (omittedFiles > 0 || omittedBytes > 0) {
    text += `(${omittedFiles} whole source files, ${omittedBytes} bytes of source, not shown)\n`;
  }

  return canonicalJson({
    schema: 'makefun/dossier/v1',
    game: { files, file_count: files.length, total_bytes: gameBytes },
    screenshots,
    text,
  });
}

mkdirSync(destination, { recursive: true });
stage('game');
stage('screenshots');

try {
  const dossier = buildDossier(destination);
  writeFileSync(join(destination, 'dossier.json'), dossier);
  console.log(`Turbo Tumble Kart GP staged in ${destination} (game, screenshots, dossier.json)`);
} catch (problem) {
  const message = problem instanceof Error ? problem.message : String(problem);
  console.error(`dossier refused: ${message}`);
  process.exitCode = 1;
}
