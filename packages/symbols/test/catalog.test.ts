import type { SymbolDefinition } from '@ecad/core';
import { describe, expect, it } from 'vitest';
import { BuiltinLibraryIds, builtinLibrary, createSymbolCatalog } from '../src/index';

const id = builtinLibrary.libraryId;

function mustFind(key: string): SymbolDefinition {
  const def = builtinLibrary.symbols.find((s) => s.key === key);
  if (def === undefined) throw new Error(`Symbol fehlt: ${key}`);
  return def;
}

describe('Symbolkatalog', () => {
  const catalog = createSymbolCatalog();

  it('findet „Schließer“ und „NO contact“ an erster Stelle', () => {
    const de = catalog.search('Schließer', { language: 'de' });
    expect(de[0]?.key).toBe('contact.no');
    expect(catalog.search('Schliesser', { language: 'de' })[0]?.key).toBe('contact.no');
    const en = catalog.search('NO contact', { language: 'en' });
    expect(en[0]?.key).toBe('contact.no');
    expect(de.length).toBeGreaterThan(3);
  });

  it('sucht auch über Stichwörter, Schlüssel und Funktion', () => {
    expect(catalog.search('Notaus', { language: 'de' }).map((h) => h.key)).toContain('push.estop');
    expect(catalog.search('contactNCLate', { language: 'en' })[0]?.key).toBe('contact.nc.late');
    expect(catalog.search('MCB', { language: 'en' })[0]?.key).toMatch(/^breaker\./);
  });

  it('beachtet Limit, Kategorie und leere Anfrage', () => {
    expect(catalog.search('Schließer', { language: 'de', limit: 2 })).toHaveLength(2);
    const inCat = catalog.search('Schließer', { language: 'de', categoryId: 'pushbuttons' });
    expect(inCat.length).toBeGreaterThan(0);
    for (const h of inCat) expect(h.key.startsWith('push.')).toBe(true);
    expect(catalog.search('   ', { language: 'de' })).toEqual([]);
    expect(catalog.search('xyzzyx', { language: 'de' })).toEqual([]);
  });

  it('liefert Kategorien und Symbole je Kategorie, sortiert nach Name', () => {
    expect(catalog.categories(id)).toHaveLength(14);
    const coils = catalog.symbols(id, 'coils');
    expect(coils.length).toBeGreaterThanOrEqual(12);
    const names = coils.map((s) => s.name.de);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'de')));
    expect(catalog.symbols(id, null).length).toBe(builtinLibrary.symbols.length);
    expect(catalog.symbols('unbekannt', null)).toEqual([]);
  });

  it('kennt Unterkategorien rekursiv (importierte Bibliothek)', () => {
    const c = createSymbolCatalog();
    const contact = mustFind('contact.no');
    const res = c.addLibrary({
      ...builtinLibrary,
      libraryId: 'test.lib',
      categories: [
        { id: 'a', parentId: null, name: { de: 'A', en: 'A' }, sortOrder: 1 },
        { id: 'a.b', parentId: 'a', name: { de: 'B', en: 'B' }, sortOrder: 1 },
      ],
      symbols: [{ ...contact, categoryId: 'a.b' }],
    });
    expect(res.ok).toBe(true);
    expect(c.symbols('test.lib', 'a')).toHaveLength(0);
    expect(c.symbols('test.lib', 'a', { recursive: true })).toHaveLength(1);
    expect(c.libraries().map((l) => l.libraryId)).toEqual([...BuiltinLibraryIds, 'test.lib']);
    expect(c.removeLibrary('test.lib')).toBe(true);
    expect(c.removeLibrary('test.lib')).toBe(false);
  });

  it('weist die mitgelieferte Bibliotheks-ID ab und schützt sie vor dem Entfernen', () => {
    const c = createSymbolCatalog();
    const res = c.addLibrary(builtinLibrary);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_SYMBOL_LIBRARY');
      expect(res.error.params).toEqual({ reason: 'builtinId' });
    }
    expect(c.removeLibrary(id)).toBe(false);
    expect(c.libraries()[0]?.builtin).toBe(true);
    expect(c.getSymbol(id, 'contact.no')?.name.de).toBe('Schließer');
    expect(c.getLibrary(id)).toBe(builtinLibrary);
  });
});
