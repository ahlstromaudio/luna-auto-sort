// Packs only what the Add On runs on into luna-auto-sort.lunaaddon: `npm run pack`.
// `ua-builder pack` zips the whole folder (less tests, node_modules, dotfiles), which would
// ship the developer notes (CLAUDE.md), docs/, scripts/ and package files to every user.
// This copies the shipping files into a temporary folder of the same name and packs that.
import { cpSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SHIP = [
  'manifest.json', 'index.html', 'style.css', 'icon.png', 'screenshot.png', 'LICENSE', 'README.md',
  'prefs.js', 'logic.js', 'analysis.js', 'song.js', 'song-session.js', 'newmix.js', 'stems.js', 'importer.js', 'tutorial.js', 'main.js',
  'vendor',
];
const work = mkdtempSync(join(tmpdir(), 'session-prep-'));
const dir = join(work, basename(root)); // LUNA installs the folder under this name
mkdirSync(dir);
try {
  for (const f of SHIP) cpSync(join(root, f), join(dir, f), { recursive: true });
  const cli = join(root, 'node_modules', '.bin', 'ua-builder');
  // --no-vendor: vendor/ was copied as it is in the repo (refresh it with a plain pack first if needed).
  execFileSync(cli, ['pack', dir, '--no-vendor', '--out', join(root, `${basename(root)}.lunaaddon`)], { stdio: 'inherit' });
} finally {
  rmSync(work, { recursive: true, force: true });
}
