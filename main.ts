// Token Launch Radar v2 — entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot, runs the valuation model in lib/model.ts, and writes the
// hand-in into the output directory:
//   board.json    the ranked board (the gate reads this)
//   data.js       the dashboard's data payload, written beside the page
//   dashboard/    the static page (index.html, app.css, app.js), copied from this repo
//   screenshots/  the three hand-in images, copied from this repo
//   dossier.json  the judge's dossier, built last with vendor/makefun-board.ts
//
// Local run:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
// In the grader's container the defaults apply: /input/snapshot.json and /output.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

/** Read `--flag value` or `--flag=value` from argv; fall back when absent. */
function flagValue(flag: string, fallback: string): string {
  const args = process.argv.slice(2);
  const pair = args.find((a) => a.startsWith(`--${flag}=`));
  if (pair !== undefined) return pair.slice(flag.length + 3);
  const at = args.indexOf(`--${flag}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1]! : fallback;
}

function fail(message: string): never {
  process.stderr.write(`radar v2: ${message}\n`);
  process.exit(1);
}

const inputPath = flagValue('input', '/input');
const snapshotFile = inputPath.endsWith('.json') ? inputPath : join(inputPath, 'snapshot.json');
if (!existsSync(snapshotFile)) {
  fail(`no snapshot at ${snapshotFile} (pass --input <file|dir> or mount the sealed /input)`);
}
const outDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);

const problem = boardIssue(board, snapshot);
if (problem !== null) fail(`the model produced a board the gate would refuse: ${problem}`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), JSON.stringify({ rows: board }, null, 0) + '\n');
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

/** Copy a repo directory's visible regular files into the output; returns the names copied. */
function copyTree(name: string): string[] {
  const from = join(repoRoot, name);
  const to = join(outDir, name);
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const entry of readdirSync(from)) {
    if (entry.startsWith('.')) continue;
    const src = join(from, entry);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, entry));
    names.push(entry);
  }
  return names;
}

const pageFiles = copyTree('dashboard');
if (!pageFiles.includes('index.html')) fail('dashboard/ holds no index.html');

const shots = copyTree('screenshots');
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
if (shots.length < 3 || shots.length > 4) fail(`screenshots/ holds ${shots.length} images; the hand-in needs 3 or 4`);
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) fail(`screenshots/${name}: names are letters, digits and . _ -, 1-128 characters`);
}

// Written last and byte-exact: the scorer rebuilds the dossier from this same output and
// compares, so nothing may be written to the output after this line.
const dossier = buildDossier(outDir, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
writeFileSync(join(outDir, 'dossier.json'), dossier);

process.stdout.write(
  `radar v2: snapshot of ${snapshot.as_of}: ${snapshot.protocols.length} protocols scanned, ` +
    `${snapshot.watchlist.length} on the watchlist (all covered), board of ${board.length} rows ` +
    `(${radar.stats.early_rows} early finds below the floor), ${radar.stats.live_protocols} tokenised peers set aside as comps\n` +
    `radar v2: wrote board.json, data.js, dashboard/ (${pageFiles.length} files), screenshots/ (${shots.length} images), dossier.json (${dossier.length} bytes)\n`,
);
