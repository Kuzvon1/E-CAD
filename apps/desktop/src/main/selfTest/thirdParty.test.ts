import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  formatThirdParty,
  helperPackageOf,
  packageDirOf,
  readLicensedPackage,
} from '../../../scripts/thirdParty';

const root = mkdtempSync(join(tmpdir(), 'ecad-lic-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function packageDir(name: string, files: Record<string, string>): string {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', license: 'MIT' }),
  );
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return dir;
}

describe('THIRD-PARTY.txt', () => {
  it('findet den Paketordner auch bei pnpm und virtuellen Modulen', () => {
    expect(packageDirOf('C:\\r\\node_modules\\.pnpm\\a@1\\node_modules\\a\\index.js')).toBe(
      'C:/r/node_modules/.pnpm/a@1/node_modules/a',
    );
    expect(packageDirOf('\0/r/node_modules/@x/y/dist/z.js?commonjs-proxy')).toBe(
      '/r/node_modules/@x/y',
    );
    expect(packageDirOf('/r/packages/core/src/index.ts')).toBeNull();
    expect(helperPackageOf('\0vite/preload-helper.js')).toBe('vite');
    expect(helperPackageOf('\0rolldown/runtime.js')).toBe('rolldown');
    expect(helperPackageOf('/r/node_modules/vite/x.js')).toBeNull();
  });

  it('nimmt Lizenz und NOTICE auf, sortiert', () => {
    const b = readLicensedPackage(packageDir('b', { 'LICENSE.md': 'Text B', NOTICE: 'Hinweis' }));
    const a = readLicensedPackage(packageDir('a', { licence: 'Text A' }));
    const out = formatThirdParty([b, a]);
    expect(out.indexOf('a 1.0.0 (MIT)')).toBeLessThan(out.indexOf('b 1.0.0 (MIT)'));
    expect(out).toContain('Text B\n\nHinweis');
  });

  it('ein Paket ohne Lizenztext bricht ab', () => {
    const dir = packageDir('leer', { 'README.md': 'MIT' });
    expect(() => readLicensedPackage(dir)).toThrow('Paket ohne Lizenztext: leer@1.0.0');
  });
});
