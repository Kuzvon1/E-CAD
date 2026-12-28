/**
 * Testfassung aus demselben Archiv (ADR 0071): das unveränderte Electron (`electron.exe`, ohne gesetzte Fuses, damit
 * Playwright `--inspect` nutzen kann) mit `resources/app.asar` der Auslieferung. Ergebnis: `release/e2e/electron.exe`.
 */
import { copyFileSync, cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const appDir = resolve(import.meta.dirname, '..');
const target = join(appDir, 'release/e2e');
const require = createRequire(import.meta.url);
const electronDist = join(dirname(require.resolve('electron/package.json')), 'dist');

rmSync(target, { recursive: true, force: true });
cpSync(electronDist, target, { recursive: true });
rmSync(join(target, 'resources/default_app.asar'));
copyFileSync(
  join(appDir, 'release/win-unpacked/resources/app.asar'),
  join(target, 'resources/app.asar'),
);
process.stdout.write(`ECAD_E2E_EXE=${join(target, 'electron.exe')}\n`);
