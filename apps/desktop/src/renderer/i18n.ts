import type { Language } from '@ecad/core/contracts';
import type { i18n } from 'i18next';
import { createI18n } from '../shared/i18n';

/** Eigene i18next-Instanz des Renderers; dieselben Sprachdateien wie Main (ADR 0005). */
export function createRendererI18n(language: Language): i18n {
  return createI18n(language);
}
