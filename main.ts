// SKYBOUND: SOUTHERN CIRCUIT — competition entry point.
//
// The game is this repository's game/ directory: plain static files a desktop browser loads
// offline (game/index.html plus its ES modules, no third-party library and no network request).
// This program hands it in, exactly as the make.fun kit asks: it copies game/ and screenshots/
// from beside this file into the entry directory (/output inside the grader, MAKEFUN_OUTPUT_DIR
// outside it) and writes dossier.json, the summary the judge reads, with the vendored library.
//
//   npm run build            # MAKEFUN_OUTPUT_DIR=out node main.ts
//   node main.ts             # writes straight to /output
//
// Node 22.18+ runs this file as-is: type stripping only, no build step and no dependency.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's own caps (the kit's gate.json): only text_max_bytes shapes the bytes; the rest
// refuse an entry the scorer would refuse, so a bad entry fails here instead of there.
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

/** Every file under `dir`, as paths relative to `dir`, sorted — used for the build report. */
function walk(dir: string, root = dir): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full, root));
    else found.push(relative(root, full).split('\\').join('/'));
  }
  return found.sort();
}

/** Bytes of a directory tree, so the report can show how much room the game has left. */
function bytesOf(dir: string): number {
  let total = 0;
  for (const path of walk(dir)) total += statSync(join(dir, path)).size;
  return total;
}

const gameDir = join(here, 'game');
const shotsDir = join(here, 'screenshots');
if (!existsSync(join(gameDir, 'index.html'))) {
  throw new Error('game/index.html is missing: the game must be a static page under game/');
}

mkdirSync(out, { recursive: true });
// Start from a clean copy so a stale file from an earlier build never ends up in the entry.
for (const name of ['game', 'screenshots']) rmSync(join(out, name), { recursive: true, force: true });
cpSync(gameDir, join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(shotsDir)) cpSync(shotsDir, join(out, 'screenshots'), { recursive: true });

writeFileSync(join(out, 'dossier.json'), buildDossier(out, CAPS));

const gameFiles = walk(join(out, 'game'));
const shotFiles = existsSync(join(out, 'screenshots')) ? walk(join(out, 'screenshots')) : [];
const gameBytes = bytesOf(join(out, 'game'));
const dossierBytes = statSync(join(out, 'dossier.json')).size;
const overCap = gameFiles.length > CAPS.game_max_files || gameBytes > CAPS.game_max_bytes;

console.log(`SKYBOUND — entry written to ${out}`);
console.log(`  game/        ${gameFiles.length} files, ${(gameBytes / 1024).toFixed(1)} KiB (cap ${CAPS.game_max_files} files / 48 MiB)`);
console.log(`  screenshots/ ${shotFiles.length} images: ${shotFiles.join(', ') || 'none'}`);
console.log(`  dossier.json ${(dossierBytes / 1024).toFixed(1)} KiB`);
if (overCap) {
  console.error('  ! the game tree is over its cap; the gate would refuse this entry');
  process.exitCode = 1;
}
if (shotFiles.length < 3 || shotFiles.length > CAPS.screenshots.max) {
  console.error(`  ! expected 3 or 4 screenshots, found ${shotFiles.length}`);
  process.exitCode = 1;
}

// The screenshots are real captures of the game's own code. Keeping the query each one was
// staged with beside them makes that reproducible: reopen the URL, get the same frame.
const shotsManifest = join(here, 'shots.json');
if (existsSync(shotsManifest)) {
  const read = JSON.parse(readFileSync(shotsManifest, 'utf8')) as { name: string; query: string }[];
  const missing = read.filter((s) => !shotFiles.includes(s.name));
  if (missing.length) {
    console.error(`  ! shots.json names images that are not in screenshots/: ${missing.map((m) => m.name).join(', ')}`);
    process.exitCode = 1;
  }
}
