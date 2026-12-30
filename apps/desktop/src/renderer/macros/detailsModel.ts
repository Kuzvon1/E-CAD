/** „Angaben ändern“ ohne React (M15): Felder des Formulars hin und zurück in `MacroDetailsPatch`. */
import {
  MacroLimits,
  type Language,
  type Macro,
  type MacroPlaceholder,
} from '@ecad/core/contracts';
import type { MacroDetailsPatch } from '@ecad/core/contracts';
import { parseCrossSection } from '../panels/wireValues';
import { cleanCategory } from './macroModel';

export interface DetailsForm {
  readonly name: string;
  readonly category: string;
  readonly description: string;
  readonly keywords: string;
  /** Je Abfrage: Name und Vorgabe, so wie sie in den Feldern stehen. */
  readonly placeholders: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: string;
  }[];
  readonly valueSets: readonly {
    readonly name: string;
    readonly values: Readonly<Record<string, string>>;
  }[];
}

export function displayValue(p: MacroPlaceholder, value: string, language: Language): string {
  return p.kind === 'crossSection' && value !== ''
    ? String(Number(value) / 1000).replace('.', language === 'de' ? ',' : '.')
    : value;
}

export function detailsForm(macro: Macro, language: Language): DetailsForm {
  const byKey = new Map(macro.placeholders.map((p) => [p.key, p] as const));
  return {
    name: macro.name,
    category: macro.category,
    description: macro.description,
    keywords: macro.keywords.join(', '),
    placeholders: macro.placeholders.map((p) => ({
      key: p.key,
      label: p.label,
      value: displayValue(p, p.defaultValue, language),
    })),
    valueSets: macro.valueSets.map((set) => ({
      name: set.name,
      values: Object.fromEntries(
        Object.entries(set.values).map(([key, value]) => {
          const p = byKey.get(key);
          return [key, p === undefined ? value : displayValue(p, value, language)];
        }),
      ),
    })),
  };
}

export type DetailsProblem =
  | {
      readonly key:
        'macros.create.nameMissing' | 'macros.create.labelMissing' | 'macros.create.setNameMissing';
    }
  | {
      readonly key: 'macros.badCrossSection' | 'macros.details.duplicateSet';
      readonly name: string;
    }
  | {
      readonly key: 'macros.details.keywordTooLong' | 'macros.details.tooManyKeywords';
      readonly max: number;
    };

/** Prüft, was der Anwender verständlich erfahren soll; den Rest prüft `updateMacroDetails`. */
export function detailsPatch(
  macro: Macro,
  form: DetailsForm,
): { readonly patch: MacroDetailsPatch } | { readonly problem: DetailsProblem } {
  if (form.name.trim() === '') return { problem: { key: 'macros.create.nameMissing' } };
  const keywords = [
    ...new Set(
      form.keywords
        .split(',')
        .map((k) => k.trim())
        .filter((k) => k !== ''),
    ),
  ];
  if (keywords.length > MacroLimits.maxKeywords) {
    return { problem: { key: 'macros.details.tooManyKeywords', max: MacroLimits.maxKeywords } };
  }
  if (keywords.some((k) => k.length > MacroLimits.keywordMaxLength)) {
    return { problem: { key: 'macros.details.keywordTooLong', max: MacroLimits.keywordMaxLength } };
  }
  const byKey = new Map(macro.placeholders.map((p) => [p.key, p] as const));
  const stored = (key: string, raw: string): string | null => {
    if (byKey.get(key)?.kind !== 'crossSection') return raw;
    const parsed = parseCrossSection(raw);
    return parsed === undefined ? null : parsed === null ? '' : String(parsed);
  };

  const placeholders: MacroPlaceholder[] = [];
  for (const row of form.placeholders) {
    const before = byKey.get(row.key);
    if (before === undefined) continue;
    const label = row.label.trim();
    if (label === '') return { problem: { key: 'macros.create.labelMissing' } };
    const value = stored(row.key, row.value);
    if (value === null) return { problem: { key: 'macros.badCrossSection', name: label } };
    placeholders.push({ ...before, label, defaultValue: value });
  }

  const names = new Set<string>();
  const valueSets: { name: string; values: Record<string, string> }[] = [];
  for (const set of form.valueSets) {
    const name = set.name.trim();
    if (name === '') return { problem: { key: 'macros.create.setNameMissing' } };
    if (names.has(name)) return { problem: { key: 'macros.details.duplicateSet', name } };
    names.add(name);
    const values: Record<string, string> = {};
    for (const [key, raw] of Object.entries(set.values)) {
      const value = stored(key, raw);
      if (value === null) {
        const label = byKey.get(key)?.label ?? key;
        return { problem: { key: 'macros.badCrossSection', name: label } };
      }
      values[key] = value;
    }
    valueSets.push({ name, values });
  }

  return {
    patch: {
      name: form.name.trim(),
      category: cleanCategory(form.category),
      description: form.description.trim(),
      keywords,
      placeholders,
      valueSets,
    },
  };
}
