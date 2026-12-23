import { TranslationLimits, type LanguageCode, type LanguageSettings } from '@ecad/core/contracts';

/** Sprachen zur Auswahl. Andere lassen sich als Kürzel eintragen. */
export const CommonLanguages: readonly LanguageCode[] = [
  'de',
  'en',
  'fr',
  'es',
  'it',
  'nl',
  'pl',
  'cs',
  'sk',
  'hu',
  'ro',
  'sl',
  'hr',
  'da',
  'sv',
  'nb',
  'fi',
  'et',
  'lv',
  'lt',
  'pt',
  'pt-BR',
  'ru',
  'uk',
  'bg',
  'el',
  'tr',
  'zh-CN',
  'ja',
  'ko',
];

/** Sprachname in der Sprache der Oberfläche; unbekannte Kürzel bleiben, wie sie sind. */
export function languageName(code: LanguageCode, uiLanguage: string): string {
  try {
    return new Intl.DisplayNames([uiLanguage], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** „Englisch (en)“. */
export function languageLabel(code: LanguageCode, uiLanguage: string): string {
  const name = languageName(code, uiLanguage);
  return name === code ? code : `${name} (${code})`;
}

const Pattern = new RegExp(TranslationLimits.languagePattern);

/** Eingetipptes Kürzel wie `PT_br` → `pt-BR`; `null`, wenn es kein Sprachkürzel ist. */
export function normalizeLanguageCode(input: string): LanguageCode | null {
  const [language = '', region, ...rest] = input.trim().split(/[-_]/);
  if (rest.length > 0) return null;
  const code =
    region === undefined
      ? language.toLowerCase()
      : `${language.toLowerCase()}-${region.toUpperCase()}`;
  return Pattern.test(code) ? code : null;
}

/** `null`, wenn die Sprache schon da ist oder die Höchstzahl erreicht ist. */
export function addTarget(settings: LanguageSettings, code: LanguageCode): LanguageSettings | null {
  if (
    code === settings.source ||
    settings.targets.includes(code) ||
    settings.targets.length >= TranslationLimits.maxTargets
  ) {
    return null;
  }
  return { ...settings, targets: [...settings.targets, code] };
}

export function removeTarget(settings: LanguageSettings, code: LanguageCode): LanguageSettings {
  return { ...settings, targets: settings.targets.filter((l) => l !== code) };
}

export function setSource(settings: LanguageSettings, code: LanguageCode): LanguageSettings {
  return { source: code, targets: settings.targets.filter((l) => l !== code) };
}
