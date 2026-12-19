import { describe, expect, it } from 'vitest';
import type { SymbolLibraryFile } from '../src/index';
import {
  SymbolLibraryFormat,
  validateProjectSymbol,
  validateSymbolDefinition,
  validateSymbolLibraryFile,
} from '../src/index';
import {
  TestConnectionGrid,
  testProjectSymbol,
  testSymbolList,
  testSymbols,
} from '../src/test-support/index';

const GRID = TestConnectionGrid;

/** Element eines Arrays (Test-Hilfe, statt `!`). */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- Zugriffstyp wird am Aufrufer festgelegt
function el<T>(list: unknown, index: number): T {
  const v = (list as T[])[index];
  if (v === undefined) throw new Error('missing element');
  return v;
}

/** Unveränderliche Änderung einer Definition. */
function mod(update: (d: Record<string, unknown>) => void): unknown {
  const d = JSON.parse(JSON.stringify(testSymbols.coil)) as Record<string, unknown>;
  update(d);
  return d;
}

function reasonOf(value: unknown, grid = GRID): string | undefined {
  const r = validateSymbolDefinition(value, grid);
  if (r.ok) return undefined;
  expect(r.error.code).toBe('INVALID_SYMBOL_LIBRARY');
  const reason = r.error.params?.['reason'];
  return typeof reason === 'string' ? reason : undefined;
}

describe('validateSymbolDefinition', () => {
  it('alle Testsymbole sind gültig', () => {
    for (const d of testSymbolList) expect(validateSymbolDefinition(d, GRID).ok).toBe(true);
  });

  const invalid: readonly [string, (d: Record<string, unknown>) => void, string][] = [
    [
      'Anschluss neben dem Raster',
      (d) => {
        el<{ position: { x: number } }>(d['connections'], 0).position.x = 100;
      },
      'offGrid',
    ],
    [
      'doppelte Anschluss-ID',
      (d) => {
        el<{ id: string }>(d['connections'], 1).id = 'c1';
      },
      'duplicateKey',
    ],
    [
      'doppelter Textplatzhalter',
      (d) => {
        el<{ key: string }>(d['textSlots'], 1).key = 'designation';
      },
      'duplicateKey',
    ],
    [
      'unbekannte Funktion',
      (d) => {
        d['functionKind'] = 'ufo';
      },
      'invalidEnum',
    ],
    [
      'leerer Name (en)',
      (d) => {
        d['name'] = { de: 'Spule', en: '' };
      },
      'tooShort',
    ],
    [
      'Nicht-Ganzzahl',
      (d) => {
        el<{ start: { x: number } }>(d['graphics'], 0).start.x = 1.5;
      },
      'notInteger',
    ],
    [
      'außerhalb maxExtent',
      (d) => {
        el<{ end: { y: number } }>(d['graphics'], 0).end.y = 50_001;
      },
      'outOfRange',
    ],
    [
      'zu viele Grafiken',
      (d) => {
        const g = (d['graphics'] as unknown[])[0];
        d['graphics'] = Array.from({ length: 1001 }, () => g);
      },
      'tooMany',
    ],
    [
      'keine Grafik',
      (d) => {
        d['graphics'] = [];
      },
      'noGraphics',
    ],
    [
      'unbekannte Zusatzfeld',
      (d) => {
        d['extra'] = 1;
      },
      'unknownField',
    ],
    [
      'ungültiger Schlüssel',
      (d) => {
        d['key'] = 'Coil Test';
      },
      'invalidKey',
    ],
    [
      'Revision 0',
      (d) => {
        d['revision'] = 0;
      },
      'outOfRange',
    ],
  ];
  for (const [name, update, reason] of invalid) {
    it(`lehnt ab: ${name}`, () => {
      expect(reasonOf(mod(update))).toBe(reason);
    });
  }

  it('Raster ist Parameter: 400er-Anschluss passt nicht auf 300er-Raster', () => {
    expect(reasonOf(testSymbols.coil, 300)).toBe('offGrid');
  });

  it('Projektsymbol: Entitätsprüfung inkl. Definition', () => {
    const ok = testProjectSymbol(testSymbols.coil, '00000000-0000-4000-8000-000000000001');
    expect(validateProjectSymbol(ok).ok).toBe(true);
    const bad = { ...ok, connectionGrid: 300 };
    expect(validateProjectSymbol(bad).ok).toBe(false);
  });
});

