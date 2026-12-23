/**
 * Zeilen der Übersetzungstabelle (reine Logik). Alles Teure entsteht hier einmal je Projektstand; Filtern,
 * Suchen und Zeichnen lesen nur noch.
 */
import {
  buildTranslationRows,
  indexTranslations,
  listTextUsages,
  type TextUsage,
} from '@ecad/core';
import {
  TranslationLimits,
  type DocumentState,
  type LanguageCode,
  type ProjectInfo,
  type TranslationRow,
  type TranslationTable,
} from '@ecad/core/contracts';

export interface TableRow {
  /** Stabil: Bereich und Quelltext. */
  readonly key: string;
  readonly row: TranslationRow;
  readonly usages: readonly TextUsage[];
  /** Bei einer Ausnahme je Textart: Texte des Eintrags „Alle“, die ohne eigenen Text gelten. */
  readonly inherited: Readonly<Record<LanguageCode, string>>;
  /** Zielsprachen, in denen der Quelltext ausgegeben würde. */
  readonly missing: ReadonlySet<LanguageCode>;
  /** Strengste Grenze der Zielfelder. */
  readonly maxLength: number;
}

export interface TableModel {
  readonly rows: readonly TableRow[];
  readonly byKey: ReadonlyMap<string, TableRow>;
  /** Kleingeschriebener Suchtext je Zeile, in der Reihenfolge von `rows`. */
  readonly haystacks: readonly string[];
  /** Verschiedene Quelltexte ohne Übersetzung je Zielsprache. */
  readonly missingCounts: ReadonlyMap<LanguageCode, number>;
  readonly unusedCount: number;
  readonly targets: readonly LanguageCode[];
}

export const rowKey = (scope: string, source: string): string => JSON.stringify([scope, source]);

/** Vorkommen ändern sich nicht, wenn nur das Wörterbuch bearbeitet wird. */
let usageCache: {
  readonly parts: readonly unknown[];
  readonly usages: readonly TextUsage[];
} | null = null;

function usagesOf(
  state: DocumentState,
  projectInfo: ProjectInfo | undefined,
): readonly TextUsage[] {
  const parts: unknown[] = [projectInfo, state.settings];
  for (const [name, value] of Object.entries(state)) {
    if (value instanceof Map && name !== 'translations') parts.push(value);
  }
  const known = usageCache;
  if (known?.parts.length === parts.length && known.parts.every((p, i) => p === parts[i])) {
    return known.usages;
  }
  const usages = listTextUsages(state, projectInfo);
  usageCache = { parts, usages };
  return usages;
}

export function buildTableModel(
  state: DocumentState,
  projectInfo: ProjectInfo | undefined,
): TableModel {
  const usages = usagesOf(state, projectInfo);
  const translations = [...state.translations.values()];
  const index = indexTranslations(translations);
  const targets = state.settings.languages.targets;

  const usagesByKey = new Map<string, TextUsage[]>();
  for (const u of usages) {
    const scope = index.get(u.kind, u.source) === undefined ? 'all' : u.kind;
    const key = rowKey(scope, u.source);
    const list = usagesByKey.get(key);
    if (list === undefined) usagesByKey.set(key, [u]);
    else list.push(u);
  }

  const missingSources = new Map(targets.map((l) => [l, new Set<string>()]));
  const haystacks: string[] = [];
  const byKey = new Map<string, TableRow>();
  let unusedCount = 0;
  const rows = buildTranslationRows(usages, translations).map((row) => {
    const key = rowKey(row.scope, row.source);
    const uses = usagesByKey.get(key) ?? [];
    const inherited = row.scope === 'all' ? {} : (index.get('all', row.source)?.texts ?? {});
    const missing = new Set<LanguageCode>();
    if (row.usageCount === 0) unusedCount++;
    else {
      for (const language of targets) {
        if (row.texts[language] !== undefined || inherited[language] !== undefined) continue;
        // Mitgelieferte Vorlagentexte kennt die Ausgabe von sich aus.
        if (uses.every((u) => u.translatedIn?.some((l) => l === language) === true)) continue;
        missing.add(language);
        missingSources.get(language)?.add(row.source);
      }
    }
    const entry: TableRow = {
      key,
      row,
      usages: uses,
      inherited,
      missing,
      maxLength: uses.reduce<number>(
        (max, u) => Math.min(max, u.maxLength > 0 ? u.maxLength : max),
        TranslationLimits.textMaxLength,
      ),
    };
    byKey.set(key, entry);
    haystacks.push(
      [row.source, ...Object.values(row.texts), ...Object.values(inherited)]
        .join('\u0000')
        .toLocaleLowerCase(),
    );
    return entry;
  });

  return {
    rows,
    byKey,
    haystacks,
    missingCounts: new Map([...missingSources].map(([l, s]) => [l, s.size])),
    unusedCount,
    targets,
  };
}

