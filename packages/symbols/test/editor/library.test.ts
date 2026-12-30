import { describe, expect, it } from 'vitest';
import { validateSymbolLibraryFile, type SymbolDefinition } from '@ecad/core';
import {
  newSymbolDefinition,
  newUserLibrary,
  putSymbolIntoLibrary,
  userLibraryId,
} from '../../src/index';

/** Selbst gezeichnetes Testsymbol: Kasten mit zwei Anschlüssen. */
function box(key: string, categoryId = ''): SymbolDefinition {
  const stroke = { width: null, lineType: null };
  return {
    ...newSymbolDefinition('resistor', key),
    categoryId,
    name: { de: 'Kasten', en: 'Box' },
    graphics: [
      {
        kind: 'rectangle',
        origin: { x: -200, y: -400 },
        width: 400,
        height: 800,
        filled: false,
        stroke,
      },
    ],
    connections: [
      { id: '1', defaultName: '1', position: { x: 0, y: -400 }, direction: 'up', nameLabel: null },
      { id: '2', defaultName: '2', position: { x: 0, y: 400 }, direction: 'down', nameLabel: null },
    ],
  };
}

const empty = newUserLibrary('user.test', 'Test', 400);

function put(library = empty, symbol = box('own.box'), replace = false) {
  const result = putSymbolIntoLibrary(library, symbol, { replace });
  if (!result.ok) throw new Error(JSON.stringify(result.error.params));
  return result.value;
}

describe('putSymbolIntoLibrary', () => {
  it('fügt an, erhöht die letzte Stelle und legt die Kategorie an', () => {
    const file = put();
    expect(file.version).toBe('1.0.1');
    expect(file.symbols.map((s) => [s.key, s.categoryId])).toEqual([['own.box', 'custom']]);
    expect(file.categories.map((c) => c.name.de)).toEqual(['Eigene Symbole']);
    expect(validateSymbolLibraryFile(file).ok).toBe(true);
    expect(put(file, box('own.other')).version).toBe('1.0.2');
  });

  it('übernimmt Kategorien der mitgelieferten Bibliothek mit Namen', () => {
    const file = put(empty, box('own.box', 'contacts'));
    expect(file.categories[0]?.id).toBe('contacts');
    expect(file.categories[0]?.name.de).not.toBe('contacts');
  });

  it('überschreibt einen vorhandenen Schlüssel nur auf Wunsch und erhöht dann die Revision', () => {
    const file = put();
    const changed = { ...box('own.box'), name: { de: 'Neu', en: 'New' } };
    const refused = putSymbolIntoLibrary(file, changed, { replace: false });
    expect(refused.ok ? '' : refused.error.params?.['reason']).toBe('symbolKeyExists');
    const replaced = put(file, changed, true);
    expect(replaced.symbols).toHaveLength(1);
    expect(replaced.symbols[0]?.revision).toBe(2);
    expect(replaced.symbols[0]?.name.de).toBe('Neu');
    // Unveränderter Inhalt: gleiche Revision, Version steigt trotzdem.
    const again = put(replaced, changed, true);
    expect([again.symbols[0]?.revision, again.version]).toEqual([2, '1.0.3']);
  });

  it('lehnt Anschlüsse neben dem Raster der Bibliothek ab', () => {
    const result = putSymbolIntoLibrary(newUserLibrary('user.grid', 'Grid', 300), box('own.box'), {
      replace: false,
    });
    expect(result.ok ? '' : result.error.params?.['reason']).toBe('offGrid');
  });
});

describe('userLibraryId', () => {
  it('bildet gültige, freie Kennungen', () => {
    expect(userLibraryId('Meine Bauteile (Öl)', new Set())).toBe('user.meine-bauteile-oel');
    expect(userLibraryId('A', new Set(['user.a', 'user.a-2']))).toBe('user.a-3');
    expect(userLibraryId('???', new Set())).toBe('user.library');
    const long = userLibraryId('x'.repeat(200), new Set());
    expect(validateSymbolLibraryFile(put({ ...empty, libraryId: long })).ok).toBe(true);
  });
});
