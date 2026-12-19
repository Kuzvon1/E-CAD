import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtinLibrary } from '@ecad/symbols';
import type { Logger } from '@ecad/core/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createSymbolLibraryFiles,
  nodeSymbolLibraryFileSystem,
  writeTextAtomic,
} from './symbolLibraryFiles';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'ecad-lib-'));
  dirs.push(d);
  return d;
}

describe('symbolLibraryFiles (Review)', () => {
  it('liest Dateien mit UTF-8-BOM (N1)', async () => {
    const dir = await tempDir();
    const path = join(dir, 'a.ecadlib.json');
    await writeFile(path, `\uFEFF${JSON.stringify(builtinLibrary)}`, 'utf8');
    const files = createSymbolLibraryFiles({
      dialogs: {
        pickSymbolLibraryImportPath: () => Promise.resolve(path),
        pickSymbolLibraryExportPath: () => Promise.resolve(null),
      },
      fs: nodeSymbolLibraryFileSystem,
      logger: silent,
    });
    expect((await files.importFile()).ok).toBe(true);
  });

  it('schreibt atomar: Ziel ersetzt, keine Temp-Reste (N3)', async () => {
    const dir = await tempDir();
    const target = join(dir, 'out.ecadlib.json');
    await writeFile(target, 'alt', 'utf8');
    await writeTextAtomic(target, 'neu');
    expect(await readFile(target, 'utf8')).toBe('neu');
    expect(await readdir(dir)).toEqual(['out.ecadlib.json']);
  });

  it('lässt das Ziel bei Fehler unverändert und räumt auf (N3)', async () => {
    const dir = await tempDir();
    // Ziel ist ein Verzeichnis: rename schlägt fehl
    const target = join(dir, 'ziel');
    await mkdir(target);
    await expect(writeTextAtomic(target, 'neu')).rejects.toThrow();
    expect(await readdir(dir)).toEqual(['ziel']);
  });
});
