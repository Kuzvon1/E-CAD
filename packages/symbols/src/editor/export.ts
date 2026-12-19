import {
  SymbolLibraryFormat,
  SymbolDefaults,
  validateSymbolLibraryFile,
  type Coord,
  type EcadResult,
  type LocalizedText,
  type SymbolCategory,
  type SymbolDefinition,
  type SymbolLibraryFile,
} from '@ecad/core';

export interface LibraryExportMeta {
  readonly libraryId: string;
  /** SemVer, z. B. `1.0.0`. */
  readonly version: string;
  readonly name: LocalizedText;
  /** SPDX-Kennung, z. B. `CC0-1.0`. */
  readonly license: string;
  /** Standard `SymbolDefaults.connectionGrid`. */
  readonly connectionGrid?: Coord;
  /** Kategorien mit Namen; fehlende (von Symbolen referenzierte) werden mit der ID als Name ergaenzt. */
  readonly categories?: readonly SymbolCategory[];
  /** Kategorie fuer Symbole ohne `categoryId` (Standard `custom`). */
  readonly defaultCategoryId?: string;
}

/**
 * Baut aus Symbolentwuerfen eine Bibliotheksdatei. Symbole ohne Kategorie landen in
 * `defaultCategoryId`. Das Ergebnis ist NICHT geprueft: `exportLibraryChecked` oder
 * `validateSymbolLibraryFile` verwenden.
 */
export function exportAsLibrary(
  symbols: readonly SymbolDefinition[],
  meta: LibraryExportMeta,
): SymbolLibraryFile {
  const fallback = meta.defaultCategoryId ?? 'custom';
  const defs = symbols.map((s) => (s.categoryId === '' ? { ...s, categoryId: fallback } : s));
  const categories: SymbolCategory[] = [...(meta.categories ?? [])];
  const known = new Set(categories.map((c) => c.id));
  let order = categories.reduce((m, c) => Math.max(m, c.sortOrder), 0);
  for (const d of defs) {
    if (known.has(d.categoryId)) continue;
    known.add(d.categoryId);
    order += 10;
    categories.push({
      id: d.categoryId,
      parentId: null,
      name: { de: d.categoryId, en: d.categoryId },
      sortOrder: order,
    });
  }
  return {
    format: SymbolLibraryFormat.id,
    formatVersion: SymbolLibraryFormat.version,
    libraryId: meta.libraryId,
    version: meta.version,
    name: meta.name,
    license: meta.license,
    connectionGrid: meta.connectionGrid ?? SymbolDefaults.connectionGrid,
    categories,
    symbols: defs,
  };
}

/** Wie `exportAsLibrary`, aber mit Pruefung wie beim Import (`INVALID_SYMBOL_LIBRARY`). */
export function exportLibraryChecked(
  symbols: readonly SymbolDefinition[],
  meta: LibraryExportMeta,
): EcadResult<SymbolLibraryFile> {
  return validateSymbolLibraryFile(exportAsLibrary(symbols, meta));
}

/** Dateiinhalt fuer `*.ecadlib.json` (UTF-8, zwei Leerzeichen Einzug, Zeilenende `\n`). */
export function serializeLibraryFile(file: SymbolLibraryFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}
