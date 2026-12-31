/**
 * Erzeugt die Bilder des Handbuchs (`docs/handbuch/bilder/`) aus dem gebauten Programm, unsichtbar im
 * Hintergrundfenster und nur mit eigenen Beispieldaten. Aufruf: `node scripts/manualImages.mjs [-g <name>]`
 * in `apps/desktop`, vorher `pnpm build`. Die Bilder des Tutorials entstehen zusammen: `-g Tutorial`.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const playwright = join(dirname(require.resolve('@playwright/test/package.json')), 'cli.js');
const result = spawnSync(
  process.execPath,
  [playwright, 'test', 'm12-manual-images', 'tutorial.e2e', ...process.argv.slice(2)],
  {
    cwd: desktop,
    stdio: 'inherit',
    env: { ...process.env, ECAD_MANUAL_IMAGES: '1', ECAD_E2E_WINDOW: 'background' },
  },
);
process.exit(result.status ?? 1);