export type TableFilter = 'all' | 'missing' | 'unused';

/** Schlüssel der sichtbaren Zeilen. `language`: nur diese Zielsprache zählt für „fehlt“. */
export function filterRows(
  model: TableModel,
  filter: TableFilter,
  search: string,
  language: LanguageCode | null,
): string[] {
  const needle = search.trim().toLocaleLowerCase();
  const keys: string[] = [];
  model.rows.forEach((entry, i) => {
    if (filter === 'unused' && entry.row.usageCount !== 0) return;
    if (
      filter === 'missing' &&
      (language === null ? entry.missing.size === 0 : !entry.missing.has(language))
    ) {
      return;
    }
    if (needle !== '' && model.haystacks[i]?.includes(needle) !== true) return;
    keys.push(entry.key);
  });
  return keys;
}

/** Ausschnitt der Zeilen, die gezeichnet werden (mit Überhang oben und unten). */
export function visibleRange(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  count: number,
  overscan = 6,
): { readonly start: number; readonly end: number } {
  const start = Math.max(0, Math.min(count, Math.floor(scrollTop / rowHeight)) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan);
  return { start, end: Math.max(start, end) };
}

// --- Alte Übersetzung nach geändertem Quelltext --------------------------------------------------

function bigrams(text: string): Set<string> {
  const plain = text.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  const out = new Set<string>();
  for (let i = 0; i < plain.length - 1; i++) out.add(plain.slice(i, i + 2));
  if (plain.length === 1) out.add(plain);
  return out;
}

const Similar = 0.75;
const unusedBigrams = new WeakMap<TableModel, readonly (readonly [TableRow, Set<string>])[]>();

/**
 * Unbenutzter Eintrag mit sehr ähnlichem Quelltext, der fehlende Sprachen mitbringt (ADR 0063: der Quelltext
 * wurde geändert). Nur ein Angebot, nie automatisch.
 */
export function oldTranslationFor(model: TableModel, entry: TableRow): TableRow | null {
  if (entry.row.usageCount === 0 || entry.missing.size === 0) return null;
  let found = suggestions.get(entry);
  if (found === undefined) suggestions.set(entry, (found = mostSimilar(model, entry)));
  return found;
}

/** Je Zeile eines Stands nur einmal gesucht (Zeilen werden beim Scrollen oft neu gezeichnet). */
const suggestions = new WeakMap<TableRow, TableRow | null>();

function mostSimilar(model: TableModel, entry: TableRow): TableRow | null {
  let unused = unusedBigrams.get(model);
  if (unused === undefined) {
    unused = model.rows
      .filter((r) => r.row.usageCount === 0)
      .map((r) => [r, bigrams(r.row.source)] as const);
    unusedBigrams.set(model, unused);
  }
  if (unused.length === 0) return null;
  const own = bigrams(entry.row.source);
  let best: TableRow | null = null;
  let score = Similar;
  for (const [candidate, grams] of unused) {
    if (candidate.row.scope !== 'all' && candidate.row.scope !== entry.row.scope) continue;
    // Zu verschiedene Längen können die Schwelle nicht erreichen.
    if (2 * Math.min(own.size, grams.size) < score * (own.size + grams.size)) continue;
    if (![...entry.missing].some((l) => candidate.row.texts[l] !== undefined)) continue;
    let common = 0;
    for (const g of own) if (grams.has(g)) common++;
    const dice = (2 * common) / (own.size + grams.size);
    if (dice >= score) {
      best = candidate;
      score = dice;
    }
  }
  return best;
}

/** Tabelle für CSV und XLSX. Unbenutzte Einträge nur auf Wunsch. */
export function exportTable(
  model: TableModel,
  sourceLanguage: LanguageCode,
  includeUnused: boolean,
): TranslationTable {
  return {
    source: sourceLanguage,
    targets: model.targets,
    rows: model.rows
      .filter((e) => includeUnused || e.row.usageCount > 0)
      .map(({ row }) => ({
        scope: row.scope,
        source: row.source,
        texts: Object.fromEntries(
          model.targets.flatMap((l) => {
            const text = row.texts[l];
            return text === undefined ? [] : [[l, text]];
          }),
        ),
        exported: null,
        usageCount: row.usageCount,
        row: 0,
      })),
  };
}
