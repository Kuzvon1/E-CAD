/**
 * Baut den NSIS-Installer (M12 T9, ADR 0071) aus dem Ordner `release/win-unpacked`, den `pnpm dist` erzeugt hat.
 * Installer und geprüfter Ordner haben so dasselbe Archiv. Es wird nichts ausgeführt oder installiert.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const appDir = resolve(import.meta.dirname, '..');
const unpacked = join(appDir, 'release/win-unpacked');

process.env.ELECTRON_BUILDER_CACHE = resolve(appDir, '../../tmp/electron-builder-cache');
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

if (!existsSync(join(unpacked, 'resources/app.asar'))) {
  throw new Error('release/win-unpacked fehlt: zuerst `pnpm --filter @ecad/desktop dist`');
}

const { build, Platform, Arch } = await import('electron-builder');
const { default: config } = await import('../electron-builder.config.mjs');
const written = await build({
  projectDir: appDir,
  prepackaged: unpacked,
  targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
  config,
  publish: 'never',
});
process.stdout.write(`${written.join('\n')}\n`);
