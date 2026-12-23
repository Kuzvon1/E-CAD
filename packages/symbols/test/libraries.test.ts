import { describe, expect, it } from 'vitest';
import { validateSymbolLibraryFile } from '@ecad/core';
import {
  BuiltinLibraryIds,
  builtinLibraries,
  checkSymbolLibrary,
  createSymbolCatalog,
} from '../src/index';

/**
 * Namen von Bussystemen und Herstellern dürfen nirgends im Produkt stehen (CLAUDE.md, ADR 0067).
 * Geprüft wird jeweils das ganze Wort.
 */
const BRANDS = [
  'abb bacnet beckhoff berker busch dali eaton echelon eib enocean ethercat feller gira hager',
  'instabus interbus jaeger jung knx konnex legrand lon lonworks loxone mdt merten modbus',
  'phoenix profibus profinet s7 schneider siemens simatic sinamics theben wago weinzierl zigbee',
]
  .join(' ')
  .split(' ');

const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u);

describe('mitgelieferte Bibliotheken (M11)', () => {
  it('sind genau die vier IDs, die erste bleibt die Standardbibliothek', () => {
    expect(builtinLibraries.map((l) => l.libraryId)).toEqual([
      'ecad.iec60617',
      'ecad.fluid',
      'ecad.process',
      'ecad.building',
    ]);
    expect(BuiltinLibraryIds).toEqual(builtinLibraries.map((l) => l.libraryId));
  });

  it.each(builtinLibraries.map((l) => [l.libraryId, l] as const))(
    '%s besteht Strukturprüfung und core-Validator',
    (_, lib) => {
      expect(checkSymbolLibrary(lib)).toEqual([]);
      expect(validateSymbolLibraryFile(JSON.parse(JSON.stringify(lib))).ok).toBe(true);
      expect(lib.license).toBe('CC0-1.0');
    },
  );

  it('Katalog: alle vier mitgeliefert, nicht ersetzbar, nicht entfernbar', () => {
    const catalog = createSymbolCatalog();
    expect(catalog.libraries().map((l) => [l.libraryId, l.builtin])).toEqual(
      BuiltinLibraryIds.map((id) => [id, true]),
    );
    for (const lib of builtinLibraries) {
      const res = catalog.addLibrary({ ...lib, version: '9.0.0' });
      expect(res.ok ? null : res.error.params).toEqual({ reason: 'builtinId' });
      expect(catalog.removeLibrary(lib.libraryId)).toBe(false);
      expect(catalog.getLibrary(lib.libraryId)).toBe(lib);
    }
  });

  it('Suche geht über alle Bibliotheken', () => {
    const catalog = createSymbolCatalog();
    const [first] = builtinLibraries;
    const sample = first?.symbols.find((s) => s.key === 'contact.no');
    if (first === undefined || sample === undefined) throw new Error('contact.no fehlt');
    catalog.addLibrary({ ...first, libraryId: 'test.lib', symbols: [sample] });
    const hits = catalog.search('Schließer', { language: 'de', limit: 500 });
    expect(new Set(hits.map((h) => h.libraryId))).toEqual(new Set(['ecad.iec60617', 'test.lib']));
  });

  it('gleich gute Treffer: elektrische Symbole vor Fluid und Verfahren', () => {
    const catalog = createSymbolCatalog();
    for (const query of ['Motor', 'Pumpe', 'Druckschalter', 'Pressostat', 'Gebläse', 'Durchfluss'])
      expect(catalog.search(query, { language: 'de' })[0]?.libraryId, query).toBe('ecad.iec60617');
    // Ein genauer Name findet sein Symbol weiterhin zuerst.
    expect(catalog.search('Kreiselpumpe', { language: 'de' })[0]?.key).toBe('pump.centrifugal');
    expect(catalog.search('Hydromotor', { language: 'de' })[0]?.key).toBe('motor.hydraulic');
  });

  it('kein Bus- oder Herstellername in Namen, Beschreibungen, Stichwörtern und Schlüsseln', () => {
    const found: string[] = [];
    for (const lib of builtinLibraries) {
      const texts = [
        lib.libraryId,
        lib.name.de,
        lib.name.en,
        ...lib.categories.flatMap((c) => [c.id, c.name.de, c.name.en]),
        ...lib.symbols.flatMap((s) => [
          s.key,
          s.name.de,
          s.name.en,
          s.description.de,
          s.description.en,
          ...s.keywords,
          ...s.graphics.flatMap((g) => (g.kind === 'text' ? [g.content] : [])),
          ...s.connections.map((c) => c.defaultName),
        ]),
      ];
      for (const text of texts)
        if (words(text).some((w) => BRANDS.includes(w))) found.push(`${lib.libraryId}: ${text}`);
    }
    expect(found).toEqual([]);
  });
});
