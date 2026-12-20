import { builtinLibrary } from '@ecad/symbols';
import type { Logger, SymbolLibraryFile } from '@ecad/core/contracts';
import { SymbolLimits } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  createSymbolLibraryFiles,
  toSymbolLibraryFileName,
  type SymbolLibraryFileSystem,
} from './symbolLibraryFiles';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

function setup(options: { size?: number; text?: string; importPath?: string | null } = {}) {
  const writes: { path: string; content: string }[] = [];
  const read = vi.fn((_path: string) => Promise.resolve(options.text ?? ''));
  const fs: SymbolLibraryFileSystem = {
    fileSize: () => Promise.resolve(options.size ?? 10),
    readText: read,
    writeText: (path, content) => {
      writes.push({ path, content });
      return Promise.resolve();
    },
  };
  const files = createSymbolLibraryFiles({
    dialogs: {
      pickSymbolLibraryImportPath: () =>
        Promise.resolve(
          options.importPath === undefined ? 'C:/lib.ecadlib.json' : options.importPath,
        ),
      pickSymbolLibraryExportPath: () => Promise.resolve('C:/out/lib'),
    },
    fs,
    logger: silent,
  });
  return { files, writes, read };
}

describe('symbolLibraryFiles', () => {
  it('importiert eine gültige Bibliothek', async () => {
    const { files } = setup({ text: JSON.stringify(builtinLibrary) });
    const result = await files.importFile();
    expect(result.ok).toBe(true);
  });

  it('entfernt unbekannte Felder beim Import und protokolliert sie (ADR 0023)', async () => {
    const warn = vi.fn();
    const symbol = builtinLibrary.symbols[0];
    if (symbol === undefined) throw new Error('Bibliothek ohne Symbole');
    const text = JSON.stringify({
      ...builtinLibrary,
      zukunft: 1,
      symbols: [{ ...symbol, neuesFeld: 'x' }, ...builtinLibrary.symbols.slice(1)],
    });
    const files = createSymbolLibraryFiles({
      dialogs: {
        pickSymbolLibraryImportPath: () => Promise.resolve('C:/lib.ecadlib.json'),
        pickSymbolLibraryExportPath: () => Promise.resolve(null),
      },
      fs: {
        fileSize: () => Promise.resolve(10),
        readText: () => Promise.resolve(text),
        writeText: () => Promise.resolve(),
      },
      logger: { ...silent, warn },
    });
    const result = await files.importFile();
    expect(result.ok && result.value).toEqual(builtinLibrary);
    expect(warn).toHaveBeenCalledWith('symbol library import: unknown fields ignored', {
      fields: ['library.zukunft', 'library.symbols[0].neuesFeld'],
    });
  });

  it('prüft die Größe vor dem Lesen', async () => {
    const { files, read } = setup({ size: SymbolLimits.libraryFileMaxBytes + 1 });
    const result = await files.importFile();
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_SYMBOL_LIBRARY' } });
    expect(read).not.toHaveBeenCalled();
  });

  it('meldet kaputtes JSON und ungültige Inhalte als INVALID_SYMBOL_LIBRARY', async () => {
    expect(await setup({ text: '{kaputt' }).files.importFile()).toMatchObject({
      ok: false,
      error: { code: 'INVALID_SYMBOL_LIBRARY' },
    });
    expect(await setup({ text: '{"format":"x"}' }).files.importFile()).toMatchObject({
      ok: false,
      error: { code: 'INVALID_SYMBOL_LIBRARY' },
    });
  });

  it('Abbruch im Dialog ergibt CANCELLED', async () => {
    const { files } = setup({ importPath: null });
    expect(await files.importFile()).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  });

  it('exportiert mit Endung und prüft erneut', async () => {
    const { files, writes } = setup();
    const result = await files.exportFile(builtinLibrary);
    expect(result.ok).toBe(true);
    expect(writes[0]?.path).toBe('C:/out/lib.ecadlib.json');
    const bad = await files.exportFile({
      ...builtinLibrary,
      format: 'x',
    } as unknown as SymbolLibraryFile);
    expect(bad).toMatchObject({ ok: false, error: { code: 'INVALID_SYMBOL_LIBRARY' } });
    expect(writes).toHaveLength(1);
  });

  it('bereinigt Dateinamen', () => {
    expect(toSymbolLibraryFileName('a/b:c')).toBe('a_b_c.ecadlib.json');
    expect(toSymbolLibraryFileName('')).toBe('library.ecadlib.json');
  });
});
