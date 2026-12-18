import { DefaultLanguage, SupportedLanguages, type Language } from '@ecad/core/contracts';
import i18next, { type i18n } from 'i18next';
import de from './locales/de.json';
import en from './locales/en.json';

/** Gemeinsame Ressourcen für Main und Renderer (ADR 0005). */
export const resources = {
  de: { translation: de },
  en: { translation: en },
} as const;

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (SupportedLanguages as readonly string[]).includes(value);
}

/** Erzeugt eine eigenständige, synchron initialisierte i18next-Instanz. */
export function createI18n(language: Language = DefaultLanguage): i18n {
  const instance = i18next.createInstance();
  void instance.init({
    resources,
    lng: language,
    fallbackLng: DefaultLanguage,
    supportedLngs: [...SupportedLanguages],
    defaultNS: 'translation',
    ns: ['translation'],
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}
