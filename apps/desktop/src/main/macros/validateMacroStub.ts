/**
 * M11: T7 Schritt b – Platzhalter für core `validateMacroFile` (kommt mit T4). Prüft nur Form und Grenzen der
 * Hülle: KEINE Prüfung des Inhalts als Projekt, keine Marken und Bindungen. Vor einer Oberfläche (T8) ersetzen.
 */
import { ecadError, err, ok } from '@ecad/core';
import {
  MacroFormat,
  MacroLimits,
  PageDisciplineKinds,
  type EcadResult,
  type MacroFile,
  type ValidateMacroFile,
} from '@ecad/core/contracts';

type Obj = Record<string, unknown>;

const fileKeys = ['format', 'formatVersion', 'macro'] as const;
const macroKeys = [
  'id',
  'name',
  'description',
  'category',
  'keywords',
  'discipline',
  'placeholders',
  'valueSets',
  'content',
] as const;

const isObject = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

const text = (value: unknown, max: number): boolean =>
  typeof value === 'string' && value.length <= max;

const list = (value: unknown, max: number, item: (entry: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length <= max && value.every(item);

export const validateMacroStub: ValidateMacroFile = (raw, options) => {
  if (!isObject(raw) || raw['format'] !== MacroFormat.id) return failed('macroInvalid');
  const version = raw['formatVersion'];
  if (typeof version === 'number' && version > MacroFormat.version) return failed('macroTooNew');
  const macro = raw['macro'];
  if (version !== MacroFormat.version || !isObject(macro)) return failed('macroInvalid');

  const strippedFields: string[] = [];
  const pick = (value: Obj, keys: readonly string[], path: string): Obj => {
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) strippedFields.push(`${path}${key}`);
    }
    return Object.fromEntries(keys.map((key) => [key, value[key]]));
  };
  const file = pick(raw, fileKeys, '');
  const m = pick(macro, macroKeys, 'macro.');
  if (strippedFields.length > 0 && options.unknownFields === 'reject') {
    return failed('macroInvalid');
  }

  const content = m['content'];
  if (isObject(content) && Array.isArray(content['objects'])) {
    if (content['objects'].length > MacroLimits.maxObjects) return failed('macroTooLarge');
  }
  const valid =
    text(m['id'], 36) &&
    text(m['name'], MacroLimits.nameMaxLength) &&
    m['name'] !== '' &&
    text(m['description'], MacroLimits.descriptionMaxLength) &&
    text(m['category'], MacroLimits.categoryMaxLength) &&
    list(m['keywords'], MacroLimits.maxKeywords, (k) => text(k, MacroLimits.keywordMaxLength)) &&
    PageDisciplineKinds.some((kind) => kind === m['discipline']) &&
    list(m['placeholders'], MacroLimits.maxPlaceholders, isObject) &&
    list(
      m['valueSets'],
      MacroLimits.maxValueSets,
      (set) => isObject(set) && text(set['name'], MacroLimits.labelMaxLength),
    ) &&
    isObject(content) &&
    Array.isArray(content['objects']) &&
    Array.isArray(content['devices']);
  if (!valid) return failed('macroInvalid');
  return ok({ file: { ...file, macro: m } as unknown as MacroFile, strippedFields });
};
