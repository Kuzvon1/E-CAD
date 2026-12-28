/**
 * Baut die Auslieferung als Ordner `release/win-unpacked` aus dem vorhandenen `out/` (ADR 0071). Kein Installer,
 * nichts wird installiert. Die Hilfsprogramme von electron-builder landen unter `<Repo>/tmp/`.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const appDir = resolve(import.meta.dirname, '..');
const releaseDir = join(appDir, 'release');
const stageDir = join(releaseDir, 'app');

process.env.ELECTRON_BUILDER_CACHE = resolve(appDir, '../../tmp/electron-builder-cache');
// Kein Zertifikat: nicht im Zertifikatsspeicher des Rechners danach suchen.
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

if (!existsSync(join(appDir, 'out/main/index.js'))) {
  throw new Error('out/ fehlt: zuerst `electron-vite build`');
}
rmSync(stageDir, { recursive: true, force: true });
rmSync(join(releaseDir, 'win-unpacked'), { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });
cpSync(join(appDir, 'out'), join(stageDir, 'out'), { recursive: true });
const source = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
const packaged = {
  name: 'ecad-studio',
  productName: 'ECAD Studio',
  version: source.version,
  description: 'ECAD Studio',
  author: 'ECAD Studio',
  license: source.license,
  type: source.type,
  main: source.main,
};
writeFileSync(join(stageDir, 'package.json'), `${JSON.stringify(packaged, null, 2)}\n`);

const { build, Platform, Arch } = await import('electron-builder');
const { default: config } = await import('../electron-builder.config.mjs');
await build({
  projectDir: appDir,
  targets: Platform.WINDOWS.createTarget('dir', Arch.x64),
  config,
  publish: 'never',
});
