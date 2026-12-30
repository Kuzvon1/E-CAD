/**
 * Eigene Symbolbibliothek (ADR 0097): Symbol hineinlegen und neue Bibliothek anlegen. Rein, ohne Dateizugriff.
 */
import {
  ecadError,
  err,
  SymbolLibraryFormat,
  SymbolLimits,
  validateSymbolLibraryFile,
  type Coord,
  type PutSymbolIntoLibrary,
  type SymbolCategory,
  type SymbolDefinition,
  type SymbolLibraryFile,
} from '@ecad/core';
import { builtinLibraries } from '../libraries';

/** Kategorie für Symbole ohne Kategorie. */
const FallbackCategory = 'custom';

/** Fehlt die Kategorie, kommt sie samt Elternkette aus den mitgelieferten Bibliotheken, sonst neu. */
function withCategory(
  categories: readonly SymbolCategory[],
  categoryId: string,
): readonly SymbolCategory[] {
  const known = new Set(categories.map((c) => c.id));
  if (known.has(categoryId)) return categories;
  const builtin = builtinLibraries.flatMap((l) => l.categories);
  const added: SymbolCategory[] = [];
  let next: string | null = categoryId;
  while (next !== null && !known.has(next)) {
    const id: string = next;
    const found: SymbolCategory | undefined = builtin.find((c) => c.id === id);
    const own =
      id === FallbackCategory ? { de: 'Eigene Symbole', en: 'Custom symbols' } : { de: id, en: id };
    added.unshift(found ?? { id, parentId: null, name: own, sortOrder: 1000 });
    known.add(id);
    next = found?.parentId ?? null;
  }
  return [...categories, ...added];
}

const sortKeys = (_key: string, value: unknown): unknown =>
  typeof value !== 'object' || value === null || Array.isArray(value)
    ? value
    : Object.fromEntries(
        Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
      );

/** Gleicher Inhalt ohne Rücksicht auf die Revision. */
function sameContent(a: SymbolDefinition, b: SymbolDefinition): boolean {
  const text = (s: SymbolDefinition): string => JSON.stringify({ ...s, revision: 0 }, sortKeys);
  return text(a) === text(b);
}

/** Letzte Stelle um eins erhöhen; auch bei sehr großen Zahlen ohne Rundung. */
function nextPatch(version: string): string {
  const [major = '0', minor = '0', patch = '0'] = version.split('.');
  return `${major}.${minor}.${String(BigInt(patch) + 1n)}`;
}

/**
 * Legt das Symbol in die Bibliothek und erhöht die letzte Stelle der Version. Ein vorhandener Schlüssel wird nur mit
 * `replace` überschrieben (sonst `symbolKeyExists`); die Revision steigt dann, wenn sich der Inhalt ändert, damit
 * Projekte den neuen Stand mit „Symbole aus Bibliothek aktualisieren“ übernehmen können.
 */
export const putSymbolIntoLibrary: PutSymbolIntoLibrary = (library, symbol, options) => {
  const categoryId = symbol.categoryId === '' ? FallbackCategory : symbol.categoryId;
  const old = library.symbols.find((s) => s.key === symbol.key);
  if (old !== undefined && !options.replace) {
    return err(ecadError('VALIDATION_FAILED', { reason: 'symbolKeyExists' }, 'symbolKeyExists'));
  }
  let entry: SymbolDefinition = { ...symbol, categoryId };
  if (old !== undefined) {
    const changed = sameContent(old, entry) ? 0 : 1;
    entry = { ...entry, revision: Math.max(old.revision + changed, entry.revision) };
  }
  return validateSymbolLibraryFile({
    ...library,
    version: nextPatch(library.version),
    categories: withCategory(library.categories, categoryId),
    symbols:
      old === undefined
        ? [...library.symbols, entry]
        : library.symbols.map((s) => (s === old ? entry : s)),
  });
};

/** Kennung aus dem Namen (`user.…`), die in `taken` noch nicht vorkommt. */
export function userLibraryId(name: string, taken: ReadonlySet<string>): string {
  const slug = name
    .toLowerCase()
    .replaceAll('ä', 'ae')
    .replaceAll('ö', 'oe')
    .replaceAll('ü', 'ue')
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SymbolLimits.libraryIdMaxLength - 12)
    .replace(/-+$/, '');
  const base = `user.${slug === '' ? 'library' : slug}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${String(n)}`;
  return id;
}

/**
 * Leere Bibliothek für das erste eigene Symbol. Nach `putSymbolIntoLibrary` setzt der Aufrufer die Version auf
 * `1.0.0` zurück: Die neue Bibliothek beginnt dort.
 */
export function newUserLibrary(
  libraryId: string,
  name: string,
  connectionGrid: Coord,
): SymbolLibraryFile {
  return {
    format: SymbolLibraryFormat.id,
    formatVersion: SymbolLibraryFormat.version,
    libraryId,
    version: '1.0.0',
    name: { de: name, en: name },
    // Eigene Werke des Anwenders: keine Lizenz vorgeben (Pflichtfeld → neutraler Verweis).
    license: 'LicenseRef-User-Defined',
    connectionGrid,
    categories: [],
    symbols: [],
  };
}