function library(): SymbolLibraryFile {
  return {
    format: SymbolLibraryFormat.id,
    formatVersion: 1,
    libraryId: 'ecad.test',
    version: '1.0.0',
    name: { de: 'Test', en: 'Test' },
    license: 'CC0-1.0',
    connectionGrid: GRID,
    categories: [
      { id: 'test', parentId: null, name: { de: 'Test', en: 'Test' }, sortOrder: 0 },
      { id: 'test.sub', parentId: 'test', name: { de: 'Unter', en: 'Sub' }, sortOrder: 1 },
    ],
    symbols: testSymbolList,
  };
}

function libReason(raw: unknown): string | undefined {
  const r = validateSymbolLibraryFile(raw);
  if (r.ok) return undefined;
  expect(r.error.code).toBe('INVALID_SYMBOL_LIBRARY');
  const reason = r.error.params?.['reason'];
  return typeof reason === 'string' ? reason : undefined;
}

describe('validateSymbolLibraryFile', () => {
  it('gültige Bibliothek', () => {
    expect(validateSymbolLibraryFile(library()).ok).toBe(true);
  });
  it('falsche Format-ID', () => {
    expect(libReason({ ...library(), format: 'x' })).toBe('invalidFormat');
  });
  it('neuere Formatversion', () => {
    expect(libReason({ ...library(), formatVersion: 2 })).toBe('unsupportedVersion');
  });
  it('ungültige Bibliotheksversion', () => {
    expect(libReason({ ...library(), version: '1.0' })).toBe('invalidVersion');
  });
  it('Symbolschlüssel doppelt', () => {
    const lib = library();
    expect(libReason({ ...lib, symbols: [...lib.symbols, lib.symbols[0]] })).toBe('duplicateKey');
  });
  it('unbekannte Kategorie eines Symbols', () => {
    const lib = library();
    const first = lib.symbols[0];
    if (first === undefined) throw new Error('symbol');
    expect(libReason({ ...lib, symbols: [{ ...first, categoryId: 'nix' }] })).toBe(
      'unknownCategory',
    );
  });
  it('Kategorie-Zyklus und fehlender Elternknoten', () => {
    const lib = library();
    const cat = (id: string, parentId: string | null) => ({
      id,
      parentId,
      name: { de: 'a', en: 'a' },
      sortOrder: 0,
    });
    expect(
      libReason({ ...lib, categories: [cat('test', 'test.sub'), cat('test.sub', 'test')] }),
    ).toBe('cycle');
    expect(libReason({ ...lib, categories: [cat('test', 'nix')] })).toBe('unknownReference');
    expect(libReason({ ...lib, categories: [cat('test', null), cat('test', null)] })).toBe(
      'duplicateKey',
    );
  });
  it('Definition wird gegen das Raster der Bibliothek geprüft', () => {
    expect(libReason({ ...library(), connectionGrid: 300 })).toBe('offGrid');
  });
  it('kein Objekt', () => {
    expect(libReason(null)).toBe('notObject');
  });
});

describe('Symbol contactKind (optional)', () => {
  it('akzeptiert NO/NC/CO und fehlendes Feld', () => {
    expect(reasonOf(mod(() => undefined))).toBeUndefined();
    for (const k of ['NO', 'NC', 'CO']) {
      expect(reasonOf(mod((d) => (d['contactKind'] = k)))).toBeUndefined();
    }
  });
  it('lehnt unbekannte Werte ab', () => {
    expect(reasonOf(mod((d) => (d['contactKind'] = 'XX')))).toBe('invalidEnum');
    expect(reasonOf(mod((d) => (d['contactKind'] = 1)))).toBeDefined();
  });
});
