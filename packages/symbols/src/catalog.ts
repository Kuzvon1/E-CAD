import {
  DisciplineLibraryIds,
  ecadError,
  err,
  ok,
  ProjectSymbolLibraryId,
  type EcadResult,
  type SymbolCatalog,
  type SymbolCategory,
  type SymbolDefinition,
  type SymbolLibraryFile,
  type SymbolLibraryInfo,
  type SymbolSearchHit,
  type SymbolSearchOptions,
} from '@ecad/core';
import { BuiltinLibraryIds, builtinLibraries } from './libraries';

/** Bei gleicher Treffergüte stehen Fluid- und Verfahrenssymbole hinter den elektrischen. */
const NON_ELECTRICAL = new Set<string>([DisciplineLibraryIds.fluid, DisciplineLibraryIds.process]);
const searchRank = (libraryId: string): number => (NON_ELECTRICAL.has(libraryId) ? 1 : 0);

/** Kleinbuchstaben, ohne Akzente/Umlaut-Punkte, ß → ss: „Schließer“ findet „schliesser“. */
function normalize(s: string): string {
  return s
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function info(file: SymbolLibraryFile, builtin: boolean): SymbolLibraryInfo {
  return {
    libraryId: file.libraryId,
    version: file.version,
    name: file.name,
    license: file.license,
    connectionGrid: file.connectionGrid,
    symbolCount: file.symbols.length,
    builtin,
  };
}

/** Punkte für einen Suchbegriff gegen ein Feld: gleich 100, Anfang 70, Wortanfang 55, enthalten 40. */
function fieldScore(token: string, field: string): number {
  const f = normalize(field);
  if (f === token) return 100;
  if (f.startsWith(token)) return 70;
  if (f.includes(` ${token}`) || f.includes(`,${token}`)) return 55;
  if (f.includes(token)) return 40;
  return 0;
}

function scoreSymbol(
  tokens: readonly string[],
  whole: string,
  def: SymbolDefinition,
  language: 'de' | 'en',
): number {
  const other = language === 'de' ? 'en' : 'de';
  let total = 0;
  for (const token of tokens) {
    const penalized = (score: number, penalty: number): number => (score > 0 ? score - penalty : 0);
    const best = Math.max(
      penalized(fieldScore(token, def.name[language]), -10),
      fieldScore(token, def.name[other]),
      penalized(fieldScore(token, def.key), 10),
      ...def.keywords.map((k) => penalized(fieldScore(token, k), 20)),
      penalized(fieldScore(token, def.functionKind), 30),
    );
    if (best <= 0) return 0;
    total += best;
  }
  // Ganzer Suchtext gleich dem Namen: eindeutig an die Spitze.
  if (normalize(def.name[language]) === whole) total += 1000;
  else if (normalize(def.name[other]) === whole) total += 900;
  return total;
}

/**
 * Katalog mit den mitgelieferten Bibliotheken; weitere (importierte) Bibliotheken kommen über
 * `addLibrary` dazu. Rein im Speicher, kein Dateizugriff.
 */
export function createSymbolCatalog(): SymbolCatalog {
  const builtinIds = new Set(BuiltinLibraryIds);
  const libs = new Map<string, SymbolLibraryFile>(builtinLibraries.map((l) => [l.libraryId, l]));

  const descendants = (file: SymbolLibraryFile, categoryId: string): Set<string> => {
    const result = new Set<string>([categoryId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of file.categories) {
        if (c.parentId !== null && result.has(c.parentId) && !result.has(c.id)) {
          result.add(c.id);
          grew = true;
        }
      }
    }
    return result;
  };

  return {
    libraries: () => [...libs.values()].map((f) => info(f, builtinIds.has(f.libraryId))),
    categories: (libraryId): readonly SymbolCategory[] => libs.get(libraryId)?.categories ?? [],
    symbols: (libraryId, categoryId, options) => {
      const file = libs.get(libraryId);
      if (file === undefined) return [];
      const language = options?.language ?? 'de';
      let list: readonly SymbolDefinition[] = file.symbols;
      if (categoryId !== null) {
        const ids =
          options?.recursive === true ? descendants(file, categoryId) : new Set([categoryId]);
        list = list.filter((s) => ids.has(s.categoryId));
      }
      return [...list].sort(
        (a, b) =>
          a.name[language].localeCompare(b.name[language], language) || a.key.localeCompare(b.key),
      );
    },
    getSymbol: (libraryId, key) => libs.get(libraryId)?.symbols.find((s) => s.key === key),
    getLibrary: (libraryId) => libs.get(libraryId),
    search: (query: string, options: SymbolSearchOptions): readonly SymbolSearchHit[] => {
      const whole = normalize(query.trim());
      const tokens = whole.split(/\s+/).filter((t) => t !== '');
      if (tokens.length === 0) return [];
      const hits: (SymbolSearchHit & { readonly name: string })[] = [];
      for (const file of libs.values()) {
        if (options.libraryId !== undefined && options.libraryId !== file.libraryId) continue;
        const ids = options.categoryId === undefined ? null : descendants(file, options.categoryId);
        for (const def of file.symbols) {
          if (ids !== null && !ids.has(def.categoryId)) continue;
          const score = scoreSymbol(tokens, whole, def, options.language);
          if (score > 0) {
            hits.push({
              libraryId: file.libraryId,
              key: def.key,
              score,
              name: def.name[options.language],
            });
          }
        }
      }
      hits.sort(
        (a, b) =>
          b.score - a.score ||
          searchRank(a.libraryId) - searchRank(b.libraryId) ||
          a.name.localeCompare(b.name, options.language),
      );
      return hits
        .slice(0, options.limit ?? 50)
        .map(({ libraryId, key, score }) => ({ libraryId, key, score }));
    },
    addLibrary: (file): EcadResult<SymbolLibraryInfo> => {
      if (builtinIds.has(file.libraryId)) {
        return err(ecadError('INVALID_SYMBOL_LIBRARY', { reason: 'builtinId' }));
      }
      if (file.libraryId === ProjectSymbolLibraryId) {
        return err(ecadError('INVALID_SYMBOL_LIBRARY', { reason: 'reservedId' }));
      }
      libs.set(file.libraryId, file);
      return ok(info(file, false));
    },
    removeLibrary: (libraryId) => (builtinIds.has(libraryId) ? false : libs.delete(libraryId)),
  };
}
