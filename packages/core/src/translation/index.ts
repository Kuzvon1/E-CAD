// M10 T3: Projektwörterbuch (ADR 0063).
export { listTextUsages } from './fields';
export type { ListTextUsagesOptions, TextUsage } from './fields';
export { findText, indexTranslations } from './lookup';
export type { TranslationIndex } from './lookup';
export { localizeDocument, localizeWithDictionary } from './localize';
export type { LocalizeDictionary } from './localize';
export { buildTranslationRows } from './rows';
export { planImport, translationItemKey } from './plan';
export type { TranslationImportInput } from './plan';
export {
  collectTranslationRows,
  createTranslationImportCommand,
  planTranslationImport,
} from './document';
