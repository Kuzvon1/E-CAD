import { TranslationLimits } from '../contracts/translation';
import type {
  LanguageCode,
  LanguageSettings,
  Translation,
  TranslationImportAction,
  TranslationImportItem,
  TranslationImportPlan,
  TranslationScope,
  TranslationTable,
} from '../contracts/translation';
import type { TextUsage } from './fields';
import { indexTranslations } from './lookup';

export interface TranslationImportInput {
  readonly translations: Iterable<Translation>;
  readonly languages: LanguageSettings;
  readonly usages: readonly TextUsage[];
}

const LanguagePattern = new RegExp(TranslationLimits.languagePattern);
/** Steuerzeichen und halbe Ersatzpaare; Umbruch und Tabulator werden gesondert erlaubt. */
const ForbiddenChars = /[\p{Cc}\p{Cs}\ufffe\uffff]/u;

/** Schlüssel eines Vorschaueintrags. */
export const translationItemKey = (
  scope: TranslationScope,
  source: string,
  language: LanguageCode,
): string => JSON.stringify([scope, source, language]);

/** Strengste Feldgrenze je Quelltext und Bereich, in dem er vorkommt. */
function usageLimits(usages: readonly TextUsage[], index: ReturnType<typeof indexTranslations>) {
  const limits = new Map<string, { maxLength: number; graphic: boolean }>();
  const add = (scope: TranslationScope, u: TextUsage): void => {
    const key = JSON.stringify([scope, u.source]);
    const known = limits.get(key);
    limits.set(key, {
      maxLength: Math.min(known?.maxLength ?? u.maxLength, u.maxLength),
      graphic: (known?.graphic ?? true) && u.kind === 'graphicText',
    });
  };
  // Zuerst die Vorkommen, für die der Eintrag wirklich gilt: `all` gilt nicht neben einem eigenen Eintrag.
  for (const u of usages) {
    add(u.kind, u);
    if (index.get(u.kind, u.source) === undefined) add('all', u);
  }
  const used = new Set(usages.map((u) => JSON.stringify(['all', u.source])));
  return {
    of: (scope: TranslationScope, source: string) => limits.get(JSON.stringify([scope, source])),
    isUsed: (scope: TranslationScope, source: string) => {
      const key = JSON.stringify([scope, source]);
      return scope === 'all' ? used.has(key) : limits.has(key);
    },
  };
}

/**
 * Vorschau des Imports (ADR 0063). Leere Zellen ändern nie etwas. Fehlt die Übersetzung im Projekt, wird
 * sie angelegt, auch wenn die Datei aus einem anderen Projekt stammt. Ist sie vorhanden und die Datei nicht
 * bearbeitet, bleibt das Projekt; sind beide verschieden geändert (oder fehlt der Stand beim Export), ist
 * es ein Konflikt.
 */
export function planImport(
  input: TranslationImportInput,
  table: TranslationTable,
): TranslationImportPlan {
  const index = indexTranslations(input.translations);
  const limits = usageLimits(input.usages, index);
  const items: TranslationImportItem[] = [];
  const languagesUsed = new Set<LanguageCode>();
  const seen = new Set<string>();
  let unchangedCount = 0;

  for (const row of table.rows) {
    for (const [language, after] of Object.entries(row.texts)) {
      if (after === '' || language === input.languages.source) continue;
      const key = translationItemKey(row.scope, row.source, language);
      const entry = index.get(row.scope, row.source);
      const before =
        entry !== undefined && Object.hasOwn(entry.texts, language)
          ? (entry.texts[language] ?? '')
          : '';
      const exported =
        row.exported !== null && Object.hasOwn(row.exported, language)
          ? row.exported[language]
          : undefined;
      const add = (action: TranslationImportAction): void => {
        items.push({
          key,
          action,
          scope: row.scope,
          source: row.source,
          language,
          before,
          after,
          row: row.row,
        });
        languagesUsed.add(language);
      };
      // Je Schlüssel höchstens eine Änderung.
      if (seen.has(key)) {
        add('invalid');
        continue;
      }
      seen.add(key);
      if (after === before || (before !== '' && after === exported)) {
        unchangedCount++;
        continue;
      }
      const limit = limits.of(row.scope, row.source);
      const maxLength = Math.min(
        limit?.maxLength ?? TranslationLimits.textMaxLength,
        TranslationLimits.textMaxLength,
      );
      // Umbruch und Tabulator nur, wo auch der Quelltext sie hat oder ein Freitext sie erlaubt.
      let checked = after;
      if (limit?.graphic === true || row.source.includes('\n')) {
        checked = checked.replaceAll('\n', '');
      }
      if (limit?.graphic === true || row.source.includes('\t')) {
        checked = checked.replaceAll('\t', '');
      }
      if (
        !LanguagePattern.test(language) ||
        // Längere Quelltexte kann ein Eintrag nicht führen.
        row.source.length > TranslationLimits.textMaxLength ||
        after.length > maxLength ||
        ForbiddenChars.test(checked)
      ) {
        add('invalid');
      } else if (!limits.isUsed(row.scope, row.source)) {
        add('unusedSource');
      } else if (before === '') {
        add('add');
      } else {
        add(before === exported ? 'update' : 'conflict');
      }
    }
  }

  const known = new Set([input.languages.source, ...input.languages.targets]);
  return {
    items,
    unchangedCount,
    newLanguages: table.targets.filter((l) => languagesUsed.has(l) && !known.has(l)),
  };
}
